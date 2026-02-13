const { getDatabase, saveDatabase } = require('./database/index')
const { BrowserWindow } = require('electron')
const path = require('path')
const fs = require('fs')

const DEFAULT_API_BASE_URL = 'https://autostockapi-production.up.railway.app'
const BATCH_SIZE = 100
const REMOTE_PAGE_SIZE = 500
const MAX_REMOTE_PAGES = 20
const SYNC_INTERVAL_MS = 60 * 1000
const IMMEDIATE_SYNC_DEBOUNCE_MS = 1500

let syncTimer: any = null
let immediateSyncTimer: any = null
let isSyncing = false
let accessToken: string | null = null
let refreshToken: string | null = null
let resolvedApiBaseUrl: string | null = null
let sessionInvalidatedNotified = false

function normalizeApiBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) return DEFAULT_API_BASE_URL
  const withScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const parsed = new URL(withScheme)
    const pathname = parsed.pathname.replace(/\/+$/, '')
    return `${parsed.protocol}//${parsed.host}${pathname}`
  } catch {
    return DEFAULT_API_BASE_URL
  }
}

function readEnvValueFromFile(key: string): string | null {
  const candidates = ['.env.local', '.env']
  for (const filename of candidates) {
    const envPath = path.resolve(__dirname, '..', filename)
    if (!fs.existsSync(envPath)) continue
    const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const idx = trimmed.indexOf('=')
      if (idx < 0) continue
      const currentKey = trimmed.slice(0, idx).trim()
      if (currentKey !== key) continue
      const rawValue = trimmed.slice(idx + 1).trim()
      return rawValue.replace(/^['"]|['"]$/g, '')
    }
  }
  return null
}

export function getApiBaseUrl(): string {
  if (resolvedApiBaseUrl) return resolvedApiBaseUrl
  const raw =
    process.env.VITE_API_URL ||
    process.env.AUTOSTOCK_API_URL ||
    readEnvValueFromFile('VITE_API_URL') ||
    DEFAULT_API_BASE_URL
  resolvedApiBaseUrl = normalizeApiBaseUrl(raw)
  return resolvedApiBaseUrl
}

function buildSyncRequestPayload(params: {
  businessId: string
  deviceId: string
  cursor: string
  events: any[]
}): { business_id: string; device_id: string; cursor: string; events: any[] } {
  const businessId = params.businessId?.trim()
  if (!businessId) {
    throw new Error('Cannot sync: business not loaded. Please login online.')
  }

  const deviceId = params.deviceId?.trim()
  if (!deviceId) {
    throw new Error('Cannot sync: device not initialized. Please restart app.')
  }

  let prevSeq = 0
  const events = params.events.map((rawEvent, idx) => {
    const event = {
      ...rawEvent,
      business_id: businessId,
      device_id: deviceId,
    }

    if (!event.event_id || typeof event.event_id !== 'string') {
      throw new Error(`Cannot sync: outbox event ${idx + 1} missing event_id.`)
    }
    if (!event.event_type || typeof event.event_type !== 'string') {
      throw new Error(`Cannot sync: outbox event ${idx + 1} missing event_type.`)
    }
    if (!event.payload_json || typeof event.payload_json !== 'string') {
      throw new Error(`Cannot sync: outbox event ${idx + 1} missing payload_json.`)
    }
    if (!event.created_at || typeof event.created_at !== 'string') {
      throw new Error(`Cannot sync: outbox event ${idx + 1} missing created_at.`)
    }
    if (!Number.isInteger(event.seq) || event.seq <= 0) {
      throw new Error(`Cannot sync: outbox event ${idx + 1} has invalid seq.`)
    }
    if (idx > 0 && event.seq <= prevSeq) {
      throw new Error('Cannot sync: local event sequence is out of order.')
    }

    prevSeq = event.seq
    return event
  })

  return {
    business_id: businessId,
    device_id: deviceId,
    cursor: params.cursor || '',
    events,
  }
}

// ============================================
// Token Management (main process only)
// ============================================

export function setTokens(access: string, refresh: string): void {
  accessToken = access
  refreshToken = refresh
  sessionInvalidatedNotified = false
}

export function getAccessToken(): string | null {
  return accessToken
}

export function clearTokens(): void {
  accessToken = null
  refreshToken = null
}

function notifySessionInvalidated(reason: string): void {
  if (sessionInvalidatedNotified) return
  sessionInvalidatedNotified = true
  notifyRenderer('sync:session-invalidated', { reason })
}

function hydrateTokensFromCache(): boolean {
  const db = getDatabase()
  const tokenResult = db.exec('SELECT refresh_token_encrypted, access_token_encrypted FROM cached_auth WHERE id = 1')
  if (tokenResult.length === 0 || tokenResult[0].values.length === 0) return false

  const cachedRefresh = tokenResult[0].values[0][0] as string | null
  const cachedAccess = tokenResult[0].values[0][1] as string | null

  if (cachedAccess && !accessToken) {
    accessToken = cachedAccess
  }
  if (cachedRefresh && !refreshToken) {
    refreshToken = cachedRefresh
  }

  return !!accessToken
}

// ============================================
// Device ID
// ============================================

export function getDeviceId(): string {
  const db = getDatabase()
  const result = db.exec('SELECT device_id FROM sync_state WHERE id = 1')
  if (result.length > 0 && result[0].values.length > 0) {
    return result[0].values[0][0] as string
  }
  // Should not happen — migration 004 creates it
  const crypto = require('crypto')
  const deviceId = crypto.randomUUID()
  db.run('INSERT OR REPLACE INTO sync_state (id, device_id, cursor, last_seq_sent) VALUES (1, ?, \'\', 0)', [deviceId])
  saveDatabase()
  return deviceId
}

// ============================================
// Outbox: Create Events
// ============================================

export function getNextSeq(): number {
  const db = getDatabase()
  // Get max seq from outbox + sync_state
  const stateResult = db.exec('SELECT last_seq_sent FROM sync_state WHERE id = 1')
  const lastSent = stateResult.length > 0 ? (stateResult[0].values[0][0] as number) : 0

  const maxOutboxResult = db.exec('SELECT MAX(seq) FROM sync_outbox')
  const maxOutbox = maxOutboxResult.length > 0 && maxOutboxResult[0].values[0][0] !== null
    ? (maxOutboxResult[0].values[0][0] as number)
    : 0

  return Math.max(lastSent, maxOutbox) + 1
}

export function createOutboxEvent(
  eventId: string,
  businessId: string,
  deviceId: string,
  seq: number,
  eventType: string,
  payloadJson: string,
  createdAt: string
): void {
  const db = getDatabase()
  db.run(
    `INSERT INTO sync_outbox (event_id, business_id, device_id, seq, event_type, payload_json, created_at, status, retry_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
    [eventId, businessId, deviceId, seq, eventType, payloadJson, createdAt]
  )
  saveDatabase()
  scheduleImmediateSync('local_change')
}

function scheduleImmediateSync(reason: string): void {
  if (immediateSyncTimer) {
    clearTimeout(immediateSyncTimer)
  }

  immediateSyncTimer = setTimeout(async () => {
    immediateSyncTimer = null
    if (!accessToken) return
    const result = await syncNow()
    if (!result.success && result.error && result.error !== 'Sync already in progress') {
      console.warn(`[AutoStock Desktop] immediate sync failed (${reason}): ${result.error}`)
    }
  }, IMMEDIATE_SYNC_DEBOUNCE_MS)
}

// ============================================
// Sync Status
// ============================================

export function getSyncStatus(): {
  pendingCount: number
  failedCount: number
  lastSyncAt: string | null
  cursor: string
  isOnline: boolean
  isSyncing: boolean
} {
  const db = getDatabase()

  const pendingResult = db.exec("SELECT COUNT(*) FROM sync_outbox WHERE status = 'pending'")
  const pendingCount = pendingResult.length > 0 ? (pendingResult[0].values[0][0] as number) : 0

  const failedResult = db.exec("SELECT COUNT(*) FROM sync_outbox WHERE status = 'failed'")
  const failedCount = failedResult.length > 0 ? (failedResult[0].values[0][0] as number) : 0

  const stateResult = db.exec('SELECT last_sync_at, cursor FROM sync_state WHERE id = 1')
  const lastSyncAt = stateResult.length > 0 ? (stateResult[0].values[0][0] as string | null) : null
  const cursor = stateResult.length > 0 ? (stateResult[0].values[0][1] as string) : ''

  return {
    pendingCount,
    failedCount,
    lastSyncAt,
    cursor,
    isOnline: accessToken !== null,
    isSyncing,
  }
}

// ============================================
// Online Check
// ============================================

async function checkOnline(): Promise<boolean> {
  try {
    const response = await fetch(`${getApiBaseUrl()}/health`, { method: 'GET' })
    return response.ok
  } catch {
    return false
  }
}

// ============================================
// Token Refresh
// ============================================

async function tryRefreshToken(): Promise<boolean> {
  if (!refreshToken) return false

  try {
    const deviceId = getDeviceId()
    const response = await fetch(`${getApiBaseUrl()}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        refresh_token: refreshToken,
        device_id: deviceId,
      }),
    })

    if (!response.ok) {
      clearTokens()
      return false
    }

    const data: any = await response.json()
    accessToken = data.access_token
    if (data.refresh_token) {
      refreshToken = data.refresh_token
    }

    // Update cached auth
    const db = getDatabase()
    db.run(
      'UPDATE cached_auth SET access_token_encrypted = ?, token_expires_at = ?, last_online_login = ? WHERE id = 1',
      [accessToken, data.token_expires_at, new Date().toISOString()]
    )
    saveDatabase()

    return true
  } catch {
    return false
  }
}

