import { query, run, getOne, generateUUID, transact, backfillSaleItemCostsAndProfit } from './db';
import { getApiUrl, checkOnline } from './api';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';
import {
  checksumObject,
  parseSnapshotMode,
  resolveSnapshotDomains,
  runAndPersistDiagnostics,
  runSnapshotConvergentSync,
} from '@autostock/core';

const BATCH_SIZE = 100;
const REMOTE_PAGE_SIZE = 500;
const MAX_REMOTE_PAGES = 20;
const REPAIR_MAX_REMOTE_PAGES = 400;
const SYNC_INTERVAL_MS = 30 * 1000;
const IMMEDIATE_SYNC_DEBOUNCE_MS = 1500;
const BASE_RETRY_MS = 5000;
const RETRY_FACTOR = 2;
const MAX_RETRY_MS = 5 * 60 * 1000;
const RETRY_JITTER = 0.2;
const STUCK_SENDING_MS = 5 * 60 * 1000;
// Sales from other devices show up within about a minute.
const NORMAL_PULL_INTERVAL_MS = 60 * 1000;
const LOW_BANDWIDTH_PULL_INTERVAL_MS = 5 * 60 * 1000;
const VARIANT_RESYNC_REPAIR_MARKER = '__variant_resync_repair_2026_02_16_v5';
const PAYMENT_REPLAY_PUSH_MARKER = '__payment_replay_push_2026_02_20_v1';
const INVENTORY_REBUILD_REPAIR_MARKER = '__inventory_rebuild_repair_2026_02_24_v2';
const FULL_STATE_PUSH_MARKER = '__mobile_full_state_push_2026_02_25_v1';
const CUSTOMER_REPLAY_PUSH_MARKER = '__mobile_customer_replay_push_2026_02_25_v1';
const SYNC_REQUEST_TIMEOUT_MS = 60000;
const SYNC_LOCK_STALE_MS = 10 * 60 * 1000;
const ORPHAN_LOCK_GRACE_MS = 30 * 1000;
const CUSTOMER_REPAIR_EVENT_TYPES = new Set(['CUSTOMER_CREATED', 'CUSTOMER_UPDATED', 'CUSTOMER_BLOCKED', 'PAYMENT_RECORDED']);
const INVENTORY_REPAIR_EVENT_TYPES = new Set([
  'PRODUCT_CREATED',
  'PRODUCT_VARIANT_CREATED',
  'PRODUCT_VARIANT_UPDATED',
  'SET_CREATED',
  'SET_UPDATED',
  'INVENTORY_MOVEMENT_CREATED',
  'SALE_RETURNED',
  'SALE_VOIDED',
  'INVENTORY_RESET_ALL',
  'INVENTORY_RESET_APPLIED',
]);
const SNAPSHOT_DOMAIN_ORDER = ['settings', 'catalog', 'sales', 'payments', 'customers', 'inventory'] as const;

let syncTimer: ReturnType<typeof setInterval> | null = null;
let immediateSyncTimer: ReturnType<typeof setTimeout> | null = null;
let appStateSubscription: { remove: () => void } | null = null;
let isSyncing = false;
let activeLockToken: string | null = null;
let lastKnownOnline = true;
let onSyncStatusChanged: ((status: SyncStatus) => void) | null = null;
let onSessionInvalidated: ((reason: string) => void) | null = null;

const EVENT_APPLY_ORDER: Record<string, number> = {
  BUSINESS_UPDATED: 5,
  PAYMENT_DETAILS_UPDATED: 5,
  CUSTOMER_CREATED: 8,
  CUSTOMER_UPDATED: 8,
  CUSTOMER_BLOCKED: 8,
  // Payments must be applied after sales/customer mutations are present.
  PAYMENT_RECORDED: 45,
  VARIANT_LABEL_CREATED: 6,
  VARIANT_LABEL_DEACTIVATED: 7,
  USER_CREATED: 6,
  ENGINE_TYPE_CREATED: 10,
  ENGINE_TYPE_UPDATED: 11,
  ENGINE_TYPE_DEACTIVATED: 12,
  PRODUCT_CREATED: 20,
  PRODUCT_UPDATED: 21,
  PRODUCT_VARIANT_CREATED: 22,
  PRODUCT_VARIANT_UPDATED: 23,
  SET_CREATED: 30,
  SET_UPDATED: 31,
  EMPLOYEE_DEACTIVATED: 35,
  EMPLOYEE_REACTIVATED: 36,
  SALE_CREATED: 40,
  SALE_RETURNED: 41,
  SALE_VOIDED: 42,
  CORRECTION_RECORDED: 43,
  INVENTORY_MOVEMENT_CREATED: 50,
  DEVICE_REVOKED: 4,
  SETTINGS_UPDATED: 6,
  INVENTORY_RESET_ALL: 99,
  INVENTORY_RESET_APPLIED: 99,
};

export interface SyncStatus {
  pendingCount: number;
  failedCount: number;
  blockedCount: number;
  conflictCount: number;
  lastSyncAt: string | null;
  lastSuccessfulSyncAt: string | null;
  lastAttemptedSyncAt: string | null;
  cursor: string;
  lowBandwidthMode: boolean;
  lastError: string | null;
  isOnline: boolean;
  isSyncing: boolean;
  snapshotMode: boolean;
  snapshotRolloutPhase: 1 | 2 | 3 | 4;
  enabledSnapshotDomains: string[];
  snapshotIntegrityByDomain: Record<string, 'ok' | 'failed' | 'unknown'>;
  snapshotDomainVersions: Array<{ domain: string; version: string; generatedAt: string; checksum: string }>;
}

type SyncEventResult = {
  eventId: string;
  status: 'applied' | 'duplicate' | 'rejected' | 'conflict';
  errorCode?: string;
  message?: string;
  conflict?: {
    entityType: string;
    entityId: string;
    serverSnapshot: {
      eventId: string;
      eventType: string;
      updatedAt: string | null;
      payload: any;
    };
  };
};

function buildSyncRequestPayload(params: {
  businessId: string | null | undefined;
  deviceId: string;
  cursor: string;
  events: any[];
}): { business_id: string; device_id: string; cursor: string; events: any[] } {
  const businessId = params.businessId?.trim();
  if (!businessId) {
    throw new Error('Cannot sync: business not loaded. Please login online.');
  }

  const deviceId = params.deviceId?.trim();
  if (!deviceId) {
    throw new Error('Cannot sync: device not initialized. Please restart app.');
  }

  let prevSeq = 0;
  const events = params.events.map((rawEvent, idx) => {
    const event = {
      event_id: rawEvent?.event_id,
      business_id: businessId,
      device_id: deviceId,
      seq: rawEvent?.seq,
      event_type: rawEvent?.event_type,
      payload_json: rawEvent?.payload_json,
      created_at: rawEvent?.created_at,
    };

    if (!event.event_id || typeof event.event_id !== 'string') {
      throw new Error(`Cannot sync: outbox event ${idx + 1} missing event_id.`);
    }
    if (!event.event_type || typeof event.event_type !== 'string') {
      throw new Error(`Cannot sync: outbox event ${idx + 1} missing event_type.`);
    }
    if (!event.payload_json || typeof event.payload_json !== 'string') {
      throw new Error(`Cannot sync: outbox event ${idx + 1} missing payload_json.`);
    }
    if (!event.created_at || typeof event.created_at !== 'string') {
      throw new Error(`Cannot sync: outbox event ${idx + 1} missing created_at.`);
    }
    if (!Number.isInteger(event.seq) || event.seq <= 0) {
      throw new Error(`Cannot sync: outbox event ${idx + 1} has invalid seq.`);
    }
    if (idx > 0 && event.seq <= prevSeq) {
      throw new Error('Cannot sync: local event sequence is out of order.');
    }
    prevSeq = event.seq;
    return event;
  });

  return {
    business_id: businessId,
    device_id: deviceId,
    cursor: params.cursor || '',
    events,
  };
}

// ============================================
// Token Management (SecureStore)
// ============================================

export async function getAccessToken(): Promise<string | null> {
  return SecureStore.getItemAsync('access_token');
}

export async function getRefreshToken(): Promise<string | null> {
  return SecureStore.getItemAsync('refresh_token');
}

export async function setTokens(access: string, refresh: string): Promise<void> {
  await SecureStore.setItemAsync('access_token', access);
  await SecureStore.setItemAsync('refresh_token', refresh);
}

export async function clearTokens(): Promise<void> {
  await SecureStore.deleteItemAsync('access_token');
  await SecureStore.deleteItemAsync('refresh_token');
}

function notifySessionInvalidated(reason: string): void {
  if (onSessionInvalidated) onSessionInvalidated(reason);
}

// ============================================
// Device ID
// ============================================

export function getDeviceId(): string {
  const row = getOne<{ device_id: string }>('SELECT device_id FROM sync_state WHERE id = 1');
  if (row) return row.device_id;
  const deviceId = generateUUID();
  run("INSERT OR REPLACE INTO sync_state (id, device_id, cursor, last_seq_sent) VALUES (1, ?, '', 0)", [deviceId]);
  return deviceId;
}

// ============================================
// Outbox
// ============================================

export function getNextSeq(): number {
  const stateRow = getOne<{ last_seq_sent: number }>('SELECT last_seq_sent FROM sync_state WHERE id = 1');
  const lastSent = stateRow?.last_seq_sent ?? 0;
  const maxRow = getOne<{ m: number | null }>('SELECT MAX(seq) as m FROM sync_outbox');
  const maxOutbox = maxRow?.m ?? 0;
  return Math.max(lastSent, maxOutbox) + 1;
}

export function createOutboxEvent(
  eventId: string, businessId: string, deviceId: string, seq: number,
  eventType: string, payloadJson: string, createdAt: string, correlationId?: string | null
): void {
  run(
    `INSERT INTO sync_outbox (event_id, business_id, device_id, seq, event_type, payload_json, created_at, status, retry_count, correlation_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)`,
    [eventId, businessId, deviceId, seq, eventType, payloadJson, createdAt, correlationId ?? null]
  );
  // Record in applied_events so pulling own events back (e.g. repair) won't double-apply
  insertAppliedEvent(eventId, 'push_optimistic');
}

export function computeBackoff(retryCount: number): number {
  const exponent = Math.max(0, retryCount);
  const raw = Math.min(MAX_RETRY_MS, BASE_RETRY_MS * Math.pow(RETRY_FACTOR, exponent));
  const jitter = (Math.random() * 2 - 1) * RETRY_JITTER;
  return Math.max(BASE_RETRY_MS, Math.floor(raw * (1 + jitter)));
}

function nowIso(): string {
  return new Date().toISOString();
}

function insertAppliedEvent(eventId: string, source?: 'push_optimistic' | 'pull_apply'): void {
  const appliedAt = new Date().toISOString();
  if (source) {
    try {
      run(
        'INSERT OR IGNORE INTO applied_events (event_id, applied_at, source) VALUES (?, ?, ?)',
        [eventId, appliedAt, source]
      );
      return;
    } catch {}
  }
  run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [eventId, appliedAt]);
}

function parseIsoMs(value: string | null | undefined): number {
  if (!value) return 0;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function getLowBandwidthMode(): boolean {
  const row = getOne<{ low_bandwidth_mode: number }>('SELECT COALESCE(low_bandwidth_mode, 0) as low_bandwidth_mode FROM sync_state WHERE id = 1');
  return Number(row?.low_bandwidth_mode || 0) === 1;
}

function getPullIntervalMs(): number {
  return getLowBandwidthMode() ? LOW_BANDWIDTH_PULL_INTERVAL_MS : NORMAL_PULL_INTERVAL_MS;
}

function isPullDue(): boolean {
  const row = getOne<{ last_successful_sync_at: string | null; last_sync_at: string | null }>(
    'SELECT last_successful_sync_at, last_sync_at FROM sync_state WHERE id = 1'
  );
  const lastSuccess = row?.last_successful_sync_at || row?.last_sync_at || null;
  const lastSuccessMs = parseIsoMs(lastSuccess);
  if (!lastSuccessMs) return true;
  return Date.now() - lastSuccessMs >= getPullIntervalMs();
}

function getReadyOutboxCount(): number {
  const row = getOne<{ c: number }>(
    `SELECT COUNT(*) as c
     FROM sync_outbox
     WHERE status IN ('pending', 'failed')
       AND (next_retry_at IS NULL OR datetime(next_retry_at) <= datetime('now'))`
  );
  return Number(row?.c || 0);
}

function summarizeEvent(eventType: string, payload: any): string {
  const entityId = payload?.product_id || payload?.customer_id || payload?.sale_id || payload?.set_id || null;
  return entityId ? `${eventType} ${entityId}` : eventType;
}

function appendActivityLog(source: 'push' | 'pull', eventId: string | null, eventType: string | null, payload: any, summary: string): void {
  const entityType = eventType?.includes('CUSTOMER')
    ? 'customer'
    : eventType?.includes('PRODUCT') || eventType?.includes('INVENTORY')
      ? 'product'
      : eventType?.includes('SALE')
        ? 'sale'
        : eventType?.includes('SET')
          ? 'set'
          : null;
  const entityId = payload?.product_id || payload?.customer_id || payload?.sale_id || payload?.set_id || null;
  run(
    `INSERT INTO sync_activity_log (id, source, event_id, entity_type, entity_id, summary_text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [generateUUID(), source, eventId, entityType, entityId, summary, nowIso()]
  );
}

function classifyRejection(code: string | undefined): { retryable: boolean; errorCode: string } {
  const normalized = (code || '').toUpperCase();
  if (
    normalized === 'FORBIDDEN' ||
    normalized === 'INVALID_EVENT' ||
    normalized === 'SCOPE_MISMATCH' ||
    normalized === 'INSUFFICIENT_STOCK'
  ) {
    return { retryable: false, errorCode: normalized || 'VALIDATION' };
  }
  return { retryable: true, errorCode: normalized || 'REJECTED' };
}

function markReadyEventsAsSending(events: any[]): void {
  if (events.length === 0) return;
  const attemptedAt = nowIso();
  for (const event of events) {
    run(
      `UPDATE sync_outbox
       SET status = 'sending',
           last_attempt_at = ?,
           last_error = NULL,
           last_error_code = NULL,
           last_error_message = NULL
       WHERE event_id = ?`,
      [attemptedAt, event.event_id]
    );
  }
}

function resetStuckSendingEvents(): number {
  const cutoff = new Date(Date.now() - STUCK_SENDING_MS).toISOString();
  const stuck = query<{ event_id: string; retry_count: number }>(
    `SELECT event_id, retry_count
     FROM sync_outbox
     WHERE status = 'sending'
       AND last_attempt_at IS NOT NULL
       AND datetime(last_attempt_at) <= datetime(?)`,
    [cutoff]
  );
  for (const row of stuck) {
    const retryCount = Number(row.retry_count || 0) + 1;
    const retryAt = new Date(Date.now() + computeBackoff(retryCount)).toISOString();
    run(
      `UPDATE sync_outbox
       SET status = 'failed',
           retry_count = ?,
           next_retry_at = ?,
           last_error = 'Timed out while sending. Marked for retry.',
           last_error_code = 'TIMEOUT',
           last_error_message = 'Timed out while sending. Marked for retry.'
       WHERE event_id = ?`,
      [retryCount, retryAt, row.event_id]
    );
  }
  return stuck.length;
}

function readReadyOutboxEvents(limit: number): any[] {
  return query<any>(
    `SELECT event_id, business_id, device_id, seq, event_type, payload_json, created_at, retry_count, correlation_id
     FROM sync_outbox
     WHERE status IN ('pending', 'failed')
       AND (next_retry_at IS NULL OR datetime(next_retry_at) <= datetime('now'))
     ORDER BY seq
     LIMIT ${limit}`
  );
}

function setFailedStateForSending(message: string, code: string = 'SYNC_ERROR'): void {
  const sending = query<{ event_id: string; retry_count: number }>(
    `SELECT event_id, retry_count
     FROM sync_outbox
     WHERE status = 'sending'`
  );
  const attemptedAt = nowIso();
  for (const event of sending) {
    const retryCount = Number(event.retry_count || 0) + 1;
    const retryAt = new Date(Date.now() + computeBackoff(retryCount)).toISOString();
    run(
      `UPDATE sync_outbox
       SET status = 'failed',
           retry_count = ?,
           next_retry_at = ?,
           last_error = ?,
           last_error_code = ?,
           last_error_message = ?,
           last_attempt_at = ?
       WHERE event_id = ?`,
      [retryCount, retryAt, message, code, message, attemptedAt, event.event_id]
    );
  }
}

function handlePushResults(events: any[], results: SyncEventResult[]): number {
  const eventById = new Map(events.map((event) => [event.event_id, event]));
  const handled = new Set<string>();
  const acknowledgedAt = nowIso();
  let ackLastSeq = 0;

  for (const result of results) {
    const eventId = String(result?.eventId || '');
    if (!eventId) continue;
    const event = eventById.get(eventId);
    if (!event) continue;
    handled.add(eventId);

    if (result.status === 'applied' || result.status === 'duplicate') {
      run(
        `UPDATE sync_outbox
         SET status = 'sent',
             server_ack_at = ?,
             next_retry_at = NULL,
             last_error = NULL,
             last_error_code = NULL,
             last_error_message = NULL
         WHERE event_id = ?`,
        [acknowledgedAt, eventId]
      );
      ackLastSeq = Math.max(ackLastSeq, Number(event.seq || 0));
      let parsedPayload: any = null;
      try { parsedPayload = JSON.parse(event.payload_json || '{}'); } catch {}
      appendActivityLog(
        'push',
        eventId,
        event.event_type,
        parsedPayload,
        result.status === 'duplicate'
          ? `Duplicate acknowledged: ${summarizeEvent(event.event_type, parsedPayload)}`
          : `Pushed: ${summarizeEvent(event.event_type, parsedPayload)}`
      );
      continue;
    }

    if (result.status === 'conflict') {
      const message = result.message || 'Conflicting edits found. Choose which version to keep.';
      run(
        `UPDATE sync_outbox
         SET status = 'blocked',
             next_retry_at = NULL,
             last_error = ?,
             last_error_code = COALESCE(?, 'CONFLICT'),
             last_error_message = ?
         WHERE event_id = ?`,
        [message, result.errorCode || 'CONFLICT', message, eventId]
      );
      let localPayload = '{}';
      try { localPayload = JSON.stringify(JSON.parse(event.payload_json || '{}')); } catch { localPayload = JSON.stringify({ raw: event.payload_json || '' }); }
      run(
        `INSERT INTO conflict_cases
          (id, event_id, entity_type, entity_id, local_payload_json, server_payload_json, created_at, resolved_at, resolution_choice)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
        [
          generateUUID(),
          eventId,
          result.conflict?.entityType || 'unknown',
          result.conflict?.entityId || '',
          localPayload,
          JSON.stringify(result.conflict?.serverSnapshot || {}),
          acknowledgedAt,
        ]
      );
      continue;
    }

    const rejected = classifyRejection(result.errorCode);
    const retryCount = Number(event.retry_count || 0) + 1;
    const retryAt = rejected.retryable ? new Date(Date.now() + computeBackoff(retryCount)).toISOString() : null;
    const message = result.message || 'Event rejected by server.';

    if (!rejected.retryable && event.event_type === 'INVENTORY_MOVEMENT_CREATED') {
      try {
        reverseRejectedInventoryMovement(event, message);
      } catch (err) {
        console.error('[AutoStock Mobile] Failed to reverse rejected inventory movement', event.event_id, err);
      }
    }

    run(
      `UPDATE sync_outbox
       SET status = 'failed',
           retry_count = ?,
           next_retry_at = ?,
           last_error = ?,
           last_error_code = ?,
           last_error_message = ?
       WHERE event_id = ?`,
      [retryCount, retryAt, message, rejected.errorCode, message, eventId]
    );
  }

  for (const event of events) {
    if (handled.has(event.event_id)) continue;
    const retryCount = Number(event.retry_count || 0) + 1;
    const retryAt = new Date(Date.now() + computeBackoff(retryCount)).toISOString();
    run(
      `UPDATE sync_outbox
       SET status = 'failed',
           retry_count = ?,
           next_retry_at = ?,
           last_error = 'No server result returned for event.',
           last_error_code = 'MISSING_RESULT',
           last_error_message = 'No server result returned for event.'
       WHERE event_id = ?`,
      [retryCount, retryAt, event.event_id]
    );
  }

  run("DELETE FROM sync_outbox WHERE status = 'sent'");
  return ackLastSeq;
}

// Reverses the local optimistic quantity change for an INVENTORY_MOVEMENT_CREATED event
// that the server terminally rejected (e.g. insufficient stock for a business with
// oversell disabled). We reverse the specific delta that was applied rather than trying
// to "resync" a snapshot — variant quantity is always locally-derived from movement
// deltas (see applyProductVariantUpdated), so an inverse-delta correction is safe
// regardless of what else has happened to the variant in the meantime.
function reverseRejectedInventoryMovement(event: any, serverMessage: string): void {
  const alreadyReversed = getOne<{ event_id: string }>(
    'SELECT event_id FROM sync_outbox_reversals WHERE event_id = ?',
    [event.event_id]
  );
  if (alreadyReversed) return;

  let payload: any;
  try {
    payload = JSON.parse(event.payload_json || '{}');
  } catch {
    return;
  }

  const productId = String(payload?.product_id || '').trim();
  const variantId = payload?.variant_id ? String(payload.variant_id).trim() : null;
  const movementId = String(payload?.movement_id || '').trim();
  const qtyDelta = Number(payload?.qty_delta);
  const businessId = String(payload?.business_id || event.business_id || '').trim();
  const performedByUserId = String(payload?.performed_by_user_id || '').trim();
  if (!productId || !variantId || !movementId || !Number.isFinite(qtyDelta) || !businessId || !performedByUserId) return;

  const variantRow = getOne<{ quantity: number }>(
    'SELECT quantity FROM product_variants WHERE variant_id = ?',
    [variantId]
  );
  const previousQuantity = variantRow?.quantity ?? 0;
  const inverseDelta = -qtyDelta;
  const newQuantity = previousQuantity + inverseDelta;
  const now = nowIso();
  const newMovementId = generateUUID();
  const note = `Reversal of rejected movement ${movementId}: ${serverMessage}`;

  run('UPDATE product_variants SET quantity = ?, updated_at = ? WHERE variant_id = ?', [newQuantity, now, variantId]);
  run(
    `UPDATE products
     SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
         updated_at = ?
     WHERE id = ?`,
    [productId, now, productId]
  );
  run(
    `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'System (sync correction)', ?, ?, ?)`,
    [
      generateUUID(), productId, inverseDelta >= 0 ? 'added' : 'removed', Math.abs(inverseDelta),
      previousQuantity, newQuantity, performedByUserId, note, variantId, now,
    ]
  );

  const deviceId = getDeviceId();
  createOutboxEvent(
    newMovementId,
    businessId,
    deviceId,
    getNextSeq(),
    'INVENTORY_MOVEMENT_CREATED',
    JSON.stringify({
      business_id: businessId,
      movement_id: newMovementId,
      product_id: productId,
      variant_id: variantId,
      variant_label: payload?.variant_label ?? null,
      qty_delta: inverseDelta,
      unit_cost: null,
      reason: 'adjustment',
      note,
      performed_by_user_id: performedByUserId,
      created_at: now,
      client_last_seen_updated_at: null,
    }),
    now
  );

  const correctionId = generateUUID();
  createOutboxEvent(
    correctionId,
    businessId,
    deviceId,
    getNextSeq(),
    'CORRECTION_RECORDED',
    JSON.stringify({
      correction_id: correctionId,
      business_id: businessId,
      entity_type: 'product',
      entity_id: productId,
      correction_type: 'rejected_movement_reversal',
      note,
      data_json: { originalMovementId: movementId, qtyDelta: inverseDelta, serverMessage },
      created_by_user_id: performedByUserId,
      created_by_name: null,
      created_at: now,
    }),
    now
  );

  run('INSERT OR REPLACE INTO sync_outbox_reversals (event_id, reversed_at) VALUES (?, ?)', [event.event_id, now]);

  appendActivityLog(
    'push',
    event.event_id,
    event.event_type,
    payload,
    `Stock change reversed (server rejected): ${serverMessage}`
  );
}

function isSnapshotSyncEnabled(): boolean {
  const env = (globalThis as any)?.process?.env || {};
  const raw = env.EXPO_PUBLIC_SYNC_SNAPSHOT_MODE || env.SYNC_SNAPSHOT_MODE || '';
  return parseSnapshotMode(raw);
}

function getEnabledSnapshotDomains(): string[] {
  const env = (globalThis as any)?.process?.env || {};
  const rawDomains = env.EXPO_PUBLIC_SNAPSHOT_DOMAINS || env.SNAPSHOT_DOMAINS || '';
  const rawPhase = env.EXPO_PUBLIC_SNAPSHOT_ROLLOUT_PHASE || env.SNAPSHOT_ROLLOUT_PHASE || '';
  const resolved = resolveSnapshotDomains({
    rawDomains,
    rawPhase,
  });
  if (!resolved || resolved.length === 0) return [...SNAPSHOT_DOMAIN_ORDER];
  return resolved;
}

function getSnapshotRolloutPhase(): 1 | 2 | 3 | 4 {
  const env = (globalThis as any)?.process?.env || {};
  const raw = String(env.EXPO_PUBLIC_SNAPSHOT_ROLLOUT_PHASE || env.SNAPSHOT_ROLLOUT_PHASE || '1').trim();
  const parsed = Number.parseInt(raw || '1', 10);
  if (!Number.isFinite(parsed) || parsed <= 1) return 1;
  if (parsed >= 4) return 4;
  if (parsed >= 3) return 3;
  return 2;
}

function getBusinessIdFromCache(): string {
  const authRow = getOne<{ business_id: string }>('SELECT business_id FROM cached_auth WHERE id = 1');
  const businessId = String(authRow?.business_id || '').trim();
  if (!businessId) {
    throw new Error('Cannot sync: business not loaded. Please login online.');
  }
  return businessId;
}

