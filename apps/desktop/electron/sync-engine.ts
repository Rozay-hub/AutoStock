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
const SYNC_REQUEST_TIMEOUT_MS = 60000
const VARIANT_RESYNC_REPAIR_MARKER = '__variant_resync_repair_2026_02_16_v5'
const FULL_STATE_PUSH_MARKER = '__desktop_full_state_push_2026_02_19_v1'
const PAYMENT_REPLAY_PUSH_MARKER = '__desktop_payment_replay_push_2026_02_20_v1'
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
}

let syncTimer: any = null
let immediateSyncTimer: any = null
let isSyncing = false
let accessToken: string | null = null
let refreshToken: string | null = null
let resolvedApiBaseUrl: string | null = null
let sessionInvalidatedNotified = false

function safeLog(method: 'log' | 'warn' | 'error', message: string): void {
  try {
    console[method](message)
  } catch (err: any) {
    if (err?.code === 'EPIPE') return
  }
}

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
    if (!accessToken) {
      hydrateTokensFromCache()
    }
    if (!accessToken) {
      safeLog('warn', `[AutoStock Desktop] immediate sync skipped (${reason}): no access token`)
      return
    }
    safeLog('log', `[AutoStock Desktop] immediate sync starting (${reason})`)
    const result = await syncNow()
    if (result.success) {
      safeLog('log', `[AutoStock Desktop] immediate sync succeeded (${reason})`)
    } else if (result.error && result.error !== 'Sync already in progress') {
      safeLog('warn', `[AutoStock Desktop] immediate sync failed (${reason}): ${result.error}`)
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
  const baseCandidates = Array.from(new Set([getApiBaseUrl(), DEFAULT_API_BASE_URL]))
  for (const baseUrl of baseCandidates) {
    try {
      const response = await fetchWithTimeout(`${baseUrl}/health`, { method: 'GET' }, 5000)
      if (response.ok) return true
    } catch {}
  }
  return false
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = 15000
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function fetchWithBaseFallback(
  path: string,
  init: RequestInit,
  timeoutMs: number = 15000
): Promise<Response> {
  const baseCandidates = Array.from(new Set([getApiBaseUrl(), DEFAULT_API_BASE_URL]))
  let lastError: any = null

  for (const baseUrl of baseCandidates) {
    try {
      return await fetchWithTimeout(`${baseUrl}${path}`, init, timeoutMs)
    } catch (err: any) {
      lastError = err
    }
  }

  const message = lastError?.message || 'fetch failed'
  throw new Error(message)
}

// ============================================
// Token Refresh
// ============================================

async function tryRefreshToken(): Promise<boolean> {
  if (!refreshToken) return false

  try {
    const deviceId = getDeviceId()
    const response = await fetchWithBaseFallback('/auth/refresh', {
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
  isSyncing = true
  notifyRenderer('sync:status-changed', { isSyncing: true })

  if (!accessToken) {
    hydrateTokensFromCache()
  }

  if (!accessToken) {
    isSyncing = false
    notifyRenderer('sync:status-changed', { isSyncing: false })
    return { success: false, error: 'Not authenticated' }
  }

  const online = await checkOnline()
  if (!online) {
    safeLog('warn', '[AutoStock Desktop] health check failed, attempting /sync anyway')
  }

  try {
    const db = getDatabase()
    const deviceId = getDeviceId()

    // Get business_id from cached_auth
    const authResult = db.exec('SELECT business_id FROM cached_auth WHERE id = 1')
    if (authResult.length === 0 || authResult[0].values.length === 0) {
      return { success: false, error: 'Cannot sync: business not loaded. Please login online.' }
    }
    const businessId = authResult[0].values[0][0] as string
    ensureOneTimeVariantResyncRepair()
    ensureOneTimeFullStatePush(businessId, deviceId)
    ensureOneTimePaymentReplayPush(businessId, deviceId)

    // Get pending events
    const pendingResult = db.exec(
      `SELECT event_id, business_id, device_id, seq, event_type, payload_json, created_at
       FROM sync_outbox WHERE status IN ('pending', 'failed') ORDER BY seq LIMIT ${BATCH_SIZE}`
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

    safeLog('log', `[AutoStock Desktop] syncNow: ${events.length} pending outbox events, business=${businessId}`)

    // Get cursor
    const cursorResult = db.exec('SELECT cursor FROM sync_state WHERE id = 1')
    const cursor = cursorResult.length > 0 ? (cursorResult[0].values[0][0] as string) : ''

    let token = accessToken as string
    let nextCursor = cursor
    let ackLastSeq = 0
    let appliedAnyRemoteEvents = false

    for (let page = 0; page < MAX_REMOTE_PAGES; page += 1) {
      const syncPayload = buildSyncRequestPayload({
        businessId,
        deviceId,
        cursor: nextCursor,
        events: page === 0 ? events : [],
      })

      let response = await fetchWithBaseFallback('/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify(syncPayload),
      }, SYNC_REQUEST_TIMEOUT_MS)

      if (response.status === 401) {
        const refreshed = await tryRefreshToken()
        if (!refreshed || !accessToken) {
          clearTokens()
          notifySessionInvalidated('Authentication expired')
          return { success: false, error: 'Authentication expired' }
        }
        token = accessToken
        response = await fetchWithBaseFallback('/sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
          },
          body: JSON.stringify(syncPayload),
        }, SYNC_REQUEST_TIMEOUT_MS)
      }

      if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Sync failed: ${response.status} ${errorText}`)
      }

      const syncResponse: any = await response.json()
      safeLog('log', `[AutoStock Desktop] /sync response status=${response.status} ack=${syncResponse.ack?.last_seq_accepted ?? 0} remote_events=${syncResponse.events?.length ?? 0}`)
      ackLastSeq = Math.max(ackLastSeq, syncResponse.ack?.last_seq_accepted ?? 0)
      nextCursor = syncResponse.cursor ?? nextCursor

      if (syncResponse.events && syncResponse.events.length > 0) {
        await applyRemoteEventsWithRetry(syncResponse.events)
        appliedAnyRemoteEvents = true
      }

      if (!syncResponse.events || syncResponse.events.length < REMOTE_PAGE_SIZE) {
        break
      }
    }

    if (appliedAnyRemoteEvents || events.length > 0) {
      recalculateProductQuantitiesFromVariants(businessId)
    }

    if (ackLastSeq > 0) {
      db.run(
        "UPDATE sync_outbox SET status = 'sent' WHERE seq <= ? AND status IN ('pending', 'failed')",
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

function ensureOneTimeFullStatePush(businessId: string, deviceId: string): void {
  const db = getDatabase()
  const marker = db.exec('SELECT event_id FROM applied_events WHERE event_id = ?', [FULL_STATE_PUSH_MARKER])
  if (marker.length > 0 && marker[0].values.length > 0) return

  const crypto = require('crypto')
  let nextSeq = getNextSeq()
  let queued = 0

  const queueEvent = (eventType: string, payload: any, createdAt?: string) => {
    db.run(
      `INSERT INTO sync_outbox (event_id, business_id, device_id, seq, event_type, payload_json, created_at, status, retry_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
      [
        crypto.randomUUID(),
        businessId,
        deviceId,
        nextSeq++,
        eventType,
        JSON.stringify(payload),
        createdAt || new Date().toISOString(),
      ]
    )
    queued += 1
  }

  const labelRows = db.exec(
    `SELECT id, label, numeric_value, is_active, created_at, updated_at
     FROM business_variant_labels
     WHERE business_id = ?`,
    [businessId]
  )
  if (labelRows.length > 0) {
    for (const row of labelRows[0].values) {
      queueEvent(
        'VARIANT_LABEL_CREATED',
        {
          id: String(row[0]),
          business_id: businessId,
          label: String(row[1]),
          numeric_value: row[2] === null ? null : Number(row[2]),
          is_active: Number(row[3]) === 1,
          created_at: String(row[4] || row[5] || new Date().toISOString()),
        },
        String(row[5] || row[4] || new Date().toISOString())
      )
    }
  }

  const productRows = db.exec(
    `SELECT id, engine_type_id, name, type, price, cost_price, quantity, is_active, created_at, updated_at
     FROM products
     WHERE business_id = ?`,
    [businessId]
  )
  if (productRows.length > 0) {
    for (const row of productRows[0].values) {
      const productId = String(row[0])
      const createdAt = String(row[8] || row[9] || new Date().toISOString())
      const updatedAt = String(row[9] || row[8] || new Date().toISOString())

      queueEvent(
        'PRODUCT_CREATED',
        {
          product_id: productId,
          business_id: businessId,
          engine_type_id: row[1] ? String(row[1]) : null,
          name: String(row[2] || ''),
          type: String(row[3] || 'other'),
          price: Number(row[4] || 0),
          cost_price: Number(row[5] || 0),
          quantity: Number(row[6] || 0),
          is_active: Number(row[7]) === 1,
          created_at: createdAt,
        },
        createdAt
      )

      queueEvent(
        'PRODUCT_UPDATED',
        {
          product_id: productId,
          business_id: businessId,
          engine_type_id: row[1] ? String(row[1]) : null,
          name: String(row[2] || ''),
          type: String(row[3] || 'other'),
          price: Number(row[4] || 0),
          cost_price: Number(row[5] || 0),
          is_active: Number(row[7]) === 1,
          updated_at: updatedAt,
        },
        updatedAt
      )
    }
  }

  const variantRows = db.exec(
    `SELECT variant_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at
     FROM product_variants
     WHERE business_id = ?`,
    [businessId]
  )
  if (variantRows.length > 0) {
    for (const row of variantRows[0].values) {
      const variantId = String(row[0])
      const productId = String(row[1])
      const createdAt = String(row[7] || row[8] || new Date().toISOString())
      const updatedAt = String(row[8] || row[7] || new Date().toISOString())

      queueEvent(
        'PRODUCT_VARIANT_CREATED',
        {
          variant_id: variantId,
          business_id: businessId,
          product_id: productId,
          label: String(row[2] || 'STD'),
          numeric_value: row[3] === null ? null : Number(row[3]),
          price_override: row[4] === null ? null : Number(row[4]),
          quantity: Number(row[5] || 0),
          is_active: Number(row[6]) === 1,
          created_at: createdAt,
        },
        createdAt
      )

      queueEvent(
        'PRODUCT_VARIANT_UPDATED',
        {
          variant_id: variantId,
          business_id: businessId,
          product_id: productId,
          label: String(row[2] || 'STD'),
          numeric_value: row[3] === null ? null : Number(row[3]),
          price_override: row[4] === null ? null : Number(row[4]),
          quantity: Number(row[5] || 0),
          is_active: Number(row[6]) === 1,
          updated_at: updatedAt,
        },
        updatedAt
      )
    }
  }

  db.run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [
    FULL_STATE_PUSH_MARKER,
    new Date().toISOString(),
  ])
  saveDatabase()
  safeLog('log', `[AutoStock Desktop] One-time full state push queued ${queued} events`)
}

function ensureOneTimePaymentReplayPush(businessId: string, deviceId: string): void {
  const db = getDatabase()
  const marker = db.exec('SELECT event_id FROM applied_events WHERE event_id = ?', [PAYMENT_REPLAY_PUSH_MARKER])
  if (marker.length > 0 && marker[0].values.length > 0) return

  const rows = db.exec(
    `SELECT p.id, p.customer_id, p.amount, p.payment_method, p.note, p.recorded_by, p.created_at,
            c.name as customer_name
     FROM payments p
     LEFT JOIN customers c ON c.id = p.customer_id AND c.business_id = p.business_id
     WHERE p.business_id = ?
     ORDER BY datetime(COALESCE(p.created_at, CURRENT_TIMESTAMP)) ASC, p.id ASC`,
    [businessId]
  )
  const payments = rows.length > 0 ? rows[0].values : []

  let nextSeq = getNextSeq()
  const crypto = require('crypto')
  for (const row of payments) {
    const payload = {
      payment_id: String(row[0]),
      business_id: businessId,
      customer_id: String(row[1]),
      customer_name: row[7] ? String(row[7]) : null,
      amount: Number(row[2] || 0),
      payment_method: String(row[3] || 'Cash'),
      note: row[4] ? String(row[4]) : null,
      recorded_by_user_id: row[5] ? String(row[5]) : null,
      created_at: String(row[6] || new Date().toISOString()),
    }
    db.run(
      `INSERT INTO sync_outbox (event_id, business_id, device_id, seq, event_type, payload_json, created_at, status, retry_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
      [crypto.randomUUID(), businessId, deviceId, nextSeq++, 'PAYMENT_RECORDED', JSON.stringify(payload), payload.created_at]
    )
  }

  db.run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [
    PAYMENT_REPLAY_PUSH_MARKER,
    new Date().toISOString(),
  ])
  saveDatabase()
  if (payments.length > 0) {
    safeLog('log', `[AutoStock Desktop] Repair: queued ${payments.length} payment replay event(s)`)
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
    case 'CUSTOMER_CREATED':
      applyCustomerCreated(payload)
      break
    case 'CUSTOMER_UPDATED':
      applyCustomerUpdated(payload)
      break
    case 'CUSTOMER_BLOCKED':
      applyCustomerBlocked(payload)
      break
    case 'PAYMENT_RECORDED':
      applyPaymentRecorded(payload)
      break
    case 'BUSINESS_UPDATED':
      applyBusinessUpdated(payload)
      break
    case 'PAYMENT_DETAILS_UPDATED':
      applyPaymentDetailsUpdated(payload)
      break
    case 'VARIANT_LABEL_CREATED':
      applyVariantLabelCreated(payload)
      break
    case 'VARIANT_LABEL_DEACTIVATED':
      applyVariantLabelDeactivated(payload)
      break
    case 'USER_CREATED':
      applyUserCreated(payload)
      break
    case 'SALE_CREATED':
      applySaleCreated(payload)
      break
    case 'SALE_RETURNED':
      applySaleReturned(payload)
      break
    case 'SALE_VOIDED':
      applySaleVoided(payload)
      break
    case 'CORRECTION_RECORDED':
      applyCorrectionRecorded(payload)
      break
    case 'INVENTORY_MOVEMENT_CREATED':
      applyInventoryMovement(payload, event.business_id)
      break
    case 'DEVICE_REVOKED':
      applyDeviceRevoked(payload)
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
    case 'PRODUCT_VARIANT_CREATED':
      applyProductVariantCreated(payload)
      break
    case 'PRODUCT_VARIANT_UPDATED':
      applyProductVariantUpdated(payload)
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
    case 'INVENTORY_RESET_ALL':
      applyInventoryResetAll(payload)
      break
    case 'INVENTORY_RESET_APPLIED':
      applyInventoryResetApplied(payload)
      break
    case 'SETTINGS_UPDATED':
      applySettingsUpdated(payload)
      break
  }

  // Mark as applied
  db.run('INSERT INTO applied_events (event_id, applied_at) VALUES (?, ?)', [
    event.event_id,
    new Date().toISOString(),
  ])
}

async function applyRemoteEventsWithRetry(events: any[]): Promise<void> {
  const ordered = [...events].sort(
    (a, b) => (EVENT_APPLY_ORDER[a.event_type] ?? 999) - (EVENT_APPLY_ORDER[b.event_type] ?? 999)
  )
  let pending = ordered
  let lastError: Error | null = null

  for (let pass = 0; pass < 3 && pending.length > 0; pass += 1) {
    const nextPending: any[] = []
    let appliedCount = 0

    for (const event of pending) {
      try {
        await applyRemoteEvent(event)
        appliedCount += 1
      } catch (err: any) {
        lastError = new Error(`Apply failed for ${event.event_type} (${event.event_id}): ${err?.message || String(err)}`)
        nextPending.push(event)
      }
    }

    pending = nextPending
    if (pending.length === 0) return
    if (appliedCount === 0) break
  }

  if (pending.length > 0) {
    throw lastError || new Error('Failed to apply remote events due to unresolved dependency order.')
  }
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

function applyVariantLabelCreated(p: any): void {
  if (!p?.business_id || !p?.label) return
  const db = getDatabase()
  db.run(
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
      require('crypto').randomUUID(),
      p.business_id,
      p.label,
      p.numeric_value ?? null,
      p.is_active === undefined ? 1 : (p.is_active ? 1 : 0),
      p.created_at || null,
    ]
  )
}

function applyVariantLabelDeactivated(p: any): void {
  if (!p?.business_id || !p?.label) return
  const db = getDatabase()
  db.run(
    `UPDATE business_variant_labels
     SET is_active = 0, updated_at = COALESCE(?, CURRENT_TIMESTAMP)
     WHERE business_id = ? AND label = ?`,
    [p.updated_at || null, p.business_id, p.label]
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

function applyCustomerCreated(p: any): string {
  if (!p?.customer_id || !p?.business_id || !p?.name) return ''
  const db = getDatabase()
  const existingByName = db.exec(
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
  )
  const resolvedCustomerId =
    existingByName.length > 0 && existingByName[0].values.length > 0
      ? String(existingByName[0].values[0][0])
      : String(p.customer_id)

  if (resolvedCustomerId !== String(p.customer_id)) {
    db.run('UPDATE sales SET customer_id = ? WHERE customer_id = ?', [resolvedCustomerId, p.customer_id])
    db.run('UPDATE customer_ledger SET customer_id = ? WHERE customer_id = ?', [resolvedCustomerId, p.customer_id])
  }

  db.run(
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
  )

  db.run(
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
  )
  return resolvedCustomerId
}

function applyCustomerUpdated(p: any): void {
  if (!p?.customer_id || !p?.business_id) return
  const db = getDatabase()
  db.run(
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
  )
}

function applyCustomerBlocked(p: any): void {
  if (!p?.customer_id || !p?.business_id) return
  const db = getDatabase()
  db.run(
    `UPDATE customers
     SET is_blocked = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP)
     WHERE id = ? AND business_id = ?`,
    [p.is_blocked ? 1 : 0, p.updated_at || new Date().toISOString(), p.customer_id, p.business_id]
  )
}

function applyPaymentRecorded(p: any): void {
  if (!p?.payment_id || !p?.business_id || !p?.customer_id) return
  const db = getDatabase()
  const amount = Math.max(0, Number(p.amount || 0))
  if (amount <= 0) return

  const exists = db.exec('SELECT 1 FROM payments WHERE id = ? LIMIT 1', [p.payment_id])
  if (exists.length > 0 && exists[0].values.length > 0) return

  let resolvedCustomerId = String(p.customer_id)
  let customerRow = db.exec(
    'SELECT id, COALESCE(credit_balance, 0), COALESCE(is_blocked, 0) FROM customers WHERE id = ? AND business_id = ? LIMIT 1',
    [resolvedCustomerId, p.business_id]
  )
  const hasCustomerRow = customerRow.length > 0 && customerRow[0].values.length > 0
  const initialBalance = hasCustomerRow ? Number(customerRow[0].values[0][1]) || 0 : 0
  if (p.customer_name && (!hasCustomerRow || initialBalance <= 0)) {
    const byName = db.exec(
      `SELECT id, COALESCE(credit_balance, 0), COALESCE(is_blocked, 0)
       FROM customers
       WHERE business_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))
       ORDER BY
         CASE WHEN COALESCE(is_blocked, 0) = 0 THEN 0 ELSE 1 END,
         COALESCE(credit_balance, 0) DESC,
         datetime(COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)) DESC,
         id ASC
       LIMIT 1`,
      [p.business_id, p.customer_name]
    )
    if (byName.length > 0 && byName[0].values.length > 0) {
      resolvedCustomerId = String(byName[0].values[0][0])
      customerRow = db.exec(
        'SELECT id, COALESCE(credit_balance, 0), COALESCE(is_blocked, 0) FROM customers WHERE id = ? AND business_id = ? LIMIT 1',
        [resolvedCustomerId, p.business_id]
      )
    }
  }
  if (!(customerRow.length > 0 && customerRow[0].values.length > 0)) return
  if (Number(customerRow[0].values[0][2]) === 1) return

  const previousBalance = Number(customerRow[0].values[0][1]) || 0
  const nextBalance = Math.max(0, previousBalance - amount)
  const appliedAmount = previousBalance - nextBalance
  if (appliedAmount <= 0) return

  db.run(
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
  )

  const ledgerExists = db.exec(
    "SELECT 1 FROM customer_ledger WHERE business_id = ? AND customer_id = ? AND reference_type = 'payment' AND reference_id = ? LIMIT 1",
    [p.business_id, resolvedCustomerId, p.payment_id]
  )
  if (!(ledgerExists.length > 0 && ledgerExists[0].values.length > 0)) {
    db.run(
      `INSERT INTO customer_ledger
        (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
       VALUES (?, ?, ?, 'payment', ?, ?, ?, 'payment', ?, ?, ?, ?)`,
      [
        require('crypto').randomUUID(),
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
    )
  }

  db.run(
    'UPDATE customers SET credit_balance = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ? AND business_id = ?',
    [nextBalance, p.created_at || new Date().toISOString(), resolvedCustomerId, p.business_id]
  )
}

function appendCustomerLedgerForSale(p: any): void {
  const customerId = p?.customer_id ? String(p.customer_id) : ''
  if (!customerId) return
  const db = getDatabase()
  const customer = db.exec(
    'SELECT id, credit_balance, is_blocked FROM customers WHERE id = ? AND business_id = ? LIMIT 1',
    [customerId, p.business_id]
  )
  if (!(customer.length > 0 && customer[0].values.length > 0)) {
    if (p.customer_name && String(p.customer_name).trim()) {
      applyCustomerCreated({
        customer_id: customerId,
        business_id: p.business_id,
        name: String(p.customer_name).trim(),
        created_at: p.created_at,
      })
    } else {
      return
    }
  }
  const blockedRow = db.exec('SELECT is_blocked FROM customers WHERE id = ? AND business_id = ?', [customerId, p.business_id])
  if (blockedRow.length > 0 && blockedRow[0].values.length > 0 && Number(blockedRow[0].values[0][0]) === 1) {
    return
  }
  const existingEntry = db.exec(
    "SELECT 1 FROM customer_ledger WHERE business_id = ? AND customer_id = ? AND reference_type = 'sale' AND reference_id = ? LIMIT 1",
    [p.business_id, customerId, p.sale_id]
  )
  if (existingEntry.length > 0 && existingEntry[0].values.length > 0) return
  const paymentMethod = String(p.payment_method || '').toLowerCase()
  const total = Number(p.totals?.total ?? p.total ?? 0) || 0
  const delta = paymentMethod === 'credit' ? total : 0
  const balanceResult = db.exec('SELECT COALESCE(credit_balance, 0) FROM customers WHERE id = ?', [customerId])
  const previousBalance = balanceResult.length > 0 && balanceResult[0].values.length > 0
    ? Number(balanceResult[0].values[0][0]) || 0
    : 0
  const nextBalance = previousBalance + delta
  db.run(
    `INSERT INTO customer_ledger
      (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
     VALUES (?, ?, ?, 'purchase', ?, ?, ?, 'sale', ?, ?, ?, ?)`,
    [
      require('crypto').randomUUID(),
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
  )
  db.run(
    'UPDATE customers SET credit_balance = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ?',
    [nextBalance, p.created_at || new Date().toISOString(), customerId]
  )
}

function applySaleCreated(p: any): void {
  const db = getDatabase()
  ensureUserExists(p.sold_by_user_id, p.business_id, p.sold_by_role, p.sold_by_name || p.created_by_name)
  let resolvedCustomerId: string | null = p.customer_id || null
  if (p.customer_id && p.customer_name) {
    resolvedCustomerId = applyCustomerCreated({
      customer_id: p.customer_id,
      business_id: p.business_id,
      name: p.customer_name,
      created_at: p.created_at,
    })
  }

  const saleExists = db.exec('SELECT 1 FROM sales WHERE id = ?', [p.sale_id]).length > 0
    && db.exec('SELECT 1 FROM sales WHERE id = ?', [p.sale_id])[0].values.length > 0
  const itemCountResult = db.exec('SELECT COUNT(*) as c FROM sale_items WHERE sale_id = ?', [p.sale_id])
  const existingItemCount = itemCountResult.length > 0 ? Number(itemCountResult[0].values[0][0]) : 0

  if (!saleExists) {
    db.run(
      `INSERT INTO sales (id, business_id, customer_id, customer_name, subtotal, total, payment_method, created_by, created_by_name, created_by_role, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        p.sale_id,
        p.business_id,
        resolvedCustomerId || null,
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

  if (existingItemCount > 0) {
    appendCustomerLedgerForSale({ ...p, customer_id: resolvedCustomerId })
    return
  }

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
      `INSERT INTO sale_items (id, sale_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        itemId,
        p.sale_id,
        safeProductId,
        safeSetId,
        item.variant_id ?? null,
        item.qty || 0,
        item.unit_price || 0,
        item.line_total || 0,
        costTotal,
        profitTotal,
        item.name || 'Item',
        p.created_at,
      ]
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

  appendCustomerLedgerForSale({ ...p, customer_id: resolvedCustomerId })
}

function applySaleReversalCommon(params: {
  reversalId: string
  businessId: string
  saleId: string
  customerId?: string | null
  customerName?: string | null
  returnType: 'refund' | 'void'
  note?: string | null
  createdByUserId: string
  createdByName?: string | null
  createdAt: string
  totalRefund: number
  items: any[]
}): void {
  const db = getDatabase()
  const existing = db.exec('SELECT 1 FROM sale_returns WHERE id = ? LIMIT 1', [params.reversalId])
  if (existing.length > 0 && existing[0].values.length > 0) return

  const sale = db.exec(
    'SELECT customer_id, customer_name, total, payment_method, COALESCE(status, \'COMPLETED\') FROM sales WHERE id = ? AND business_id = ? LIMIT 1',
    [params.saleId, params.businessId]
  )
  if (!(sale.length > 0 && sale[0].values.length > 0)) {
    throw new Error(`dependency_missing:sale:${params.saleId}`)
  }

  ensureUserExists(params.createdByUserId, params.businessId, 'employee', params.createdByName || undefined)
  const saleCustomerId = sale[0].values[0][0] ? String(sale[0].values[0][0]) : null
  const saleCustomerName = sale[0].values[0][1] ? String(sale[0].values[0][1]) : null
  const saleStatus = String(sale[0].values[0][4] || 'COMPLETED').toUpperCase()
  if (saleStatus === 'VOID') return

  const resolvedCustomerId = params.customerId || saleCustomerId
  const resolvedCustomerName = params.customerName || saleCustomerName

  if (resolvedCustomerId && resolvedCustomerName) {
    applyCustomerCreated({
      customer_id: resolvedCustomerId,
      business_id: params.businessId,
      name: resolvedCustomerName,
      created_at: params.createdAt,
    })
  }

  const soldQtyBySaleItem = new Map<string, number>()
  const soldQtyRows = db.exec(
    'SELECT id, COALESCE(quantity, 0) FROM sale_items WHERE sale_id = ?',
    [params.saleId]
  )
  if (soldQtyRows.length > 0) {
    for (const row of soldQtyRows[0].values) {
      soldQtyBySaleItem.set(String(row[0]), Number(row[1]) || 0)
    }
  }

  const returnedQtyBySaleItem = new Map<string, number>()
  const returnedQtyRows = db.exec(
    `SELECT sri.sale_item_id, COALESCE(SUM(sri.quantity), 0)
     FROM sale_return_items sri
     JOIN sale_returns sr ON sr.id = sri.return_id
     WHERE sr.sale_id = ?
       AND sri.sale_item_id IS NOT NULL
     GROUP BY sri.sale_item_id`,
    [params.saleId]
  )
  if (returnedQtyRows.length > 0) {
    for (const row of returnedQtyRows[0].values) {
      returnedQtyBySaleItem.set(String(row[0]), Number(row[1]) || 0)
    }
  }

  const getVariantLabelFromName = (name?: string | null): string | null => {
    const match = String(name || '').match(/\(([^()]+)\)\s*$/)
    const label = match?.[1]?.trim()
    return label || null
  }

  const resolveVariantId = (productId: string, preferredVariantId: string | null, preferredLabel: string | null): string | null => {
    if (preferredVariantId) {
      const byId = db.exec(
        'SELECT variant_id FROM product_variants WHERE variant_id = ? AND product_id = ? LIMIT 1',
        [preferredVariantId, productId]
      )
      if (byId.length > 0 && byId[0].values.length > 0) {
        return String(byId[0].values[0][0])
      }
    }

    if (preferredLabel) {
      const byLabel = db.exec(
        'SELECT variant_id FROM product_variants WHERE product_id = ? AND business_id = ? AND label = ? LIMIT 1',
        [productId, params.businessId, preferredLabel]
      )
      if (byLabel.length > 0 && byLabel[0].values.length > 0) {
        return String(byLabel[0].values[0][0])
      }
    }

    const std = db.exec(
      'SELECT variant_id FROM product_variants WHERE product_id = ? AND business_id = ? AND label = ? LIMIT 1',
      [productId, params.businessId, 'STD']
    )
    if (std.length > 0 && std[0].values.length > 0) {
      return String(std[0].values[0][0])
    }

    return null
  }

  const restoreProductStock = (
    productId: string,
    qty: number,
    preferredVariantId: string | null,
    preferredVariantLabel: string | null,
    perUnitCost: number | null
  ) => {
    if (qty <= 0) return

    const prevQtyResult = db.exec('SELECT COALESCE(quantity, 0) FROM products WHERE id = ? LIMIT 1', [productId])
    const prevQty = prevQtyResult.length > 0 && prevQtyResult[0].values.length > 0
      ? Number(prevQtyResult[0].values[0][0]) || 0
      : 0

    const variantId = resolveVariantId(productId, preferredVariantId, preferredVariantLabel)
    if (variantId) {
      db.run(
        'UPDATE product_variants SET quantity = COALESCE(quantity, 0) + ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
        [qty, variantId]
      )
      db.run(
        `UPDATE products
         SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [productId, productId]
      )
    } else {
      db.run('UPDATE products SET quantity = COALESCE(quantity, 0) + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [qty, productId])
    }

    const aggregatedResult = db.exec(
      'SELECT COALESCE(SUM(quantity), 0) FROM product_variants WHERE product_id = ? AND is_active = 1',
      [productId]
    )
    const nextQty = aggregatedResult.length > 0 && aggregatedResult[0].values.length > 0
      ? Number(aggregatedResult[0].values[0][0]) || (prevQty + qty)
      : (prevQty + qty)
    db.run('UPDATE products SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [nextQty, productId])

    db.run(
      `INSERT INTO inventory_logs
        (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
       VALUES (?, ?, 'added', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        require('crypto').randomUUID(),
        productId,
        qty,
        prevQty,
        nextQty,
        params.createdByUserId,
        params.createdByName || '',
        `${params.returnType === 'void' ? 'Sale void' : 'Sale return'} #${params.saleId.slice(0, 8)}`,
        variantId,
        params.createdAt,
      ]
    )

    let resolvedUnitCost = Number(perUnitCost)
    if (!Number.isFinite(resolvedUnitCost) || resolvedUnitCost < 0) {
      const fallbackCost = db.exec('SELECT COALESCE(cost_price, 0) FROM products WHERE id = ? LIMIT 1', [productId])
      resolvedUnitCost = fallbackCost.length > 0 && fallbackCost[0].values.length > 0
        ? Number(fallbackCost[0].values[0][0]) || 0
        : 0
    }
    db.run(
      `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        require('crypto').randomUUID(),
        params.businessId,
        productId,
        qty,
        qty,
        resolvedUnitCost,
        params.createdAt,
      ]
    )
  }

  db.run(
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
      params.createdByUserId,
      params.createdByName || null,
      params.createdAt,
    ]
  )

  let computedRefund = 0
  let appliedItemCount = 0
  for (const item of params.items || []) {
    const requestedQty = Math.max(0, Number(item.qty || 0))
    if (requestedQty <= 0) continue

    const saleItemId = item.sale_item_id ? String(item.sale_item_id) : null
    let qty = requestedQty
    if (saleItemId && soldQtyBySaleItem.has(saleItemId)) {
      const sold = Number(soldQtyBySaleItem.get(saleItemId) || 0)
      const returned = Number(returnedQtyBySaleItem.get(saleItemId) || 0)
      const remaining = Math.max(0, sold - returned)
      qty = Math.min(requestedQty, remaining)
      returnedQtyBySaleItem.set(saleItemId, returned + qty)
    }
    if (qty <= 0) continue

    const incomingLineTotal = Number(item.line_total ?? item.lineTotal ?? 0) || 0
    const incomingCostTotal = Number(item.cost_total ?? item.costTotal ?? 0) || 0
    const ratio = requestedQty > 0 ? (qty / requestedQty) : 1
    const lineTotal = incomingLineTotal * ratio
    const costTotal = incomingCostTotal * ratio
    computedRefund += lineTotal
    appliedItemCount += 1

    db.run(
      `INSERT INTO sale_return_items
        (id, return_id, sale_item_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, item_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        require('crypto').randomUUID(),
        params.reversalId,
        saleItemId ?? null,
        item.product_id ?? null,
        item.set_id ?? null,
        item.variant_id ?? null,
        qty,
        Number(item.unit_price ?? item.unitPrice ?? 0) || 0,
        lineTotal,
        costTotal,
        String(item.name || 'Returned Item'),
        params.createdAt,
      ]
    )

    const productId = item.product_id ? String(item.product_id) : null
    const variantLabel = item.variant_label ? String(item.variant_label) : getVariantLabelFromName(item.name)

    if (productId) {
      const perUnitCost = qty > 0 ? (costTotal / qty) : 0
      restoreProductStock(
        productId,
        qty,
        item.variant_id ? String(item.variant_id) : null,
        variantLabel,
        perUnitCost
      )
      continue
    }

    const setId = item.set_id ? String(item.set_id) : null
    if (!setId) continue
    const setComponents = db.exec(
      'SELECT product_id, COALESCE(qty_required, 1) FROM set_items WHERE set_id = ?',
      [setId]
    )
    if (setComponents.length === 0) continue
    for (const component of setComponents[0].values) {
      const componentProductId = String(component[0] || '')
      if (!componentProductId) continue
      const qtyRequired = Math.max(1, Number(component[1]) || 1)
      const componentQty = qty * qtyRequired
      restoreProductStock(componentProductId, componentQty, null, variantLabel, null)
    }
  }

  if (params.returnType === 'void') {
    db.run('UPDATE sales SET status = ? WHERE id = ? AND business_id = ?', ['VOID', params.saleId, params.businessId])
  }

  const effectiveRefund = computedRefund
  db.run('UPDATE sale_returns SET total_refund = ? WHERE id = ?', [effectiveRefund, params.reversalId])

  if (resolvedCustomerId && effectiveRefund > 0) {
    const customerResult = db.exec(
      'SELECT COALESCE(credit_balance, 0) FROM customers WHERE id = ? AND business_id = ? LIMIT 1',
      [resolvedCustomerId, params.businessId]
    )
    const currentBalance = customerResult.length > 0 && customerResult[0].values.length > 0
      ? Number(customerResult[0].values[0][0]) || 0
      : 0
    const nextBalance = Math.max(0, currentBalance - effectiveRefund)
    const delta = nextBalance - currentBalance

    const ledgerExists = db.exec(
      "SELECT 1 FROM customer_ledger WHERE business_id = ? AND customer_id = ? AND reference_type = ? AND reference_id = ? LIMIT 1",
      [params.businessId, resolvedCustomerId, params.returnType, params.reversalId]
    )
    if (!(ledgerExists.length > 0 && ledgerExists[0].values.length > 0)) {
      db.run(
        `INSERT INTO customer_ledger
          (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
         VALUES (?, ?, ?, 'return', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          require('crypto').randomUUID(),
          params.businessId,
          resolvedCustomerId,
          effectiveRefund,
          delta,
          nextBalance,
          params.returnType,
          params.reversalId,
          params.note || (params.returnType === 'void' ? 'Sale void' : 'Sale return'),
          params.createdByUserId,
          params.createdAt,
        ]
      )
    }

    db.run(
      'UPDATE customers SET credit_balance = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ? AND business_id = ?',
      [nextBalance, params.createdAt, resolvedCustomerId, params.businessId]
    )
  }

  const auditPayload = JSON.stringify({
    sale_id: params.saleId,
    return_type: params.returnType,
    total_refund: effectiveRefund,
    item_count: appliedItemCount,
    note: params.note || null,
  })
  db.run(
    `INSERT OR IGNORE INTO audit_logs
      (id, business_id, event_type, entity_type, entity_id, payload_json, created_by, created_by_name, created_at)
     VALUES (?, ?, ?, 'sale', ?, ?, ?, ?, ?)`,
    [
      params.reversalId,
      params.businessId,
      params.returnType === 'void' ? 'SALE_VOIDED' : 'SALE_RETURNED',
      params.saleId,
      auditPayload,
      params.createdByUserId,
      params.createdByName || null,
      params.createdAt,
    ]
  )
}

function applySaleReturned(p: any): void {
  if (!p?.return_id || !p?.business_id || !p?.sale_id) return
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
  })
}

function applySaleVoided(p: any): void {
  if (!p?.void_id || !p?.business_id || !p?.sale_id) return
  const items = Array.isArray(p.items) ? p.items : []
  const totalRefund = items.reduce((sum: number, item: any) => sum + (Number(item.line_total ?? item.lineTotal ?? 0) || 0), 0)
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
  })
}

function applyCorrectionRecorded(p: any): void {
  if (!p?.correction_id || !p?.business_id) return
  const db = getDatabase()
  db.run(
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
  )
}

function applyDeviceRevoked(p: any): void {
  if (!p?.business_id || !p?.device_id) return
  const db = getDatabase()
  db.run(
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
  )

  const currentDeviceId = getDeviceId()
  if (String(currentDeviceId) === String(p.device_id)) {
    clearTokens()
    notifySessionInvalidated('This device has been revoked by the business owner.')
  }
}

function applyInventoryMovement(p: any, fallbackBusinessId?: string): void {
  const db = getDatabase()
  const qtyResult = db.exec('SELECT business_id, quantity FROM products WHERE id = ?', [p.product_id])
  if (qtyResult.length === 0 || qtyResult[0].values.length === 0) {
    throw new Error(`dependency_missing:product:${String(p?.product_id || '')}`)
  }
  const productBusinessId = String(qtyResult[0].values[0][0] || '')
  const businessId = String(p.business_id || fallbackBusinessId || productBusinessId || '')
  if (!businessId) {
    throw new Error('dependency_missing:business')
  }
  ensureUserExists(p.performed_by_user_id, businessId, 'employee')

  // Check for duplicate movement_id in inventory_logs
  const exists = db.exec('SELECT 1 FROM inventory_logs WHERE id = ?', [p.movement_id])
  if (exists.length > 0 && exists[0].values.length > 0) return

  const currentQty = qtyResult[0].values[0][1] as number
  const incomingVariantId = p.variant_id ? String(p.variant_id) : null
  const incomingVariantLabel = p.variant_label ? String(p.variant_label) : null
  let appliedVariantId: string | null = null
  if (incomingVariantId) {
    const byId = db.exec(
      `SELECT variant_id
       FROM product_variants
       WHERE variant_id = ? AND business_id = ? AND product_id = ?`,
      [incomingVariantId, businessId, p.product_id]
    )
    if (byId.length > 0 && byId[0].values.length > 0) {
      appliedVariantId = String(byId[0].values[0][0])
    }
  }
  if (!appliedVariantId && incomingVariantLabel) {
    const byLabel = db.exec(
      `SELECT variant_id
       FROM product_variants
       WHERE business_id = ? AND product_id = ? AND label = ?
       LIMIT 1`,
      [businessId, p.product_id, incomingVariantLabel]
    )
    if (byLabel.length > 0 && byLabel[0].values.length > 0) {
      appliedVariantId = String(byLabel[0].values[0][0])
    }
  }
  if (!appliedVariantId && incomingVariantId) {
    db.run(
      `INSERT OR IGNORE INTO product_variants
       (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, NULL, 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [incomingVariantId, businessId, p.product_id, incomingVariantLabel || 'STD']
    )
    appliedVariantId = incomingVariantId
  }
  if (appliedVariantId) {
    db.run(
      `UPDATE product_variants
       SET quantity = COALESCE(quantity, 0) + ?, updated_at = CURRENT_TIMESTAMP
       WHERE variant_id = ?`,
      [p.qty_delta, appliedVariantId]
    )
  }
  const totalResult = db.exec(
    'SELECT COALESCE(SUM(quantity), 0) FROM product_variants WHERE product_id = ? AND is_active = 1',
    [p.product_id]
  )
  const newQty = appliedVariantId && totalResult.length > 0 && totalResult[0].values.length > 0
    ? Number(totalResult[0].values[0][0]) || 0
    : currentQty + p.qty_delta

  db.run('UPDATE products SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [newQty, p.product_id])

  // Keep inventory batches in sync so FIFO valuation converges across devices.
  const movementQtyDelta = Number(p.qty_delta || 0)
  const movementCreatedAt = p.created_at || new Date().toISOString()
  if (movementQtyDelta > 0) {
    const resolvedUnitCost = typeof p.unit_cost === 'number'
      ? Number(p.unit_cost)
      : (() => {
          const costResult = db.exec('SELECT COALESCE(cost_price, 0) FROM products WHERE id = ?', [p.product_id])
          return costResult.length > 0 && costResult[0].values.length > 0
            ? Number(costResult[0].values[0][0]) || 0
            : 0
        })()
    db.run(
      `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [require('crypto').randomUUID(), businessId, p.product_id, movementQtyDelta, movementQtyDelta, resolvedUnitCost, movementCreatedAt]
    )
  } else if (movementQtyDelta < 0) {
    let remainingToConsume = Math.abs(movementQtyDelta)
    const batchRows = db.exec(
      `SELECT id, qty_remaining
       FROM inventory_batches
       WHERE product_id = ? AND qty_remaining > 0
       ORDER BY datetime(COALESCE(created_at, CURRENT_TIMESTAMP)) ASC, id ASC`,
      [p.product_id]
    )
    const batches = batchRows.length > 0 ? batchRows[0].values : []
    for (const row of batches) {
      if (remainingToConsume <= 0) break
      const batchId = String(row[0])
      const currentRemaining = Number(row[1]) || 0
      if (currentRemaining <= 0) continue
      const take = Math.min(remainingToConsume, currentRemaining)
      const nextRemaining = currentRemaining - take
      db.run('UPDATE inventory_batches SET qty_remaining = ? WHERE id = ?', [nextRemaining, batchId])
      remainingToConsume -= take
    }
  }

  // Create inventory log
  const action = p.qty_delta >= 0 ? 'added' : (p.reason === 'stock_out_sale' ? 'sold' : 'removed')
  db.run(
    `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)`,
    [p.movement_id, p.product_id, action, Math.abs(p.qty_delta), currentQty, newQty,
     p.performed_by_user_id, p.note, appliedVariantId, p.created_at]
  )
}

function recalculateProductQuantitiesFromVariants(businessId: string): void {
  const db = getDatabase()
  db.run(
    `UPDATE products
     SET quantity = COALESCE(
       (SELECT SUM(pv.quantity) FROM product_variants pv WHERE pv.product_id = products.id AND pv.is_active = 1),
       quantity
     ),
     updated_at = CURRENT_TIMESTAMP
     WHERE business_id = ?`,
    [businessId]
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
  if (Number(p.quantity || 0) > 0) {
    db.run(
      `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        require('crypto').randomUUID(),
        p.business_id,
        p.product_id,
        Number(p.quantity || 0),
        Number(p.quantity || 0),
        Number(p.cost_price || 0),
        p.created_at || new Date().toISOString(),
      ]
    )
  }
  const labelRows = db.exec(
    'SELECT label, numeric_value, is_active FROM business_variant_labels WHERE business_id = ?',
    [p.business_id]
  )
  const rows = labelRows.length > 0 ? labelRows[0].values : []
  if (rows.length === 0) {
    db.run(
      `INSERT OR IGNORE INTO product_variants
       (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
       VALUES (?, ?, ?, 'STD', NULL, NULL, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [require('crypto').randomUUID(), p.business_id, p.product_id, p.quantity ?? 0]
    )
    return
  }
  for (const row of rows) {
    const label = String(row[0])
    const numericValue = row[1] === null ? null : Number(row[1])
    const isActive = Number(row[2]) === 1 ? 1 : 0
    db.run(
      `INSERT OR IGNORE INTO product_variants
       (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [
        require('crypto').randomUUID(),
        p.business_id,
        p.product_id,
        label,
        numericValue,
        label === 'STD' ? (p.quantity ?? 0) : 0,
        isActive,
      ]
    )
  }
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

function applyProductVariantCreated(p: any): void {
  if (!p?.variant_id || !p?.product_id || !p?.business_id || !p?.label) return
  const db = getDatabase()

  // Check by variant_id first
  const byId = db.exec('SELECT variant_id FROM product_variants WHERE variant_id = ?', [p.variant_id])
  const foundById = byId.length > 0 && byId[0].values.length > 0

  // Also check by composite unique key (product_id, label, business_id)
  let existingVariantId: string | null = null
  if (foundById) {
    existingVariantId = p.variant_id
  } else {
    const byComposite = db.exec(
      'SELECT variant_id FROM product_variants WHERE product_id = ? AND label = ? AND business_id = ?',
      [p.product_id, p.label, p.business_id]
    )
    if (byComposite.length > 0 && byComposite[0].values.length > 0) {
      existingVariantId = String(byComposite[0].values[0][0])
    }
  }

  if (existingVariantId) {
    // Variant already exists — update metadata + adopt canonical variant_id, but NOT quantity
    db.run(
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
    )
  } else {
    db.run(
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
    )
  }
  syncProductQuantity(p.product_id)
}

function applyProductVariantUpdated(p: any): void {
  if (!p?.product_id) return
  const hasPriceOverride = Object.prototype.hasOwnProperty.call(p, 'price_override')
  const hasNumericValue = Object.prototype.hasOwnProperty.call(p, 'numeric_value')
  const db = getDatabase()
  let targetVariantId: string | null = p.variant_id ? String(p.variant_id) : null
  if (targetVariantId) {
    const byId = db.exec(
      `SELECT variant_id
       FROM product_variants
       WHERE variant_id = ? AND product_id = ?`,
      [targetVariantId, p.product_id]
    )
    if (!(byId.length > 0 && byId[0].values.length > 0)) {
      targetVariantId = null
    }
  }
  if (!targetVariantId && p?.business_id && p?.label) {
    const byLabel = db.exec(
      `SELECT variant_id
       FROM product_variants
       WHERE business_id = ? AND product_id = ? AND label = ?
       LIMIT 1`,
      [p.business_id, p.product_id, p.label]
    )
    if (byLabel.length > 0 && byLabel[0].values.length > 0) {
      targetVariantId = String(byLabel[0].values[0][0])
    }
  }
  if (!targetVariantId) {
    throw new Error(`dependency_missing:variant:${String(p?.variant_id || '')}:${String(p?.label || '')}`)
  }
  db.run(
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
  )
  syncProductQuantity(p.product_id)
}

function syncProductQuantity(productId: string): void {
  const db = getDatabase()
  const totalResult = db.exec(
    'SELECT COALESCE(SUM(quantity), 0) FROM product_variants WHERE product_id = ? AND is_active = 1',
    [productId]
  )
  const qty = totalResult.length > 0 && totalResult[0].values.length > 0
    ? Number(totalResult[0].values[0][0]) || 0
    : 0
  db.run('UPDATE products SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [qty, productId])
}

function applyInventoryResetAll(p: any): void {
  if (!p?.business_id) return
  const db = getDatabase()
  const resetAt = p.reset_at || new Date().toISOString()
  db.run('UPDATE product_variants SET quantity = 0, updated_at = ? WHERE business_id = ?', [resetAt, p.business_id])
  db.run('UPDATE products SET quantity = 0, updated_at = ? WHERE business_id = ?', [resetAt, p.business_id])
  saveDatabase()
  safeLog('log', `[AutoStock Desktop] Applied INVENTORY_RESET_ALL for business ${p.business_id}`)
}

function applyInventoryResetApplied(p: any): void {
  if (!p?.business_id) return
  const db = getDatabase()
  const resetAt = p.reset_at || new Date().toISOString()

  // Insert movement audit records (idempotent by movement_id)
  if (Array.isArray(p.movements)) {
    for (const m of p.movements) {
      const exists = db.exec('SELECT 1 FROM inventory_logs WHERE id = ?', [m.movement_id])
      if (exists.length > 0 && exists[0].values.length > 0) continue

      // Get current variant qty for accurate previous_quantity on this device
      let prevQty = 0
      if (m.variant_id) {
        const qtyResult = db.exec(
          'SELECT COALESCE(quantity, 0) FROM product_variants WHERE variant_id = ?',
          [m.variant_id]
        )
        if (qtyResult.length > 0 && qtyResult[0].values.length > 0) {
          prevQty = Number(qtyResult[0].values[0][0]) || 0
        }
      }

      db.run(
        `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
         VALUES (?, ?, 'reset', ?, ?, 0, ?, '', 'Inventory reset', ?, ?)`,
        [m.movement_id, m.product_id, Math.abs(prevQty), prevQty, p.performed_by_user_id || '', m.variant_id, resetAt]
      )
    }
  }

  // Zero all variant and product quantities for this business
  db.run('UPDATE product_variants SET quantity = 0, updated_at = ? WHERE business_id = ?', [resetAt, p.business_id])
  db.run('UPDATE products SET quantity = 0, updated_at = ? WHERE business_id = ?', [resetAt, p.business_id])
  saveDatabase()
  safeLog('log', `[AutoStock Desktop] Applied INVENTORY_RESET_APPLIED for business ${p.business_id} (${Array.isArray(p.movements) ? p.movements.length : 0} movements)`)
}

function applySettingsUpdated(p: any): void {
  if (!p?.business_id) return
  const db = getDatabase()
  if (p.allow_oversell !== undefined) {
    db.run(
      'UPDATE businesses SET allow_oversell = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ?',
      [p.allow_oversell ? 1 : 0, p.updated_at || null, p.business_id]
    )
  }
}

function applyEngineTypeCreated(p: any): void {
  const db = getDatabase()
  const exists = db.exec('SELECT 1 FROM engine_types WHERE id = ?', [p.engine_type_id])
  if (exists.length > 0 && exists[0].values.length > 0) return
  const existsByName = db.exec('SELECT 1 FROM engine_types WHERE business_id = ? AND name = ?', [p.business_id, p.name])
  if (existsByName.length > 0 && existsByName[0].values.length > 0) return

  db.run(
    'INSERT OR IGNORE INTO engine_types (id, business_id, name, created_at) VALUES (?, ?, ?, ?)',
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

function ensureOneTimeVariantResyncRepair(): void {
  const db = getDatabase()
  const marker = db.exec('SELECT event_id FROM applied_events WHERE event_id = ?', [VARIANT_RESYNC_REPAIR_MARKER])
  if (marker.length > 0 && marker[0].values.length > 0) return
  db.run("UPDATE sync_state SET cursor = '' WHERE id = 1")
  db.run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [VARIANT_RESYNC_REPAIR_MARKER, new Date().toISOString()])
  saveDatabase()
  safeLog('log', '[AutoStock Desktop] Repair: cursor reset for full re-sync (v5)')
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

  const response = await fetchWithBaseFallback('/auth/login', {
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

  const response = await fetchWithBaseFallback('/auth/register/owner', {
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

  const response = await fetchWithBaseFallback('/auth/register', {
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

  let response = await fetchWithBaseFallback('/invites/generate', {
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
    response = await fetchWithBaseFallback('/invites/generate', {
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
  const response = await fetchWithBaseFallback(`/invites/validate?code=${encodeURIComponent(code)}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  })

  if (!response.ok) {
    const err: any = await response.json().catch(() => ({ message: 'Invalid invite code' }))
    throw new Error(err.message || 'Invalid invite code')
  }

  return response.json()
}

async function fetchWithAuthRefresh(path: string, init: RequestInit, timeoutMs: number = 15000): Promise<Response> {
  if (!accessToken) {
    hydrateTokensFromCache()
  }
  if (!accessToken) {
    throw new Error('Not authenticated')
  }

  const buildHeaders = (token: string) => ({
    ...(init.headers as Record<string, string> | undefined),
    Authorization: `Bearer ${token}`,
  })

  let token = accessToken
  let response = await fetchWithBaseFallback(path, { ...init, headers: buildHeaders(token) }, timeoutMs)
  if (response.status === 401) {
    const refreshed = await tryRefreshToken()
    if (!refreshed || !accessToken) {
      throw new Error('Authentication expired')
    }
    token = accessToken
    response = await fetchWithBaseFallback(path, { ...init, headers: buildHeaders(token) }, timeoutMs)
  }
  return response
}

export async function fetchReportOnline(pathWithQuery: string): Promise<any> {
  const response = await fetchWithAuthRefresh(pathWithQuery, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
    },
  }, 60000)

  if (!response.ok) {
    const err: any = await response.json().catch(() => ({ message: 'Failed to fetch report' }))
    throw new Error(err.message || `Failed to fetch report (${response.status})`)
  }

  return response.json()
}

export async function listRegisteredDevicesOnline(): Promise<any[]> {
  const response = await fetchWithAuthRefresh('/auth/devices', {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
    },
  })

  if (!response.ok) {
    const err: any = await response.json().catch(() => ({ message: 'Failed to load devices' }))
    throw new Error(err.message || 'Failed to load devices')
  }

  const data: any = await response.json()
  const rows = Array.isArray(data) ? data : []
  const db = getDatabase()
  for (const row of rows) {
    db.run(
      `INSERT INTO device_registry_local
        (device_id, business_id, user_id, device_name, last_seen_at, is_revoked, revoked_at, revoked_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
       ON CONFLICT(device_id) DO UPDATE SET
        business_id = excluded.business_id,
        user_id = excluded.user_id,
        device_name = COALESCE(excluded.device_name, device_registry_local.device_name),
        last_seen_at = COALESCE(excluded.last_seen_at, device_registry_local.last_seen_at),
        is_revoked = COALESCE(excluded.is_revoked, device_registry_local.is_revoked),
        revoked_at = COALESCE(excluded.revoked_at, device_registry_local.revoked_at),
        revoked_by = COALESCE(excluded.revoked_by, device_registry_local.revoked_by)`,
      [
        row.device_id,
        row.business_id,
        row.user_id || null,
        row.device_name || null,
        row.last_seen_at || null,
        row.is_revoked ? 1 : 0,
        row.revoked_at || null,
        row.revoked_by || null,
        row.created_at || null,
      ]
    )
  }
  saveDatabase()
  return rows
}

export async function revokeDeviceOnline(targetDeviceId: string, reason?: string): Promise<any> {
  if (!targetDeviceId) {
    throw new Error('Device ID is required')
  }
  const requesterDeviceId = getDeviceId()
  const response = await fetchWithAuthRefresh('/auth/devices/revoke', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      device_id: targetDeviceId,
      reason: reason || null,
      requester_device_id: requesterDeviceId,
    }),
  })

  if (!response.ok) {
    const err: any = await response.json().catch(() => ({ message: 'Failed to revoke device' }))
    throw new Error(err.message || 'Failed to revoke device')
  }

  const data: any = await response.json()
  applyDeviceRevoked({
    business_id: data?.business_id || null,
    device_id: targetDeviceId,
    revoked_by_user_id: data?.revoked_by_user_id || null,
    reason: reason || null,
    revoked_at: data?.revoked_at || new Date().toISOString(),
  })
  saveDatabase()
  return data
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
  }

  return true
}