// ============================================
// Core Sync Logic
// ============================================

export async function syncNow(): Promise<{ success: boolean; error?: string }> {
  if (isSyncing) {
    return { success: false, error: 'Sync already in progress' }
  }

  if (!accessToken) {
    hydrateTokensFromCache()
  }

  if (!accessToken) {
    return { success: false, error: 'Not authenticated' }
  }

  const online = await checkOnline()
  if (!online) {
    console.warn('[AutoStock Desktop] health check failed, attempting /sync anyway')
  }

  isSyncing = true
  notifyRenderer('sync:status-changed', { isSyncing: true })

  try {
    const db = getDatabase()
    const deviceId = getDeviceId()

    // Get business_id from cached_auth
    const authResult = db.exec('SELECT business_id FROM cached_auth WHERE id = 1')
    if (authResult.length === 0 || authResult[0].values.length === 0) {
      return { success: false, error: 'Cannot sync: business not loaded. Please login online.' }
    }
    const businessId = authResult[0].values[0][0] as string

    // Get pending events
    const pendingResult = db.exec(
      `SELECT event_id, business_id, device_id, seq, event_type, payload_json, created_at
       FROM sync_outbox WHERE status = 'pending' ORDER BY seq LIMIT ${BATCH_SIZE}`
    )

    const events = pendingResult.length > 0
      ? pendingResult[0].values.map((row: any[]) => ({
          event_id: row[0],
          business_id: row[1],
          device_id: row[2],
          seq: row[3],
          event_type: row[4],
          payload_json: row[5],
          created_at: row[6],
        }))
      : []

    // Get cursor
    const cursorResult = db.exec('SELECT cursor FROM sync_state WHERE id = 1')
    const cursor = cursorResult.length > 0 ? (cursorResult[0].values[0][0] as string) : ''

    let token = accessToken as string
    let nextCursor = cursor
    let ackLastSeq = 0

    for (let page = 0; page < MAX_REMOTE_PAGES; page += 1) {
      const syncPayload = buildSyncRequestPayload({
        businessId,
        deviceId,
        cursor: nextCursor,
        events: page === 0 ? events : [],
      })

      let response = await fetch(`${getApiBaseUrl()}/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify(syncPayload),
      })

      if (response.status === 401) {
        const refreshed = await tryRefreshToken()
        if (!refreshed || !accessToken) {
          clearTokens()
          notifySessionInvalidated('Authentication expired')
          return { success: false, error: 'Authentication expired' }
        }
        token = accessToken
        response = await fetch(`${getApiBaseUrl()}/sync`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
          },
          body: JSON.stringify(syncPayload),
        })
      }

      if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Sync failed: ${response.status} ${errorText}`)
      }

      const syncResponse: any = await response.json()
      ackLastSeq = Math.max(ackLastSeq, syncResponse.ack?.last_seq_accepted ?? 0)
      nextCursor = syncResponse.cursor ?? nextCursor

      if (syncResponse.events && syncResponse.events.length > 0) {
        for (const event of syncResponse.events) {
          await applyRemoteEvent(event)
        }
      }

      if (!syncResponse.events || syncResponse.events.length < REMOTE_PAGE_SIZE) {
        break
      }
    }

    if (ackLastSeq > 0) {
      db.run(
        "UPDATE sync_outbox SET status = 'sent' WHERE seq <= ? AND status = 'pending'",
        [ackLastSeq]
      )
      db.run("DELETE FROM sync_outbox WHERE status = 'sent'")
    }

    db.run(
      'UPDATE sync_state SET cursor = ?, last_sync_at = ?, last_seq_sent = CASE WHEN ? > last_seq_sent THEN ? ELSE last_seq_sent END WHERE id = 1',
      [nextCursor, new Date().toISOString(), ackLastSeq, ackLastSeq]
    )

    saveDatabase()

    notifyRenderer('sync:status-changed', getSyncStatus())
    return { success: true }
  } catch (err: any) {
    // Mark failed events
    const db = getDatabase()
    db.run(
      "UPDATE sync_outbox SET status = 'failed', retry_count = retry_count + 1, last_error = ? WHERE status = 'pending'",
      [err.message]
    )
    saveDatabase()

    return { success: false, error: err.message }
  } finally {
    isSyncing = false
    notifyRenderer('sync:status-changed', { isSyncing: false })
  }
}

