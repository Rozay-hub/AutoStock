import { query, run, getOne, generateUUID, transact, backfillSaleItemCostsAndProfit } from './db';
import { getApiUrl, checkOnline } from './api';
import * as SecureStore from 'expo-secure-store';

const BATCH_SIZE = 100;
const REMOTE_PAGE_SIZE = 500;
const MAX_REMOTE_PAGES = 20;
const SYNC_INTERVAL_MS = 60 * 1000;
const IMMEDIATE_SYNC_DEBOUNCE_MS = 1500;
const VARIANT_RESYNC_REPAIR_MARKER = '__variant_resync_repair_2026_02_16_v5';
const PAYMENT_REPLAY_PUSH_MARKER = '__payment_replay_push_2026_02_20_v1';

let syncTimer: ReturnType<typeof setInterval> | null = null;
let immediateSyncTimer: ReturnType<typeof setTimeout> | null = null;
let isSyncing = false;
let lastKnownOnline = true;
let onSyncStatusChanged: ((status: SyncStatus) => void) | null = null;
let onSessionInvalidated: ((reason: string) => void) | null = null;

const EVENT_APPLY_ORDER: Record<string, number> = {
  BUSINESS_UPDATED: 5,
  PAYMENT_DETAILS_UPDATED: 5,
  CUSTOMER_CREATED: 8,
  CUSTOMER_UPDATED: 8,
  CUSTOMER_BLOCKED: 8,
  PAYMENT_RECORDED: 9,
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
  lastSyncAt: string | null;
  cursor: string;
  isOnline: boolean;
  isSyncing: boolean;
}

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
      ...rawEvent,
      business_id: businessId,
      device_id: deviceId,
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
  eventType: string, payloadJson: string, createdAt: string
): void {
  run(
    `INSERT INTO sync_outbox (event_id, business_id, device_id, seq, event_type, payload_json, created_at, status, retry_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
    [eventId, businessId, deviceId, seq, eventType, payloadJson, createdAt]
  );
}

function scheduleImmediateSync(reason: string): void {
  if (immediateSyncTimer) {
    clearTimeout(immediateSyncTimer);
  }

  immediateSyncTimer = setTimeout(async () => {
    immediateSyncTimer = null;
    const token = await getAccessToken();
    if (!token) return;
    const result = await syncNow();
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
  const pendingRow = getOne<{ c: number }>("SELECT COUNT(*) as c FROM sync_outbox WHERE status = 'pending'");
  const failedRow = getOne<{ c: number }>("SELECT COUNT(*) as c FROM sync_outbox WHERE status = 'failed'");
  const stateRow = getOne<{ last_sync_at: string | null; cursor: string }>('SELECT last_sync_at, cursor FROM sync_state WHERE id = 1');

  return {
    pendingCount: pendingRow?.c ?? 0,
    failedCount: failedRow?.c ?? 0,
    lastSyncAt: stateRow?.last_sync_at ?? null,
    cursor: stateRow?.cursor ?? '',
    isOnline: lastKnownOnline,
    isSyncing,
  };
}

// ============================================
// Token Refresh
// ============================================

async function tryRefreshToken(): Promise<boolean> {
  const refreshTok = await getRefreshToken();
  if (!refreshTok) return false;

  try {
    const deviceId = getDeviceId();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(`${getApiUrl()}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshTok, device_id: deviceId }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) { await clearTokens(); return false; }

    const data: any = await res.json();
    await setTokens(data.access_token, data.refresh_token || refreshTok);
    return true;
  } catch {
    return false;
  }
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
// Core Sync
// ============================================