function applySnapshotTombstones(domain: string, tombstones: any[]): void {
  if (!Array.isArray(tombstones) || tombstones.length === 0) return;

  const deleteByEntity = (entityType: string, entityId: string) => {
    if (!entityType || !entityId) return;
    if (entityType === 'product') {
      run('DELETE FROM products WHERE id = ?', [entityId]);
      run('DELETE FROM product_variants WHERE product_id = ?', [entityId]);
      run('DELETE FROM set_items WHERE product_id = ?', [entityId]);
      return;
    }
    if (entityType === 'variant') {
      run('DELETE FROM product_variants WHERE variant_id = ?', [entityId]);
      return;
    }
    if (entityType === 'set') {
      run('DELETE FROM set_items WHERE set_id = ?', [entityId]);
      run('DELETE FROM sets WHERE id = ?', [entityId]);
      return;
    }
    if (entityType === 'engine_type') {
      run('DELETE FROM engine_types WHERE id = ?', [entityId]);
      return;
    }
    if (entityType === 'customer') {
      run('DELETE FROM customers WHERE id = ?', [entityId]);
      return;
    }
    if (entityType === 'sale') {
      run('DELETE FROM sale_return_items WHERE return_id IN (SELECT id FROM sale_returns WHERE sale_id = ?)', [entityId]);
      run('DELETE FROM sale_returns WHERE sale_id = ?', [entityId]);
      run('DELETE FROM sale_items WHERE sale_id = ?', [entityId]);
      run('DELETE FROM invoices WHERE sale_id = ?', [entityId]);
      run('DELETE FROM sales WHERE id = ?', [entityId]);
      return;
    }
    if (entityType === 'payment') {
      run('DELETE FROM payments WHERE id = ?', [entityId]);
      return;
    }
    if (entityType === 'user') {
      run('DELETE FROM users WHERE id = ?', [entityId]);
      return;
    }
  };

  for (const tombstone of tombstones) {
    const entityType = String(tombstone?.entity_type || '');
    const entityId = String(tombstone?.entity_id || '');
    if (!entityType || !entityId) continue;
    deleteByEntity(entityType, entityId);
    run(
      `INSERT OR REPLACE INTO tombstones_local (entity_type, entity_id, deleted_at)
       VALUES (?, ?, ?)`,
      [entityType, entityId, tombstone?.deleted_at || nowIso()],
    );
  }
}

