const { getDatabase, saveDatabase } = require('./database/index')
const { BrowserWindow } = require('electron')

const API_BASE_URL = process.env.AUTOSTOCK_API_URL || 'https://autostockapi-production.up.railway.app'
const BATCH_SIZE = 100
const SYNC_INTERVAL_MS = 5 * 60 * 1000 // 5 minutes

let syncTimer: any = null
let isSyncing = false
let accessToken: string | null = null
let refreshToken: string | null = null

// ============================================
// Token Management (main process only)
// ============================================

export function setTokens(access: string, refresh: string): void {
  accessToken = access
  refreshToken = refresh
}

export function getAccessToken(): string | null {
  return accessToken
}

export function clearTokens(): void {
  accessToken = null
  refreshToken = null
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
    const response = await fetch(`${API_BASE_URL}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(5000),
    })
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
    const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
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
    return { success: false, error: 'Not authenticated' }
  }

  const online = await checkOnline()
  if (!online) {
    return { success: false, error: 'Offline' }
  }

  isSyncing = true
  notifyRenderer('sync:status-changed', { isSyncing: true })

  try {
    const db = getDatabase()
    const deviceId = getDeviceId()

    // Get business_id from cached_auth
    const authResult = db.exec('SELECT business_id FROM cached_auth WHERE id = 1')
    if (authResult.length === 0 || authResult[0].values.length === 0) {
      return { success: false, error: 'No cached auth' }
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

    // Call sync endpoint
    let response = await fetch(`${API_BASE_URL}/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        business_id: businessId,
        device_id: deviceId,
        cursor,
        events,
      }),
    })

    // If 401, try token refresh
    if (response.status === 401) {
      const refreshed = await tryRefreshToken()
      if (!refreshed) {
        return { success: false, error: 'Authentication expired' }
      }

      response = await fetch(`${API_BASE_URL}/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          business_id: businessId,
          device_id: deviceId,
          cursor,
          events,
        }),
      })
    }

    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(`Sync failed: ${response.status} ${errorText}`)
    }

    const syncResponse: any = await response.json()

    // Mark sent events
    if (syncResponse.ack && syncResponse.ack.last_seq_accepted > 0) {
      db.run(
        "UPDATE sync_outbox SET status = 'sent' WHERE seq <= ? AND status = 'pending'",
        [syncResponse.ack.last_seq_accepted]
      )

      // Clean up sent events
      db.run("DELETE FROM sync_outbox WHERE status = 'sent'")
    }

    // Update cursor and last_sync_at
    const newSeq = syncResponse.ack.last_seq_accepted ?? 0
    db.run(
      'UPDATE sync_state SET cursor = ?, last_sync_at = ?, last_seq_sent = CASE WHEN ? > last_seq_sent THEN ? ELSE last_seq_sent END WHERE id = 1',
      [syncResponse.cursor, new Date().toISOString(), newSeq, newSeq]
    )

    // Apply remote events
    if (syncResponse.events && syncResponse.events.length > 0) {
      for (const event of syncResponse.events) {
        await applyRemoteEvent(event)
      }
    }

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
    case 'SALE_CREATED':
      applySaleCreated(payload)
      break
    case 'INVENTORY_MOVEMENT_CREATED':
      applyInventoryMovement(payload)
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

function applySaleCreated(p: any): void {
  const db = getDatabase()

  // Insert sale if not exists
  const exists = db.exec('SELECT 1 FROM sales WHERE id = ?', [p.sale_id])
  if (exists.length > 0 && exists[0].values.length > 0) return

  db.run(
    `INSERT INTO sales (id, business_id, customer_name, subtotal, total, payment_method, created_by, created_by_name, created_by_role, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.sale_id, p.business_id, p.customer_name, p.totals.subtotal, p.totals.total,
     p.payment_method, p.sold_by_user_id, '', p.sold_by_role, p.created_at]
  )

  for (const item of p.items) {
    const itemId = require('crypto').randomUUID()
    db.run(
      `INSERT INTO sale_items (id, sale_id, product_id, set_id, quantity, unit_price, subtotal, item_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [itemId, p.sale_id, item.product_id || null, item.set_id || null,
       item.qty, item.unit_price, item.line_total, item.name, p.created_at]
    )
  }
}

function applyInventoryMovement(p: any): void {
  const db = getDatabase()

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

  const response = await fetch(`${API_BASE_URL}/auth/login`, {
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

  const response = await fetch(`${API_BASE_URL}/auth/register/owner`, {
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