// ============================================
// Apply Remote Events
// ============================================

async function applyRemoteEvent(event: any): Promise<void> {
  const db = getDatabase()

  // Check if already applied
  const existsResult = db.exec('SELECT 1 FROM applied_events WHERE event_id = ?', [event.event_id])
  if (existsResult.length > 0 && existsResult[0].values.length > 0) {
    return
  }

  const payload = typeof event.payload_json === 'string'
    ? JSON.parse(event.payload_json)
    : event.payload_json

  switch (event.event_type) {
    case 'BUSINESS_UPDATED':
      applyBusinessUpdated(payload)
      break
    case 'PAYMENT_DETAILS_UPDATED':
      applyPaymentDetailsUpdated(payload)
      break
    case 'USER_CREATED':
      applyUserCreated(payload)
      break
    case 'SALE_CREATED':
      applySaleCreated(payload)
      break
    case 'INVENTORY_MOVEMENT_CREATED':
      applyInventoryMovement(payload)
      break
    case 'EMPLOYEE_DEACTIVATED':
      applyEmployeeDeactivated(payload)
      break
    case 'EMPLOYEE_REACTIVATED':
      applyEmployeeReactivated(payload)
      break
    case 'PRODUCT_CREATED':
      applyProductCreated(payload)
      break
    case 'PRODUCT_UPDATED':
      applyProductUpdated(payload)
      break
    case 'ENGINE_TYPE_CREATED':
      applyEngineTypeCreated(payload)
      break
    case 'ENGINE_TYPE_UPDATED':
      applyEngineTypeUpdated(payload)
      break
    case 'ENGINE_TYPE_DEACTIVATED':
      applyEngineTypeDeactivated(payload)
      break
    case 'SET_CREATED':
      applySetCreated(payload)
      break
    case 'SET_UPDATED':
      applySetUpdated(payload)
      break
  }

  // Mark as applied
  db.run('INSERT INTO applied_events (event_id, applied_at) VALUES (?, ?)', [
    event.event_id,
    new Date().toISOString(),
  ])
}