export async function syncNow(): Promise<{ success: boolean; error?: string }> {
  if (isSyncing) return { success: false, error: 'Sync already in progress' };
  isSyncing = true;
  notifyStatusChanged();

  const accessToken = await getAccessToken();
  if (!accessToken) {
    isSyncing = false;
    notifyStatusChanged();
    return { success: false, error: 'Not authenticated' };
  }

  const online = await checkOnline();
  lastKnownOnline = online;
  if (!online) {
    console.warn('[AutoStock Mobile] health check failed, attempting /sync anyway');
    notifyStatusChanged();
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
    ensureOneTimePaymentReplayPush(businessId, deviceId);

    const pendingEvents = query<any>(
      `SELECT event_id, business_id, device_id, seq, event_type, payload_json, created_at
       FROM sync_outbox WHERE status IN ('pending', 'failed') ORDER BY seq LIMIT ${BATCH_SIZE}`
    );

    const events = pendingEvents.map((row: any) => ({
      event_id: row.event_id, business_id: row.business_id, device_id: row.device_id,
      seq: row.seq, event_type: row.event_type, payload_json: row.payload_json, created_at: row.created_at,
    }));

    const cursorRow = getOne<{ cursor: string }>('SELECT cursor FROM sync_state WHERE id = 1');
    const cursor = cursorRow?.cursor ?? '';

    let token = accessToken;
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
      console.log(
        `[AutoStock Mobile] /sync request page=${page + 1} business=${businessId} cursor=${syncPayload.cursor} events=${syncPayload.events.length}`
      );

      const ctrl1 = new AbortController();
      const t1 = setTimeout(() => ctrl1.abort(), 15000);
      let res = await fetch(`${getApiUrl()}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(syncPayload),
        signal: ctrl1.signal,
      });
      clearTimeout(t1);
      console.log(`[AutoStock Mobile] /sync response status=${res.status} page=${page + 1}`);

      if (res.status === 401) {
        const refreshed = await tryRefreshToken();
        if (!refreshed) {
          await clearTokens();
          notifySessionInvalidated('Authentication expired');
          return { success: false, error: 'Authentication expired' };
        }
        token = (await getAccessToken())!;
        const ctrl2 = new AbortController();
        const t2 = setTimeout(() => ctrl2.abort(), 15000);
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
      lastKnownOnline = true;
      console.log(
        `[AutoStock Mobile] /sync ack=${syncResponse.ack?.last_seq_accepted ?? 0} remote_events=${syncResponse.events?.length ?? 0}`
      );
      ackLastSeq = Math.max(ackLastSeq, syncResponse.ack?.last_seq_accepted ?? 0);
      nextCursor = syncResponse.cursor ?? nextCursor;

      if (syncResponse.events?.length > 0) {
        applyRemoteEventsWithRetry(syncResponse.events);
        appliedAnyRemoteEvents = true;
      }

      if (!syncResponse.events?.length || syncResponse.events.length < REMOTE_PAGE_SIZE) {
        break;
      }
    }

    if (ackLastSeq > 0) {
      run("UPDATE sync_outbox SET status = 'sent' WHERE seq <= ? AND status IN ('pending', 'failed')", [ackLastSeq]);
      run("DELETE FROM sync_outbox WHERE status = 'sent'");
    }

    if (appliedAnyRemoteEvents) {
      backfillSaleItemCostsAndProfit();
    }
    if (appliedAnyRemoteEvents || events.length > 0) {
      recalculateProductQuantitiesFromVariants(businessId);
    }

    run(
      'UPDATE sync_state SET cursor = ?, last_sync_at = ?, last_seq_sent = CASE WHEN ? > last_seq_sent THEN ? ELSE last_seq_sent END WHERE id = 1',
      [nextCursor, new Date().toISOString(), ackLastSeq, ackLastSeq]
    );

    console.log(`[AutoStock Mobile] syncNow completed OK, cursor=${nextCursor}`);
    notifyStatusChanged();
    return { success: true };
  } catch (err: any) {
    lastKnownOnline = false;
    console.error(`[AutoStock Mobile] syncNow FAILED: ${err.message}`);
    run("UPDATE sync_outbox SET status = 'failed', retry_count = retry_count + 1, last_error = ? WHERE status = 'pending'", [err.message]);
    return { success: false, error: err.message };
  } finally {
    isSyncing = false;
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

  run('INSERT INTO applied_events (event_id, applied_at) VALUES (?, ?)', [event.event_id, new Date().toISOString()]);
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

function rowExists(sql: string, params: any[] = []): boolean {
  return !!getOne(sql, params);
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
  run(
    `UPDATE customers
     SET name = COALESCE(NULLIF(?, ''), name),
         phone = COALESCE(?, phone),
         business_name = COALESCE(?, business_name),
         address = COALESCE(?, address),
         is_active = COALESCE(?, is_active),
         is_blocked = COALESCE(?, is_blocked),
         credit_limit = COALESCE(?, credit_limit),
         credit_balance = COALESCE(?, credit_balance),
         updated_at = COALESCE(?, CURRENT_TIMESTAMP)
     WHERE id = ? AND business_id = ?`,
    [
      p.name ?? '',
      p.phone ?? null,
      p.business_name ?? null,
      p.address ?? null,
      typeof p.is_active === 'boolean' ? (p.is_active ? 1 : 0) : null,
      typeof p.is_blocked === 'boolean' ? (p.is_blocked ? 1 : 0) : null,
      typeof p.credit_limit === 'number' ? p.credit_limit : null,
      typeof p.credit_balance === 'number' ? p.credit_balance : null,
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
  if (!customer || Number(customer.is_blocked || 0) === 1) return;

  const previousBalance = Number(customer.credit_balance || 0);
  const nextBalance = Math.max(0, previousBalance - amount);
  const appliedAmount = previousBalance - nextBalance;
  if (appliedAmount <= 0) return;

  run(
    `INSERT OR IGNORE INTO payments (id, business_id, customer_id, amount, payment_method, note, recorded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      p.payment_id,
      p.business_id,
      resolvedCustomerId,
      appliedAmount,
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
        appliedAmount,
        -appliedAmount,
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

  const paymentMethod = String(p.payment_method || '').toLowerCase();
  const total = Number(p.totals?.total ?? p.total ?? 0) || 0;
  const delta = paymentMethod === 'credit' ? total : 0;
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
       p.payment_method ?? null, p.sold_by_user_id, p.sold_by_name || '', p.sold_by_role, p.created_at]);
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

  const sale = getOne<{ customer_id: string | null; customer_name: string | null; total: number; payment_method: string | null }>(
    'SELECT customer_id, customer_name, total, payment_method FROM sales WHERE id = ? AND business_id = ? LIMIT 1',
    [params.saleId, params.businessId]
  );
  if (!sale) {
    throw new Error(`dependency_missing:sale:${params.saleId}`);
  }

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

  for (const item of params.items || []) {
    const requestedQty = Math.max(0, Number(item.qty || 0));
    if (requestedQty <= 0) continue;

    let qty = requestedQty;
    const incomingSaleItemId = item.sale_item_id ? String(item.sale_item_id) : null;
    const resolvedProductId = item.product_id && rowExists('SELECT 1 FROM products WHERE id = ?', [item.product_id]) ? String(item.product_id) : null;
    const resolvedSetId = item.set_id && rowExists('SELECT 1 FROM sets WHERE id = ?', [item.set_id]) ? String(item.set_id) : null;
    const resolvedVariantId = item.variant_id ? String(item.variant_id) : null;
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
          item.product_id ?? null,
          item.set_id ?? null,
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
    if (!productId) continue;

    const prevQty = getOne<{ quantity: number }>('SELECT COALESCE(quantity, 0) as quantity FROM products WHERE id = ?', [productId])?.quantity ?? 0;
    let variantId: string | null = item.variant_id ? String(item.variant_id) : null;
    const variantLabel = item.variant_label ? String(item.variant_label) : getVariantLabelFromName(item.name);
    if (!variantId && variantLabel) {
      const byLabel = getOne<{ variant_id: string }>(
        'SELECT variant_id FROM product_variants WHERE product_id = ? AND business_id = ? AND label = ? LIMIT 1',
        [productId, params.businessId, variantLabel]
      );
      variantId = byLabel?.variant_id ? String(byLabel.variant_id) : null;
    }
    if (!variantId) {
      const std = getOne<{ variant_id: string }>(
        'SELECT variant_id FROM product_variants WHERE product_id = ? AND business_id = ? AND label = ? LIMIT 1',
        [productId, params.businessId, 'STD']
      );
      variantId = std?.variant_id ? String(std.variant_id) : null;
    }
    if (variantId) {
      run(
        'UPDATE product_variants SET quantity = COALESCE(quantity, 0) + ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
        [qty, variantId]
      );
    }

    const aggregatedQty = getOne<{ qty: number }>(
      'SELECT COALESCE(SUM(quantity), 0) as qty FROM product_variants WHERE product_id = ? AND is_active = 1',
      [productId]
    )?.qty;
    const nextQty = aggregatedQty ?? (Number(prevQty || 0) + qty);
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

    const unitCost = qty > 0 ? (costTotal / qty) : 0;
    run(
      `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        generateUUID(),
        params.businessId,
        productId,
        qty,
        qty,
        Number.isFinite(unitCost) ? unitCost : 0,
        params.createdAt,
      ]
    );
  }

  const effectiveRefund = Number(params.totalRefund || 0) > 0 ? Number(params.totalRefund || 0) : computedRefund;
  if (resolvedCustomerId) {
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
        item_count: (params.items || []).length,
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
  run(
    `UPDATE product_variants
     SET label = COALESCE(?, label),
         numeric_value = CASE WHEN ? = 1 THEN ? ELSE numeric_value END,
         price_override = CASE WHEN ? = 1 THEN ? ELSE price_override END,
         quantity = COALESCE(?, quantity),
         is_active = COALESCE(?, is_active),
         updated_at = COALESCE(?, CURRENT_TIMESTAMP)
     WHERE variant_id = ?`,
    [
      p.label ?? null,
      hasNumericValue ? 1 : 0,
      p.numeric_value ?? null,
      hasPriceOverride ? 1 : 0,
      p.price_override ?? null,
      p.quantity ?? null,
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

function applyInventoryResetAll(p: any): void {
  if (!p?.business_id) return;
  const resetAt = p.reset_at || new Date().toISOString();
  // Zero out ALL variant quantities for this business
  run('UPDATE product_variants SET quantity = 0, updated_at = ? WHERE business_id = ?', [resetAt, p.business_id]);
  // Zero out ALL product quantities for this business
  run('UPDATE products SET quantity = 0, updated_at = ? WHERE business_id = ?', [resetAt, p.business_id]);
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

function applySetCreated(p: any): void {
  if (getOne('SELECT 1 FROM sets WHERE id = ?', [p.set_id])) return;
  ensureBusinessExists(p.business_id);
  const engineTypeId = p.engine_type_id && rowExists('SELECT 1 FROM engine_types WHERE id = ?', [p.engine_type_id])
    ? p.engine_type_id
    : null;
  run('INSERT INTO sets (id, business_id, engine_type_id, name, price, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [p.set_id, p.business_id, engineTypeId, p.name, p.price, p.created_at]);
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
  createOutboxEvent(eventId, businessId, deviceId, seq, eventType, JSON.stringify(payload), new Date().toISOString());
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
      console.log('[AutoStock Mobile] auto-sync tick');
      syncNow().catch((e) => console.error('[AutoStock Mobile] auto-sync error:', e));
    } else {
      console.log('[AutoStock Mobile] auto-sync skipped: no token');
    }
  }, SYNC_INTERVAL_MS);
}

export function stopAutoSync(): void {
  if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
}

// ============================================
// Status listener
// ============================================

export function setOnSyncStatusChanged(cb: ((status: SyncStatus) => void) | null): void {
  onSyncStatusChanged = cb;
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
  run("UPDATE sync_state SET cursor = '' WHERE id = 1");
  run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [VARIANT_RESYNC_REPAIR_MARKER, new Date().toISOString()]);
  console.log('[AutoStock Mobile] Repair: cursor reset for full re-sync (v5)');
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