function upsertById(table: string, conflictTarget: string, columns: string[], rows: any[]): void {
  if (!Array.isArray(rows) || rows.length === 0) return;
  const placeholders = columns.map(() => '?').join(', ');
  const updates = columns
    .filter((column) => column !== conflictTarget)
    .map((column) => `${column} = excluded.${column}`)
    .join(', ');
  const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders}) ON CONFLICT(${conflictTarget}) DO UPDATE SET ${updates}`;
  for (const row of rows) {
    const values = columns.map((column) => row?.[column] ?? null);
    run(sql, values);
  }
}

type SnapshotTableSpec = {
  dataKey: string;
  table: string;
  keyColumns: string[];
};

const SNAPSHOT_INTEGRITY_TABLES: Record<string, SnapshotTableSpec[]> = {
  catalog: [
    { dataKey: 'products', table: 'products', keyColumns: ['id'] },
    { dataKey: 'variants', table: 'product_variants', keyColumns: ['variant_id'] },
    { dataKey: 'engineTypes', table: 'engine_types', keyColumns: ['id'] },
    { dataKey: 'sets', table: 'sets', keyColumns: ['id'] },
    { dataKey: 'setItems', table: 'set_items', keyColumns: ['id'] },
    { dataKey: 'variantLabels', table: 'business_variant_labels', keyColumns: ['id'] },
  ],
  customers: [
    { dataKey: 'customers', table: 'customers', keyColumns: ['id'] },
    { dataKey: 'customerLedger', table: 'customer_ledger', keyColumns: ['id'] },
  ],
  sales: [
    { dataKey: 'sales', table: 'sales', keyColumns: ['id'] },
    { dataKey: 'saleItems', table: 'sale_items', keyColumns: ['id'] },
    { dataKey: 'saleReturns', table: 'sale_returns', keyColumns: ['id'] },
    { dataKey: 'saleReturnItems', table: 'sale_return_items', keyColumns: ['id'] },
    { dataKey: 'invoices', table: 'invoices', keyColumns: ['id'] },
  ],
  payments: [
    { dataKey: 'payments', table: 'payments', keyColumns: ['id'] },
  ],
  inventory: [
    { dataKey: 'stockOnHand', table: 'stock_on_hand', keyColumns: ['business_id', 'product_id', 'variant_id'] },
  ],
  settings: [
    { dataKey: 'businesses', table: 'businesses', keyColumns: ['id'] },
    { dataKey: 'paymentDetails', table: 'payment_details', keyColumns: ['id'] },
    { dataKey: 'users', table: 'users', keyColumns: ['id'] },
  ],
};

function assertSafeIdentifier(value: string): void {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) {
    throw new Error(`Unsafe SQL identifier: ${value}`);
  }
}

function normalizeIntegrityKeyPart(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

function buildIntegrityCompositeKey(row: Record<string, any>, keyColumns: string[]): string {
  return keyColumns.map((column) => normalizeIntegrityKeyPart(row?.[column])).join('|');
}

function selectRowsForIntegrity(
  table: string,
  keyColumns: string[],
  payloadRows: any[],
): Record<string, any>[] {
  if (!Array.isArray(payloadRows) || payloadRows.length === 0) return [];
  assertSafeIdentifier(table);
  for (const column of keyColumns) assertSafeIdentifier(column);

  const selectedColumns = Array.from(
    new Set(
      payloadRows.flatMap((row) =>
        row && typeof row === 'object'
          ? Object.keys(row as Record<string, any>)
          : []
      ),
    ),
  ).sort();
  if (selectedColumns.length === 0) {
    selectedColumns.push(...keyColumns);
  }
  for (const column of selectedColumns) assertSafeIdentifier(column);

  const expectedTypeByColumn = new Map<string, string>();
  for (const column of selectedColumns) {
    for (const row of payloadRows) {
      const next = row?.[column];
      if (next === null || next === undefined) continue;
      expectedTypeByColumn.set(column, typeof next);
      break;
    }
  }

  const keySet = new Set<string>();
  for (const row of payloadRows) {
    if (!row || typeof row !== 'object') continue;
    keySet.add(buildIntegrityCompositeKey(row as Record<string, any>, keyColumns));
  }
  if (keySet.size === 0) return [];

  const keys = Array.from(keySet);
  const keyExpr = keyColumns
    .map((column) => `COALESCE(CAST(${column} AS TEXT), '')`)
    .join(` || '|' || `);
  const placeholders = keys.map(() => '?').join(', ');
  const orderBy = keyColumns.join(', ');
  const sql = `SELECT ${selectedColumns.join(', ')} FROM ${table} WHERE (${keyExpr}) IN (${placeholders}) ORDER BY ${orderBy}`;
  const rows = query<Record<string, any>>(sql, keys);
  return rows.map((row) => {
    const normalized: Record<string, any> = {};
    for (const column of selectedColumns) {
      const raw = row[column];
      if (raw === undefined || raw === null) {
        normalized[column] = null;
        continue;
      }
      const expectedType = expectedTypeByColumn.get(column);
      if (expectedType === 'boolean') {
        normalized[column] = Number(raw) !== 0;
      } else if (expectedType === 'number') {
        normalized[column] = Number(raw);
      } else if (expectedType === 'string') {
        normalized[column] = String(raw);
      } else {
        normalized[column] = raw;
      }
    }
    return normalized;
  });
}

function selectTombstonesForIntegrity(domain: string, payloadTombstones: any[]): Record<string, any>[] {
  if (!Array.isArray(payloadTombstones) || payloadTombstones.length === 0) return [];
  const keySet = new Set<string>();
  for (const row of payloadTombstones) {
    const entityType = String(row?.entity_type || '');
    const entityId = String(row?.entity_id || '');
    if (!entityType || !entityId) continue;
    keySet.add(`${entityType}|${entityId}`);
  }
  if (keySet.size === 0) return [];
  const keys = Array.from(keySet);
  const placeholders = keys.map(() => '?').join(', ');
  const rows = query<{ entity_type: string; entity_id: string; deleted_at: string }>(
    `SELECT entity_type, entity_id, deleted_at
     FROM tombstones_local
     WHERE (COALESCE(entity_type, '') || '|' || COALESCE(entity_id, '')) IN (${placeholders})
     ORDER BY entity_type ASC, entity_id ASC, deleted_at ASC`,
    keys,
  );
  return rows.map((row) => ({
    domain,
    entity_type: String(row.entity_type || ''),
    entity_id: String(row.entity_id || ''),
    deleted_at: String(row.deleted_at || ''),
  }));
}

function normalizeSnapshotIntegrityData(domain: string, data: any): any {
  if (!data || typeof data !== 'object') return {};
  const normalized: Record<string, any> = {};
  const keys = Object.keys(data).sort();
  for (const key of keys) {
    const value = (data as Record<string, any>)[key];
    if (!Array.isArray(value)) {
      normalized[key] = value ?? null;
      continue;
    }
    if (key === 'tombstones') {
      normalized[key] = value
        .map((row: any) => ({
          domain: String(row?.domain || domain),
          entity_type: String(row?.entity_type || ''),
          entity_id: String(row?.entity_id || ''),
          deleted_at: String(row?.deleted_at || ''),
        }))
        .sort((a: any, b: any) => {
          const left = `${a.domain}|${a.entity_type}|${a.entity_id}|${a.deleted_at}`;
          const right = `${b.domain}|${b.entity_type}|${b.entity_id}|${b.deleted_at}`;
          return left.localeCompare(right);
        });
      continue;
    }
    normalized[key] = value
      .map((row: any) => (row && typeof row === 'object' ? row : {}))
      .sort((a: any, b: any) => checksumObject(a).localeCompare(checksumObject(b)));
  }
  return normalized;
}

function buildLocalSnapshotIntegrityData(domain: string, data: any): any {
  const next: Record<string, any> = {};
  const specs = SNAPSHOT_INTEGRITY_TABLES[domain] || [];
  for (const spec of specs) {
    const payloadRows = Array.isArray(data?.[spec.dataKey]) ? data[spec.dataKey] : [];
    const rows = selectRowsForIntegrity(spec.table, spec.keyColumns, payloadRows);
    if (spec.dataKey === 'stockOnHand') {
      next[spec.dataKey] = rows.map((row) => ({
        ...row,
        variant_id: row.variant_id === '' ? null : row.variant_id,
      }));
    } else {
      next[spec.dataKey] = rows;
    }
  }
  next.tombstones = selectTombstonesForIntegrity(domain, Array.isArray(data?.tombstones) ? data.tombstones : []);
  return normalizeSnapshotIntegrityData(domain, next);
}

function countSnapshotRows(value: any): number {
  if (!value || typeof value !== 'object') return 0;
  return Object.values(value as Record<string, unknown>).reduce<number>((sum, entry) => {
    if (Array.isArray(entry)) return sum + entry.length;
    return sum;
  }, 0);
}

function applyDomainSnapshotLocal(domain: string, snapshot: any): {
  domain: string;
  version: string;
  generatedAt?: string;
  expectedChecksum: string;
  computedChecksum: string;
  expectedRowCount: number;
  actualRowCount: number;
  applyDurationMs: number;
  status: 'ok' | 'failed';
  error?: string;
} {
  const data = snapshot?.data || {};
  const meta = snapshot?.meta || {};
  const startedAt = Date.now();
  run('BEGIN TRANSACTION');
  try {
    applySnapshotTombstones(domain, data.tombstones || []);

    if (domain === 'catalog') {
      upsertById('products', 'id', ['id', 'business_id', 'engine_type_id', 'name', 'type', 'price', 'cost_price', 'quantity', 'is_active', 'updated_at'], data.products || []);
      upsertById('product_variants', 'variant_id', ['variant_id', 'business_id', 'product_id', 'label', 'numeric_value', 'price_override', 'quantity', 'is_active', 'updated_at'], data.variants || []);
      upsertById('engine_types', 'id', ['id', 'business_id', 'name', 'is_active', 'updated_at'], data.engineTypes || []);
      upsertById('sets', 'id', ['id', 'business_id', 'engine_type_id', 'name', 'price', 'is_active', 'updated_at'], data.sets || []);

      const setIds = new Set((data.sets || []).map((row: any) => String(row?.id || '')).filter(Boolean));
      for (const setId of setIds) {
        run('DELETE FROM set_items WHERE set_id = ?', [setId]);
      }
      for (const row of (data.setItems || [])) {
        run(
          `INSERT OR REPLACE INTO set_items (id, set_id, product_id, qty_required, created_at)
           VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
          [row?.id || `${row?.set_id || ''}:${row?.product_id || ''}`, row?.set_id || null, row?.product_id || null, Number(row?.qty_required || 1)],
        );
      }

      const businessId = getBusinessIdFromCache();
      for (const row of (data.variantLabels || [])) {
        run(
          `INSERT INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))
           ON CONFLICT(business_id, label) DO UPDATE SET
             id = excluded.id,
             numeric_value = excluded.numeric_value,
             is_active = excluded.is_active,
             updated_at = excluded.updated_at`,
          [
            row?.id || generateUUID(),
            row?.business_id || businessId,
            row?.label || null,
            row?.numeric_value ?? null,
            row?.is_active ? 1 : 0,
            row?.created_at || null,
            row?.updated_at || nowIso(),
          ],
        );
      }
    } else if (domain === 'customers') {
      upsertById('customers', 'id', ['id', 'business_id', 'name', 'phone', 'business_name', 'address', 'is_active', 'is_blocked', 'credit_limit', 'credit_balance', 'updated_at'], data.customers || []);
    } else if (domain === 'sales') {
      const saleIds = new Set((data.sales || []).map((row: any) => String(row?.id || '')).filter(Boolean));
      for (const saleId of saleIds) {
        run('DELETE FROM sale_return_items WHERE return_id IN (SELECT id FROM sale_returns WHERE sale_id = ?)', [saleId]);
        run('DELETE FROM sale_returns WHERE sale_id = ?', [saleId]);
        run('DELETE FROM sale_items WHERE sale_id = ?', [saleId]);
        run('DELETE FROM invoices WHERE sale_id = ?', [saleId]);
      }

      upsertById(
        'sales',
        'id',
        ['id', 'business_id', 'customer_id', 'customer_name', 'subtotal', 'total', 'status', 'payment_method', 'created_by', 'created_by_name', 'created_by_role', 'created_at'],
        (data.sales || []).map((row: any) => ({
          ...row,
          payment_method: row?.payment_method || 'Cash',
        })),
      );

      for (const row of (data.saleItems || [])) {
        run(
          `INSERT OR REPLACE INTO sale_items (id, sale_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            row?.id || generateUUID(),
            row?.sale_id || null,
            row?.product_id || null,
            row?.set_id || null,
            row?.variant_id || null,
            Number(row?.quantity || 0),
            Number(row?.unit_price || 0),
            Number(row?.subtotal || 0),
            Number(row?.cost_total || 0),
            Number(row?.profit_total || (Number(row?.subtotal || 0) - Number(row?.cost_total || 0))),
            row?.item_name || 'Item',
            row?.created_at || nowIso(),
          ],
        );
      }
      upsertById('sale_returns', 'id', ['id', 'business_id', 'sale_id', 'customer_id', 'return_type', 'total_refund', 'note', 'created_by', 'created_by_name', 'created_at'], data.saleReturns || []);
      for (const row of (data.saleReturnItems || [])) {
        run(
          `INSERT OR REPLACE INTO sale_return_items (id, return_id, sale_item_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, item_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            row?.id || generateUUID(),
            row?.return_id || null,
            row?.sale_item_id || null,
            row?.product_id || null,
            row?.set_id || null,
            row?.variant_id || null,
            Number(row?.quantity || 0),
            Number(row?.unit_price || 0),
            Number(row?.subtotal || 0),
            Number(row?.cost_total || 0),
            row?.item_name || 'Returned item',
            row?.created_at || nowIso(),
          ],
        );
      }
      upsertById('invoices', 'id', ['id', 'business_id', 'sale_id', 'invoice_number', 'created_at'], data.invoices || []);
    } else if (domain === 'payments') {
      upsertById('payments', 'id', ['id', 'business_id', 'customer_id', 'amount', 'payment_method', 'note', 'recorded_by', 'created_at'], data.payments || []);
    } else if (domain === 'settings') {
      upsertById('businesses', 'id', ['id', 'name', 'address_street', 'address_city', 'address_state', 'phone', 'email', 'allow_oversell', 'updated_at'], data.businesses || []);
      for (const row of (data.paymentDetails || [])) {
        run(
          `INSERT INTO payment_details (id, business_id, bank_name, account_name, account_number, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))
           ON CONFLICT(business_id) DO UPDATE SET
             id = excluded.id,
             bank_name = excluded.bank_name,
             account_name = excluded.account_name,
             account_number = excluded.account_number,
             notes = excluded.notes,
             updated_at = excluded.updated_at`,
          [
            row?.id || generateUUID(),
            row?.business_id || getBusinessIdFromCache(),
            row?.bank_name || null,
            row?.account_name || null,
            row?.account_number || null,
            row?.notes || null,
            row?.created_at || null,
            row?.updated_at || nowIso(),
          ],
        );
      }
      for (const row of (data.users || [])) {
        run(
          `INSERT INTO users (id, business_id, full_name, email, phone, password_hash, role, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, NULL, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))
           ON CONFLICT(id) DO UPDATE SET
             business_id = excluded.business_id,
             full_name = excluded.full_name,
             email = excluded.email,
             phone = excluded.phone,
             role = excluded.role,
             is_active = excluded.is_active,
             updated_at = excluded.updated_at`,
          [
            row?.id || null,
            row?.business_id || getBusinessIdFromCache(),
            row?.full_name || 'Synced User',
            row?.email || null,
            row?.phone || null,
            row?.role || 'employee',
            row?.is_active ? 1 : 0,
            row?.created_at || null,
            row?.updated_at || null,
          ],
        );
      }
    } else if (domain === 'inventory') {
      const businessId = getBusinessIdFromCache();
      run('DELETE FROM stock_on_hand WHERE business_id = ?', [businessId]);
      run('UPDATE product_variants SET quantity = 0, updated_at = CURRENT_TIMESTAMP WHERE business_id = ?', [businessId]);
      run('UPDATE products SET quantity = 0, updated_at = CURRENT_TIMESTAMP WHERE business_id = ?', [businessId]);
      const totals = new Map<string, number>();
      for (const row of (data.stockOnHand || [])) {
        const productId = String(row?.product_id || '');
        if (!productId) continue;
        const qty = Number(row?.qty_on_hand || 0);
        const variantId = row?.variant_id == null ? '' : String(row?.variant_id || '');
        run(
          `INSERT OR REPLACE INTO stock_on_hand (business_id, product_id, variant_id, qty_on_hand, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
          [businessId, productId, variantId, qty, row?.updated_at || nowIso()],
        );
        totals.set(productId, (totals.get(productId) || 0) + qty);
        if (row?.variant_id) {
          run(
            'UPDATE product_variants SET quantity = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE variant_id = ?',
            [qty, row?.updated_at || nowIso(), row.variant_id],
          );
        }
      }
      for (const [productId, qty] of totals.entries()) {
        run(
          'UPDATE products SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [qty, productId],
        );
      }
    }

    const normalizedExpectedData = normalizeSnapshotIntegrityData(domain, data);
    const normalizedLocalData = buildLocalSnapshotIntegrityData(domain, data);
    const expectedChecksum = String(meta?.checksum || '');
    const computedChecksum = checksumObject(normalizedLocalData);
    const expectedRowCount = Number.isFinite(Number(meta?.rowCount))
      ? Number(meta?.rowCount)
      : countSnapshotRows(normalizedExpectedData);
    const actualRowCount = countSnapshotRows(normalizedLocalData);

    if (!expectedChecksum || computedChecksum !== expectedChecksum) {
      const error: any = new Error(`Integrity failure: domain ${domain}`);
      error.code = 'SNAPSHOT_INTEGRITY_CHECKSUM_MISMATCH';
      error.integrity = {
        domain,
        version: String(meta?.version || '0'),
        generatedAt: meta?.generatedAt || nowIso(),
        expectedChecksum: expectedChecksum || '(missing)',
        computedChecksum,
        expectedRowCount,
        actualRowCount,
        applyDurationMs: Date.now() - startedAt,
        status: 'failed',
        error: 'checksum mismatch',
      };
      throw error;
    }

    if (actualRowCount !== expectedRowCount) {
      const error: any = new Error(`Integrity failure: domain ${domain}`);
      error.code = 'SNAPSHOT_INTEGRITY_ROWCOUNT_MISMATCH';
      error.integrity = {
        domain,
        version: String(meta?.version || '0'),
        generatedAt: meta?.generatedAt || nowIso(),
        expectedChecksum,
        computedChecksum,
        expectedRowCount,
        actualRowCount,
        applyDurationMs: Date.now() - startedAt,
        status: 'failed',
        error: 'row count mismatch',
      };
      throw error;
    }

    run(
      `INSERT INTO domain_versions (domain, version, generated_at, checksum)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(domain) DO UPDATE SET
         version = excluded.version,
         generated_at = excluded.generated_at,
         checksum = excluded.checksum`,
      [domain, meta?.version || '0', meta?.generatedAt || nowIso(), meta?.checksum || checksumObject(data)],
    );
    run(
      `INSERT OR REPLACE INTO snapshot_cache (domain, version, generated_at, checksum, payload_json)
       VALUES (?, ?, ?, ?, ?)`,
      [domain, meta?.version || '0', meta?.generatedAt || nowIso(), meta?.checksum || checksumObject(data), JSON.stringify(snapshot || {})],
    );

    run('COMMIT');
    return {
      domain,
      version: String(meta?.version || '0'),
      generatedAt: meta?.generatedAt || nowIso(),
      expectedChecksum,
      computedChecksum,
      expectedRowCount,
      actualRowCount,
      applyDurationMs: Date.now() - startedAt,
      status: 'ok',
    };
  } catch (error) {
    try { run('ROLLBACK'); } catch {}
    const message = String((error as any)?.message || error || `Failed to apply ${domain} snapshot`);
    if ((error as any)?.integrity) {
      throw error;
    }
    const wrapped: any = new Error(message);
    wrapped.code = 'SNAPSHOT_APPLY_FAILED';
    wrapped.integrity = {
      domain,
      version: String(meta?.version || '0'),
      generatedAt: meta?.generatedAt || nowIso(),
      expectedChecksum: String(meta?.checksum || ''),
      computedChecksum: '',
      expectedRowCount: Number.isFinite(Number(meta?.rowCount)) ? Number(meta?.rowCount) : 0,
      actualRowCount: 0,
      applyDurationMs: Date.now() - startedAt,
      status: 'failed',
      error: message,
    };
    throw wrapped;
  }
}

function rebuildDashboardStatsFromReadModels(): void {
  const businessId = getBusinessIdFromCache();
  const today = new Date().toISOString().slice(0, 10);

  // Sale-level query (no sale_items join) to avoid fan-out on salesCount/revenue.
  // Void detection: check BOTH sale_returns AND sales.status = 'VOID'.
  const saleLevelToday = getOne<{ sales_count: number; revenue: number }>(
    `WITH refund_totals AS (
       SELECT sale_id, COALESCE(SUM(total_refund), 0) AS refunded_total
       FROM sale_returns WHERE business_id = ? AND return_type = 'refund' GROUP BY sale_id
     ),
     void_sales AS (
       SELECT DISTINCT sale_id FROM sale_returns WHERE business_id = ? AND return_type = 'void'
       UNION
       SELECT id FROM sales WHERE business_id = ? AND UPPER(COALESCE(status, '')) = 'VOID'
     )
     SELECT
       COALESCE(SUM(CASE WHEN vs.sale_id IS NULL THEN 1 ELSE 0 END), 0) AS sales_count,
       COALESCE(SUM(CASE
         WHEN vs.sale_id IS NOT NULL THEN 0
         WHEN (COALESCE(s.total, 0) - COALESCE(rt.refunded_total, 0)) > 0
           THEN (COALESCE(s.total, 0) - COALESCE(rt.refunded_total, 0))
         ELSE 0 END), 0) AS revenue
     FROM sales s
     LEFT JOIN refund_totals rt ON rt.sale_id = s.id
     LEFT JOIN void_sales vs ON vs.sale_id = s.id
     WHERE s.business_id = ? AND date(s.created_at) = ?`,
    [businessId, businessId, businessId, businessId, today],
  );
  // Item-level query for profit (JOIN fan-out is correct here since profit is per-item)
  const profitToday = getOne<{ profit: number }>(
    `WITH void_sales AS (
       SELECT DISTINCT sale_id FROM sale_returns WHERE business_id = ? AND return_type = 'void'
       UNION
       SELECT id FROM sales WHERE business_id = ? AND UPPER(COALESCE(status, '')) = 'VOID'
     ),
     return_item_totals AS (
       SELECT sri.sale_item_id,
              COALESCE(SUM(sri.subtotal), 0) AS returned_subtotal,
              COALESCE(SUM(sri.cost_total), 0) AS returned_cost_total
       FROM sale_return_items sri
       JOIN sale_returns sr ON sr.id = sri.return_id
       WHERE sr.business_id = ? AND sr.return_type = 'refund'
       GROUP BY sri.sale_item_id
     )
     SELECT COALESCE(SUM(CASE
       WHEN vs.sale_id IS NOT NULL THEN 0
       ELSE
         (CASE WHEN (COALESCE(si.subtotal, 0) - COALESCE(ri.returned_subtotal, 0)) > 0
           THEN (COALESCE(si.subtotal, 0) - COALESCE(ri.returned_subtotal, 0)) ELSE 0 END)
         -
         (CASE WHEN (COALESCE(si.cost_total, 0) - COALESCE(ri.returned_cost_total, 0)) > 0
           THEN (COALESCE(si.cost_total, 0) - COALESCE(ri.returned_cost_total, 0)) ELSE 0 END)
     END), 0) AS profit
     FROM sales s
     LEFT JOIN void_sales vs ON vs.sale_id = s.id
     LEFT JOIN sale_items si ON si.sale_id = s.id
     LEFT JOIN return_item_totals ri ON ri.sale_item_id = si.id
     WHERE s.business_id = ? AND date(s.created_at) = ?`,
    [businessId, businessId, businessId, businessId, today],
  );
  const salesToday = {
    sales_count: saleLevelToday?.sales_count || 0,
    revenue: saleLevelToday?.revenue || 0,
    profit: profitToday?.profit || 0,
  };

  const nowDate = new Date();
  const rangeEnd = nowDate.toISOString();
  const weekStartDate = new Date(nowDate);
  weekStartDate.setDate(weekStartDate.getDate() - weekStartDate.getDay());
  weekStartDate.setHours(0, 0, 0, 0);
  const monthStartDate = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1);
  monthStartDate.setHours(0, 0, 0, 0);

  const readRangeMetrics = (startIso: string, endIso: string): { salesCount: number; revenue: number; profit: number } => {
    // Sale-level: salesCount + revenue (no sale_items join)
    const saleLevel = getOne<{ c: number; revenue: number }>(
      `WITH refund_totals AS (
         SELECT sale_id, COALESCE(SUM(total_refund), 0) AS refunded_total
         FROM sale_returns WHERE business_id = ? AND return_type = 'refund' GROUP BY sale_id
       ),
       void_sales AS (
         SELECT DISTINCT sale_id FROM sale_returns WHERE business_id = ? AND return_type = 'void'
         UNION
         SELECT id FROM sales WHERE business_id = ? AND UPPER(COALESCE(status, '')) = 'VOID'
       )
       SELECT
         COALESCE(SUM(CASE WHEN vs.sale_id IS NULL THEN 1 ELSE 0 END), 0) AS c,
         COALESCE(SUM(CASE
           WHEN vs.sale_id IS NOT NULL THEN 0
           WHEN (COALESCE(s.total, 0) - COALESCE(rt.refunded_total, 0)) > 0
             THEN (COALESCE(s.total, 0) - COALESCE(rt.refunded_total, 0))
           ELSE 0 END), 0) AS revenue
       FROM sales s
       LEFT JOIN refund_totals rt ON rt.sale_id = s.id
       LEFT JOIN void_sales vs ON vs.sale_id = s.id
       WHERE s.business_id = ?
         AND datetime(s.created_at) >= datetime(?)
         AND datetime(s.created_at) <= datetime(?)`,
      [businessId, businessId, businessId, businessId, startIso, endIso],
    );
    // Item-level: profit
    const profitRow = getOne<{ profit: number }>(
      `WITH void_sales AS (
         SELECT DISTINCT sale_id FROM sale_returns WHERE business_id = ? AND return_type = 'void'
         UNION
         SELECT id FROM sales WHERE business_id = ? AND UPPER(COALESCE(status, '')) = 'VOID'
       ),
       return_item_totals AS (
         SELECT sri.sale_item_id,
                COALESCE(SUM(sri.subtotal), 0) AS returned_subtotal,
                COALESCE(SUM(sri.cost_total), 0) AS returned_cost_total
         FROM sale_return_items sri
         JOIN sale_returns sr ON sr.id = sri.return_id
         WHERE sr.business_id = ? AND sr.return_type = 'refund'
         GROUP BY sri.sale_item_id
       )
       SELECT COALESCE(SUM(CASE
         WHEN vs.sale_id IS NOT NULL THEN 0
         ELSE
           (CASE WHEN (COALESCE(si.subtotal, 0) - COALESCE(ri.returned_subtotal, 0)) > 0
             THEN (COALESCE(si.subtotal, 0) - COALESCE(ri.returned_subtotal, 0)) ELSE 0 END)
           -
           (CASE WHEN (COALESCE(si.cost_total, 0) - COALESCE(ri.returned_cost_total, 0)) > 0
             THEN (COALESCE(si.cost_total, 0) - COALESCE(ri.returned_cost_total, 0)) ELSE 0 END)
       END), 0) AS profit
       FROM sales s
       LEFT JOIN void_sales vs ON vs.sale_id = s.id
       LEFT JOIN sale_items si ON si.sale_id = s.id
       LEFT JOIN return_item_totals ri ON ri.sale_item_id = si.id
       WHERE s.business_id = ?
         AND datetime(s.created_at) >= datetime(?)
         AND datetime(s.created_at) <= datetime(?)`,
      [businessId, businessId, businessId, businessId, startIso, endIso],
    );
    return {
      salesCount: Number(saleLevel?.c || 0),
      revenue: Number(saleLevel?.revenue || 0),
      profit: Number(profitRow?.profit || 0),
    };
  };

  const weekPayload = readRangeMetrics(weekStartDate.toISOString(), rangeEnd);
  const monthPayload = readRangeMetrics(monthStartDate.toISOString(), rangeEnd);

  const inventory = getOne<{ total_qty: number; negative_variants: number }>(
    `SELECT COALESCE(SUM(qty), 0) AS total_qty,
            COALESCE(SUM(CASE WHEN qty < 0 THEN 1 ELSE 0 END), 0) AS negative_variants
     FROM (
       -- stock_on_hand is only filled in snapshot mode; otherwise each size's own quantity is the count,
       -- the same way the Parts screen reads it.
       SELECT COALESCE((SELECT s.qty_on_hand FROM stock_on_hand s WHERE s.variant_id = v.variant_id LIMIT 1), v.quantity, 0) AS qty
       FROM product_variants v
       JOIN products p ON p.id = v.product_id
       WHERE v.business_id = ? AND COALESCE(v.is_active, 1) = 1 AND COALESCE(p.is_active, 1) = 1
     )`,
    [businessId],
  );
  const outstanding = getOne<{ c: number }>(
    `SELECT COUNT(*) AS c
     FROM customers
     WHERE business_id = ? AND COALESCE(is_active, 1) = 1 AND COALESCE(credit_balance, 0) > 0`,
    [businessId],
  );

  const now = nowIso();
  const todayPayload = {
    salesCount: Number(salesToday?.sales_count || 0),
    revenue: Number(salesToday?.revenue || 0),
    profit: Number(salesToday?.profit || 0),
  };
  const inventoryPayload = {
    totalQty: Number(inventory?.total_qty || 0),
    negativeVariants: Number(inventory?.negative_variants || 0),
    outstandingCreditCustomers: Number(outstanding?.c || 0),
  };

  // Employee breakdown (week) — grouped by created_by_name
  const employeeBreakdown = query<{ name: string; sales_count: number; revenue: number }>(
    `WITH void_sales AS (
       SELECT DISTINCT sale_id FROM sale_returns WHERE business_id = ? AND return_type = 'void'
       UNION
       SELECT id FROM sales WHERE business_id = ? AND UPPER(COALESCE(status, '')) = 'VOID'
     )
     SELECT
       COALESCE(s.created_by_name, 'Unknown') AS name,
       COUNT(*) AS sales_count,
       -- net of part refunds, so it matches the Sales list and the Takings report
       COALESCE(SUM(s.total - COALESCE((
         SELECT SUM(COALESCE(sr.total_refund, 0)) FROM sale_returns sr
         WHERE sr.sale_id = s.id AND COALESCE(sr.return_type, 'refund') <> 'void'
       ), 0)), 0) AS revenue
     FROM sales s
     LEFT JOIN void_sales vs ON vs.sale_id = s.id
     WHERE s.business_id = ?
       AND vs.sale_id IS NULL
       AND datetime(s.created_at) >= datetime(?)
       AND datetime(s.created_at) <= datetime(?)
       AND COALESCE(s.created_by_name, '') <> ''
     GROUP BY s.created_by_name
     ORDER BY revenue DESC`,
    [businessId, businessId, businessId, weekStartDate.toISOString(), rangeEnd],
  );

  // Top products (week) — by revenue from sale_items
  const topProductsWeek = query<{ name: string; qty: number; revenue: number }>(
    `WITH void_sales AS (
       SELECT DISTINCT sale_id FROM sale_returns WHERE business_id = ? AND return_type = 'void'
       UNION
       SELECT id FROM sales WHERE business_id = ? AND UPPER(COALESCE(status, '')) = 'VOID'
     )
     SELECT
       COALESCE(p.name, si.item_name, 'Unknown') AS name,
       COALESCE(SUM(si.quantity), 0) AS qty,
       COALESCE(SUM(si.subtotal), 0) AS revenue
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id
     LEFT JOIN products p ON p.id = si.product_id
     LEFT JOIN void_sales vs ON vs.sale_id = s.id
     WHERE s.business_id = ?
       AND vs.sale_id IS NULL
       AND datetime(s.created_at) >= datetime(?)
       AND datetime(s.created_at) <= datetime(?)
     GROUP BY COALESCE(si.product_id, si.set_id, si.item_name)
     ORDER BY revenue DESC
     LIMIT 5`,
    [businessId, businessId, businessId, weekStartDate.toISOString(), rangeEnd],
  );

  // Top products (month)
  const topProductsMonth = query<{ name: string; qty: number; revenue: number }>(
    `WITH void_sales AS (
       SELECT DISTINCT sale_id FROM sale_returns WHERE business_id = ? AND return_type = 'void'
       UNION
       SELECT id FROM sales WHERE business_id = ? AND UPPER(COALESCE(status, '')) = 'VOID'
     )
     SELECT
       COALESCE(p.name, si.item_name, 'Unknown') AS name,
       COALESCE(SUM(si.quantity), 0) AS qty,
       COALESCE(SUM(si.subtotal), 0) AS revenue
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id
     LEFT JOIN products p ON p.id = si.product_id
     LEFT JOIN void_sales vs ON vs.sale_id = s.id
     WHERE s.business_id = ?
       AND vs.sale_id IS NULL
       AND datetime(s.created_at) >= datetime(?)
       AND datetime(s.created_at) <= datetime(?)
     GROUP BY COALESCE(si.product_id, si.set_id, si.item_name)
     ORDER BY revenue DESC
     LIMIT 5`,
    [businessId, businessId, businessId, monthStartDate.toISOString(), rangeEnd],
  );

  run('DELETE FROM dashboard_stats');
  run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['today', JSON.stringify(todayPayload), now]);
  run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['week', JSON.stringify(weekPayload), now]);
  run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['month', JSON.stringify(monthPayload), now]);
  run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['inventory', JSON.stringify(inventoryPayload), now]);
  run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['employeeBreakdown', JSON.stringify(employeeBreakdown.map(e => ({ name: e.name, salesCount: Number(e.sales_count), revenue: Number(e.revenue) }))), now]);
  run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['topProductsWeek', JSON.stringify(topProductsWeek.map(p => ({ name: p.name, qty: Number(p.qty), revenue: Number(p.revenue) }))), now]);
  run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['topProductsMonth', JSON.stringify(topProductsMonth.map(p => ({ name: p.name, qty: Number(p.qty), revenue: Number(p.revenue) }))), now]);
}

function runSnapshotInvariantChecks(businessId: string): Array<{
  code: string;
  ok: boolean;
  details?: string;
  sampleIds?: string[];
}> {
  const orphanLineItemSamples = query<{ id: string }>(
    `SELECT si.id
     FROM sale_items si
     LEFT JOIN sales s ON s.id = si.sale_id
     WHERE s.id IS NULL
     ORDER BY si.id ASC
     LIMIT 50`,
  ).map((row) => String(row.id || '')).filter(Boolean);

  const orphanPaymentAllocSamples = query<{ id: string }>(
    `SELECT cl.id
     FROM customer_ledger cl
     LEFT JOIN payments p ON p.id = cl.reference_id
     WHERE cl.reference_type = 'payment'
       AND (
         p.id IS NULL
         OR COALESCE(p.customer_id, '') <> COALESCE(cl.customer_id, '')
       )
     ORDER BY cl.id ASC
     LIMIT 50`,
  ).map((row) => String(row.id || '')).filter(Boolean);

  const missingStockCoverageSamples = query<{ variant_id: string }>(
    `SELECT pv.variant_id
     FROM product_variants pv
     LEFT JOIN stock_on_hand soh
       ON soh.business_id = pv.business_id
      AND soh.product_id = pv.product_id
      AND soh.variant_id = COALESCE(pv.variant_id, '')
     WHERE pv.business_id = ?
       AND COALESCE(pv.is_active, 1) = 1
       AND soh.variant_id IS NULL
     ORDER BY pv.variant_id ASC
     LIMIT 50`,
    [businessId],
  ).map((row) => String(row.variant_id || '')).filter(Boolean);

  const allowOversell = Number(
    getOne<{ allow_oversell: number }>(
      `SELECT COALESCE(allow_oversell, 0) as allow_oversell
       FROM businesses
       WHERE id = ?
       LIMIT 1`,
      [businessId],
    )?.allow_oversell || 0,
  ) === 1;

  const negativeStockSamples = allowOversell
    ? []
    : query<{ id: string }>(
        `SELECT
           CASE
             WHEN COALESCE(variant_id, '') <> '' THEN variant_id
             ELSE product_id
           END AS id
         FROM stock_on_hand
         WHERE business_id = ?
           AND COALESCE(qty_on_hand, 0) < 0
         ORDER BY id ASC
         LIMIT 50`,
        [businessId],
      ).map((row) => String(row.id || '')).filter(Boolean);

  const customerBalanceMismatchSamples = query<{ id: string }>(
    `WITH ledger AS (
       SELECT customer_id, COALESCE(SUM(COALESCE(balance_delta, 0)), 0) AS ledger_sum
       FROM customer_ledger
       WHERE business_id = ?
       GROUP BY customer_id
     )
     SELECT c.id
     FROM customers c
     LEFT JOIN ledger l ON l.customer_id = c.id
     WHERE c.business_id = ?
       AND ABS(COALESCE(c.credit_balance, 0) - COALESCE(l.ledger_sum, 0)) > 0.01
     ORDER BY c.id ASC
     LIMIT 50`,
    [businessId, businessId],
  ).map((row) => String(row.id || '')).filter(Boolean);

  return [
    {
      code: 'NO_ORPHAN_LINE_ITEMS',
      ok: orphanLineItemSamples.length === 0,
      details: orphanLineItemSamples.length > 0
        ? `${orphanLineItemSamples.length} orphan line_items found.`
        : undefined,
      sampleIds: orphanLineItemSamples.length > 0 ? orphanLineItemSamples : undefined,
    },
    {
      code: 'NO_ORPHAN_PAYMENT_ALLOCATIONS',
      ok: orphanPaymentAllocSamples.length === 0,
      details: orphanPaymentAllocSamples.length > 0
        ? `${orphanPaymentAllocSamples.length} orphan payment allocation refs in customer_ledger.`
        : undefined,
      sampleIds: orphanPaymentAllocSamples.length > 0 ? orphanPaymentAllocSamples : undefined,
    },
    {
      code: 'STOCK_ROWS_FOR_ACTIVE_SKUS',
      ok: missingStockCoverageSamples.length === 0,
      details: missingStockCoverageSamples.length > 0
        ? `${missingStockCoverageSamples.length} active SKUs missing stock_on_hand rows.`
        : undefined,
      sampleIds: missingStockCoverageSamples.length > 0 ? missingStockCoverageSamples : undefined,
    },
    {
      code: 'NO_NEGATIVE_STOCK',
      ok: allowOversell || negativeStockSamples.length === 0,
      details: allowOversell
        ? 'allow_oversell enabled; negative stock invariant skipped.'
        : negativeStockSamples.length > 0
          ? `${negativeStockSamples.length} stock_on_hand rows have qty_on_hand < 0.`
          : undefined,
      sampleIds: !allowOversell && negativeStockSamples.length > 0 ? negativeStockSamples : undefined,
    },
    {
      code: 'CUSTOMER_BALANCE_MATCH',
      ok: customerBalanceMismatchSamples.length === 0,
      details: customerBalanceMismatchSamples.length > 0
        ? `${customerBalanceMismatchSamples.length} customers have credit_balance mismatches.`
        : undefined,
      sampleIds: customerBalanceMismatchSamples.length > 0 ? customerBalanceMismatchSamples : undefined,
    },
  ];
}

function buildSyncDiagnosticsReport(params: {
  syncAttemptId?: string;
  serverCursor?: string;
  domainIntegrity?: Array<{
    domain: string;
    version: string;
    generatedAt?: string;
    expectedChecksum: string;
    computedChecksum: string;
    expectedRowCount: number;
    actualRowCount: number;
    applyDurationMs: number;
    status: 'ok' | 'failed';
    error?: string;
  }>;
  invariants?: Array<{ code: string; ok: boolean; details?: string; sampleIds?: string[] }>;
} = {}): any {
  const businessId = getBusinessIdFromCache();
  const generatedAt = nowIso();
  const cursorRow = getOne<{ cursor: string; last_cursor: string | null }>('SELECT cursor, last_cursor FROM sync_state WHERE id = 1');
  const lastCursor = String(cursorRow?.last_cursor || cursorRow?.cursor || '');

  const counts = {
    products: Number(getOne<{ c: number }>('SELECT COUNT(*) as c FROM products')?.c || 0),
    customers: Number(getOne<{ c: number }>('SELECT COUNT(*) as c FROM customers')?.c || 0),
    sales: Number(getOne<{ c: number }>('SELECT COUNT(*) as c FROM sales')?.c || 0),
    payments: Number(getOne<{ c: number }>('SELECT COUNT(*) as c FROM payments')?.c || 0),
    stockRows: Number(getOne<{ c: number }>('SELECT COUNT(*) as c FROM stock_on_hand')?.c || 0),
  };

  const domainRows = query<{ domain: string; version: string; checksum: string }>(
    'SELECT domain, version, checksum FROM domain_versions ORDER BY domain ASC',
  );
  const domainVersions: Record<string, string> = {};
  const checksums: Record<string, string> = {};
  for (const row of domainRows) {
    if (!row?.domain) continue;
    domainVersions[String(row.domain)] = String(row.version || '');
    checksums[String(row.domain)] = String(row.checksum || '');
  }

  return {
    generatedAt,
    syncAttemptId: params.syncAttemptId,
    businessId,
    lastCursor,
    serverCursor: params.serverCursor || undefined,
    domainVersions,
    counts,
    checksums,
    domainIntegrity: params.domainIntegrity && params.domainIntegrity.length > 0
      ? params.domainIntegrity
      : undefined,
    invariants: params.invariants || runSnapshotInvariantChecks(businessId),
  };
}

function persistSyncDiagnosticsReport(report: any): void {
  run(
    `INSERT OR REPLACE INTO sync_diagnostic_reports (id, created_at, report_json)
     VALUES (?, ?, ?)`,
    [generateUUID(), nowIso(), JSON.stringify(report)],
  );
}

async function runSnapshotSyncCycle(options: { attemptedAt: string }): Promise<{ success: boolean; error?: string }> {
  const syncAttemptId = generateUUID();
  const domainIntegrity: Array<{
    domain: string;
    version: string;
    generatedAt?: string;
    expectedChecksum: string;
    computedChecksum: string;
    expectedRowCount: number;
    actualRowCount: number;
    applyDurationMs: number;
    status: 'ok' | 'failed';
    error?: string;
  }> = [];
  let invariantsFromApply: Array<{ code: string; ok: boolean; details?: string; sampleIds?: string[] }> = [];
  let serverCursor = '';

  const result = await runSnapshotConvergentSync({
    enabled: isSnapshotSyncEnabled(),
    enabledDomains: getEnabledSnapshotDomains() as any,
    adapter: {
      getLastCursor: async () => {
        const row = getOne<{ cursor: string; last_cursor: string | null }>('SELECT cursor, last_cursor FROM sync_state WHERE id = 1');
        return String(row?.last_cursor || row?.cursor || '');
      },
      pushOutbox: async () => {
        const deviceId = getDeviceId();
        const businessId = getBusinessIdFromCache();
        const events = readReadyOutboxEvents(BATCH_SIZE);
        if (events.length === 0) {
          return {
            results: [],
            serverTime: nowIso(),
            serverCursorAfterApply: '0',
            canPullSnapshots: true,
          };
        }

        markReadyEventsAsSending(events);
        const payload = buildSyncRequestPayload({
          businessId,
          deviceId,
          cursor: '',
          events,
        });

        const body: any = await fetchWithAuth('/sync/events', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const results = Array.isArray(body?.results)
          ? body.results.map((row: any) => ({
            eventId: String(row?.eventId || row?.event_id || ''),
            status: row?.status,
            errorCode: row?.errorCode,
            message: row?.message,
            conflict: row?.conflict,
          }))
          : [];
        const ackLastSeq = handlePushResults(events, results as SyncEventResult[]);
        run(
          `UPDATE sync_state
           SET last_seq_sent = CASE WHEN ? > last_seq_sent THEN ? ELSE last_seq_sent END
           WHERE id = 1`,
          [ackLastSeq, ackLastSeq],
        );

        return {
          results,
          serverTime: String(body?.serverTime || nowIso()),
          serverCursorAfterApply: String(body?.serverCursorAfterApply || '0'),
          canPullSnapshots: body?.canPullSnapshots !== false,
        };
      },
      fetchSnapshotManifest: async (sinceCursor: string) =>
        fetchWithAuth(`/sync/snapshots/manifest?sinceCursor=${encodeURIComponent(sinceCursor || '')}`),
      fetchDomainSnapshot: async (domain: string, sinceCursor: string) =>
        fetchWithAuth(`/sync/snapshots/${domain}?sinceCursor=${encodeURIComponent(sinceCursor || '')}`),
      applyDomainSnapshot: async (domain: string, snapshot: any) => {
        try {
          const integrity = applyDomainSnapshotLocal(domain, snapshot);
          domainIntegrity.push(integrity);
        } catch (error: any) {
          const fallback = error?.integrity || {
            domain,
            version: String(snapshot?.meta?.version || '0'),
            generatedAt: snapshot?.meta?.generatedAt || nowIso(),
            expectedChecksum: String(snapshot?.meta?.checksum || ''),
            computedChecksum: '',
            expectedRowCount: Number.isFinite(Number(snapshot?.meta?.rowCount))
              ? Number(snapshot?.meta?.rowCount)
              : 0,
            actualRowCount: 0,
            applyDurationMs: 0,
            status: 'failed',
            error: String(error?.message || 'snapshot apply failed'),
          };
          domainIntegrity.push(fallback);
          throw error;
        }
      },
      postApplyRebuild: async () => {
        const businessId = getBusinessIdFromCache();
        backfillSaleItemCostsAndProfit();
        recalculateProductQuantitiesFromVariants(businessId);
        repairCustomerProjectionLocal(businessId);
        rebuildDashboardStatsFromReadModels();
        invariantsFromApply = runSnapshotInvariantChecks(businessId);
        const firstFailure = invariantsFromApply.find((entry) => !entry.ok);
        if (firstFailure) {
          const error: any = new Error(`Integrity failure: invariant ${firstFailure.code}`);
          error.code = 'SNAPSHOT_INVARIANT_FAILED';
          error.invariants = invariantsFromApply;
          throw error;
        }
      },
      updateSyncState: async (next: any) => {
        serverCursor = String(next?.lastCursor || serverCursor || '');
        run(
          `UPDATE sync_state
           SET cursor = ?,
               last_cursor = ?,
               last_sync_at = CASE WHEN ? <> '' THEN ? ELSE last_sync_at END,
               last_attempted_sync_at = ?,
               last_successful_sync_at = CASE WHEN ? <> '' THEN ? ELSE last_successful_sync_at END,
               last_sync_error = ?,
               last_snapshot_manifest_json = ?
           WHERE id = 1`,
          [
            next?.lastCursor || '',
            next?.lastCursor || '',
            next?.lastSuccessfulSyncAt || '',
            next?.lastSuccessfulSyncAt || '',
            next?.lastAttemptedSyncAt || options.attemptedAt,
            next?.lastSuccessfulSyncAt || '',
            next?.lastSuccessfulSyncAt || '',
            next?.lastError || null,
            next?.lastSnapshotManifestJson || null,
          ],
        );
      },
    },
  } as any);

  const report = buildSyncDiagnosticsReport({
    syncAttemptId,
    serverCursor: result.success
      ? (result.cursorAfter || serverCursor || '')
      : (serverCursor || ''),
    domainIntegrity,
    invariants: invariantsFromApply.length > 0 ? invariantsFromApply : undefined,
  });
  persistSyncDiagnosticsReport(report);

  if (!result.success) {
    return { success: false, error: result.error || 'Snapshot sync failed' };
  }
  return { success: true };
}

function scheduleImmediateSync(reason: string): void {
  if (immediateSyncTimer) {
    clearTimeout(immediateSyncTimer);
  }

  immediateSyncTimer = setTimeout(async () => {
    immediateSyncTimer = null;
    const token = await getAccessToken();
    if (!token) return;
    const result = await syncNow({ reason: `immediate:${reason}` });
    if (!result.success && result.error && result.error !== 'Sync already in progress') {
      console.warn(`[AutoStock Mobile] immediate sync failed (${reason}): ${result.error}`);
    }
  }, IMMEDIATE_SYNC_DEBOUNCE_MS);
}

function ensureBusinessExists(businessId: string, fallbackName?: string): void {
  if (!businessId) return;
  if (rowExists('SELECT 1 FROM businesses WHERE id = ?', [businessId])) return;
  run('INSERT INTO businesses (id, name) VALUES (?, ?)', [businessId, fallbackName || 'My Business']);
}

// ============================================
// Sync Status
// ============================================

export function getSyncStatus(): SyncStatus {
  const snapshotMode = isSnapshotSyncEnabled();
  const snapshotRolloutPhase = getSnapshotRolloutPhase();
  const enabledSnapshotDomains = getEnabledSnapshotDomains();

  const emptyStatus: SyncStatus = {
    pendingCount: 0,
    failedCount: 0,
    blockedCount: 0,
    conflictCount: 0,
    lastSyncAt: null,
    lastSuccessfulSyncAt: null,
    lastAttemptedSyncAt: null,
    cursor: '',
    lowBandwidthMode: false,
    lastError: null,
    isOnline: lastKnownOnline,
    isSyncing,
    snapshotMode,
    snapshotRolloutPhase,
    enabledSnapshotDomains,
    snapshotIntegrityByDomain: {},
    snapshotDomainVersions: [],
  };

  try {
    const hasOutbox = tableExists('sync_outbox');
    const hasState = tableExists('sync_state');
    const hasConflicts = tableExists('conflict_cases');

    const pendingRow = hasOutbox
      ? getOne<{ c: number }>("SELECT COUNT(*) as c FROM sync_outbox WHERE status IN ('pending', 'sending')")
      : null;
    const failedRow = hasOutbox
      ? getOne<{ c: number }>("SELECT COUNT(*) as c FROM sync_outbox WHERE status = 'failed'")
      : null;
    const blockedRow = hasOutbox
      ? getOne<{ c: number }>("SELECT COUNT(*) as c FROM sync_outbox WHERE status = 'blocked'")
      : null;
    const conflictRow = hasConflicts
      ? getOne<{ c: number }>('SELECT COUNT(*) as c FROM conflict_cases WHERE resolved_at IS NULL')
      : null;
    const stateRow = hasState
      ? getOne<{ last_sync_at: string | null; cursor: string }>('SELECT last_sync_at, cursor FROM sync_state WHERE id = 1')
      : null;
    const readStateField = <T = any>(column: string): T | null => {
      if (!hasState || !tableHasColumn('sync_state', column)) return null;
      const row = getOne<{ value: T }>(`SELECT ${column} as value FROM sync_state WHERE id = 1`);
      return row?.value ?? null;
    };
    const lastSuccessfulSyncAt = readStateField<string>('last_successful_sync_at');
    const lastAttemptedSyncAt = readStateField<string>('last_attempted_sync_at');
    const lastCursor = readStateField<string>('last_cursor');
    const lowBandwidthMode = readStateField<number>('low_bandwidth_mode');
    const lastSyncError = readStateField<string>('last_sync_error');
    const snapshotDomainVersions = tableExists('domain_versions')
      ? query<{ domain: string; version: string; generated_at: string; checksum: string }>(
          `SELECT domain, version, generated_at, checksum
           FROM domain_versions
           ORDER BY domain ASC`,
        ).map((row) => ({
          domain: String(row.domain || ''),
          version: String(row.version || ''),
          generatedAt: String(row.generated_at || ''),
          checksum: String(row.checksum || ''),
        }))
      : [];

    const snapshotIntegrityByDomain: Record<string, 'ok' | 'failed' | 'unknown'> = {};
    try {
      const latestReport = getOne<{ report_json: string }>(
        `SELECT report_json
         FROM sync_diagnostic_reports
         ORDER BY datetime(created_at) DESC
         LIMIT 1`,
      );
      if (latestReport?.report_json) {
        const parsed = JSON.parse(String(latestReport.report_json));
        const integrityRows = Array.isArray(parsed?.domainIntegrity) ? parsed.domainIntegrity : [];
        for (const row of integrityRows) {
          const domain = String(row?.domain || '');
          if (!domain) continue;
          const status = String(row?.status || 'unknown');
          snapshotIntegrityByDomain[domain] = status === 'failed' ? 'failed' : status === 'ok' ? 'ok' : 'unknown';
        }
      }
    } catch {}
    for (const domain of enabledSnapshotDomains) {
      if (!snapshotIntegrityByDomain[domain]) {
        snapshotIntegrityByDomain[domain] = 'unknown';
      }
    }

    return {
      pendingCount: pendingRow?.c ?? 0,
      failedCount: failedRow?.c ?? 0,
      blockedCount: blockedRow?.c ?? 0,
      conflictCount: conflictRow?.c ?? 0,
      lastSyncAt: stateRow?.last_sync_at ?? null,
      lastSuccessfulSyncAt: lastSuccessfulSyncAt ?? null,
      lastAttemptedSyncAt: lastAttemptedSyncAt ?? null,
      cursor: lastCursor || stateRow?.cursor || '',
      lowBandwidthMode: Number(lowBandwidthMode || 0) === 1,
      lastError: lastSyncError ?? null,
      isOnline: lastKnownOnline,
      isSyncing,
      snapshotMode,
      snapshotRolloutPhase,
      enabledSnapshotDomains,
      snapshotIntegrityByDomain,
      snapshotDomainVersions,
    };
  } catch {
    try {
      const hasOutbox = tableExists('sync_outbox');
      const hasState = tableExists('sync_state');
      const legacyPending = hasOutbox
        ? getOne<{ c: number }>("SELECT COUNT(*) as c FROM sync_outbox WHERE status = 'pending'")
        : null;
      const legacyFailed = hasOutbox
        ? getOne<{ c: number }>("SELECT COUNT(*) as c FROM sync_outbox WHERE status = 'failed'")
        : null;
      const legacyState = hasState
        ? getOne<{ last_sync_at: string | null; cursor: string }>('SELECT last_sync_at, cursor FROM sync_state WHERE id = 1')
        : null;
      return {
        ...emptyStatus,
        pendingCount: legacyPending?.c ?? 0,
        failedCount: legacyFailed?.c ?? 0,
        lastSyncAt: legacyState?.last_sync_at ?? null,
        cursor: legacyState?.cursor ?? '',
      };
    } catch {
      return emptyStatus;
    }
  }
}

export function getInventoryDiagnostics(): {
  perSku: Array<{
    skuKey: string
    productId: string
    productName: string
    variantId: string | null
    variantLabel: string | null
    qtyOnHand: number
    lastDeltas: number[]
    lastMovementAt: string | null
  }>
  driftProducts: Array<{
    productId: string
    name: string
    productQty: number
    variantSum: number
    drift: number
  }>
  recentMovements: Array<{
    id: string
    productId: string
    productName: string
    variantId: string | null
    variantLabel: string | null
    qtyDelta: number
    action: string
    note: string | null
    createdAt: string
  }>
  duplicateProducts: Array<{
    key: string
    count: number
    productIds: string[]
  }>
  appliedEventsCount: number
  ledgerRowsCount: number
  outboxPendingCount: number
  lastSyncAt: string | null
} {
  const driftRows = query<{
    product_id: string
    name: string
    product_qty: number
    variant_sum: number
  }>(
    `SELECT
       p.id as product_id,
       p.name as name,
       COALESCE(p.quantity, 0) as product_qty,
       COALESCE(SUM(CASE WHEN pv.is_active = 1 THEN COALESCE(soh.qty_on_hand, 0) ELSE 0 END), 0) as variant_sum
     FROM products p
     LEFT JOIN product_variants pv ON pv.product_id = p.id
     LEFT JOIN stock_on_hand soh
       ON soh.business_id = p.business_id
      AND soh.product_id = p.id
      AND soh.variant_id = COALESCE(pv.variant_id, '')
     WHERE p.is_active = 1
     GROUP BY p.id
     HAVING ABS(COALESCE(p.quantity, 0) - COALESCE(variant_sum, 0)) > 0
     ORDER BY ABS(COALESCE(p.quantity, 0) - COALESCE(variant_sum, 0)) DESC
     LIMIT 50`
  );
  const driftProducts = driftRows.map((r) => ({
    productId: String(r.product_id),
    name: String(r.name || 'Unnamed Product'),
    productQty: Number(r.product_qty || 0),
    variantSum: Number(r.variant_sum || 0),
    drift: Number(r.product_qty || 0) - Number(r.variant_sum || 0),
  }));

  const skuRows = query<{
    variant_id: string
    product_id: string
    product_name: string
    label: string
    qty_on_hand: number
  }>(
    `SELECT
       pv.variant_id,
       pv.product_id,
       p.name as product_name,
       pv.label,
       COALESCE(soh.qty_on_hand, 0) as qty_on_hand
     FROM product_variants pv
     JOIN products p ON p.id = pv.product_id
     LEFT JOIN stock_on_hand soh
       ON soh.business_id = pv.business_id
      AND soh.product_id = pv.product_id
      AND soh.variant_id = COALESCE(pv.variant_id, '')
     WHERE COALESCE(pv.is_active, 1) = 1
     ORDER BY p.name ASC, pv.label ASC
     LIMIT 200`
  );
  const perSku = skuRows.map((row) => {
    const variantId = row.variant_id ? String(row.variant_id) : null;
    const productId = String(row.product_id);
    const variantLabel = row.label ? String(row.label) : null;
    const movementRows = query<{ action: string; quantity: number; previous_quantity: number; new_quantity: number; created_at: string }>(
      `SELECT action, quantity, previous_quantity, new_quantity, created_at
       FROM inventory_logs
       WHERE product_id = ?
         AND (
           (variant_id IS NULL AND ? IS NULL)
           OR variant_id = ?
         )
       ORDER BY datetime(created_at) DESC, id DESC
       LIMIT 10`,
      [productId, variantId, variantId]
    );
    const lastDeltas = movementRows.map((mv) => {
      const prevQty = Number(mv.previous_quantity);
      const newQty = Number(mv.new_quantity);
      if (Number.isFinite(prevQty) && Number.isFinite(newQty)) return newQty - prevQty;
      const absQty = Number(mv.quantity || 0);
      const action = String(mv.action || '').toLowerCase();
      if (action === 'removed' || action === 'sold') return -absQty;
      if (action === 'added') return absQty;
      return 0;
    });
    return {
      skuKey: variantId || `${productId}:${variantLabel || 'STD'}`,
      productId,
      productName: String(row.product_name || 'Unnamed Product'),
      variantId,
      variantLabel,
      qtyOnHand: Number(row.qty_on_hand || 0),
      lastDeltas,
      lastMovementAt: movementRows.length > 0 ? String(movementRows[0].created_at || '') : null,
    };
  });

  const recentRows = query<{
    id: string
    product_id: string
    product_name: string | null
    variant_id: string | null
    variant_label: string | null
    action: string
    quantity: number
    previous_quantity: number
    new_quantity: number
    note: string | null
    created_at: string
  }>(
    `SELECT
       l.id,
       l.product_id,
       p.name as product_name,
       l.variant_id,
       pv.label as variant_label,
       l.action,
       l.quantity,
       l.previous_quantity,
       l.new_quantity,
       l.note,
       l.created_at
     FROM inventory_logs l
     LEFT JOIN products p ON p.id = l.product_id
     LEFT JOIN product_variants pv ON pv.variant_id = l.variant_id
     ORDER BY datetime(l.created_at) DESC, l.id DESC
     LIMIT 50`
  );
  const recentMovements = recentRows.map((r) => ({
    id: String(r.id),
    productId: String(r.product_id),
    productName: String(r.product_name || 'Unnamed Product'),
    variantId: r.variant_id ? String(r.variant_id) : null,
    variantLabel: r.variant_label ? String(r.variant_label) : null,
    qtyDelta: Number(r.new_quantity || 0) - Number(r.previous_quantity || 0),
    action: String(r.action || ''),
    note: r.note ? String(r.note) : null,
    createdAt: String(r.created_at),
  }));

  const duplicateRows = query<{ dedupe_key: string; c: number; ids: string }>(
    `SELECT
       LOWER(TRIM(name)) || '|' || COALESCE(engine_type_id, '') || '|' || LOWER(COALESCE(type, 'other')) as dedupe_key,
       COUNT(*) as c,
       GROUP_CONCAT(id) as ids
     FROM products
     WHERE business_id = (SELECT business_id FROM cached_auth WHERE id = 1)
       AND COALESCE(is_active, 1) = 1
     GROUP BY LOWER(TRIM(name)), COALESCE(engine_type_id, ''), LOWER(COALESCE(type, 'other'))
     HAVING COUNT(*) > 1
     ORDER BY c DESC, dedupe_key ASC
     LIMIT 20`
  );
  const duplicateProducts = duplicateRows.map((row) => ({
    key: String(row.dedupe_key || ''),
    count: Number(row.c || 0),
    productIds: String(row.ids || '')
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id.length > 0),
  }));

  const appliedEventsCount = Number(getOne<{ c: number }>('SELECT COUNT(*) as c FROM applied_events')?.c || 0);
  const ledgerRowsCount = Number(getOne<{ c: number }>('SELECT COUNT(*) as c FROM inventory_logs')?.c || 0);
  const outboxPendingCount = Number(getOne<{ c: number }>("SELECT COUNT(*) as c FROM sync_outbox WHERE status IN ('pending', 'sending')")?.c || 0);
  const lastSyncAt = getOne<{ last_sync_at: string | null }>('SELECT last_sync_at FROM sync_state WHERE id = 1')?.last_sync_at || null;

  return {
    perSku,
    driftProducts,
    recentMovements,
    duplicateProducts,
    appliedEventsCount,
    ledgerRowsCount,
    outboxPendingCount,
    lastSyncAt,
  };
}

export async function generateSyncDiagnosticReport(): Promise<any> {
  const report = buildSyncDiagnosticsReport();

  try {
    await runAndPersistDiagnostics({
      generateDiagnosticsReport: async () => report,
      persistDiagnosticsReport: async (nextReport: any) => {
        persistSyncDiagnosticsReport(nextReport);
      },
    });
  } catch {
    persistSyncDiagnosticsReport(report);
  }

  return report;
}

function dedupeProductsByNaturalKey(businessId: string): { groupsMerged: number; productsMerged: number } {
  const groups = query<{ name_key: string; engine_key: string; type_key: string }>(
    `SELECT
       LOWER(TRIM(name)) as name_key,
       COALESCE(engine_type_id, '') as engine_key,
       LOWER(COALESCE(type, 'other')) as type_key
     FROM products
     WHERE business_id = ?
       AND COALESCE(is_active, 1) = 1
     GROUP BY LOWER(TRIM(name)), COALESCE(engine_type_id, ''), LOWER(COALESCE(type, 'other'))
     HAVING COUNT(*) > 1`,
    [businessId]
  );
  if (groups.length === 0) return { groupsMerged: 0, productsMerged: 0 };

  const safeRun = (sql: string, params: any[]): void => {
    try {
      run(sql, params);
    } catch {}
  };

  let groupsMerged = 0;
  let productsMerged = 0;
  run('BEGIN TRANSACTION');
  try {
    for (const group of groups) {
      const products = query<{ id: string }>(
        `SELECT id
         FROM products
         WHERE business_id = ?
           AND COALESCE(is_active, 1) = 1
           AND LOWER(TRIM(name)) = ?
           AND COALESCE(engine_type_id, '') = ?
           AND LOWER(COALESCE(type, 'other')) = ?
         ORDER BY datetime(COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)) DESC, id ASC`,
        [businessId, group.name_key, group.engine_key, group.type_key]
      );
      if (products.length < 2) continue;

      const canonicalId = String(products[0].id);
      for (let i = 1; i < products.length; i += 1) {
        const duplicateId = String(products[i].id);
        if (!duplicateId || duplicateId === canonicalId) continue;

        const dupVariants = query<{ variant_id: string; label: string; quantity: number }>(
          `SELECT variant_id, label, COALESCE(quantity, 0) as quantity
           FROM product_variants
           WHERE business_id = ? AND product_id = ?`,
          [businessId, duplicateId]
        );
        for (const v of dupVariants) {
          const dupVariantId = String(v.variant_id);
          const dupLabel = String(v.label || 'STD');
          const dupQty = Number(v.quantity || 0);
          const canonicalVariant = query<{ variant_id: string }>(
            `SELECT variant_id
             FROM product_variants
             WHERE business_id = ? AND product_id = ? AND LOWER(TRIM(label)) = LOWER(TRIM(?))
             LIMIT 1`,
            [businessId, canonicalId, dupLabel]
          )[0];

          if (canonicalVariant?.variant_id) {
            if (dupQty !== 0) {
              run(
                'UPDATE product_variants SET quantity = COALESCE(quantity, 0) + ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
                [dupQty, canonicalVariant.variant_id]
              );
            }
            safeRun('UPDATE sale_items SET variant_id = ? WHERE variant_id = ?', [canonicalVariant.variant_id, dupVariantId]);
            safeRun('UPDATE sale_return_items SET variant_id = ? WHERE variant_id = ?', [canonicalVariant.variant_id, dupVariantId]);
            safeRun('UPDATE inventory_logs SET variant_id = ?, product_id = ? WHERE variant_id = ?', [canonicalVariant.variant_id, canonicalId, dupVariantId]);
            run('DELETE FROM product_variants WHERE variant_id = ?', [dupVariantId]);
          } else {
            run(
              'UPDATE product_variants SET product_id = ?, business_id = ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
              [canonicalId, businessId, dupVariantId]
            );
          }
        }

        safeRun('UPDATE inventory_logs SET product_id = ? WHERE product_id = ?', [canonicalId, duplicateId]);
        safeRun('UPDATE inventory_batches SET product_id = ? WHERE product_id = ?', [canonicalId, duplicateId]);
        safeRun('UPDATE sale_items SET product_id = ? WHERE product_id = ?', [canonicalId, duplicateId]);
        safeRun('UPDATE set_items SET product_id = ? WHERE product_id = ?', [canonicalId, duplicateId]);
        safeRun('UPDATE sale_return_items SET product_id = ? WHERE product_id = ?', [canonicalId, duplicateId]);

        run(
          'UPDATE products SET is_active = 0, quantity = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [duplicateId]
        );
        productsMerged += 1;
      }

      run(
        `UPDATE products
         SET quantity = COALESCE((
           SELECT SUM(COALESCE(pv.quantity, 0))
           FROM product_variants pv
           WHERE pv.product_id = ?
             AND COALESCE(pv.is_active, 1) = 1
         ), 0),
         updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [canonicalId, canonicalId]
      );
      groupsMerged += 1;
    }
    run('COMMIT');
  } catch (error) {
    try { run('ROLLBACK'); } catch {}
    throw error;
  }

  if (groupsMerged > 0) {
    console.warn(`[AutoStock Mobile] Product dedupe merged ${productsMerged} duplicate product row(s) across ${groupsMerged} key group(s).`);
  }
  return { groupsMerged, productsMerged };
}

