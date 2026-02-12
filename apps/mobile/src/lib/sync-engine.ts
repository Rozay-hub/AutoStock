import { query, run, getOne, generateUUID, transact } from './db';
import { getApiUrl, checkOnline } from './api';
import * as SecureStore from 'expo-secure-store';

const BATCH_SIZE = 100;
const SYNC_INTERVAL_MS = 5 * 60 * 1000;

let syncTimer: ReturnType<typeof setInterval> | null = null;
let isSyncing = false;
let onSyncStatusChanged: ((status: SyncStatus) => void) | null = null;

export interface SyncStatus {
  pendingCount: number;
  failedCount: number;
  lastSyncAt: string | null;
  cursor: string;
  isOnline: boolean;
  isSyncing: boolean;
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
    isOnline: false, // Will be updated by caller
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
    const res = await fetch(`${getApiUrl()}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshTok, device_id: deviceId }),
    });

    if (!res.ok) { await clearTokens(); return false; }

    const data: any = await res.json();
    await setTokens(data.access_token, data.refresh_token || refreshTok);
    return true;
  } catch {
    return false;
  }
}

// ============================================
// Core Sync
// ============================================

export async function syncNow(): Promise<{ success: boolean; error?: string }> {
  if (isSyncing) return { success: false, error: 'Sync already in progress' };

  const accessToken = await getAccessToken();
  if (!accessToken) return { success: false, error: 'Not authenticated' };

  const online = await checkOnline();
  if (!online) return { success: false, error: 'Offline' };

  isSyncing = true;
  notifyStatusChanged();

  try {
    const deviceId = getDeviceId();
    const authRow = getOne<{ business_id: string }>('SELECT business_id FROM cached_auth WHERE id = 1');
    if (!authRow) return { success: false, error: 'No cached auth' };
    const businessId = authRow.business_id;

    const pendingEvents = query<any>(
      `SELECT event_id, business_id, device_id, seq, event_type, payload_json, created_at
       FROM sync_outbox WHERE status = 'pending' ORDER BY seq LIMIT ${BATCH_SIZE}`
    );

    const events = pendingEvents.map((row: any) => ({
      event_id: row.event_id, business_id: row.business_id, device_id: row.device_id,
      seq: row.seq, event_type: row.event_type, payload_json: row.payload_json, created_at: row.created_at,
    }));

    const cursorRow = getOne<{ cursor: string }>('SELECT cursor FROM sync_state WHERE id = 1');
    const cursor = cursorRow?.cursor ?? '';

    let token = accessToken;
    let res = await fetch(`${getApiUrl()}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({ business_id: businessId, device_id: deviceId, cursor, events }),
    });

    if (res.status === 401) {
      const refreshed = await tryRefreshToken();
      if (!refreshed) return { success: false, error: 'Authentication expired' };
      token = (await getAccessToken())!;
      res = await fetch(`${getApiUrl()}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ business_id: businessId, device_id: deviceId, cursor, events }),
      });
    }

    if (!res.ok) throw new Error(`Sync failed: ${res.status}`);

    const syncResponse: any = await res.json();

    // Mark sent events
    if (syncResponse.ack?.last_seq_accepted > 0) {
      run("UPDATE sync_outbox SET status = 'sent' WHERE seq <= ? AND status = 'pending'", [syncResponse.ack.last_seq_accepted]);
      run("DELETE FROM sync_outbox WHERE status = 'sent'");
    }

    // Update cursor
    const newSeq = syncResponse.ack?.last_seq_accepted ?? 0;
    run('UPDATE sync_state SET cursor = ?, last_sync_at = ?, last_seq_sent = CASE WHEN ? > last_seq_sent THEN ? ELSE last_seq_sent END WHERE id = 1',
      [syncResponse.cursor, new Date().toISOString(), newSeq, newSeq]);

    // Apply remote events
    if (syncResponse.events?.length > 0) {
      for (const event of syncResponse.events) {
        applyRemoteEvent(event);
      }
    }

    notifyStatusChanged();
    return { success: true };
  } catch (err: any) {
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

  switch (event.event_type) {
    case 'SALE_CREATED': applySaleCreated(payload); break;
    case 'INVENTORY_MOVEMENT_CREATED': applyInventoryMovement(payload); break;
    case 'PRODUCT_CREATED': applyProductCreated(payload); break;
    case 'PRODUCT_UPDATED': applyProductUpdated(payload); break;
    case 'ENGINE_TYPE_CREATED': applyEngineTypeCreated(payload); break;
    case 'ENGINE_TYPE_UPDATED': applyEngineTypeUpdated(payload); break;
    case 'ENGINE_TYPE_DEACTIVATED': applyEngineTypeDeactivated(payload); break;
    case 'SET_CREATED': applySetCreated(payload); break;
    case 'SET_UPDATED': applySetUpdated(payload); break;
  }

  run('INSERT INTO applied_events (event_id, applied_at) VALUES (?, ?)', [event.event_id, new Date().toISOString()]);
}

function applySaleCreated(p: any): void {
  if (getOne('SELECT 1 FROM sales WHERE id = ?', [p.sale_id])) return;
  run(`INSERT INTO sales (id, business_id, customer_name, subtotal, total, payment_method, created_by, created_by_name, created_by_role, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?)`,
    [p.sale_id, p.business_id, p.customer_name, p.totals.subtotal, p.totals.total, p.payment_method, p.sold_by_user_id, p.sold_by_role, p.created_at]);
  for (const item of p.items) {
    run(`INSERT INTO sale_items (id, sale_id, product_id, set_id, quantity, unit_price, subtotal, item_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [generateUUID(), p.sale_id, item.product_id || null, item.set_id || null, item.qty, item.unit_price, item.line_total, item.name, p.created_at]);
  }
}