function applyBusinessUpdated(p: any): void {
  if (!p?.business_id) return
  const db = getDatabase()
  db.run(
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
  )
}

function applyPaymentDetailsUpdated(p: any): void {
  if (!p?.business_id) return
  const db = getDatabase()
  db.run(
    `INSERT INTO payment_details (id, business_id, bank_name, account_name, account_number, notes, updated_at)
     VALUES (
       COALESCE((SELECT id FROM payment_details WHERE business_id = ?), hex(randomblob(16))),
       ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP)
     )
     ON CONFLICT(business_id) DO UPDATE SET
       bank_name = COALESCE(excluded.bank_name, payment_details.bank_name),
       account_name = COALESCE(excluded.account_name, payment_details.account_name),
       account_number = COALESCE(excluded.account_number, payment_details.account_number),
       notes = COALESCE(excluded.notes, payment_details.notes),
       updated_at = COALESCE(excluded.updated_at, CURRENT_TIMESTAMP)`,
    [
      p.business_id,
      p.business_id,
      p.bank_name ?? null,
      p.account_name ?? null,
      p.account_number ?? null,
      p.notes ?? null,
      p.updated_at ?? null,
    ]
  )
}

function applyUserCreated(p: any): void {
  if (!p?.user_id || !p?.business_id) return
  const db = getDatabase()
  const role = String(p.role || 'employee').toLowerCase() === 'owner' ? 'owner' : 'employee'
  db.run(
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
  )
}