// ============================================
// Token Refresh
// ============================================

// Renewing the 15-minute sign-in. Only the server saying "no" (401/403) ends the session.
// A sleeping or restarting server, a timeout or no signal is NOT a logout: the tokens are
// kept, this throws a "can't reach the server" error, and the next sync tries again.
// One renewal at a time: the server swaps the renewal token on each use, so two at once
// would make the second look invalid and log the user out.
let refreshInFlight: Promise<boolean> | null = null;

async function tryRefreshToken(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = refreshTokenOnce().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function refreshTokenOnce(): Promise<boolean> {
  const refreshTok = await getRefreshToken();
  if (!refreshTok) return false;

  let res: Response;
  try {
    const deviceId = getDeviceId();
    const controller = new AbortController();
    // The free server can take close to a minute to wake up.
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      res = await fetch(`${getApiUrl()}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshTok, device_id: deviceId }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    throw new Error("Can't reach the server right now. Your work is saved and will sync later.");
  }

  if (res.status === 401 || res.status === 403) return false;
  if (!res.ok) {
    throw new Error("Can't reach the server right now. Your work is saved and will sync later.");
  }

  const data: any = await res.json();
  await setTokens(data.access_token, data.refresh_token || refreshTok);
  return true;
}

export async function fetchWithAuth(path: string, init?: RequestInit): Promise<any> {
  let token = await getAccessToken();
  if (!token) {
    throw new Error('Not authenticated');
  }

  const doFetch = async (accessToken: string) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      return await fetch(`${getApiUrl()}${path}`, {
        method: init?.method || 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(init?.headers as Record<string, string> | undefined),
          Authorization: `Bearer ${accessToken}`,
        },
        body: init?.body,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  };

  let res = await doFetch(token);
  if (res.status === 401) {
    const refreshed = await tryRefreshToken();
    if (!refreshed) {
      await clearTokens();
      notifySessionInvalidated('Authentication expired');
      throw new Error('Authentication expired');
    }
    token = await getAccessToken();
    if (!token) {
      throw new Error('Authentication expired');
    }
    res = await doFetch(token);
  }

  if (!res.ok) {
    const err: any = await res.json().catch(() => ({ message: `Request failed (${res.status})` }));
    throw new Error(err.message || `Request failed (${res.status})`);
  }

  lastKnownOnline = true;
  return res.json();
}

// ============================================
// Sync Lock (crash-safe)
// ============================================

function acquireSyncLock(): string | null {
  const lockToken = generateUUID();
  const acquiredAt = nowIso();
  const staleBefore = new Date(Date.now() - SYNC_LOCK_STALE_MS).toISOString();

  run(
    `UPDATE sync_state
     SET sync_lock_token = ?, sync_lock_acquired_at = ?
     WHERE id = 1
       AND (
         sync_lock_token IS NULL OR sync_lock_token = ''
         OR sync_lock_acquired_at IS NULL
         OR datetime(sync_lock_acquired_at) <= datetime(?)
       )`,
    [lockToken, acquiredAt, staleBefore]
  );

  const verify = getOne<{ sync_lock_token: string | null }>('SELECT sync_lock_token FROM sync_state WHERE id = 1');
  const current = verify?.sync_lock_token || '';
  if (current !== lockToken) {
    return null;
  }
  return lockToken;
}

function clearOrphanedSyncLockIfIdle(): void {
  if (isSyncing) return;
  const staleBefore = new Date(Date.now() - ORPHAN_LOCK_GRACE_MS).toISOString();
  run(
    `UPDATE sync_state
     SET sync_lock_token = NULL,
         sync_lock_acquired_at = NULL
     WHERE id = 1
       AND sync_lock_token IS NOT NULL
       AND sync_lock_token <> ''
       AND sync_lock_acquired_at IS NOT NULL
       AND datetime(sync_lock_acquired_at) <= datetime(?)`,
    [staleBefore]
  );
}

function releaseSyncLock(lockToken: string | null): void {
  if (!lockToken) return;
  run(
    'UPDATE sync_state SET sync_lock_token = NULL, sync_lock_acquired_at = NULL WHERE id = 1 AND sync_lock_token = ?',
    [lockToken]
  );
}

// ============================================
// Core Sync
// ============================================

export async function syncNow(options: { reason?: string; forcePull?: boolean } = {}): Promise<{ success: boolean; error?: string }> {
  if (isSyncing) return { success: false, error: 'Sync already in progress' };

  clearOrphanedSyncLockIfIdle();
  const lockToken = acquireSyncLock();
  if (!lockToken) {
    return { success: false, error: 'Sync already in progress' };
  }

  isSyncing = true;
  activeLockToken = lockToken;
  notifyStatusChanged();

  const tokenSnapshot = await getAccessToken();
  if (!tokenSnapshot) {
    releaseSyncLock(lockToken);
    isSyncing = false;
    activeLockToken = null;
    notifyStatusChanged();
    return { success: false, error: 'Not authenticated' };
  }

  run('UPDATE sync_state SET last_attempted_sync_at = ?, last_sync_error = NULL WHERE id = 1', [nowIso()]);
  const online = await checkOnline();
  lastKnownOnline = online;
  if (!online) {
    const offlineMessage = "You're offline. Showing last synced data.";
    run('UPDATE sync_state SET last_sync_error = ? WHERE id = 1', [offlineMessage]);
    releaseSyncLock(lockToken);
    isSyncing = false;
    activeLockToken = null;
    notifyStatusChanged();
    return { success: false, error: offlineMessage };
  }

  try {
    const deviceId = getDeviceId();
    const authRow = getOne<{ business_id: string }>('SELECT business_id FROM cached_auth WHERE id = 1');
    if (!authRow?.business_id) {
      return { success: false, error: 'Cannot sync: business not loaded. Please login online.' };
    }
    const businessId = authRow.business_id;
    const cachedProfileRow = getOne<{ user_profile_json: string }>('SELECT user_profile_json FROM cached_auth WHERE id = 1');
    let businessNameFallback = 'My Business';
    if (cachedProfileRow?.user_profile_json) {
      try {
        const profile = JSON.parse(cachedProfileRow.user_profile_json);
        businessNameFallback = profile.business_name || businessNameFallback;
      } catch {}
    }
    ensureBusinessExists(businessId, businessNameFallback);
    ensureOneTimeVariantResyncRepair();
    ensureOneTimeFullStatePush(businessId, deviceId);
    ensureOneTimePaymentReplayPush(businessId, deviceId);
    ensureOneTimeCustomerReplayPush(businessId, deviceId);
    resetStuckSendingEvents();

    if (isSnapshotSyncEnabled()) {
      console.log('[SYNC] Snapshot sync is enabled, using snapshot path');
      const snapshotResult = await runSnapshotSyncCycle({ attemptedAt: nowIso() });
      if (!snapshotResult.success) {
        const message = snapshotResult.error || 'Snapshot sync failed';
        throw new Error(message);
      }
      notifyStatusChanged();
      return { success: true };
    }
    console.log('[SYNC] Using legacy event sync path');

    const readyCount = getReadyOutboxCount();
    // Opening or returning to the app always checks for other devices' sales.
    const returningToApp = options.reason === 'immediate:app_active' || options.reason === 'immediate:startup';
    const shouldPull = options.forcePull || options.reason === 'manual' || returningToApp || readyCount > 0 || isPullDue();
    console.log(`[SYNC] readyCount=${readyCount} shouldPull=${shouldPull} reason=${options.reason} forcePull=${options.forcePull}`);
    if (readyCount === 0 && !shouldPull) {
      console.log('[SYNC] Nothing to sync, rebuilding dashboard stats and returning');
      rebuildDashboardStatsFromReadModels();
      notifyStatusChanged();
      return { success: true };
    }

    const events = readReadyOutboxEvents(BATCH_SIZE);
    markReadyEventsAsSending(events);

    const cursorRow = getOne<{ cursor: string; last_cursor: string | null }>('SELECT cursor, last_cursor FROM sync_state WHERE id = 1');
    const cursor = cursorRow?.last_cursor || cursorRow?.cursor || '';

    let token = tokenSnapshot;
    let nextCursor = cursor;
    let ackLastSeq = 0;
    let appliedAnyRemoteEvents = false;

    for (let page = 0; page < MAX_REMOTE_PAGES; page += 1) {
      const syncPayload = buildSyncRequestPayload({
        businessId,
        deviceId,
        cursor: nextCursor,
        events: page === 0 ? events : [],
      });

      const ctrl1 = new AbortController();
      const t1 = setTimeout(() => ctrl1.abort(), SYNC_REQUEST_TIMEOUT_MS);
      let res = await fetch(`${getApiUrl()}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(syncPayload),
        signal: ctrl1.signal,
      });
      clearTimeout(t1);

      if (res.status === 401) {
        const refreshed = await tryRefreshToken();
        if (!refreshed) {
          await clearTokens();
          notifySessionInvalidated('Authentication expired');
          return { success: false, error: 'Authentication expired' };
        }
        token = (await getAccessToken())!;
        const ctrl2 = new AbortController();
        const t2 = setTimeout(() => ctrl2.abort(), SYNC_REQUEST_TIMEOUT_MS);
        res = await fetch(`${getApiUrl()}/sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(syncPayload),
          signal: ctrl2.signal,
        });
        clearTimeout(t2);
      }

      if (!res.ok) throw new Error(`Sync failed: ${res.status}`);

      const syncResponse: any = await res.json();
      nextCursor = syncResponse.cursor ?? nextCursor;

      if (page === 0 && Array.isArray(syncResponse.results) && events.length > 0) {
        const mappedResults: SyncEventResult[] = syncResponse.results.map((result: any) => ({
          eventId: String(result?.eventId || result?.event_id || ''),
          status: result?.status,
          errorCode: result?.errorCode,
          message: result?.message,
          conflict: result?.conflict,
        }));
        ackLastSeq = Math.max(ackLastSeq, handlePushResults(events, mappedResults));
      } else if (page === 0 && syncResponse.ack?.last_seq_accepted) {
        ackLastSeq = Math.max(ackLastSeq, Number(syncResponse.ack.last_seq_accepted || 0));
        if (ackLastSeq > 0) {
          run(
            `UPDATE sync_outbox
             SET status = 'sent',
                 server_ack_at = ?,
                 next_retry_at = NULL,
                 last_error = NULL,
                 last_error_code = NULL,
                 last_error_message = NULL
             WHERE seq <= ? AND status IN ('sending', 'pending', 'failed')`,
            [nowIso(), ackLastSeq]
          );
          run("DELETE FROM sync_outbox WHERE status = 'sent'");
        }
      }

      if (syncResponse.events?.length > 0) {
        applyRemoteEventsWithRetry(syncResponse.events);
        for (const remoteEvent of syncResponse.events) {
          let payload: any = null;
          try {
            payload = typeof remoteEvent.payload_json === 'string'
              ? JSON.parse(remoteEvent.payload_json)
              : remoteEvent.payload_json;
          } catch {}
          appendActivityLog('pull', remoteEvent.event_id, remoteEvent.event_type, payload, `Pulled: ${summarizeEvent(remoteEvent.event_type, payload)}`);
        }
        appliedAnyRemoteEvents = true;
      }

      if (!syncResponse.events?.length || syncResponse.events.length < REMOTE_PAGE_SIZE) {
        break;
      }
    }

    if (appliedAnyRemoteEvents) {
      backfillSaleItemCostsAndProfit();
    }
    await ensureOneTimeInventoryRebuildRepair(businessId);
    dedupeProductsByNaturalKey(businessId);
    recalculateProductQuantitiesFromVariants(businessId);
    repairCustomerProjectionLocal(businessId);
    console.log('[SYNC] About to rebuildDashboardStatsFromReadModels...');
    rebuildDashboardStatsFromReadModels();
    console.log('[SYNC] rebuildDashboardStatsFromReadModels complete');

    const syncedAt = nowIso();
    const readyAfterSync = getReadyOutboxCount();
    const failedAfterSync = getOne<{ c: number }>("SELECT COUNT(*) as c FROM sync_outbox WHERE status = 'failed'")?.c ?? 0;

    run(
      `UPDATE sync_state
       SET cursor = ?,
           last_cursor = ?,
           last_sync_at = ?,
           last_seq_sent = CASE WHEN ? > last_seq_sent THEN ? ELSE last_seq_sent END,
           last_successful_sync_at = CASE WHEN ? = 0 AND ? = 0 THEN ? ELSE last_successful_sync_at END,
           last_sync_error = CASE WHEN ? = 0 AND ? = 0 THEN NULL ELSE last_sync_error END
       WHERE id = 1`,
      [nextCursor, nextCursor, syncedAt, ackLastSeq, ackLastSeq, readyAfterSync, failedAfterSync, syncedAt, readyAfterSync, failedAfterSync]
    );

    notifyStatusChanged();
    return { success: true };
  } catch (err: any) {
    const message = err?.message || 'Sync failed';
    if (/network|timeout|fetch|abort/i.test(String(message).toLowerCase())) {
      lastKnownOnline = false;
    }
    setFailedStateForSending(message, 'SYNC_ERROR');
    run('UPDATE sync_state SET last_sync_error = ? WHERE id = 1', [message]);
    return { success: false, error: message };
  } finally {
    releaseSyncLock(lockToken);
    isSyncing = false;
    activeLockToken = null;
    notifyStatusChanged();
  }
}

// ============================================
// Apply Remote Events
// ============================================

function applyRemoteEvent(event: any): void {
  const existsRow = getOne<{ event_id: string }>('SELECT event_id FROM applied_events WHERE event_id = ?', [event.event_id]);
  if (existsRow) return;

  const payload = typeof event.payload_json === 'string' ? JSON.parse(event.payload_json) : event.payload_json;
  const remoteBusinessId = event.business_id || payload?.business_id || '';
  if (remoteBusinessId) {
    ensureBusinessExists(remoteBusinessId);
  }

  switch (event.event_type) {
    case 'CUSTOMER_CREATED': applyCustomerCreated(payload); break;
    case 'CUSTOMER_UPDATED': applyCustomerUpdated(payload); break;
    case 'CUSTOMER_BLOCKED': applyCustomerBlocked(payload); break;
    case 'PAYMENT_RECORDED': applyPaymentRecorded(payload); break;
    case 'BUSINESS_UPDATED': applyBusinessUpdated(payload); break;
    case 'PAYMENT_DETAILS_UPDATED': applyPaymentDetailsUpdated(payload); break;
    case 'USER_CREATED': applyUserCreated(payload); break;
    case 'VARIANT_LABEL_CREATED': applyVariantLabelCreated(payload); break;
    case 'VARIANT_LABEL_DEACTIVATED': applyVariantLabelDeactivated(payload); break;
    case 'SALE_CREATED': applySaleCreated(payload); break;
    case 'SALE_RETURNED': applySaleReturned(payload); break;
    case 'SALE_VOIDED': applySaleVoided(payload); break;
    case 'CORRECTION_RECORDED': applyCorrectionRecorded(payload); break;
    case 'INVENTORY_MOVEMENT_CREATED': applyInventoryMovement(payload, remoteBusinessId); break;
    case 'DEVICE_REVOKED': applyDeviceRevoked(payload); break;
    case 'PRODUCT_CREATED': applyProductCreated(payload); break;
    case 'PRODUCT_UPDATED': applyProductUpdated(payload); break;
    case 'PRODUCT_VARIANT_CREATED': applyProductVariantCreated(payload); break;
    case 'PRODUCT_VARIANT_UPDATED': applyProductVariantUpdated(payload); break;
    case 'ENGINE_TYPE_CREATED': applyEngineTypeCreated(payload); break;
    case 'ENGINE_TYPE_UPDATED': applyEngineTypeUpdated(payload); break;
    case 'ENGINE_TYPE_DEACTIVATED': applyEngineTypeDeactivated(payload); break;
    case 'SET_CREATED': applySetCreated(payload); break;
    case 'SET_UPDATED': applySetUpdated(payload); break;
    case 'EMPLOYEE_DEACTIVATED': applyEmployeeDeactivated(payload); break;
    case 'EMPLOYEE_REACTIVATED': applyEmployeeReactivated(payload); break;
    case 'INVENTORY_RESET_ALL': applyInventoryResetAll(payload); break;
    case 'INVENTORY_RESET_APPLIED': applyInventoryResetApplied(payload); break;
    case 'SETTINGS_UPDATED': applySettingsUpdated(payload); break;
  }

  insertAppliedEvent(event.event_id, 'pull_apply');
}

function applyBusinessUpdated(p: any): void {
  if (!p?.business_id) return;
  ensureBusinessExists(p.business_id, p.name || 'My Business');
  run(
    `UPDATE businesses
     SET name = COALESCE(?, name),
         address_street = COALESCE(?, address_street),
         address_city = COALESCE(?, address_city),
         address_state = COALESCE(?, address_state),
         phone = COALESCE(?, phone),
         email = COALESCE(?, email),
         updated_at = COALESCE(?, updated_at)
     WHERE id = ?`,
    [
      p.name ?? null,
      p.address_street ?? null,
      p.address_city ?? null,
      p.address_state ?? null,
      p.phone ?? null,
      p.email ?? null,
      p.updated_at ?? new Date().toISOString(),
      p.business_id,
    ]
  );
}

function applyPaymentDetailsUpdated(p: any): void {
  if (!p?.business_id) return;
  run(
    `INSERT OR REPLACE INTO payment_details (
       id, business_id, bank_name, account_number, account_name, notes, created_at, updated_at
     ) VALUES (
       COALESCE((SELECT id FROM payment_details WHERE business_id = ?), ?),
       ?, ?, ?, ?, COALESCE(?, (SELECT notes FROM payment_details WHERE business_id = ?), ''),
       COALESCE((SELECT created_at FROM payment_details WHERE business_id = ?), CURRENT_TIMESTAMP),
       CURRENT_TIMESTAMP
     )`,
    [
      p.business_id,
      `pd-${p.business_id}`,
      p.business_id,
      p.bank_name ?? null,
      p.account_number ?? null,
      p.account_name ?? null,
      p.notes ?? null,
      p.business_id,
      p.business_id,
    ]
  );
}

function applyUserCreated(p: any): void {
  if (!p?.user_id || !p?.business_id) return;
  ensureBusinessExists(p.business_id);
  const role = String(p.role || 'employee').toLowerCase() === 'owner' ? 'owner' : 'employee';
  run(
    `INSERT OR REPLACE INTO users (id, business_id, full_name, email, phone, password_hash, role, is_active, created_at, updated_at)
     VALUES (
       ?,
       ?,
       COALESCE(?, COALESCE((SELECT full_name FROM users WHERE id = ?), 'Synced User')),
       COALESCE(?, (SELECT email FROM users WHERE id = ?)),
       COALESCE(?, (SELECT phone FROM users WHERE id = ?)),
       COALESCE((SELECT password_hash FROM users WHERE id = ?), 'synced-placeholder'),
       ?,
       COALESCE(?, 1),
       COALESCE(?, (SELECT created_at FROM users WHERE id = ?), CURRENT_TIMESTAMP),
       CURRENT_TIMESTAMP
     )`,
    [
      p.user_id,
      p.business_id,
      p.full_name || null, p.user_id,
      p.email || null, p.user_id,
      p.phone || null, p.user_id,
      p.user_id,
      role,
      p.is_active === undefined ? 1 : (p.is_active ? 1 : 0),
      p.created_at || null, p.user_id,
    ]
  );
}

function applyVariantLabelCreated(p: any): void {
  if (!p?.business_id || !p?.label) return;
  ensureBusinessExists(p.business_id);
  run(
    `INSERT OR REPLACE INTO business_variant_labels
      (id, business_id, label, numeric_value, is_active, created_at, updated_at)
     VALUES (
      COALESCE(?, (SELECT id FROM business_variant_labels WHERE business_id = ? AND label = ?), ?),
      ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), CURRENT_TIMESTAMP
     )`,
    [
      p.id || null,
      p.business_id,
      p.label,
      generateUUID(),
      p.business_id,
      p.label,
      p.numeric_value ?? null,
      p.is_active === undefined ? 1 : (p.is_active ? 1 : 0),
      p.created_at || null,
    ]
  );
}

function applyVariantLabelDeactivated(p: any): void {
  if (!p?.business_id || !p?.label) return;
  run(
    `UPDATE business_variant_labels
     SET is_active = 0, updated_at = COALESCE(?, CURRENT_TIMESTAMP)
     WHERE business_id = ? AND label = ?`,
    [p.updated_at || null, p.business_id, p.label]
  );
}

function applyRemoteEventsWithRetry(events: any[]): void {
  const ordered = [...events].sort((a, b) => (EVENT_APPLY_ORDER[a.event_type] ?? 999) - (EVENT_APPLY_ORDER[b.event_type] ?? 999));
  let pending = ordered;
  let lastError: Error | null = null;

  for (let pass = 0; pass < 3 && pending.length > 0; pass += 1) {
    const nextPending: any[] = [];
    let appliedCount = 0;

    for (const event of pending) {
      try {
        applyRemoteEvent(event);
        appliedCount += 1;
      } catch (err: any) {
        lastError = new Error(`Apply failed for ${event.event_type} (${event.event_id}): ${err?.message || String(err)}`);
        nextPending.push(event);
      }
    }

    pending = nextPending;
    if (pending.length === 0) return;
    if (appliedCount === 0) break;
  }

  if (pending.length > 0) {
    throw lastError || new Error('Failed to apply remote events due to unresolved dependency order.');
  }
}

async function replayCustomerHistoryFromServerForRepair(): Promise<number> {
  const authRow = getOne<{ business_id: string }>('SELECT business_id FROM cached_auth WHERE id = 1');
  const businessId = authRow?.business_id || '';
  if (!businessId) return 0;
  const deviceId = getRepairPullDeviceId();

  let cursor = '';
  let applied = 0;
  for (let page = 0; page < REPAIR_MAX_REMOTE_PAGES; page += 1) {
    const response = await fetchWithAuth('/sync', {
      method: 'POST',
      body: JSON.stringify({
        ...buildSyncRequestPayload({
          businessId,
          deviceId,
          cursor,
          events: [],
        }),
      }),
    });
    const changes = Array.isArray(response?.events) ? response.events : [];
    if (changes.length === 0) break;

    const customerEvents = changes.filter((event: any) =>
      CUSTOMER_REPAIR_EVENT_TYPES.has(String(event?.event_type || ''))
    );
    if (customerEvents.length > 0) {
      applyRemoteEventsWithRetry(customerEvents);
      applied += customerEvents.length;
    }

    const nextCursor = String(response?.cursor || cursor || '');
    if (!nextCursor || nextCursor === cursor) break;
    cursor = nextCursor;
    if (changes.length < REMOTE_PAGE_SIZE) break;
  }
  return applied;
}

function getRepairPullDeviceId(): string {
  return `repair-shadow-${getDeviceId()}`;
}

function rowExists(sql: string, params: any[] = []): boolean {
  return !!getOne(sql, params);
}

function tableExists(tableName: string): boolean {
  return !!getOne<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
    [tableName]
  );
}

function tableHasColumn(tableName: string, columnName: string): boolean {
  if (!tableExists(tableName)) return false;
  try {
    const columns = query<{ name: string }>(`PRAGMA table_info(${tableName})`);
    return columns.some((column) => String(column.name) === columnName);
  } catch {
    return false;
  }
}

function ensureUserExists(userId: string | null | undefined, businessId: string, role: string, fallbackName?: string): void {
  const id = (userId || '').trim();
  if (!id) return;
  ensureBusinessExists(businessId);
  const existing = getOne<{ full_name: string; role: string }>('SELECT full_name, role FROM users WHERE id = ?', [id]);
  if (existing) {
    const currentName = String(existing.full_name || '').trim().toLowerCase();
    const nextName = String(fallbackName || '').trim();
    const shouldUpgradeName = !!nextName && (!currentName || currentName === 'synced user' || currentName === 'unknown user');
    const nextRole = role === 'owner' ? 'owner' : 'employee';
    if (shouldUpgradeName || (String(existing.role || '').toLowerCase() !== nextRole && String(existing.role || '').toLowerCase() !== 'owner')) {
      run(
        `UPDATE users
         SET full_name = CASE
               WHEN ? <> '' AND (full_name IS NULL OR TRIM(full_name) = '' OR LOWER(TRIM(full_name)) IN ('synced user','unknown user'))
               THEN ?
               ELSE full_name
             END,
             role = CASE WHEN role = 'owner' THEN 'owner' ELSE ? END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [nextName, nextName, nextRole, id]
      );
      if (nextName) {
        run(
          `UPDATE sales
           SET created_by_name = ?
           WHERE created_by = ?
             AND (created_by_name IS NULL OR TRIM(created_by_name) = '' OR LOWER(TRIM(created_by_name)) IN ('unknown user','synced user'))`,
          [nextName, id]
        );
      }
    }
    return;
  }
  run(
    'INSERT INTO users (id, business_id, full_name, email, phone, password_hash, role, is_active) VALUES (?, ?, ?, NULL, NULL, ?, ?, 1)',
    [id, businessId, fallbackName || 'Synced User', 'synced-placeholder', role === 'owner' ? 'owner' : 'employee']
  );
}