function applyInventoryMovement(p: any): void {
  if (getOne('SELECT 1 FROM inventory_logs WHERE id = ?', [p.movement_id])) return;
  const product = getOne<{ quantity: number }>('SELECT quantity FROM products WHERE id = ?', [p.product_id]);
  if (!product) return;
  const newQty = product.quantity + p.qty_delta;
  run('UPDATE products SET quantity = ? WHERE id = ?', [newQty, p.product_id]);
  const action = p.qty_delta >= 0 ? 'added' : (p.reason === 'stock_out_sale' ? 'sold' : 'removed');
  run(`INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?)`,
    [p.movement_id, p.product_id, action, Math.abs(p.qty_delta), product.quantity, newQty, p.performed_by_user_id, p.note, p.created_at]);
}

function applyProductCreated(p: any): void {
  if (getOne('SELECT 1 FROM products WHERE id = ?', [p.product_id])) return;
  run(`INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.product_id, p.business_id, p.engine_type_id, p.name, p.type, p.price, p.cost_price, p.quantity, p.is_active ? 1 : 0, p.created_at]);
}

function applyProductUpdated(p: any): void {
  run(`UPDATE products SET engine_type_id = ?, name = ?, type = ?, price = ?, cost_price = ?, is_active = ?, updated_at = ? WHERE id = ?`,
    [p.engine_type_id, p.name, p.type, p.price, p.cost_price, p.is_active ? 1 : 0, p.updated_at, p.product_id]);
}

function applyEngineTypeCreated(p: any): void {
  if (getOne('SELECT 1 FROM engine_types WHERE id = ?', [p.engine_type_id])) return;
  run('INSERT INTO engine_types (id, business_id, name, created_at) VALUES (?, ?, ?, ?)',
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
  run('INSERT INTO sets (id, business_id, engine_type_id, name, price, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [p.set_id, p.business_id, p.engine_type_id, p.name, p.price, p.created_at]);
  for (const item of p.items) {
    run('INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, ?)',
      [generateUUID(), p.set_id, item.product_id, item.qty_required]);
  }
}

function applySetUpdated(p: any): void {
  run('UPDATE sets SET engine_type_id = ?, name = ?, price = ?, is_active = ?, updated_at = ? WHERE id = ?',
    [p.engine_type_id, p.name, p.price, p.is_active ? 1 : 0, p.updated_at, p.set_id]);
  run('DELETE FROM set_items WHERE set_id = ?', [p.set_id]);
  for (const item of p.items) {
    run('INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, ?)',
      [generateUUID(), p.set_id, item.product_id, item.qty_required]);
  }
}

// ============================================
// Sync event emitter (used by screens)
// ============================================

export function emitSyncEvent(eventType: string, payload: any): void {
  const seq = getNextSeq();
  const deviceId = getDeviceId();
  const eventId = generateUUID();
  const businessId = payload.business_id || payload.businessId || '';
  createOutboxEvent(eventId, businessId, deviceId, seq, eventType, JSON.stringify(payload), new Date().toISOString());
}

// ============================================
// Auto-sync
// ============================================

export function startAutoSync(): void {
  if (syncTimer) return;
  syncTimer = setInterval(async () => {
    const token = await getAccessToken();
    if (token) syncNow().catch(() => {});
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

function notifyStatusChanged(): void {
  if (onSyncStatusChanged) onSyncStatusChanged(getSyncStatus());
}