function ensureUserExists(userId: string | null | undefined, businessId: string, role: string, fallbackName?: string): void {
  const id = (userId || '').trim()
  if (!id) return
  const db = getDatabase()
  const existing = db.exec('SELECT full_name, role FROM users WHERE id = ?', [id])
  if (existing.length > 0 && existing[0].values.length > 0) {
    const currentName = String(existing[0].values[0][0] || '').trim()
    const currentRole = String(existing[0].values[0][1] || '').trim().toLowerCase()
    const nextName = String(fallbackName || '').trim()
    const shouldUpgradeName = !!nextName && (
      !currentName ||
      currentName.toLowerCase() === 'synced user' ||
      currentName.toLowerCase() === 'unknown user'
    )
    const nextRole = role === 'owner' ? 'owner' : 'employee'
    if (shouldUpgradeName || (currentRole !== nextRole && currentRole !== 'owner')) {
      db.run(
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
      )
      if (nextName) {
        db.run(
          `UPDATE sales
           SET created_by_name = ?
           WHERE created_by = ?
             AND (created_by_name IS NULL OR TRIM(created_by_name) = '' OR LOWER(TRIM(created_by_name)) IN ('unknown user','synced user'))`,
          [nextName, id]
        )
      }
    }
    return
  }
  db.run(
    `INSERT INTO users (id, business_id, full_name, email, phone, password_hash, role, is_active, created_at, updated_at)
     VALUES (?, ?, ?, NULL, NULL, 'synced-placeholder', ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    [id, businessId, fallbackName || 'Synced User', role === 'owner' ? 'owner' : 'employee']
  )
}

function applySaleCreated(p: any): void {
  const db = getDatabase()
  ensureUserExists(p.sold_by_user_id, p.business_id, p.sold_by_role, p.sold_by_name || p.created_by_name)

  const saleExists = db.exec('SELECT 1 FROM sales WHERE id = ?', [p.sale_id]).length > 0
    && db.exec('SELECT 1 FROM sales WHERE id = ?', [p.sale_id])[0].values.length > 0
  const itemCountResult = db.exec('SELECT COUNT(*) as c FROM sale_items WHERE sale_id = ?', [p.sale_id])
  const existingItemCount = itemCountResult.length > 0 ? Number(itemCountResult[0].values[0][0]) : 0

  if (!saleExists) {
    db.run(
      `INSERT INTO sales (id, business_id, customer_name, subtotal, total, payment_method, created_by, created_by_name, created_by_role, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        p.sale_id,
        p.business_id,
        p.customer_name || null,
        p.totals?.subtotal ?? p.total ?? 0,
        p.totals?.total ?? p.total ?? p.totals?.subtotal ?? 0,
        p.payment_method || null,
        p.sold_by_user_id,
        p.sold_by_name || '',
        p.sold_by_role,
        p.created_at,
      ]
    )
  }

  if (existingItemCount > 0) return

  for (const item of (p.items || [])) {
    const itemId = require('crypto').randomUUID()
    const productExists = item.product_id
      ? db.exec('SELECT 1 FROM products WHERE id = ?', [item.product_id])
      : []
    const setExists = item.set_id
      ? db.exec('SELECT 1 FROM sets WHERE id = ?', [item.set_id])
      : []
    const safeProductId = productExists.length > 0 && productExists[0].values.length > 0 ? item.product_id : null
    const safeSetId = setExists.length > 0 && setExists[0].values.length > 0 ? item.set_id : null
    let costTotal = typeof item.cost_total === 'number' ? item.cost_total : 0
    if (!(typeof item.cost_total === 'number')) {
      if (safeProductId) {
        const costResult = db.exec('SELECT cost_price FROM products WHERE id = ?', [safeProductId])
        const unitCost = costResult.length > 0 && costResult[0].values.length > 0
          ? Number(costResult[0].values[0][0]) || 0
          : 0
        costTotal = unitCost * (item.qty || 0)
      } else if (safeSetId) {
        const setCostResult = db.exec(
          `SELECT COALESCE(SUM(si.qty_required * p.cost_price), 0) as cost_total
           FROM set_items si
           JOIN products p ON p.id = si.product_id
           WHERE si.set_id = ?`,
          [safeSetId]
        )
        const setUnitCost = setCostResult.length > 0 && setCostResult[0].values.length > 0
          ? Number(setCostResult[0].values[0][0]) || 0
          : 0
        costTotal = setUnitCost * (item.qty || 0)
      }
    }
    const profitTotal = typeof item.profit_total === 'number'
      ? item.profit_total
      : ((item.line_total ?? 0) - costTotal)
    db.run(
      `INSERT INTO sale_items (id, sale_id, product_id, set_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [itemId, p.sale_id, safeProductId, safeSetId,
       item.qty || 0, item.unit_price || 0, item.line_total || 0, costTotal, profitTotal, item.name || 'Item', p.created_at]
    )
  }

  const invoiceExists = db.exec('SELECT 1 FROM invoices WHERE sale_id = ?', [p.sale_id])
  if (!(invoiceExists.length > 0 && invoiceExists[0].values.length > 0)) {
    db.run(
      `INSERT OR IGNORE INTO invoices (id, business_id, sale_id, invoice_number, created_at)
       SELECT hex(randomblob(16)), ?, ?, COALESCE(MAX(invoice_number), 0) + 1, ?
       FROM invoices WHERE business_id = ?`,
      [p.business_id, p.sale_id, p.created_at || new Date().toISOString(), p.business_id]
    )
  }
}

function applyInventoryMovement(p: any): void {
  const db = getDatabase()
  ensureUserExists(p.performed_by_user_id, p.business_id, 'employee')

  // Check for duplicate movement_id in inventory_logs
  const exists = db.exec('SELECT 1 FROM inventory_logs WHERE id = ?', [p.movement_id])
  if (exists.length > 0 && exists[0].values.length > 0) return

  // Get current quantity
  const qtyResult = db.exec('SELECT quantity FROM products WHERE id = ?', [p.product_id])
  if (qtyResult.length === 0 || qtyResult[0].values.length === 0) return

  const currentQty = qtyResult[0].values[0][0] as number
  const newQty = currentQty + p.qty_delta

  // Update product quantity (allow negative)
  db.run('UPDATE products SET quantity = ? WHERE id = ?', [newQty, p.product_id])

  // Create inventory log
  const action = p.qty_delta >= 0 ? 'added' : (p.reason === 'stock_out_sale' ? 'sold' : 'removed')
  db.run(
    `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?)`,
    [p.movement_id, p.product_id, action, Math.abs(p.qty_delta), currentQty, newQty,
     p.performed_by_user_id, p.note, p.created_at]
  )
}

function applyEmployeeDeactivated(p: any): void {
  if (!p?.user_id) return
  const db = getDatabase()
  db.run(
    'UPDATE users SET is_active = 0, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ? AND business_id = ?',
    [p.updated_at || null, p.user_id, p.business_id]
  )

  const currentAuth = db.exec('SELECT user_id FROM cached_auth WHERE id = 1')
  const currentUserId = currentAuth.length > 0 && currentAuth[0].values.length > 0
    ? String(currentAuth[0].values[0][0] || '')
    : ''
  if (currentUserId && currentUserId === String(p.user_id)) {
    clearTokens()
    notifySessionInvalidated('Account deactivated')
  }
}

function applyEmployeeReactivated(p: any): void {
  if (!p?.user_id) return
  const db = getDatabase()
  db.run(
    'UPDATE users SET is_active = 1, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ? AND business_id = ?',
    [p.updated_at || null, p.user_id, p.business_id]
  )
}

function applyProductCreated(p: any): void {
  const db = getDatabase()
  const exists = db.exec('SELECT 1 FROM products WHERE id = ?', [p.product_id])
  if (exists.length > 0 && exists[0].values.length > 0) return

  db.run(
    `INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.product_id, p.business_id, p.engine_type_id, p.name, p.type,
     p.price, p.cost_price, p.quantity, p.is_active ? 1 : 0, p.created_at]
  )
}