function applyCustomerCreated(p: any): string {
  if (!p?.customer_id || !p?.business_id || !p?.name) return '';
  const existingByName = getOne<{ id: string }>(
    `SELECT id
     FROM customers
     WHERE business_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))
     ORDER BY
       CASE WHEN COALESCE(is_blocked, 0) = 0 THEN 0 ELSE 1 END,
       COALESCE(credit_balance, 0) DESC,
       datetime(COALESCE(created_at, CURRENT_TIMESTAMP)) ASC,
       id ASC
     LIMIT 1`,
    [p.business_id, p.name]
  );
  const resolvedCustomerId = existingByName?.id || String(p.customer_id);

  if (existingByName?.id && existingByName.id !== p.customer_id) {
    run('UPDATE sales SET customer_id = ? WHERE customer_id = ?', [resolvedCustomerId, p.customer_id]);
    run('UPDATE customer_ledger SET customer_id = ? WHERE customer_id = ?', [resolvedCustomerId, p.customer_id]);
    run('UPDATE payments SET customer_id = ? WHERE customer_id = ?', [resolvedCustomerId, p.customer_id]);
  }

  run(
    `INSERT OR IGNORE INTO customers
      (id, business_id, name, phone, business_name, address, is_active, is_blocked, credit_limit, credit_balance, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT credit_balance FROM customers WHERE id = ?), 0), ?, ?)`,
    [
      resolvedCustomerId,
      p.business_id,
      p.name,
      p.phone ?? null,
      p.business_name ?? null,
      p.address ?? null,
      p.is_active === false ? 0 : 1,
      p.is_blocked ? 1 : 0,
      Number(p.credit_limit ?? 0) || 0,
      resolvedCustomerId,
      p.created_at || new Date().toISOString(),
      p.created_at || new Date().toISOString(),
    ]
  );
  run(
    `UPDATE customers
     SET name = COALESCE(NULLIF(?, ''), name),
         phone = COALESCE(?, phone),
         business_name = COALESCE(?, business_name),
         address = COALESCE(?, address),
         is_active = COALESCE(?, is_active),
         is_blocked = COALESCE(?, is_blocked),
         credit_limit = COALESCE(?, credit_limit),
         updated_at = COALESCE(?, updated_at)
     WHERE id = ? AND business_id = ?`,
    [
      p.name,
      p.phone ?? null,
      p.business_name ?? null,
      p.address ?? null,
      typeof p.is_active === 'boolean' ? (p.is_active ? 1 : 0) : null,
      typeof p.is_blocked === 'boolean' ? (p.is_blocked ? 1 : 0) : null,
      typeof p.credit_limit === 'number' ? p.credit_limit : null,
      p.created_at || new Date().toISOString(),
      resolvedCustomerId,
      p.business_id,
    ]
  );
  return resolvedCustomerId;
}

function applyCustomerUpdated(p: any): void {
  if (!p?.customer_id || !p?.business_id) return;
  const creditLimit = toNullableFiniteNumber(p.credit_limit);
  // Do NOT accept credit_balance from remote events — the local ledger is the
  // sole source of truth for credit_balance.  postPullRecompute derives it from
  // SUM(customer_ledger.balance_delta).  Accepting a remote value would overwrite
  // the locally-computed balance with a potentially stale snapshot from another device.
  run(
    `UPDATE customers
     SET name = COALESCE(NULLIF(?, ''), name),
         phone = COALESCE(?, phone),
         business_name = COALESCE(?, business_name),
         address = COALESCE(?, address),
         is_active = COALESCE(?, is_active),
         is_blocked = COALESCE(?, is_blocked),
         credit_limit = COALESCE(?, credit_limit),
         updated_at = COALESCE(?, CURRENT_TIMESTAMP)
     WHERE id = ? AND business_id = ?`,
    [
      p.name ?? '',
      p.phone ?? null,
      p.business_name ?? null,
      p.address ?? null,
      typeof p.is_active === 'boolean' ? (p.is_active ? 1 : 0) : null,
      typeof p.is_blocked === 'boolean' ? (p.is_blocked ? 1 : 0) : null,
      creditLimit,
      p.updated_at || new Date().toISOString(),
      p.customer_id,
      p.business_id,
    ]
  );
}

function applyCustomerBlocked(p: any): void {
  if (!p?.customer_id || !p?.business_id) return;
  run(
    `UPDATE customers
     SET is_blocked = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP)
     WHERE id = ? AND business_id = ?`,
    [p.is_blocked ? 1 : 0, p.updated_at || new Date().toISOString(), p.customer_id, p.business_id]
  );
}

function toNullableFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const normalized = value.replace(/,/g, '').trim();
    if (!normalized) return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function applyPaymentRecorded(p: any): void {
  if (!p?.payment_id || !p?.business_id || !p?.customer_id) return;
  const amount = Math.max(0, Number(p.amount || 0));
  if (amount <= 0) return;

  const exists = getOne<{ id: string }>('SELECT id FROM payments WHERE id = ? LIMIT 1', [p.payment_id]);
  if (exists) return;

  let resolvedCustomerId = String(p.customer_id);
  let customer = getOne<{ id: string; credit_balance: number; is_blocked: number }>(
    'SELECT id, COALESCE(credit_balance, 0) AS credit_balance, COALESCE(is_blocked, 0) AS is_blocked FROM customers WHERE id = ? AND business_id = ? LIMIT 1',
    [resolvedCustomerId, p.business_id]
  );
  const initialBalance = Number(customer?.credit_balance || 0);
  if (p.customer_name && (!customer || initialBalance <= 0)) {
    const byName = getOne<{ id: string }>(
      `SELECT id
       FROM customers
       WHERE business_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))
       ORDER BY
         CASE WHEN COALESCE(is_blocked, 0) = 0 THEN 0 ELSE 1 END,
         COALESCE(credit_balance, 0) DESC,
         datetime(COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)) DESC,
         id ASC
       LIMIT 1`,
      [p.business_id, p.customer_name]
    );
    if (byName?.id) {
      resolvedCustomerId = String(byName.id);
      customer = getOne<{ id: string; credit_balance: number; is_blocked: number }>(
        'SELECT id, COALESCE(credit_balance, 0) AS credit_balance, COALESCE(is_blocked, 0) AS is_blocked FROM customers WHERE id = ? AND business_id = ? LIMIT 1',
        [resolvedCustomerId, p.business_id]
      );
    }
  }
  if (!customer && p.customer_name && String(p.customer_name).trim()) {
    const createdId = applyCustomerCreated({
      customer_id: resolvedCustomerId,
      business_id: p.business_id,
      name: String(p.customer_name).trim(),
      created_at: p.created_at || new Date().toISOString(),
    });
    resolvedCustomerId = createdId || resolvedCustomerId;
    customer = getOne<{ id: string; credit_balance: number; is_blocked: number }>(
      'SELECT id, COALESCE(credit_balance, 0) AS credit_balance, COALESCE(is_blocked, 0) AS is_blocked FROM customers WHERE id = ? AND business_id = ? LIMIT 1',
      [resolvedCustomerId, p.business_id]
    );
  }
  if (!customer) {
    throw new Error(`dependency_missing:customer:${String(resolvedCustomerId || p.customer_id || '')}`);
  }
  if (Number(customer.is_blocked || 0) === 1) return;

  // Always record payment with the full amount. postPullRecompute will
  // recalculate the canonical credit_balance from ledger SUM, so we don't
  // need to clip to the current (possibly stale) balance.
  const previousBalance = Number(customer.credit_balance || 0);
  const nextBalance = Math.max(0, previousBalance - amount);

  run(
    `INSERT OR IGNORE INTO payments (id, business_id, customer_id, amount, payment_method, note, recorded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      p.payment_id,
      p.business_id,
      resolvedCustomerId,
      amount,
      p.payment_method || 'Cash',
      p.note || null,
      p.recorded_by_user_id || null,
      p.created_at || new Date().toISOString(),
    ]
  );

  const ledgerExists = getOne<{ id: string }>(
    "SELECT id FROM customer_ledger WHERE business_id = ? AND customer_id = ? AND reference_type = 'payment' AND reference_id = ? LIMIT 1",
    [p.business_id, resolvedCustomerId, p.payment_id]
  );
  if (!ledgerExists) {
    run(
      `INSERT INTO customer_ledger
        (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
       VALUES (?, ?, ?, 'payment', ?, ?, ?, 'payment', ?, ?, ?, ?)`,
      [
        generateUUID(),
        p.business_id,
        resolvedCustomerId,
        amount,
        -amount,
        nextBalance,
        p.payment_id,
        p.note || 'Payment received',
        p.recorded_by_user_id || null,
        p.created_at || new Date().toISOString(),
      ]
    );
  }

  run(
    'UPDATE customers SET credit_balance = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ? AND business_id = ?',
    [nextBalance, p.created_at || new Date().toISOString(), resolvedCustomerId, p.business_id]
  );
}

function appendCustomerLedgerForSale(p: any): void {
  const customerId = p?.customer_id ? String(p.customer_id) : '';
  if (!customerId) return;
  const customer = getOne<{ id: string; is_blocked: number; credit_balance: number }>(
    'SELECT id, is_blocked, COALESCE(credit_balance, 0) as credit_balance FROM customers WHERE id = ? AND business_id = ? LIMIT 1',
    [customerId, p.business_id]
  );
  if (!customer) {
    if (p.customer_name && String(p.customer_name).trim()) {
      applyCustomerCreated({
        customer_id: customerId,
        business_id: p.business_id,
        name: String(p.customer_name).trim(),
        created_at: p.created_at,
      });
    } else {
      return;
    }
  }
  const blocked = getOne<{ is_blocked: number }>('SELECT is_blocked FROM customers WHERE id = ? AND business_id = ?', [customerId, p.business_id]);
  if ((blocked?.is_blocked ?? 0) === 1) return;

  const existingEntry = getOne<{ id: string }>(
    "SELECT id FROM customer_ledger WHERE business_id = ? AND customer_id = ? AND reference_type = 'sale' AND reference_id = ? LIMIT 1",
    [p.business_id, customerId, p.sale_id]
  );
  if (existingEntry) return;

  const paymentMethod = String(p.payment_method ?? p.paymentMethod ?? '').toLowerCase();
  const total = Number(p.totals?.total ?? p.total ?? 0) || 0;
  const delta = paymentMethod.includes('credit') ? total : 0;
  const currentBalance = getOne<{ credit_balance: number }>(
    'SELECT COALESCE(credit_balance, 0) as credit_balance FROM customers WHERE id = ?',
    [customerId]
  )?.credit_balance ?? 0;
  const nextBalance = currentBalance + delta;

  run(
    `INSERT INTO customer_ledger
      (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
     VALUES (?, ?, ?, 'purchase', ?, ?, ?, 'sale', ?, ?, ?, ?)`,
    [
      generateUUID(),
      p.business_id,
      customerId,
      total,
      delta,
      nextBalance,
      p.sale_id,
      paymentMethod === 'credit' ? 'Credit sale' : 'Sale',
      p.sold_by_user_id || null,
      p.created_at || new Date().toISOString(),
    ]
  );
  run(
    'UPDATE customers SET credit_balance = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ?',
    [nextBalance, p.created_at || new Date().toISOString(), customerId]
  );
}

function applySaleCreated(p: any): void {
  const saleExists = !!getOne('SELECT 1 FROM sales WHERE id = ?', [p.sale_id]);
  const itemsExist = !!getOne('SELECT 1 FROM sale_items WHERE sale_id = ?', [p.sale_id]);
  if (saleExists && itemsExist) return;

  ensureBusinessExists(p.business_id);
  ensureUserExists(p.sold_by_user_id, p.business_id, p.sold_by_role, p.created_by_name || p.sold_by_name);
  let resolvedCustomerId: string | null = p.customer_id ?? null;
  if (p.customer_id && p.customer_name) {
    resolvedCustomerId = applyCustomerCreated({
      customer_id: p.customer_id,
      business_id: p.business_id,
      name: p.customer_name,
      created_at: p.created_at,
    });
  }

  if (!saleExists) {
    run(`INSERT INTO sales (id, business_id, customer_id, customer_name, subtotal, total, payment_method, created_by, created_by_name, created_by_role, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [p.sale_id, p.business_id, resolvedCustomerId ?? null, p.customer_name ?? null,
       p.totals?.subtotal ?? p.total ?? 0,
       p.totals?.total ?? p.total ?? p.totals?.subtotal ?? 0,
       (p.payment_method ?? p.paymentMethod ?? null), p.sold_by_user_id, p.sold_by_name || '', p.sold_by_role, p.created_at]);
  }

  if (itemsExist) {
    appendCustomerLedgerForSale({ ...p, customer_id: resolvedCustomerId });
    return;
  }
  for (const item of (p.items || [])) {
    const productId = item.product_id && rowExists('SELECT 1 FROM products WHERE id = ?', [item.product_id]) ? item.product_id : null;
    const setId = item.set_id && rowExists('SELECT 1 FROM sets WHERE id = ?', [item.set_id]) ? item.set_id : null;
    let costTotal = typeof item.cost_total === 'number' ? item.cost_total : 0;
    if (!(typeof item.cost_total === 'number')) {
      if (productId) {
        const product = getOne<{ cost_price: number }>('SELECT cost_price FROM products WHERE id = ?', [productId]);
        costTotal = (product?.cost_price ?? 0) * item.qty;
      } else if (setId) {
        const setCost = getOne<{ cost_total: number }>(
          `SELECT COALESCE(SUM(si.qty_required * p.cost_price), 0) as cost_total
           FROM set_items si
           JOIN products p ON p.id = si.product_id
           WHERE si.set_id = ?`,
          [setId]
        );
        costTotal = (setCost?.cost_total ?? 0) * item.qty;
      }
    }
    const profitTotal = typeof item.profit_total === 'number'
      ? item.profit_total
      : (item.line_total ?? 0) - costTotal;
    run(`INSERT INTO sale_items (id, sale_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        generateUUID(),
        p.sale_id,
        productId,
        setId,
        item.variant_id ?? null,
        item.qty,
        item.unit_price,
        item.line_total,
        costTotal,
        profitTotal,
        item.name,
        p.created_at,
      ]);
  }

  const existingInvoice = getOne('SELECT 1 FROM invoices WHERE sale_id = ?', [p.sale_id]);
  if (!existingInvoice) {
    run(
      `INSERT OR IGNORE INTO invoices (id, business_id, sale_id, invoice_number, created_at)
       SELECT ?, ?, ?, COALESCE(MAX(invoice_number), 0) + 1, ?
       FROM invoices WHERE business_id = ?`,
      [generateUUID(), p.business_id, p.sale_id, p.created_at || new Date().toISOString(), p.business_id]
    );
  }

  appendCustomerLedgerForSale({ ...p, customer_id: resolvedCustomerId });
}

function applySaleReversalCommon(params: {
  reversalId: string;
  businessId: string;
  saleId: string;
  customerId?: string | null;
  customerName?: string | null;
  returnType: 'refund' | 'void';
  note?: string | null;
  createdByUserId: string;
  createdByName?: string | null;
  createdAt: string;
  totalRefund: number;
  items: any[];
}): void {
  if (getOne('SELECT 1 FROM sale_returns WHERE id = ? LIMIT 1', [params.reversalId])) return;

  const hasSalesStatusColumn = tableHasColumn('sales', 'status');
  const sale = hasSalesStatusColumn
    ? getOne<{ customer_id: string | null; customer_name: string | null; status: string | null }>(
        "SELECT customer_id, customer_name, COALESCE(status, 'COMPLETED') as status FROM sales WHERE id = ? AND business_id = ? LIMIT 1",
        [params.saleId, params.businessId]
      )
    : getOne<{ customer_id: string | null; customer_name: string | null }>(
        'SELECT customer_id, customer_name FROM sales WHERE id = ? AND business_id = ? LIMIT 1',
        [params.saleId, params.businessId]
      );
  if (!sale) {
    throw new Error(`dependency_missing:sale:${params.saleId}`);
  }

  const saleStatus = hasSalesStatusColumn
    ? String((sale as { status?: string | null }).status || 'COMPLETED').toUpperCase()
    : 'COMPLETED';
  if (saleStatus === 'VOID') return;

  const createdByUserId = String(params.createdByUserId || '').trim();
  if (createdByUserId) {
    ensureUserExists(createdByUserId, params.businessId, 'employee', params.createdByName || undefined);
  }

  const candidateCustomerId = params.customerId || sale.customer_id || null;
  let resolvedCustomerId = candidateCustomerId;
  const resolvedCustomerName = params.customerName || sale.customer_name || null;
  if (resolvedCustomerId && resolvedCustomerName) {
    applyCustomerCreated({
      customer_id: resolvedCustomerId,
      business_id: params.businessId,
      name: resolvedCustomerName,
      created_at: params.createdAt,
    });
  }
  if (resolvedCustomerId && !rowExists('SELECT 1 FROM customers WHERE id = ? AND business_id = ?', [resolvedCustomerId, params.businessId])) {
    resolvedCustomerId = null;
  }

  const soldQtyBySaleItem = new Map<string, number>();
  const soldQtyRows = query<{ id: string; quantity: number }>(
    'SELECT id, COALESCE(quantity, 0) as quantity FROM sale_items WHERE sale_id = ?',
    [params.saleId]
  );
  for (const row of soldQtyRows) {
    soldQtyBySaleItem.set(String(row.id), Number(row.quantity || 0));
  }

  const returnedQtyBySaleItem = new Map<string, number>();
  const returnedQtyRows = query<{ sale_item_id: string; returned_qty: number }>(
    `SELECT sri.sale_item_id, COALESCE(SUM(sri.quantity), 0) as returned_qty
     FROM sale_return_items sri
     JOIN sale_returns sr ON sr.id = sri.return_id
     WHERE sr.sale_id = ?
       AND sri.sale_item_id IS NOT NULL
     GROUP BY sri.sale_item_id`,
    [params.saleId]
  );
  for (const row of returnedQtyRows) {
    if (row.sale_item_id) {
      returnedQtyBySaleItem.set(String(row.sale_item_id), Number(row.returned_qty || 0));
    }
  }

  const getVariantLabelFromName = (name?: string | null): string | null => {
    const match = String(name || '').match(/\(([^()]+)\)\s*$/);
    const label = match?.[1]?.trim();
    return label || null;
  };

  const resolveVariantId = (productId: string, preferredVariantId: string | null, preferredLabel: string | null): string | null => {
    if (preferredVariantId) {
      const byId = getOne<{ variant_id: string }>(
        'SELECT variant_id FROM product_variants WHERE variant_id = ? AND product_id = ? LIMIT 1',
        [preferredVariantId, productId]
      );
      if (byId?.variant_id) return String(byId.variant_id);
    }

    if (preferredLabel) {
      const byLabel = getOne<{ variant_id: string }>(
        'SELECT variant_id FROM product_variants WHERE product_id = ? AND business_id = ? AND label = ? LIMIT 1',
        [productId, params.businessId, preferredLabel]
      );
      if (byLabel?.variant_id) return String(byLabel.variant_id);
    }

    const std = getOne<{ variant_id: string }>(
      'SELECT variant_id FROM product_variants WHERE product_id = ? AND business_id = ? AND label = ? LIMIT 1',
      [productId, params.businessId, 'STD']
    );
    return std?.variant_id ? String(std.variant_id) : null;
  };

  const restoreProductStock = (
    productId: string,
    qty: number,
    preferredVariantId: string | null,
    preferredVariantLabel: string | null,
    perUnitCost: number | null
  ): void => {
    if (qty <= 0) return;
    if (!rowExists('SELECT 1 FROM products WHERE id = ?', [productId])) return;

    const prevQty = getOne<{ quantity: number }>(
      'SELECT COALESCE(quantity, 0) as quantity FROM products WHERE id = ? LIMIT 1',
      [productId]
    )?.quantity ?? 0;

    const variantId = resolveVariantId(productId, preferredVariantId, preferredVariantLabel);
    if (variantId) {
      run(
        'UPDATE product_variants SET quantity = COALESCE(quantity, 0) + ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
        [qty, variantId]
      );
      run(
        `UPDATE products
         SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [productId, productId]
      );
    } else {
      run(
        'UPDATE products SET quantity = COALESCE(quantity, 0) + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [qty, productId]
      );
    }

    const aggregatedQty = getOne<{ qty: number }>(
      'SELECT COALESCE(SUM(quantity), 0) as qty FROM product_variants WHERE product_id = ? AND is_active = 1',
      [productId]
    )?.qty;
    const nextQty = Number.isFinite(Number(aggregatedQty)) ? Number(aggregatedQty) : (Number(prevQty || 0) + qty);
    run('UPDATE products SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [nextQty, productId]);

    run(
      `INSERT INTO inventory_logs
        (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
       VALUES (?, ?, 'added', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        generateUUID(),
        productId,
        qty,
        Number(prevQty || 0),
        Number(nextQty || 0),
        createdByUserId || 'system-sync',
        params.createdByName || '',
        `${params.returnType === 'void' ? 'Sale void' : 'Sale return'} #${params.saleId.slice(0, 8)}`,
        variantId,
        params.createdAt,
      ]
    );

    let resolvedUnitCost = Number(perUnitCost);
    if (!Number.isFinite(resolvedUnitCost) || resolvedUnitCost < 0) {
      resolvedUnitCost = Number(
        getOne<{ cost_price: number }>(
          'SELECT COALESCE(cost_price, 0) as cost_price FROM products WHERE id = ? LIMIT 1',
          [productId]
        )?.cost_price ?? 0
      );
    }

    run(
      `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        generateUUID(),
        params.businessId,
        productId,
        qty,
        qty,
        Math.max(0, Number(resolvedUnitCost || 0)),
        params.createdAt,
      ]
    );
  };

  run(
    `INSERT INTO sale_returns
      (id, business_id, sale_id, customer_id, return_type, total_refund, note, created_by, created_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      params.reversalId,
      params.businessId,
      params.saleId,
      resolvedCustomerId || null,
      params.returnType,
      Number(params.totalRefund || 0),
      params.note || null,
      createdByUserId || null,
      params.createdByName || null,
      params.createdAt,
    ]
  );

  let computedRefund = 0;
  let appliedItemCount = 0;
  for (const item of params.items || []) {
    const requestedQty = Math.max(0, Number(item.qty || 0));
    if (requestedQty <= 0) continue;

    const incomingSaleItemId = item.sale_item_id ? String(item.sale_item_id) : null;
    const resolvedProductId = item.product_id && rowExists('SELECT 1 FROM products WHERE id = ?', [item.product_id])
      ? String(item.product_id)
      : null;
    const resolvedSetId = item.set_id && rowExists('SELECT 1 FROM sets WHERE id = ?', [item.set_id])
      ? String(item.set_id)
      : null;
    const incomingVariantId = item.variant_id ? String(item.variant_id) : null;
    const resolvedVariantId = incomingVariantId && rowExists('SELECT 1 FROM product_variants WHERE variant_id = ?', [incomingVariantId])
      ? incomingVariantId
      : null;

    let resolvedSaleItemId: string | null = null;
    if (incomingSaleItemId && soldQtyBySaleItem.has(incomingSaleItemId)) {
      resolvedSaleItemId = incomingSaleItemId;
    } else {
      const bySignature = query<{ id: string; quantity: number }>(
        `SELECT id, COALESCE(quantity, 0) as quantity
         FROM sale_items
         WHERE sale_id = ?
           AND COALESCE(product_id, '') = COALESCE(?, '')
           AND COALESCE(set_id, '') = COALESCE(?, '')
           AND COALESCE(variant_id, '') = COALESCE(?, '')
           AND COALESCE(unit_price, 0) = COALESCE(?, 0)
         ORDER BY datetime(created_at) ASC`,
        [
          params.saleId,
          resolvedProductId,
          resolvedSetId,
          resolvedVariantId,
          Number(item.unit_price ?? item.unitPrice ?? 0) || 0,
        ]
      );
      for (const candidate of bySignature) {
        const candidateId = String(candidate.id);
        const sold = Number(soldQtyBySaleItem.get(candidateId) || 0);
        const returned = Number(returnedQtyBySaleItem.get(candidateId) || 0);
        const remaining = Math.max(0, sold - returned);
        if (remaining > 0) {
          resolvedSaleItemId = candidateId;
          break;
        }
      }
    }

    let qty = requestedQty;
    if (resolvedSaleItemId) {
      const sold = Number(soldQtyBySaleItem.get(resolvedSaleItemId) || 0);
      const returned = Number(returnedQtyBySaleItem.get(resolvedSaleItemId) || 0);
      const remaining = Math.max(0, sold - returned);
      qty = Math.min(requestedQty, remaining);
      returnedQtyBySaleItem.set(resolvedSaleItemId, returned + qty);
    }
    if (qty <= 0) continue;

    const incomingLineTotal = Number(item.line_total ?? item.lineTotal ?? 0) || 0;
    const incomingCostTotal = Number(item.cost_total ?? item.costTotal ?? 0) || 0;
    const ratio = requestedQty > 0 ? (qty / requestedQty) : 1;
    const lineTotal = incomingLineTotal * ratio;
    const costTotal = incomingCostTotal * ratio;
    computedRefund += lineTotal;
    appliedItemCount += 1;

    run(
      `INSERT INTO sale_return_items
        (id, return_id, sale_item_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, item_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        generateUUID(),
        params.reversalId,
        resolvedSaleItemId,
        resolvedProductId,
        resolvedSetId,
        resolvedVariantId,
        qty,
        Number(item.unit_price ?? item.unitPrice ?? 0) || 0,
        lineTotal,
        costTotal,
        String(item.name || 'Returned Item'),
        params.createdAt,
      ]
    );

    const productId = resolvedProductId;
    const variantLabel = item.variant_label ? String(item.variant_label) : getVariantLabelFromName(item.name);

    if (productId) {
      const perUnitCost = qty > 0 ? (costTotal / qty) : 0;
      restoreProductStock(
        productId,
        qty,
        resolvedVariantId,
        variantLabel,
        perUnitCost
      );
      continue;
    }

    const setId = resolvedSetId;
    if (!setId) continue;
    const setComponents = query<{ product_id: string; qty_required: number }>(
      'SELECT product_id, COALESCE(qty_required, 1) as qty_required FROM set_items WHERE set_id = ?',
      [setId]
    );
    for (const component of setComponents) {
      const componentProductId = String(component.product_id || '');
      if (!componentProductId) continue;
      const qtyRequired = Math.max(1, Number(component.qty_required || 1));
      const componentQty = qty * qtyRequired;
      restoreProductStock(componentProductId, componentQty, null, variantLabel, null);
    }
  }

  if (params.returnType === 'void' && tableHasColumn('sales', 'status')) {
    run('UPDATE sales SET status = ? WHERE id = ? AND business_id = ?', ['VOID', params.saleId, params.businessId]);
  }

  const effectiveRefund = computedRefund;
  run('UPDATE sale_returns SET total_refund = ? WHERE id = ?', [effectiveRefund, params.reversalId]);

  if (resolvedCustomerId && effectiveRefund > 0) {
    const currentBalance = getOne<{ credit_balance: number }>(
      'SELECT COALESCE(credit_balance, 0) as credit_balance FROM customers WHERE id = ? AND business_id = ? LIMIT 1',
      [resolvedCustomerId, params.businessId]
    )?.credit_balance ?? 0;
    const nextBalance = Math.max(0, Number(currentBalance || 0) - effectiveRefund);
    const delta = nextBalance - Number(currentBalance || 0);

    const ledgerExists = getOne<{ id: string }>(
      "SELECT id FROM customer_ledger WHERE business_id = ? AND customer_id = ? AND reference_type = ? AND reference_id = ? LIMIT 1",
      [params.businessId, resolvedCustomerId, params.returnType, params.reversalId]
    );
    if (!ledgerExists) {
      run(
        `INSERT INTO customer_ledger
          (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
         VALUES (?, ?, ?, 'return', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          generateUUID(),
          params.businessId,
          resolvedCustomerId,
          effectiveRefund,
          delta,
          nextBalance,
          params.returnType,
          params.reversalId,
          params.note || (params.returnType === 'void' ? 'Sale void' : 'Sale return'),
          createdByUserId || null,
          params.createdAt,
        ]
      );
    }

    run(
      'UPDATE customers SET credit_balance = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ? AND business_id = ?',
      [nextBalance, params.createdAt, resolvedCustomerId, params.businessId]
    );
  }

  run(
    `INSERT OR IGNORE INTO audit_logs
      (id, business_id, event_type, entity_type, entity_id, payload_json, created_by, created_by_name, created_at)
     VALUES (?, ?, ?, 'sale', ?, ?, ?, ?, ?)`,
    [
      params.reversalId,
      params.businessId,
      params.returnType === 'void' ? 'SALE_VOIDED' : 'SALE_RETURNED',
      params.saleId,
      JSON.stringify({
        sale_id: params.saleId,
        return_type: params.returnType,
        total_refund: effectiveRefund,
        item_count: appliedItemCount,
        note: params.note || null,
      }),
      createdByUserId || null,
      params.createdByName || null,
      params.createdAt,
    ]
  );
}

function applySaleReturned(p: any): void {
  if (!p?.return_id || !p?.business_id || !p?.sale_id) return;
  applySaleReversalCommon({
    reversalId: String(p.return_id),
    businessId: String(p.business_id),
    saleId: String(p.sale_id),
    customerId: p.customer_id ?? null,
    customerName: p.customer_name ?? null,
    returnType: p.return_type === 'void' ? 'void' : 'refund',
    note: p.note ?? null,
    createdByUserId: String(p.created_by_user_id || ''),
    createdByName: p.created_by_name ?? null,
    createdAt: p.created_at || new Date().toISOString(),
    totalRefund: Number(p.total_refund || 0) || 0,
    items: Array.isArray(p.items) ? p.items : [],
  });
}

function applySaleVoided(p: any): void {
  if (!p?.void_id || !p?.business_id || !p?.sale_id) return;
  const items = Array.isArray(p.items) ? p.items : [];
  const totalRefund = items.reduce((sum: number, item: any) => sum + (Number(item.line_total ?? item.lineTotal ?? 0) || 0), 0);
  applySaleReversalCommon({
    reversalId: String(p.void_id),
    businessId: String(p.business_id),
    saleId: String(p.sale_id),
    customerId: p.customer_id ?? null,
    customerName: p.customer_name ?? null,
    returnType: 'void',
    note: p.reason ?? null,
    createdByUserId: String(p.created_by_user_id || ''),
    createdByName: p.created_by_name ?? null,
    createdAt: p.created_at || new Date().toISOString(),
    totalRefund,
    items,
  });
}

function applyCorrectionRecorded(p: any): void {
  if (!p?.correction_id || !p?.business_id) return;
  run(
    `INSERT OR IGNORE INTO audit_logs
      (id, business_id, event_type, entity_type, entity_id, payload_json, created_by, created_by_name, created_at)
     VALUES (?, ?, 'CORRECTION_RECORDED', ?, ?, ?, ?, ?, ?)`,
    [
      p.correction_id,
      p.business_id,
      p.entity_type || null,
      p.entity_id || null,
      JSON.stringify(p.data_json ?? { correction_type: p.correction_type, note: p.note ?? null }),
      p.created_by_user_id || null,
      p.created_by_name || null,
      p.created_at || new Date().toISOString(),
    ]
  );
}

function applyDeviceRevoked(p: any): void {
  if (!p?.business_id || !p?.device_id) return;
  run(
    `INSERT INTO device_registry_local
      (device_id, business_id, user_id, device_name, last_seen_at, is_revoked, revoked_at, revoked_by, created_at)
     VALUES (?, ?, NULL, NULL, COALESCE(?, CURRENT_TIMESTAMP), 1, COALESCE(?, CURRENT_TIMESTAMP), ?, CURRENT_TIMESTAMP)
     ON CONFLICT(device_id) DO UPDATE SET
      business_id = excluded.business_id,
      is_revoked = 1,
      revoked_at = COALESCE(excluded.revoked_at, device_registry_local.revoked_at),
      revoked_by = COALESCE(excluded.revoked_by, device_registry_local.revoked_by),
      last_seen_at = COALESCE(excluded.last_seen_at, device_registry_local.last_seen_at)`,
    [
      p.device_id,
      p.business_id,
      p.revoked_at || null,
      p.revoked_at || null,
      p.revoked_by_user_id || null,
    ]
  );

  const currentDeviceId = getDeviceId();
  if (String(currentDeviceId) === String(p.device_id)) {
    void clearTokens();
    notifySessionInvalidated('This device has been revoked by the business owner.');
  }
}

function applyInventoryMovement(p: any, fallbackBusinessId: string): void {
  if (getOne('SELECT 1 FROM inventory_logs WHERE id = ?', [p.movement_id])) return;
  const product = getOne<{ quantity: number }>('SELECT quantity FROM products WHERE id = ?', [p.product_id]);
  if (!product) {
    throw new Error(`dependency_missing:product:${String(p?.product_id || '')}`);
  }
  const businessId = String(p.business_id || fallbackBusinessId || '');
  if (!businessId) {
    throw new Error('dependency_missing:business');
  }
  ensureUserExists(p.performed_by_user_id, businessId, 'employee');
  const incomingVariantId = p.variant_id ? String(p.variant_id) : null;
  const incomingVariantLabel = p.variant_label ? String(p.variant_label) : null;
  let appliedVariantId: string | null = null;
  if (incomingVariantId) {
    const byId = getOne<{ variant_id: string }>(
      `SELECT variant_id
       FROM product_variants
       WHERE variant_id = ? AND business_id = ? AND product_id = ?`,
      [incomingVariantId, businessId, p.product_id]
    );
    if (byId?.variant_id) {
      appliedVariantId = String(byId.variant_id);
    }
    if (!byId && incomingVariantLabel) {
      const byLabel = getOne<{ variant_id: string }>(
        `SELECT variant_id
         FROM product_variants
         WHERE business_id = ? AND product_id = ? AND label = ?
         LIMIT 1`,
        [businessId, p.product_id, incomingVariantLabel]
      );
      if (byLabel?.variant_id) {
        appliedVariantId = String(byLabel.variant_id);
      }
    }
    if (!appliedVariantId && incomingVariantLabel) {
      const byLabelOnly = getOne<{ variant_id: string }>(
        `SELECT variant_id
         FROM product_variants
         WHERE business_id = ? AND product_id = ? AND label = ?
         LIMIT 1`,
        [businessId, p.product_id, incomingVariantLabel]
      );
      if (byLabelOnly?.variant_id) {
        appliedVariantId = String(byLabelOnly.variant_id);
      }
    }
    if (!appliedVariantId && incomingVariantId) {
      run(
        `INSERT OR IGNORE INTO product_variants
         (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, NULL, 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [incomingVariantId, businessId, p.product_id, incomingVariantLabel || 'STD']
      );
      appliedVariantId = incomingVariantId;
    }
  } else if (incomingVariantLabel) {
    const byLabel = getOne<{ variant_id: string }>(
      `SELECT variant_id
       FROM product_variants
       WHERE business_id = ? AND product_id = ? AND label = ?
       LIMIT 1`,
      [businessId, p.product_id, incomingVariantLabel]
    );
    appliedVariantId = byLabel?.variant_id ? String(byLabel.variant_id) : null;
  }

  if (appliedVariantId) {
    run(
      `UPDATE product_variants
       SET quantity = COALESCE(quantity, 0) + ?, updated_at = CURRENT_TIMESTAMP
       WHERE variant_id = ?`,
      [p.qty_delta, appliedVariantId]
    );
  }
  const variantTotal = getOne<{ qty: number }>(
    'SELECT COALESCE(SUM(quantity), 0) as qty FROM product_variants WHERE product_id = ? AND is_active = 1',
    [p.product_id]
  )?.qty;
  const aggregatedQty = appliedVariantId ? (variantTotal ?? (product.quantity + p.qty_delta)) : (product.quantity + p.qty_delta);
  run('UPDATE products SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [aggregatedQty, p.product_id]);

  // Keep inventory batches aligned across devices for FIFO valuation.
  const movementQtyDelta = Number(p.qty_delta || 0);
  const movementCreatedAt = p.created_at || new Date().toISOString();
  if (movementQtyDelta > 0) {
    const resolvedUnitCost = typeof p.unit_cost === 'number'
      ? Number(p.unit_cost)
      : (getOne<{ cost_price: number }>('SELECT COALESCE(cost_price, 0) as cost_price FROM products WHERE id = ?', [p.product_id])?.cost_price ?? 0);
    run(
      `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [generateUUID(), businessId, p.product_id, movementQtyDelta, movementQtyDelta, resolvedUnitCost, movementCreatedAt]
    );
  } else if (movementQtyDelta < 0) {
    let remainingToConsume = Math.abs(movementQtyDelta);
    const batches = query<{ id: string; qty_remaining: number }>(
      `SELECT id, qty_remaining
       FROM inventory_batches
       WHERE product_id = ? AND qty_remaining > 0
       ORDER BY datetime(COALESCE(created_at, CURRENT_TIMESTAMP)) ASC, id ASC`,
      [p.product_id]
    );
    for (const batch of batches) {
      if (remainingToConsume <= 0) break;
      const currentRemaining = Number(batch.qty_remaining || 0);
      if (currentRemaining <= 0) continue;
      const take = Math.min(remainingToConsume, currentRemaining);
      run('UPDATE inventory_batches SET qty_remaining = ? WHERE id = ?', [currentRemaining - take, batch.id]);
      remainingToConsume -= take;
    }
  }

  const action = p.qty_delta >= 0 ? 'added' : (p.reason === 'stock_out_sale' ? 'sold' : 'removed');
  run(`INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)`,
    [p.movement_id, p.product_id, action, Math.abs(p.qty_delta), product.quantity, aggregatedQty, p.performed_by_user_id, p.note, appliedVariantId, p.created_at]);
}

function applyProductCreated(p: any): void {
  if (getOne('SELECT 1 FROM products WHERE id = ?', [p.product_id])) return;
  ensureBusinessExists(p.business_id);
  const engineTypeId = p.engine_type_id && rowExists('SELECT 1 FROM engine_types WHERE id = ?', [p.engine_type_id])
    ? p.engine_type_id
    : null;
  run(`INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.product_id, p.business_id, engineTypeId, p.name, p.type, p.price, p.cost_price, p.quantity, p.is_active ? 1 : 0, p.created_at]);
  if (Number(p.quantity || 0) > 0) {
    run(
      `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        generateUUID(),
        p.business_id,
        p.product_id,
        Number(p.quantity || 0),
        Number(p.quantity || 0),
        Number(p.cost_price || 0),
        p.created_at || new Date().toISOString(),
      ]
    );
  }
  const labelRows = query<{ label: string; numeric_value: number | null; is_active: number }>(
    'SELECT label, numeric_value, is_active FROM business_variant_labels WHERE business_id = ?',
    [p.business_id]
  );
  const variantSeed = labelRows.length
    ? labelRows
    : [{ label: 'STD', numeric_value: null, is_active: 1 }];
  for (const row of variantSeed) {
    run(
      `INSERT OR IGNORE INTO product_variants
       (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [
        generateUUID(),
        p.business_id,
        p.product_id,
        row.label,
        row.numeric_value ?? null,
        row.label === 'STD' ? (p.quantity ?? 0) : 0,
        row.is_active ? 1 : 0,
      ]
    );
  }
}

function applyProductUpdated(p: any): void {
  const engineTypeId = p.engine_type_id && rowExists('SELECT 1 FROM engine_types WHERE id = ?', [p.engine_type_id])
    ? p.engine_type_id
    : null;
  run(`UPDATE products SET engine_type_id = ?, name = ?, type = ?, price = ?, cost_price = ?, is_active = ?, updated_at = ? WHERE id = ?`,
    [engineTypeId, p.name, p.type, p.price, p.cost_price, p.is_active ? 1 : 0, p.updated_at, p.product_id]);
}

function applyProductVariantCreated(p: any): void {
  if (!p?.variant_id || !p?.product_id || !p?.business_id || !p?.label) return;

  // Check by variant_id first
  const byId = getOne<{ variant_id: string }>('SELECT variant_id FROM product_variants WHERE variant_id = ?', [p.variant_id]);
  // Also check by composite unique key (product_id, label, business_id)
  const byComposite = !byId
    ? getOne<{ variant_id: string }>(
        'SELECT variant_id FROM product_variants WHERE product_id = ? AND label = ? AND business_id = ?',
        [p.product_id, p.label, p.business_id]
      )
    : null;

  const existingVariantId = byId?.variant_id || byComposite?.variant_id;

  if (existingVariantId) {
    // Variant already exists — update metadata + adopt canonical variant_id, but NOT quantity
    run(
      `UPDATE product_variants
       SET variant_id = ?, label = ?, numeric_value = ?, price_override = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP
       WHERE variant_id = ?`,
      [
        p.variant_id,
        p.label,
        p.numeric_value ?? null,
        p.price_override ?? null,
        p.is_active === undefined ? 1 : (p.is_active ? 1 : 0),
        existingVariantId,
      ]
    );
  } else {
    run(
      `INSERT INTO product_variants
        (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), CURRENT_TIMESTAMP)`,
      [
        p.variant_id,
        p.business_id,
        p.product_id,
        p.label,
        p.numeric_value ?? null,
        p.price_override ?? null,
        p.quantity ?? 0,
        p.is_active === undefined ? 1 : (p.is_active ? 1 : 0),
        p.created_at || null,
      ]
    );
  }
  syncProductQuantity(p.product_id);
}

function applyProductVariantUpdated(p: any): void {
  if (!p?.product_id) return;
  const hasPriceOverride = Object.prototype.hasOwnProperty.call(p, 'price_override');
  const hasNumericValue = Object.prototype.hasOwnProperty.call(p, 'numeric_value');
  let targetVariantId: string | null = p.variant_id ? String(p.variant_id) : null;
  if (targetVariantId) {
    const byId = getOne<{ variant_id: string }>(
      `SELECT variant_id
       FROM product_variants
       WHERE variant_id = ? AND product_id = ?`,
      [targetVariantId, p.product_id]
    );
    if (!byId?.variant_id) {
      targetVariantId = null;
    }
  }
  if (!targetVariantId && p?.business_id && p?.label) {
    const byLabel = getOne<{ variant_id: string }>(
      `SELECT variant_id
       FROM product_variants
       WHERE business_id = ? AND product_id = ? AND label = ?
       LIMIT 1`,
      [p.business_id, p.product_id, p.label]
    );
    if (byLabel?.variant_id) {
      targetVariantId = String(byLabel.variant_id);
    }
  }
  if (!targetVariantId) {
    throw new Error(`dependency_missing:variant:${String(p?.variant_id || '')}:${String(p?.label || '')}`);
  }
  // Do NOT accept quantity from remote events — variant quantity is derived
  // locally from INVENTORY_MOVEMENT_CREATED deltas.  Accepting a remote snapshot
  // would overwrite the locally-computed stock with a potentially stale value.
  run(
    `UPDATE product_variants
     SET label = COALESCE(?, label),
         numeric_value = CASE WHEN ? = 1 THEN ? ELSE numeric_value END,
         price_override = CASE WHEN ? = 1 THEN ? ELSE price_override END,
         is_active = COALESCE(?, is_active),
         updated_at = COALESCE(?, CURRENT_TIMESTAMP)
     WHERE variant_id = ?`,
    [
      p.label ?? null,
      hasNumericValue ? 1 : 0,
      p.numeric_value ?? null,
      hasPriceOverride ? 1 : 0,
      p.price_override ?? null,
      p.is_active === undefined ? null : (p.is_active ? 1 : 0),
      p.updated_at || null,
      targetVariantId,
    ]
  );
  syncProductQuantity(p.product_id);
}

function syncProductQuantity(productId: string): void {
  const total = getOne<{ qty: number }>(
    'SELECT COALESCE(SUM(quantity), 0) as qty FROM product_variants WHERE product_id = ? AND is_active = 1',
    [productId]
  )?.qty ?? 0;
  run('UPDATE products SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [total, productId]);
}

function recalculateProductQuantitiesFromVariants(businessId: string): void {
  run(
    `UPDATE products
     SET quantity = COALESCE(
       (SELECT SUM(pv.quantity) FROM product_variants pv WHERE pv.product_id = products.id AND pv.is_active = 1),
       quantity
     ),
     updated_at = CURRENT_TIMESTAMP
     WHERE business_id = ?`,
    [businessId]
  );
}

async function rebuildInventoryProjectionFromServerForRepair(
  businessId: string
): Promise<{ productsAdjusted: number; variantsAdjusted: number }> {
  const toInt = (value: any): number => {
    const num = Number(value);
    return Number.isFinite(num) ? Math.trunc(num) : 0;
  };

  type VariantState = {
    variantId: string;
    productId: string;
    label: string;
    qty: number;
    isActive: boolean;
  };

  const variantById = new Map<string, VariantState>();
  const variantIdsByProduct = new Map<string, Set<string>>();
  const productFallbackQty = new Map<string, number>();
  const setComponentsBySetId = new Map<string, Array<{ productId: string; qtyRequired: number }>>();

  const registerVariant = (state: VariantState): VariantState => {
    variantById.set(state.variantId, state);
    if (!variantIdsByProduct.has(state.productId)) {
      variantIdsByProduct.set(state.productId, new Set<string>());
    }
    variantIdsByProduct.get(state.productId)!.add(state.variantId);
    return state;
  };

  const findVariantByLabel = (productId: string, label: string): VariantState | undefined => {
    const ids = variantIdsByProduct.get(productId);
    if (!ids || ids.size === 0) return undefined;
    const target = String(label || '').trim().toLowerCase();
    for (const variantId of ids) {
      const state = variantById.get(variantId);
      if (!state) continue;
      if (String(state.label || '').trim().toLowerCase() === target) return state;
    }
    return undefined;
  };

  const applyQtyDelta = (
    productId: string,
    qtyDelta: number,
    incomingVariantId: string,
    incomingVariantLabel: string
  ) => {
    let target = incomingVariantId ? variantById.get(incomingVariantId) : undefined;
    if (!target && incomingVariantLabel) {
      target = findVariantByLabel(productId, incomingVariantLabel);
    }
    if (!target) {
      target = findVariantByLabel(productId, 'STD');
    }
    if (!target) {
      const syntheticId = incomingVariantId || `__repair__${productId}__${incomingVariantLabel || 'STD'}`;
      target = registerVariant({
        variantId: syntheticId,
        productId,
        label: incomingVariantLabel || 'STD',
        qty: 0,
        isActive: true,
      });
    }
    target.qty += qtyDelta;
    registerVariant(target);
  };

  const remoteEvents: any[] = [];
  const deviceId = getRepairPullDeviceId();
  let cursor = '';
  for (let page = 0; page < REPAIR_MAX_REMOTE_PAGES; page += 1) {
    const response = await fetchWithAuth('/sync', {
      method: 'POST',
      body: JSON.stringify({
        ...buildSyncRequestPayload({
          businessId,
          deviceId,
          cursor,
          events: [],
        }),
      }),
    });
    const changes = Array.isArray(response?.events) ? response.events : [];
    if (changes.length === 0) break;

    for (const event of changes) {
      if (INVENTORY_REPAIR_EVENT_TYPES.has(String(event?.event_type || ''))) {
        remoteEvents.push(event);
      }
    }

    const nextCursor = String(response?.cursor || cursor || '');
    if (!nextCursor || nextCursor === cursor) break;
    cursor = nextCursor;
    if (changes.length < REMOTE_PAGE_SIZE) break;
  }

  for (const event of remoteEvents) {
    let payload: any = null;
    try {
      payload = typeof event?.payload_json === 'string' ? JSON.parse(event.payload_json) : event?.payload_json;
    } catch {
      payload = null;
    }
    if (!payload || payload.business_id !== businessId) continue;

    const eventType = String(event?.event_type || '');
    if (eventType === 'PRODUCT_CREATED') {
      const productId = String(payload.product_id || '');
      if (!productId) continue;
      productFallbackQty.set(productId, toInt(payload.quantity));
      continue;
    }

    if (eventType === 'PRODUCT_VARIANT_CREATED') {
      const variantId = String(payload.variant_id || '');
      const productId = String(payload.product_id || '');
      if (!variantId || !productId) continue;
      registerVariant({
        variantId,
        productId,
        label: String(payload.label || 'STD'),
        qty: toInt(payload.quantity),
        isActive: payload.is_active === undefined ? true : !!payload.is_active,
      });
      continue;
    }

    if (eventType === 'PRODUCT_VARIANT_UPDATED') {
      const productId = String(payload.product_id || '');
      const variantId = payload.variant_id ? String(payload.variant_id) : '';
      const label = payload.label ? String(payload.label) : '';

      let target = variantId ? variantById.get(variantId) : undefined;
      if (!target && productId && label) {
        target = findVariantByLabel(productId, label);
      }
      if (!target && variantId && productId) {
        target = registerVariant({
          variantId,
          productId,
          label: label || 'STD',
          qty: 0,
          isActive: true,
        });
      }
      if (!target) continue;

      if (label) target.label = label;
      if (payload.is_active !== undefined) target.isActive = !!payload.is_active;
      if (Object.prototype.hasOwnProperty.call(payload, 'quantity') && payload.quantity !== null) {
        target.qty = toInt(payload.quantity);
      }
      registerVariant(target);
      continue;
    }

    if (eventType === 'SET_CREATED' || eventType === 'SET_UPDATED') {
      const setId = String(payload.set_id || '');
      if (!setId) continue;
      const components: Array<{ productId: string; qtyRequired: number }> = [];
      for (const raw of (Array.isArray(payload.items) ? payload.items : [])) {
        const componentProductId = String(raw?.product_id || '');
        if (!componentProductId) continue;
        const qtyRequired = Math.max(1, toInt(raw?.qty_required));
        components.push({ productId: componentProductId, qtyRequired });
      }
      setComponentsBySetId.set(setId, components);
      continue;
    }

    if (eventType === 'INVENTORY_RESET_ALL' || eventType === 'INVENTORY_RESET_APPLIED') {
      for (const state of variantById.values()) {
        state.qty = 0;
      }
      for (const productId of productFallbackQty.keys()) {
        productFallbackQty.set(productId, 0);
      }
      continue;
    }

    if (eventType === 'INVENTORY_MOVEMENT_CREATED') {
      const productId = String(payload.product_id || '');
      if (!productId) continue;
      const qtyDelta = toInt(payload.qty_delta);
      const incomingVariantId = payload.variant_id ? String(payload.variant_id) : '';
      const incomingVariantLabel = payload.variant_label ? String(payload.variant_label) : '';
      applyQtyDelta(productId, qtyDelta, incomingVariantId, incomingVariantLabel);
      continue;
    }

    if (eventType === 'SALE_RETURNED' || eventType === 'SALE_VOIDED') {
      const items = Array.isArray(payload.items) ? payload.items : [];
      for (const item of items) {
        const qty = toInt(item?.qty);
        if (qty <= 0) continue;

        const incomingVariantId = item?.variant_id ? String(item.variant_id) : '';
        const incomingVariantLabel = item?.variant_label ? String(item.variant_label) : '';
        const productId = item?.product_id ? String(item.product_id) : '';
        if (productId) {
          applyQtyDelta(productId, qty, incomingVariantId, incomingVariantLabel);
          continue;
        }

        const setId = item?.set_id ? String(item.set_id) : '';
        if (!setId) continue;
        const components = setComponentsBySetId.get(setId) || [];
        for (const component of components) {
          applyQtyDelta(
            component.productId,
            qty * Math.max(1, toInt(component.qtyRequired)),
            '',
            incomingVariantLabel
          );
        }
      }
    }
  }

  const productTargetQty = new Map<string, number>();
  for (const [productId, qty] of productFallbackQty.entries()) {
    productTargetQty.set(productId, toInt(qty));
  }
  for (const [productId, variantIds] of variantIdsByProduct.entries()) {
    let hasActiveVariant = false;
    let sum = 0;
    for (const variantId of variantIds) {
      const state = variantById.get(variantId);
      if (!state || !state.isActive) continue;
      hasActiveVariant = true;
      sum += toInt(state.qty);
    }
    if (hasActiveVariant || !productTargetQty.has(productId)) {
      productTargetQty.set(productId, sum);
    }
  }

  const localProducts = query<{ id: string; quantity: number }>(
    'SELECT id, COALESCE(quantity, 0) as quantity FROM products WHERE business_id = ?',
    [businessId]
  );

  let productsAdjusted = 0;
  let variantsAdjusted = 0;

  for (const product of localProducts) {
    const productId = String(product.id);
    const targetProductQty = productTargetQty.has(productId)
      ? toInt(productTargetQty.get(productId))
      : toInt(product.quantity);

    const localVariants = query<{ variant_id: string; label: string; quantity: number; is_active: number }>(
      `SELECT variant_id, label, COALESCE(quantity, 0) as quantity, COALESCE(is_active, 1) as is_active
       FROM product_variants
       WHERE business_id = ? AND product_id = ? AND COALESCE(is_active, 1) = 1
       ORDER BY CASE WHEN label = 'STD' THEN 0 ELSE 1 END, variant_id`,
      [businessId, productId]
    );

    if (localVariants.length > 0) {
      const variantIds = variantIdsByProduct.get(productId) || new Set<string>();
      const serverById = new Map<string, VariantState>();
      const serverByLabel = new Map<string, VariantState[]>();
      for (const variantId of variantIds) {
        const state = variantById.get(variantId);
        if (!state || !state.isActive) continue;
        serverById.set(variantId, state);
        const labelKey = String(state.label || '').trim().toLowerCase();
        if (!serverByLabel.has(labelKey)) {
          serverByLabel.set(labelKey, []);
        }
        serverByLabel.get(labelKey)!.push(state);
      }

      const consumedServerIds = new Set<string>();
      const localNext = new Map<string, number>();
      let assigned = 0;

      for (const localVariant of localVariants) {
        let matched = serverById.get(localVariant.variant_id);
        if (!matched) {
          const labelKey = String(localVariant.label || '').trim().toLowerCase();
          const bucket = serverByLabel.get(labelKey) || [];
          matched = bucket.find((state) => !consumedServerIds.has(state.variantId));
        }
        const nextQty = matched ? toInt(matched.qty) : 0;
        localNext.set(localVariant.variant_id, nextQty);
        if (matched) consumedServerIds.add(matched.variantId);
        assigned += nextQty;
      }

      const delta = targetProductQty - assigned;
      if (delta !== 0) {
        const preferred = localVariants.find((variant) => String(variant.label || '').toUpperCase() === 'STD') || localVariants[0];
        localNext.set(preferred.variant_id, toInt((localNext.get(preferred.variant_id) || 0) + delta));
      }

      for (const localVariant of localVariants) {
        const currentQty = toInt(localVariant.quantity);
        const nextQty = toInt(localNext.get(localVariant.variant_id));
        if (currentQty !== nextQty) {
          run(
            'UPDATE product_variants SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
            [nextQty, localVariant.variant_id]
          );
          variantsAdjusted += 1;
        }
      }
    }

    if (toInt(product.quantity) !== targetProductQty) {
      run('UPDATE products SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [targetProductQty, productId]);
      productsAdjusted += 1;
    }
  }

  return { productsAdjusted, variantsAdjusted };
}

function relinkPaymentReferencesToCanonicalCustomers(businessId: string): number {
  let updated = 0;
  run(
    `UPDATE payments
     SET customer_id = (
       SELECT cl.customer_id
       FROM customer_ledger cl
       WHERE cl.business_id = payments.business_id
         AND cl.reference_type = 'payment'
         AND cl.reference_id = payments.id
         AND cl.customer_id IS NOT NULL
       ORDER BY datetime(COALESCE(cl.created_at, CURRENT_TIMESTAMP)) DESC
       LIMIT 1
     )
     WHERE payments.business_id = ?
       AND (
         payments.customer_id IS NULL OR
         NOT EXISTS (
           SELECT 1
           FROM customers c
           WHERE c.business_id = payments.business_id
             AND c.id = payments.customer_id
         )
       )
       AND EXISTS (
         SELECT 1
         FROM customer_ledger cl
         JOIN customers c ON c.business_id = cl.business_id AND c.id = cl.customer_id
         WHERE cl.business_id = payments.business_id
           AND cl.reference_type = 'payment'
           AND cl.reference_id = payments.id
       )`,
    [businessId]
  );
  updated += getOne<{ c: number }>('SELECT changes() AS c')?.c ?? 0;

  run(
    `UPDATE customer_ledger
     SET customer_id = (
       SELECT p.customer_id
       FROM payments p
       WHERE p.business_id = customer_ledger.business_id
         AND p.id = customer_ledger.reference_id
         AND p.customer_id IS NOT NULL
       LIMIT 1
     )
     WHERE customer_ledger.business_id = ?
       AND customer_ledger.reference_type = 'payment'
       AND (
         customer_ledger.customer_id IS NULL OR
         NOT EXISTS (
           SELECT 1
           FROM customers c
           WHERE c.business_id = customer_ledger.business_id
             AND c.id = customer_ledger.customer_id
         )
       )
       AND EXISTS (
         SELECT 1
         FROM payments p
         JOIN customers c ON c.business_id = p.business_id AND c.id = p.customer_id
         WHERE p.business_id = customer_ledger.business_id
           AND p.id = customer_ledger.reference_id
       )`,
    [businessId]
  );
  updated += getOne<{ c: number }>('SELECT changes() AS c')?.c ?? 0;
  return updated;
}

function normalizeCustomerLedgerFromCanonicalTables(businessId: string): number {
  const sales = query<{ id: string; payment_method: string | null }>(
    'SELECT id, payment_method FROM sales WHERE business_id = ?',
    [businessId]
  );
  const saleMethodById = new Map<string, string>();
  for (const sale of sales) {
    saleMethodById.set(String(sale.id), String(sale.payment_method || '').toLowerCase());
  }

  const rows = query<{
    id: string;
    customer_id: string | null;
    entry_type: string | null;
    amount: number | null;
    balance_delta: number | null;
    reference_type: string | null;
    reference_id: string | null;
    created_at: string | null;
  }>(
    `SELECT id, customer_id, entry_type, amount, balance_delta, reference_type, reference_id, created_at
     FROM customer_ledger
     WHERE business_id = ?
     ORDER BY COALESCE(customer_id, ''), datetime(COALESCE(created_at, CURRENT_TIMESTAMP)) ASC, id ASC`,
    [businessId]
  );

  let updated = 0;
  const runningByCustomer = new Map<string, number>();
  for (const row of rows) {
    const customerId = String(row.customer_id || '').trim();
    if (!customerId) continue;
    const entryType = String(row.entry_type || '').toLowerCase();
    const referenceType = String(row.reference_type || '').toLowerCase();
    const referenceId = String(row.reference_id || '').trim();
    const amount = Math.max(0, Number(row.amount || 0));
    const existingDelta = Number(row.balance_delta || 0);

    let normalizedDelta = existingDelta;
    if (entryType === 'purchase' && referenceType === 'sale' && referenceId) {
      const method = saleMethodById.get(referenceId) || '';
      normalizedDelta = method.includes('credit') ? amount : 0;
    } else if (entryType === 'payment') {
      normalizedDelta = -amount;
    }

    const running = runningByCustomer.get(customerId) ?? 0;
    const nextBalance = Math.max(0, running + normalizedDelta);
    if (normalizedDelta !== existingDelta || Number(row.balance_delta || 0) !== normalizedDelta) {
      updated += 1;
    }
    run(
      'UPDATE customer_ledger SET balance_delta = ?, balance_after = ? WHERE id = ?',
      [normalizedDelta, nextBalance, row.id]
    );
    runningByCustomer.set(customerId, nextBalance);
  }
  return updated;
}

function backfillMissingPaymentLedgerEntries(businessId: string): number {
  const missingRows = query<{
    payment_id: string;
    customer_id: string;
    amount: number;
    note: string | null;
    recorded_by: string | null;
    created_at: string | null;
  }>(
    `SELECT
       p.id AS payment_id,
       p.customer_id,
       COALESCE(p.amount, 0) AS amount,
       p.note,
       p.recorded_by,
       p.created_at
     FROM payments p
     LEFT JOIN customer_ledger cl
       ON cl.business_id = p.business_id
      AND cl.customer_id = p.customer_id
      AND cl.reference_type = 'payment'
      AND cl.reference_id = p.id
     WHERE p.business_id = ?
       AND p.customer_id IS NOT NULL
       AND cl.id IS NULL
     ORDER BY datetime(COALESCE(p.created_at, CURRENT_TIMESTAMP)) ASC, p.id ASC`,
    [businessId]
  );

  let inserted = 0;
  for (const row of missingRows) {
    const customerId = String(row.customer_id || '').trim();
    if (!customerId) continue;
    if (!rowExists('SELECT 1 FROM customers WHERE id = ? AND business_id = ?', [customerId, businessId])) continue;
    const amount = Math.max(0, Number(row.amount || 0));
    if (amount <= 0) continue;

    const runningBalance = getOne<{ b: number }>(
      'SELECT COALESCE(SUM(balance_delta), 0) as b FROM customer_ledger WHERE business_id = ? AND customer_id = ?',
      [businessId, customerId]
    )?.b ?? 0;
    const nextBalance = Math.max(0, runningBalance - amount);

    run(
      `INSERT INTO customer_ledger
        (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
       VALUES (?, ?, ?, 'payment', ?, ?, ?, 'payment', ?, ?, ?, ?)`,
      [
        generateUUID(),
        businessId,
        customerId,
        amount,
        -amount,
        nextBalance,
        String(row.payment_id),
        row.note || 'Payment received',
        row.recorded_by || null,
        row.created_at || new Date().toISOString(),
      ]
    );
    inserted += 1;
  }
  return inserted;
}

function recalculateCustomerBalancesFromLedger(businessId: string): void {
  // Recalculate from ledger for customers that have ledger entries
  run(
    `UPDATE customers
     SET credit_balance = (
       SELECT MAX(0, COALESCE(SUM(cl.balance_delta), 0))
       FROM customer_ledger cl
       WHERE cl.business_id = customers.business_id
         AND cl.customer_id = customers.id
     ),
     updated_at = CURRENT_TIMESTAMP
     WHERE business_id = ?
       AND EXISTS (
         SELECT 1
         FROM customer_ledger cl
         WHERE cl.business_id = customers.business_id
           AND cl.customer_id = customers.id
       )`,
    [businessId]
  );
  run(
    `UPDATE customers
     SET credit_balance = 0,
         updated_at = CURRENT_TIMESTAMP
     WHERE business_id = ?
       AND COALESCE(credit_balance, 0) < 0`,
    [businessId]
  );
  // Zero out customers that have credit_balance > 0 but NO ledger entries at all.
  // This catches ghost balances set by stale CUSTOMER_UPDATED events from other devices.
  run(
    `UPDATE customers
     SET credit_balance = 0,
         updated_at = CURRENT_TIMESTAMP
     WHERE business_id = ?
       AND COALESCE(credit_balance, 0) > 0
       AND NOT EXISTS (
         SELECT 1
         FROM customer_ledger cl
         WHERE cl.business_id = customers.business_id
           AND cl.customer_id = customers.id
       )`,
    [businessId]
  );
}

function repairCustomerProjectionLocal(businessId: string): { relinked: number; backfilled: number } {
  const relinked = relinkPaymentReferencesToCanonicalCustomers(businessId);
  const backfilled = backfillMissingPaymentLedgerEntries(businessId);
  normalizeCustomerLedgerFromCanonicalTables(businessId);
  recalculateCustomerBalancesFromLedger(businessId);
  return { relinked, backfilled };
}

function applyInventoryResetAll(p: any): void {
  if (!p?.business_id) return;
  const resetAt = p.reset_at || new Date().toISOString();
  // Zero out ALL variant quantities for this business
  run('UPDATE product_variants SET quantity = 0, updated_at = ? WHERE business_id = ?', [resetAt, p.business_id]);
  // Zero out ALL product quantities for this business
  run('UPDATE products SET quantity = 0, updated_at = ? WHERE business_id = ?', [resetAt, p.business_id]);
  // Reset remaining batch quantities to keep FIFO baseline aligned after full resets.
  run('UPDATE inventory_batches SET qty_remaining = 0 WHERE business_id = ?', [p.business_id]);
  console.log(`[AutoStock Mobile] Applied INVENTORY_RESET_ALL for business ${p.business_id}`);
}

function applyInventoryResetApplied(p: any): void {
  if (!p?.business_id) return;
  const resetAt = p.reset_at || new Date().toISOString();

  // Insert movement audit records (idempotent by movement_id)
  if (Array.isArray(p.movements)) {
    for (const m of p.movements) {
      const exists = getOne<{ x: number }>('SELECT 1 as x FROM inventory_logs WHERE id = ?', [m.movement_id]);
      if (exists) continue;

      // Get current variant qty for accurate previous_quantity on this device
      let prevQty = 0;
      if (m.variant_id) {
        const row = getOne<{ quantity: number }>(
          'SELECT COALESCE(quantity, 0) as quantity FROM product_variants WHERE variant_id = ?',
          [m.variant_id]
        );
        if (row) prevQty = row.quantity || 0;
      }

      run(
        `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
         VALUES (?, ?, 'reset', ?, ?, 0, ?, '', 'Inventory reset', ?, ?)`,
        [m.movement_id, m.product_id, Math.abs(prevQty), prevQty, p.performed_by_user_id || '', m.variant_id, resetAt]
      );
    }
  }

  // Zero all variant and product quantities for this business
  run('UPDATE product_variants SET quantity = 0, updated_at = ? WHERE business_id = ?', [resetAt, p.business_id]);
  run('UPDATE products SET quantity = 0, updated_at = ? WHERE business_id = ?', [resetAt, p.business_id]);
  run('UPDATE inventory_batches SET qty_remaining = 0 WHERE business_id = ?', [p.business_id]);
  console.log(`[AutoStock Mobile] Applied INVENTORY_RESET_APPLIED for business ${p.business_id} (${Array.isArray(p.movements) ? p.movements.length : 0} movements)`);
}

function applySettingsUpdated(p: any): void {
  if (!p?.business_id) return;
  if (p.allow_oversell !== undefined) {
    run(
      'UPDATE businesses SET allow_oversell = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ?',
      [p.allow_oversell ? 1 : 0, p.updated_at || null, p.business_id]
    );
  }
  const threshold = Number(p.low_stock_threshold);
  if (p.low_stock_threshold !== undefined && Number.isFinite(threshold) && threshold >= 1) {
    run(
      'UPDATE businesses SET low_stock_threshold = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ?',
      [Math.round(threshold), p.updated_at || null, p.business_id]
    );
  }
}

function applyEngineTypeCreated(p: any): void {
  if (getOne('SELECT 1 FROM engine_types WHERE id = ?', [p.engine_type_id])) return;
  if (getOne('SELECT 1 FROM engine_types WHERE business_id = ? AND name = ?', [p.business_id, p.name])) return;
  ensureBusinessExists(p.business_id);
  run('INSERT OR IGNORE INTO engine_types (id, business_id, name, created_at) VALUES (?, ?, ?, ?)',
    [p.engine_type_id, p.business_id, p.name, p.created_at]);
}

function applyEngineTypeUpdated(p: any): void {
  run('UPDATE engine_types SET name = ?, updated_at = ? WHERE id = ?', [p.name, p.updated_at, p.engine_type_id]);
}

function applyEngineTypeDeactivated(p: any): void {
  run('UPDATE engine_types SET is_active = 0, updated_at = ? WHERE id = ?', [p.updated_at, p.engine_type_id]);
}

function sizePricesJson(raw: any): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const clean: Record<string, number> = {};
  for (const [label, price] of Object.entries(raw)) {
    const n = Number(price);
    if (label && Number.isFinite(n) && n > 0) clean[label] = n;
  }
  return Object.keys(clean).length ? JSON.stringify(clean) : null;
}

function applySetCreated(p: any): void {
  if (getOne('SELECT 1 FROM sets WHERE id = ?', [p.set_id])) return;
  ensureBusinessExists(p.business_id);
  const engineTypeId = p.engine_type_id && rowExists('SELECT 1 FROM engine_types WHERE id = ?', [p.engine_type_id])
    ? p.engine_type_id
    : null;
  run('INSERT INTO sets (id, business_id, engine_type_id, name, price, size_prices, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [p.set_id, p.business_id, engineTypeId, p.name, p.price, sizePricesJson(p.size_prices), p.created_at]);
  for (const item of p.items) {
    if (!rowExists('SELECT 1 FROM products WHERE id = ?', [item.product_id])) continue;
    run('INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, ?)',
      [generateUUID(), p.set_id, item.product_id, item.qty_required]);
  }
}

function applySetUpdated(p: any): void {
  const engineTypeId = p.engine_type_id && rowExists('SELECT 1 FROM engine_types WHERE id = ?', [p.engine_type_id])
    ? p.engine_type_id
    : null;
  run('UPDATE sets SET engine_type_id = ?, name = ?, price = ?, is_active = ?, updated_at = ? WHERE id = ?',
    [engineTypeId, p.name, p.price, p.is_active ? 1 : 0, p.updated_at, p.set_id]);
  // Older apps don't send size prices; only replace them when the event carries them.
  if (p.size_prices !== undefined) {
    run('UPDATE sets SET size_prices = ? WHERE id = ?', [sizePricesJson(p.size_prices), p.set_id]);
  }
  run('DELETE FROM set_items WHERE set_id = ?', [p.set_id]);
  for (const item of p.items) {
    if (!rowExists('SELECT 1 FROM products WHERE id = ?', [item.product_id])) continue;
    run('INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, ?)',
      [generateUUID(), p.set_id, item.product_id, item.qty_required]);
  }
}

function applyEmployeeDeactivated(p: any): void {
  if (!p?.user_id) return;
  run(
    'UPDATE users SET is_active = 0, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ? AND business_id = ?',
    [p.updated_at || null, p.user_id, p.business_id]
  );

  const authRow = getOne<{ user_id: string }>('SELECT user_id FROM cached_auth WHERE id = 1');
  if (authRow?.user_id && authRow.user_id === String(p.user_id)) {
    void clearTokens();
    notifySessionInvalidated('Account deactivated');
  }
}

function applyEmployeeReactivated(p: any): void {
  if (!p?.user_id) return;
  run(
    'UPDATE users SET is_active = 1, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ? AND business_id = ?',
    [p.updated_at || null, p.user_id, p.business_id]
  );
}

// ============================================
// Sync event emitter (used by screens)
// ============================================

export function emitSyncEvent(eventType: string, payload: any): void {
  const seq = getNextSeq();
  const deviceId = getDeviceId();
  const eventId = generateUUID();
  const authRow = getOne<{ business_id: string }>('SELECT business_id FROM cached_auth WHERE id = 1');
  const businessId = payload.business_id || payload.businessId || authRow?.business_id || '';
  if (!businessId) {
    throw new Error('Cannot sync: business not loaded. Please login online.');
  }
  createOutboxEvent(
    eventId,
    businessId,
    deviceId,
    seq,
    eventType,
    JSON.stringify(payload),
    new Date().toISOString(),
    payload?.correlation_id || null
  );
  scheduleImmediateSync('local_change');
}

// ============================================
// Auto-sync
// ============================================

export function startAutoSync(): void {
  if (syncTimer) return;
  scheduleImmediateSync('startup');
  syncTimer = setInterval(async () => {
    const token = await getAccessToken();
    if (token) {
      const wasOnline = lastKnownOnline;
      const online = await checkOnline().catch(() => false);
      lastKnownOnline = online;
      if (online && !wasOnline) {
        scheduleImmediateSync('network_regained');
      }
      const hasWork = getReadyOutboxCount() > 0 || isPullDue();
      if (hasWork) {
        syncNow({ reason: 'interval' }).catch((e) => console.error('[AutoStock Mobile] auto-sync error:', e));
      }
    } else {
      console.log('[AutoStock Mobile] auto-sync skipped: no token');
    }
  }, SYNC_INTERVAL_MS);

  if (!appStateSubscription) {
    appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        scheduleImmediateSync('app_active');
      }
    });
  }
}

export function stopAutoSync(): void {
  if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  if (appStateSubscription) {
    appStateSubscription.remove();
    appStateSubscription = null;
  }
}

export function setLowBandwidthMode(enabled: boolean): void {
  run('UPDATE sync_state SET low_bandwidth_mode = ? WHERE id = 1', [enabled ? 1 : 0]);
  notifyStatusChanged();
}

export function retryOutboxEvent(eventId: string): void {
  if (!eventId) return;
  run(
    `UPDATE sync_outbox
     SET status = 'pending',
         next_retry_at = NULL,
         last_error = NULL,
         last_error_code = NULL,
         last_error_message = NULL
     WHERE event_id = ?`,
    [eventId]
  );
  scheduleImmediateSync('manual_retry');
  notifyStatusChanged();
}

export function resolveConflictCase(caseId: string, resolutionChoice: 'keep_local' | 'keep_server' | 'merge'): { success: boolean; error?: string } {
  if (!caseId) return { success: false, error: 'Conflict case is required.' };
  const row = getOne<{ event_id: string; local_payload_json: string; server_payload_json: string }>(
    `SELECT event_id, local_payload_json, server_payload_json
     FROM conflict_cases
     WHERE id = ? AND resolved_at IS NULL`,
    [caseId]
  );
  if (!row?.event_id) return { success: false, error: 'Conflict case not found.' };

  const resolvedAt = nowIso();
  if (resolutionChoice === 'keep_server') {
    run(
      `UPDATE sync_outbox
       SET status = 'sent',
           server_ack_at = ?,
           next_retry_at = NULL,
           last_error = NULL,
           last_error_code = NULL,
           last_error_message = NULL
       WHERE event_id = ?`,
      [resolvedAt, row.event_id]
    );
    run('UPDATE conflict_cases SET resolved_at = ?, resolution_choice = ? WHERE id = ?', [resolvedAt, resolutionChoice, caseId]);
    run("DELETE FROM sync_outbox WHERE status = 'sent'");
    try {
      const snapshot = JSON.parse(row.server_payload_json || '{}');
      if (snapshot?.eventType && snapshot?.payload) {
        applyRemoteEvent({
          event_id: snapshot.eventId || `manual_conflict_${caseId}`,
          event_type: snapshot.eventType,
          payload_json: JSON.stringify(snapshot.payload),
          business_id: snapshot.payload.business_id || '',
          created_at: snapshot.updatedAt || resolvedAt,
        });
      }
    } catch {}
    notifyStatusChanged();
    return { success: true };
  }

  const event = getOne<{ business_id: string; device_id: string; event_type: string; correlation_id: string | null }>(
    `SELECT business_id, device_id, event_type, correlation_id
     FROM sync_outbox
     WHERE event_id = ?`,
    [row.event_id]
  );
  if (!event) return { success: false, error: 'Outbox event for conflict not found.' };
  let payload: any = {};
  try { payload = JSON.parse(row.local_payload_json || '{}'); } catch { payload = { raw: row.local_payload_json || '' }; }
  const newEventId = generateUUID();
  const nextSeq = getNextSeq();
  const forcedPayload = {
    ...payload,
    force: true,
    conflict_ref_event_id: row.event_id,
  };
  run(
    `INSERT INTO sync_outbox
      (event_id, business_id, device_id, seq, event_type, payload_json, created_at, status, retry_count, correlation_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)`,
    [newEventId, event.business_id, event.device_id, nextSeq, event.event_type, JSON.stringify(forcedPayload), resolvedAt, event.correlation_id || row.event_id]
  );
  run(
    `UPDATE sync_outbox
     SET status = 'sent',
         server_ack_at = ?,
         next_retry_at = NULL,
         last_error = NULL,
         last_error_code = NULL,
         last_error_message = NULL
     WHERE event_id = ?`,
    [resolvedAt, row.event_id]
  );
  run('UPDATE conflict_cases SET resolved_at = ?, resolution_choice = ? WHERE id = ?', [resolvedAt, resolutionChoice, caseId]);
  run("DELETE FROM sync_outbox WHERE status = 'sent'");
  scheduleImmediateSync('conflict_resolution');
  notifyStatusChanged();
  return { success: true };
}

export async function repairSync(): Promise<{
  success: boolean;
  report?: { eventsRetried: number; eventsStillFailing: number; conflictsFound: number; invalidEvents: number; resetFromSending: number };
  error?: string;
}> {
  try {
    let invalidEvents = 0;
    const invalid = query<{ event_id: string | null }>(
      `SELECT event_id
       FROM sync_outbox
       WHERE event_id IS NULL OR TRIM(event_id) = ''
          OR event_type IS NULL OR TRIM(event_type) = ''`
    );
    if (invalid.length > 0) {
      invalidEvents = invalid.length;
      run(
        `DELETE FROM sync_outbox
         WHERE event_id IS NULL OR TRIM(event_id) = ''
            OR event_type IS NULL OR TRIM(event_type) = ''`
      );
    }

    const resetFromSending = resetStuckSendingEvents();
    run(
      `UPDATE sync_outbox
       SET status = 'pending',
           next_retry_at = NULL
       WHERE status = 'failed'`
    );
    // Safe full re-pull: reset cursor only. Keep applied_events dedupe history
    // so already-applied remote events are not re-applied.
    run("UPDATE sync_state SET cursor = '', last_cursor = '' WHERE id = 1");
    const readyBefore = getReadyOutboxCount();
    const syncResult = await syncNow({ reason: 'repair_sync', forcePull: true });
    if (!syncResult.success) {
      return { success: false, error: syncResult.error || 'Repair Sync failed.' };
    }
    try {
      await replayCustomerHistoryFromServerForRepair();
    } catch {}

    const eventsStillFailing = getOne<{ c: number }>("SELECT COUNT(*) as c FROM sync_outbox WHERE status = 'failed'")?.c ?? 0;
    const conflictsFound = getOne<{ c: number }>('SELECT COUNT(*) as c FROM conflict_cases WHERE resolved_at IS NULL')?.c ?? 0;
    const businessId = getOne<{ business_id: string }>('SELECT business_id FROM cached_auth WHERE id = 1')?.business_id || '';
    if (businessId) {
      await rebuildInventoryProjectionFromServerForRepair(businessId);
      recalculateProductQuantitiesFromVariants(businessId);
      repairCustomerProjectionLocal(businessId);
    }
    notifyStatusChanged();
    return {
      success: true,
      report: {
        eventsRetried: readyBefore,
        eventsStillFailing,
        conflictsFound,
        invalidEvents,
        resetFromSending,
      },
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Repair Sync failed.' };
  }
}

// ============================================
// Status listener
// ============================================

export function setOnSyncStatusChanged(cb: ((status: SyncStatus) => void) | null): void {
  onSyncStatusChanged = cb;
}

export function runLocalCustomerProjectionRepair(): void {
  const businessId = getOne<{ business_id: string }>('SELECT business_id FROM cached_auth WHERE id = 1')?.business_id || '';
  if (!businessId) return;
  recalculateProductQuantitiesFromVariants(businessId);
  repairCustomerProjectionLocal(businessId);
}

export function setOnSessionInvalidated(cb: ((reason: string) => void) | null): void {
  onSessionInvalidated = cb;
}

function notifyStatusChanged(): void {
  if (onSyncStatusChanged) onSyncStatusChanged(getSyncStatus());
}

function ensureOneTimeVariantResyncRepair(): void {
  const marker = getOne<{ event_id: string }>('SELECT event_id FROM applied_events WHERE event_id = ?', [VARIANT_RESYNC_REPAIR_MARKER]);
  if (marker?.event_id) return;
  run("UPDATE sync_state SET cursor = '', last_cursor = '' WHERE id = 1");
  run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [VARIANT_RESYNC_REPAIR_MARKER, new Date().toISOString()]);
  console.log('[AutoStock Mobile] Repair: cursor reset for full re-sync (v5)');
}

async function ensureOneTimeInventoryRebuildRepair(businessId: string): Promise<void> {
  const marker = getOne<{ event_id: string }>('SELECT event_id FROM applied_events WHERE event_id = ?', [INVENTORY_REBUILD_REPAIR_MARKER]);
  if (marker?.event_id) return;

  try {
    const result = await rebuildInventoryProjectionFromServerForRepair(businessId);
    console.log(`[AutoStock Mobile] One-time inventory rebuild: adjusted ${result.productsAdjusted} products, ${result.variantsAdjusted} variants`);
  } catch (err: any) {
    console.warn(`[AutoStock Mobile] One-time inventory rebuild failed (will retry next sync): ${err?.message || err}`);
    return; // Do not set marker — retry next sync
  }

  run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [
    INVENTORY_REBUILD_REPAIR_MARKER,
    new Date().toISOString(),
  ]);
}

function ensureOneTimePaymentReplayPush(businessId: string, deviceId: string): void {
  const marker = getOne<{ event_id: string }>('SELECT event_id FROM applied_events WHERE event_id = ?', [PAYMENT_REPLAY_PUSH_MARKER]);
  if (marker?.event_id) return;

  const paymentRows = query<{
    id: string;
    customer_id: string;
    amount: number;
    payment_method: string;
    note: string | null;
    recorded_by: string | null;
    created_at: string | null;
    customer_name: string | null;
  }>(
    `SELECT p.id, p.customer_id, p.amount, p.payment_method, p.note, p.recorded_by, p.created_at,
            c.name AS customer_name
     FROM payments p
     LEFT JOIN customers c ON c.id = p.customer_id AND c.business_id = p.business_id
     WHERE p.business_id = ?
     ORDER BY datetime(COALESCE(p.created_at, CURRENT_TIMESTAMP)) ASC, p.id ASC`,
    [businessId]
  );

  let nextSeq = getNextSeq();
  for (const row of paymentRows) {
    const payload = {
      payment_id: row.id,
      business_id: businessId,
      customer_id: row.customer_id,
      customer_name: row.customer_name ?? null,
      amount: Number(row.amount || 0),
      payment_method: row.payment_method || 'Cash',
      note: row.note ?? null,
      recorded_by_user_id: row.recorded_by || null,
      created_at: row.created_at || new Date().toISOString(),
    };
    createOutboxEvent(
      generateUUID(),
      businessId,
      deviceId,
      nextSeq++,
      'PAYMENT_RECORDED',
      JSON.stringify(payload),
      payload.created_at
    );
  }

  run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [PAYMENT_REPLAY_PUSH_MARKER, new Date().toISOString()]);
  if (paymentRows.length > 0) {
    console.log(`[AutoStock Mobile] Repair: queued ${paymentRows.length} payment replay event(s)`);
  }
}

function ensureOneTimeFullStatePush(businessId: string, deviceId: string): void {
  const marker = getOne<{ event_id: string }>('SELECT event_id FROM applied_events WHERE event_id = ?', [FULL_STATE_PUSH_MARKER]);
  if (marker?.event_id) return;

  let nextSeq = getNextSeq();
  let queued = 0;

  const queueEvent = (eventType: string, payload: any, createdAt?: string) => {
    createOutboxEvent(
      generateUUID(),
      businessId,
      deviceId,
      nextSeq++,
      eventType,
      JSON.stringify(payload),
      createdAt || new Date().toISOString()
    );
    queued += 1;
  };

  // Variant labels
  const labelRows = query<{
    id: string; label: string; numeric_value: number | null;
    is_active: number; created_at: string | null; updated_at: string | null;
  }>(
    `SELECT id, label, numeric_value, is_active, created_at, updated_at
     FROM business_variant_labels WHERE business_id = ?`,
    [businessId]
  );
  for (const row of labelRows) {
    queueEvent('VARIANT_LABEL_CREATED', {
      id: row.id,
      business_id: businessId,
      label: row.label,
      numeric_value: row.numeric_value === null ? null : Number(row.numeric_value),
      is_active: Number(row.is_active) === 1,
      created_at: row.created_at || row.updated_at || new Date().toISOString(),
    }, row.updated_at || row.created_at || new Date().toISOString());
  }

  // Products
  const productRows = query<{
    id: string; engine_type_id: string | null; name: string; type: string;
    price: number; cost_price: number; quantity: number; is_active: number;
    created_at: string | null; updated_at: string | null;
  }>(
    `SELECT id, engine_type_id, name, type, price, cost_price, quantity, is_active, created_at, updated_at
     FROM products WHERE business_id = ?`,
    [businessId]
  );
  for (const row of productRows) {
    const createdAt = row.created_at || row.updated_at || new Date().toISOString();
    const updatedAt = row.updated_at || row.created_at || new Date().toISOString();

    queueEvent('PRODUCT_CREATED', {
      product_id: row.id,
      business_id: businessId,
      engine_type_id: row.engine_type_id || null,
      name: row.name || '',
      type: row.type || 'other',
      price: Number(row.price || 0),
      cost_price: Number(row.cost_price || 0),
      quantity: Number(row.quantity || 0),
      is_active: Number(row.is_active) === 1,
      created_at: createdAt,
    }, createdAt);

    queueEvent('PRODUCT_UPDATED', {
      product_id: row.id,
      business_id: businessId,
      engine_type_id: row.engine_type_id || null,
      name: row.name || '',
      type: row.type || 'other',
      price: Number(row.price || 0),
      cost_price: Number(row.cost_price || 0),
      is_active: Number(row.is_active) === 1,
      updated_at: updatedAt,
    }, updatedAt);
  }

  // Variants
  const variantRows = query<{
    variant_id: string; product_id: string; label: string;
    numeric_value: number | null; price_override: number | null;
    quantity: number; is_active: number;
    created_at: string | null; updated_at: string | null;
  }>(
    `SELECT variant_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at
     FROM product_variants WHERE business_id = ?`,
    [businessId]
  );
  for (const row of variantRows) {
    const createdAt = row.created_at || row.updated_at || new Date().toISOString();
    const updatedAt = row.updated_at || row.created_at || new Date().toISOString();

    queueEvent('PRODUCT_VARIANT_CREATED', {
      variant_id: row.variant_id,
      business_id: businessId,
      product_id: row.product_id,
      label: row.label || 'STD',
      numeric_value: row.numeric_value === null ? null : Number(row.numeric_value),
      price_override: row.price_override === null ? null : Number(row.price_override),
      quantity: Number(row.quantity || 0),
      is_active: Number(row.is_active) === 1,
      created_at: createdAt,
    }, createdAt);

    queueEvent('PRODUCT_VARIANT_UPDATED', {
      variant_id: row.variant_id,
      business_id: businessId,
      product_id: row.product_id,
      label: row.label || 'STD',
      numeric_value: row.numeric_value === null ? null : Number(row.numeric_value),
      price_override: row.price_override === null ? null : Number(row.price_override),
      quantity: Number(row.quantity || 0),
      is_active: Number(row.is_active) === 1,
      updated_at: updatedAt,
    }, updatedAt);
  }

  run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [FULL_STATE_PUSH_MARKER, new Date().toISOString()]);
  console.log(`[AutoStock Mobile] One-time full state push queued ${queued} events`);
}

function ensureOneTimeCustomerReplayPush(businessId: string, deviceId: string): void {
  const marker = getOne<{ event_id: string }>('SELECT event_id FROM applied_events WHERE event_id = ?', [CUSTOMER_REPLAY_PUSH_MARKER]);
  if (marker?.event_id) return;

  const customers = query<{
    id: string; name: string; phone: string | null;
    business_name: string | null; address: string | null;
    is_active: number; is_blocked: number;
    credit_limit: number; credit_balance: number;
    created_at: string | null; updated_at: string | null;
  }>(
    `SELECT id, name, phone, business_name, address, is_active, is_blocked, credit_limit, credit_balance, created_at, updated_at
     FROM customers WHERE business_id = ?
     ORDER BY datetime(COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)) ASC, id ASC`,
    [businessId]
  );

  let nextSeq = getNextSeq();
  for (const row of customers) {
    const createdAt = row.created_at || row.updated_at || new Date().toISOString();
    const updatedAt = row.updated_at || row.created_at || new Date().toISOString();

    createOutboxEvent(
      generateUUID(), businessId, deviceId, nextSeq++,
      'CUSTOMER_CREATED',
      JSON.stringify({
        customer_id: row.id,
        business_id: businessId,
        name: row.name || '',
        phone: row.phone || null,
        business_name: row.business_name || null,
        address: row.address || null,
        is_active: Number(row.is_active) === 1,
        is_blocked: Number(row.is_blocked) === 1,
        credit_limit: Number(row.credit_limit || 0),
        created_at: createdAt,
      }),
      createdAt
    );

    createOutboxEvent(
      generateUUID(), businessId, deviceId, nextSeq++,
      'CUSTOMER_UPDATED',
      JSON.stringify({
        customer_id: row.id,
        business_id: businessId,
        name: row.name || '',
        phone: row.phone || null,
        business_name: row.business_name || null,
        address: row.address || null,
        is_active: Number(row.is_active) === 1,
        is_blocked: Number(row.is_blocked) === 1,
        credit_limit: Number(row.credit_limit || 0),
        updated_at: updatedAt,
        force: true,
      }),
      updatedAt
    );
  }

  run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [CUSTOMER_REPLAY_PUSH_MARKER, new Date().toISOString()]);
  if (customers.length > 0) {
    console.log(`[AutoStock Mobile] Repair: queued ${customers.length} customer replay event(s)`);
  }
}