function applyProductUpdated(p: any): void {
  const db = getDatabase()
  db.run(
    `UPDATE products SET engine_type_id = ?, name = ?, type = ?, price = ?, cost_price = ?, is_active = ?, updated_at = ?
     WHERE id = ?`,
    [p.engine_type_id, p.name, p.type, p.price, p.cost_price,
     p.is_active ? 1 : 0, p.updated_at, p.product_id]
  )
}

function applyEngineTypeCreated(p: any): void {
  const db = getDatabase()
  const exists = db.exec('SELECT 1 FROM engine_types WHERE id = ?', [p.engine_type_id])
  if (exists.length > 0 && exists[0].values.length > 0) return

  db.run(
    'INSERT INTO engine_types (id, business_id, name, created_at) VALUES (?, ?, ?, ?)',
    [p.engine_type_id, p.business_id, p.name, p.created_at]
  )
}

function applyEngineTypeUpdated(p: any): void {
  const db = getDatabase()
  db.run(
    'UPDATE engine_types SET name = ?, updated_at = ? WHERE id = ?',
    [p.name, p.updated_at, p.engine_type_id]
  )
}

function applyEngineTypeDeactivated(p: any): void {
  const db = getDatabase()
  db.run(
    'UPDATE engine_types SET is_active = 0, updated_at = ? WHERE id = ?',
    [p.updated_at, p.engine_type_id]
  )
}

function applySetCreated(p: any): void {
  const db = getDatabase()
  const exists = db.exec('SELECT 1 FROM sets WHERE id = ?', [p.set_id])
  if (exists.length > 0 && exists[0].values.length > 0) return

  db.run(
    'INSERT INTO sets (id, business_id, engine_type_id, name, price, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [p.set_id, p.business_id, p.engine_type_id, p.name, p.price, p.created_at]
  )

  for (const item of p.items) {
    const itemId = require('crypto').randomUUID()
    db.run(
      'INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, ?)',
      [itemId, p.set_id, item.product_id, item.qty_required]
    )
  }
}

function applySetUpdated(p: any): void {
  const db = getDatabase()
  db.run(
    'UPDATE sets SET engine_type_id = ?, name = ?, price = ?, is_active = ?, updated_at = ? WHERE id = ?',
    [p.engine_type_id, p.name, p.price, p.is_active ? 1 : 0, p.updated_at, p.set_id]
  )

  // Replace set_items
  db.run('DELETE FROM set_items WHERE set_id = ?', [p.set_id])
  for (const item of p.items) {
    const itemId = require('crypto').randomUUID()
    db.run(
      'INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, ?)',
      [itemId, p.set_id, item.product_id, item.qty_required]
    )
  }
}

// ============================================
// Auto-sync Timer
// ============================================

export function startAutoSync(): void {
  if (syncTimer) return
  scheduleImmediateSync('startup')
  syncTimer = setInterval(() => {
    if (accessToken) {
      syncNow().catch(() => {})
    }
  }, SYNC_INTERVAL_MS)
}

export function stopAutoSync(): void {
  if (syncTimer) {
    clearInterval(syncTimer)
    syncTimer = null
  }
}

// ============================================
// Notify Renderer
// ============================================

function notifyRenderer(channel: string, data: any): void {
  const windows = BrowserWindow.getAllWindows()
  for (const win of windows) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, data)
    }
  }
}

// ============================================
// Online Auth
// ============================================

export async function loginOnline(
  emailOrPhone: string,
  password: string
): Promise<any> {
  const deviceId = getDeviceId()

  const response = await fetch(`${getApiBaseUrl()}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email_or_phone: emailOrPhone,
      password,
      device_id: deviceId,
    }),
  })

  if (!response.ok) {
    const err: any = await response.json().catch(() => ({ message: 'Login failed' }))
    throw new Error(err.message || 'Login failed')
  }

  const data: any = await response.json()

  // Store tokens in memory
  accessToken = data.access_token
  refreshToken = data.refresh_token

  // Cache auth for offline login
  const db = getDatabase()
  const bcrypt = require('bcryptjs')
  const passwordHash = bcrypt.hashSync(password, 10)

  db.run(
    `INSERT OR REPLACE INTO cached_auth (id, user_id, business_id, user_profile_json, password_hash, last_online_login, refresh_token_encrypted, access_token_encrypted, token_expires_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.user_profile.id,
      data.user_profile.business_id,
      JSON.stringify(data.user_profile),
      passwordHash,
      new Date().toISOString(),
      data.refresh_token,
      data.access_token,
      data.token_expires_at,
    ]
  )
  saveDatabase()

  // Start auto-sync
  startAutoSync()

  return data
}

export async function registerOwnerOnline(
  businessName: string,
  fullName: string,
  email: string,
  phone: string,
  password: string
): Promise<any> {
  const deviceId = getDeviceId()

  const response = await fetch(`${getApiBaseUrl()}/auth/register/owner`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      business_name: businessName,
      full_name: fullName,
      email: email || undefined,
      phone: phone || undefined,
      password,
      device_id: deviceId,
    }),
  })

  if (!response.ok) {
    const err: any = await response.json().catch(() => ({ message: 'Registration failed' }))
    throw new Error(err.message || 'Registration failed')
  }

  const data: any = await response.json()
  accessToken = data.access_token
  refreshToken = data.refresh_token

  // Cache auth
  const db = getDatabase()
  const bcrypt = require('bcryptjs')
  const passwordHash = bcrypt.hashSync(password, 10)

  db.run(
    `INSERT OR REPLACE INTO cached_auth (id, user_id, business_id, user_profile_json, password_hash, last_online_login, refresh_token_encrypted, access_token_encrypted, token_expires_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.user_profile.id,
      data.user_profile.business_id,
      JSON.stringify(data.user_profile),
      passwordHash,
      new Date().toISOString(),
      data.refresh_token,
      data.access_token,
      data.token_expires_at,
    ]
  )
  saveDatabase()

  startAutoSync()
  return data
}

export async function registerEmployeeOnline(
  fullName: string,
  email: string,
  phone: string,
  password: string,
  inviteCode: string
): Promise<any> {
  const deviceId = getDeviceId()

  const response = await fetch(`${getApiBaseUrl()}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      full_name: fullName,
      email: email || undefined,
      phone: phone || undefined,
      password,
      invite_code: inviteCode,
      device_id: deviceId,
    }),
  })

  if (!response.ok) {
    const err: any = await response.json().catch(() => ({ message: 'Registration failed' }))
    throw new Error(err.message || 'Registration failed')
  }

  const data: any = await response.json()
  accessToken = data.access_token
  refreshToken = data.refresh_token

  const db = getDatabase()
  const bcrypt = require('bcryptjs')
  const passwordHash = bcrypt.hashSync(password, 10)

  db.run(
    `INSERT OR REPLACE INTO cached_auth (id, user_id, business_id, user_profile_json, password_hash, last_online_login, refresh_token_encrypted, access_token_encrypted, token_expires_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.user_profile.id,
      data.user_profile.business_id,
      JSON.stringify(data.user_profile),
      passwordHash,
      new Date().toISOString(),
      data.refresh_token,
      data.access_token,
      data.token_expires_at,
    ]
  )
  saveDatabase()

  startAutoSync()
  return data
}

export async function generateInviteOnline(): Promise<any> {
  if (!accessToken) {
    hydrateTokensFromCache()
  }
  if (!accessToken) {
    throw new Error('Not authenticated')
  }

  let response = await fetch(`${getApiBaseUrl()}/invites/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${accessToken}`,
    },
    body: '{}',
  })

  if (response.status === 401) {
    const refreshed = await tryRefreshToken()
    if (!refreshed || !accessToken) {
      throw new Error('Authentication expired')
    }
    response = await fetch(`${getApiBaseUrl()}/invites/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${accessToken}`,
      },
      body: '{}',
    })
  }

  if (!response.ok) {
    const err: any = await response.json().catch(() => ({ message: 'Failed to generate invite code' }))
    throw new Error(err.message || 'Failed to generate invite code')
  }

  return response.json()
}

export async function validateInviteOnline(code: string): Promise<any> {
  const response = await fetch(`${getApiBaseUrl()}/invites/validate?code=${encodeURIComponent(code)}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  })

  if (!response.ok) {
    const err: any = await response.json().catch(() => ({ message: 'Invalid invite code' }))
    throw new Error(err.message || 'Invalid invite code')
  }

  return response.json()
}

export function loginOffline(emailOrPhone: string, password: string): any {
  const db = getDatabase()

  // Check cached auth
  const result = db.exec('SELECT user_profile_json, password_hash, last_online_login FROM cached_auth WHERE id = 1')
  if (result.length === 0 || result[0].values.length === 0) {
    throw new Error('No cached session. Connect to internet to sign in.')
  }

  const [profileJson, storedHash, lastOnlineLogin] = result[0].values[0]

  // Check 30-day expiry
  const lastLogin = new Date(lastOnlineLogin as string)
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  if (lastLogin < thirtyDaysAgo) {
    throw new Error('Offline session expired. Connect to internet to sign in.')
  }

  // Verify password
  const bcrypt = require('bcryptjs')
  if (!bcrypt.compareSync(password, storedHash)) {
    throw new Error('Invalid credentials')
  }

  const profile = JSON.parse(profileJson as string)

  const userRow = db.exec('SELECT is_active FROM users WHERE id = ?', [profile.id])
  if (userRow.length > 0 && userRow[0].values.length > 0) {
    const isActive = Number(userRow[0].values[0][0]) === 1
    if (!isActive) {
      throw new Error('Account deactivated. Contact your business owner.')
    }
  }

  // Restore tokens from cache
  const tokenResult = db.exec('SELECT refresh_token_encrypted, access_token_encrypted FROM cached_auth WHERE id = 1')
  if (tokenResult.length > 0 && tokenResult[0].values.length > 0) {
    refreshToken = tokenResult[0].values[0][0] as string
    accessToken = tokenResult[0].values[0][1] as string
  }

  return {
    user_profile: profile,
    offline: true,
  }
}

export function getCachedAuth(): any {
  const db = getDatabase()
  const result = db.exec('SELECT user_profile_json, last_online_login, refresh_token_encrypted, access_token_encrypted FROM cached_auth WHERE id = 1')
  if (result.length === 0 || result[0].values.length === 0) {
    return null
  }
  return {
    user_profile: JSON.parse(result[0].values[0][0] as string),
    last_online_login: result[0].values[0][1] as string,
    refresh_token: result[0].values[0][2] as string | null,
    access_token: result[0].values[0][3] as string | null,
  }
}

export function restoreSession(): boolean {
  const cached = getCachedAuth()
  if (!cached) return false

  // Check 30-day expiry
  const lastLogin = new Date(cached.last_online_login)
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  if (lastLogin < thirtyDaysAgo) return false

  const activeResult = getDatabase().exec('SELECT is_active FROM users WHERE id = ?', [cached.user_profile.id])
  if (activeResult.length > 0 && activeResult[0].values.length > 0) {
    const isActive = Number(activeResult[0].values[0][0]) === 1
    if (!isActive) return false
  }

  // Restore tokens into memory
  if (cached.access_token) {
    accessToken = cached.access_token
  }
  if (cached.refresh_token) {
    refreshToken = cached.refresh_token
  }

  // Start auto sync if we have tokens
  if (accessToken) {
    startAutoSync()
    // Trigger an immediate sync
    syncNow().catch(() => {})
  }

  return true
}
