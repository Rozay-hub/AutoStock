const { getDatabase, saveDatabase } = require('./database/index')
const { BrowserWindow, safeStorage } = require('electron')
const path = require('path')
const fs = require('fs')
const {
  runSnapshotConvergentSync,
  parseSnapshotMode,
  resolveSnapshotDomains,
  runAndPersistDiagnostics,
  checksumObject,
} = require('@autostock/core')

const DEFAULT_API_BASE_URL = 'https://autostock-api-izz7.onrender.com'
const BATCH_SIZE = 100
const REMOTE_PAGE_SIZE = 500
const MAX_REMOTE_PAGES = 20
const SYNC_INTERVAL_MS = 30 * 1000
const IMMEDIATE_SYNC_DEBOUNCE_MS = 1500
const SYNC_REQUEST_TIMEOUT_MS = 60000
const BASE_RETRY_MS = 5000
const RETRY_FACTOR = 2
const MAX_RETRY_MS = 5 * 60 * 1000
const RETRY_JITTER = 0.2
const STUCK_SENDING_MS = 5 * 60 * 1000
const SYNC_LOCK_STALE_MS = 10 * 60 * 1000
const ORPHAN_LOCK_GRACE_MS = 30 * 1000
// Sales from other devices show up within about a minute.
const NORMAL_PULL_INTERVAL_MS = 60 * 1000
const LOW_BANDWIDTH_PULL_INTERVAL_MS = 5 * 60 * 1000
const VARIANT_RESYNC_REPAIR_MARKER = '__variant_resync_repair_2026_02_16_v5'
const FULL_STATE_PUSH_MARKER = '__desktop_full_state_push_2026_02_19_v1'
const PAYMENT_REPLAY_PUSH_MARKER = '__desktop_payment_replay_push_2026_02_20_v1'
const CUSTOMER_REPLAY_PUSH_MARKER = '__desktop_customer_replay_push_2026_02_23_v1'
const PAYMENT_REAPPLY_REPAIR_MARKER = '__desktop_payment_reapply_repair_2026_02_23_v1'
const INVENTORY_REBUILD_REPAIR_MARKER = '__inventory_rebuild_repair_2026_02_24_v2'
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
}

let syncTimer: any = null
let immediateSyncTimer: any = null
let isSyncing = false
let accessToken: string | null = null
let refreshToken: string | null = null
let resolvedApiBaseUrl: string | null = null
let sessionInvalidatedNotified = false
let lastKnownOnline = true

type SyncEventResult = {
  eventId: string
  status: 'applied' | 'duplicate' | 'rejected' | 'conflict'
  errorCode?: string
  message?: string
  conflict?: {
    entityType: string
    entityId: string
    serverSnapshot: {
      eventId: string
      eventType: string
      updatedAt: string | null
      payload: any
    }
  }
}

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
      event_id: rawEvent?.event_id,
      business_id: businessId,
      device_id: deviceId,
      seq: rawEvent?.seq,
      event_type: rawEvent?.event_type,
      payload_json: rawEvent?.payload_json,
      created_at: rawEvent?.created_at,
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

// Tokens are encrypted at rest via Electron's safeStorage (OS keychain/DPAPI-backed),
// since a plain SQLite file on disk would otherwise hold a live session in the clear.
function encryptToken(token: string | null | undefined): string | null {
  if (!token) return null
  if (safeStorage.isEncryptionAvailable()) {
    return `enc:${safeStorage.encryptString(token).toString('base64')}`
  }
  // No OS-level encryption backend available (e.g. some headless Linux setups) —
  // fall back to storing as-is rather than silently breaking offline login.
  return `plain:${token}`
}

function decryptToken(stored: string | null | undefined): string | null {
  if (!stored) return null
  if (stored.startsWith('enc:')) {
    if (!safeStorage.isEncryptionAvailable()) return null
    try {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'))
    } catch {
      return null
    }
  }
  if (stored.startsWith('plain:')) {
    return stored.slice(6)
  }
  // Legacy rows written before this fix stored the raw token with no prefix.
  return stored
}

function hydrateTokensFromCache(): boolean {
  const db = getDatabase()
  const tokenResult = db.exec('SELECT refresh_token_encrypted, access_token_encrypted FROM cached_auth WHERE id = 1')
  if (tokenResult.length === 0 || tokenResult[0].values.length === 0) return false

  const cachedRefresh = decryptToken(tokenResult[0].values[0][0] as string | null)
  const cachedAccess = decryptToken(tokenResult[0].values[0][1] as string | null)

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
  createdAt: string,
  correlationId?: string | null
): void {
  const db = getDatabase()
  db.run(
    `INSERT INTO sync_outbox (event_id, business_id, device_id, seq, event_type, payload_json, created_at, status, retry_count, correlation_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)`,
    [eventId, businessId, deviceId, seq, eventType, payloadJson, createdAt, correlationId || null]
  )
  // Record in applied_events so pulling own events back (e.g. repair) won't double-apply
  insertAppliedEvent(db, eventId, 'push_optimistic')
  saveDatabase()
  scheduleImmediateSync('local_change')
}

export function computeBackoff(retryCount: number): number {
  const exponent = Math.max(0, retryCount)
  const raw = Math.min(MAX_RETRY_MS, BASE_RETRY_MS * Math.pow(RETRY_FACTOR, exponent))
  const jitter = (Math.random() * 2 - 1) * RETRY_JITTER
  return Math.max(BASE_RETRY_MS, Math.floor(raw * (1 + jitter)))
}

function nowIso(): string {
  return new Date().toISOString()
}

function insertAppliedEvent(db: any, eventId: string, source?: 'push_optimistic' | 'pull_apply'): void {
  const appliedAt = new Date().toISOString()
  if (source) {
    try {
      db.run(
        'INSERT OR IGNORE INTO applied_events (event_id, applied_at, source) VALUES (?, ?, ?)',
        [eventId, appliedAt, source]
      )
      return
    } catch {}
  }
  db.run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [eventId, appliedAt])
}

function parseIsoMs(value: string | null | undefined): number {
  if (!value) return 0
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : 0
}

function summarizeEvent(eventType: string, payload: any): string {
  const entityInfo = getEntityInfo(eventType, payload)
  if (entityInfo.entityType && entityInfo.entityId) {
    return `${eventType} ${entityInfo.entityType}:${entityInfo.entityId}`
  }
  return eventType
}

function getEntityInfo(eventType: string, payload: any): { entityType: string | null; entityId: string | null } {
  const p = payload || {}
  if (eventType.includes('CUSTOMER')) {
    return { entityType: 'customer', entityId: p.customer_id || null }
  }
  if (eventType.includes('PRODUCT') || eventType.includes('INVENTORY')) {
    return { entityType: 'product', entityId: p.product_id || null }
  }
  if (eventType.includes('SALE')) {
    return { entityType: 'sale', entityId: p.sale_id || null }
  }
  if (eventType.includes('SET')) {
    return { entityType: 'set', entityId: p.set_id || null }
  }
  return { entityType: null, entityId: null }
}

function appendActivityLog(params: {
  source: 'push' | 'pull'
  eventId?: string | null
  eventType?: string
  payload?: any
  summary: string
}): void {
  const db = getDatabase()
  const crypto = require('crypto')
  const entity = getEntityInfo(params.eventType || '', params.payload || {})
  db.run(
    `INSERT INTO sync_activity_log (id, source, event_id, entity_type, entity_id, summary_text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      params.source,
      params.eventId || null,
      entity.entityType,
      entity.entityId,
      params.summary,
      nowIso(),
    ]
  )
}

function getLowBandwidthMode(): boolean {
  const db = getDatabase()
  const result = db.exec('SELECT COALESCE(low_bandwidth_mode, 0) FROM sync_state WHERE id = 1')
  return result.length > 0 && Number(result[0].values[0][0]) === 1
}

function getPullIntervalMs(): number {
  return getLowBandwidthMode() ? LOW_BANDWIDTH_PULL_INTERVAL_MS : NORMAL_PULL_INTERVAL_MS
}

function isPullDue(): boolean {
  const db = getDatabase()
  const result = db.exec('SELECT COALESCE(last_successful_sync_at, last_sync_at) FROM sync_state WHERE id = 1')
  const lastSuccess = result.length > 0 ? String(result[0].values[0][0] || '') : ''
  const lastSuccessMs = parseIsoMs(lastSuccess)
  if (!lastSuccessMs) return true
  return Date.now() - lastSuccessMs >= getPullIntervalMs()
}

function getReadyOutboxCount(): number {
  const db = getDatabase()
  const result = db.exec(
    `SELECT COUNT(*)
     FROM sync_outbox
     WHERE status IN ('pending', 'failed')
       AND (next_retry_at IS NULL OR datetime(next_retry_at) <= datetime('now'))`
  )
  return result.length > 0 ? Number(result[0].values[0][0] || 0) : 0
}

function acquireSyncLock(): string | null {
  const db = getDatabase()
  const crypto = require('crypto')
  const lockToken = crypto.randomUUID()
  const acquiredAt = nowIso()
  const staleBefore = new Date(Date.now() - SYNC_LOCK_STALE_MS).toISOString()

  db.run(
    `UPDATE sync_state
     SET sync_lock_token = ?, sync_lock_acquired_at = ?
     WHERE id = 1
       AND (
         sync_lock_token IS NULL OR sync_lock_token = ''
         OR sync_lock_acquired_at IS NULL
         OR datetime(sync_lock_acquired_at) <= datetime(?)
       )`,
    [lockToken, acquiredAt, staleBefore]
  )

  const verify = db.exec('SELECT sync_lock_token FROM sync_state WHERE id = 1')
  const current = verify.length > 0 ? String(verify[0].values[0][0] || '') : ''
  if (current !== lockToken) {
    return null
  }
  return lockToken
}

function clearOrphanedSyncLockIfIdle(): void {
  if (isSyncing) return
  const db = getDatabase()
  const staleBefore = new Date(Date.now() - ORPHAN_LOCK_GRACE_MS).toISOString()
  db.run(
    `UPDATE sync_state
     SET sync_lock_token = NULL,
         sync_lock_acquired_at = NULL
     WHERE id = 1
       AND sync_lock_token IS NOT NULL
       AND sync_lock_token <> ''
       AND sync_lock_acquired_at IS NOT NULL
       AND datetime(sync_lock_acquired_at) <= datetime(?)`,
    [staleBefore]
  )
}

function releaseSyncLock(lockToken: string | null): void {
  if (!lockToken) return
  const db = getDatabase()
  db.run(
    'UPDATE sync_state SET sync_lock_token = NULL, sync_lock_acquired_at = NULL WHERE id = 1 AND sync_lock_token = ?',
    [lockToken]
  )
  saveDatabase()
}

function classifyRejection(code: string | undefined): { retryable: boolean; errorCode: string } {
  const normalized = (code || '').toUpperCase()
  if (
    normalized === 'FORBIDDEN' ||
    normalized === 'INVALID_EVENT' ||
    normalized === 'SCOPE_MISMATCH' ||
    normalized === 'INSUFFICIENT_STOCK'
  ) {
    return { retryable: false, errorCode: normalized || 'VALIDATION' }
  }
  return { retryable: true, errorCode: normalized || 'REJECTED' }
}

function setFailedStateForSending(message: string, code: string = 'SYNC_ERROR'): void {
  const db = getDatabase()
  const now = nowIso()
  const rows = db.exec(
    `SELECT event_id, retry_count
     FROM sync_outbox
     WHERE status = 'sending'`
  )
  if (rows.length === 0) return
  for (const row of rows[0].values) {
    const eventId = String(row[0])
    const retryCount = Number(row[1] || 0) + 1
    const retryAt = new Date(Date.now() + computeBackoff(retryCount)).toISOString()
    db.run(
      `UPDATE sync_outbox
       SET status = 'failed',
           retry_count = ?,
           next_retry_at = ?,
           last_error = ?,
           last_error_code = ?,
           last_error_message = ?,
           last_attempt_at = ?
       WHERE event_id = ?`,
      [retryCount, retryAt, message, code, message, now, eventId]
    )
  }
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
    const result = await syncNow({ reason: `immediate:${reason}` })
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
  blockedCount: number
  conflictCount: number
  lastSyncAt: string | null
  lastSuccessfulSyncAt: string | null
  lastAttemptedSyncAt: string | null
  cursor: string
  lowBandwidthMode: boolean
  isOnline: boolean
  isSyncing: boolean
  lastError: string | null
  snapshotMode: boolean
  snapshotRolloutPhase: 1 | 2 | 3 | 4
  enabledSnapshotDomains: string[]
  snapshotIntegrityByDomain: Record<string, 'ok' | 'failed' | 'unknown'>
  snapshotDomainVersions: Array<{ domain: string; version: string; generatedAt: string; checksum: string }>
} {
  const db = getDatabase()

  const pendingResult = db.exec("SELECT COUNT(*) FROM sync_outbox WHERE status IN ('pending', 'sending')")
  const pendingCount = pendingResult.length > 0 ? (pendingResult[0].values[0][0] as number) : 0

  const failedResult = db.exec("SELECT COUNT(*) FROM sync_outbox WHERE status = 'failed'")
  const failedCount = failedResult.length > 0 ? (failedResult[0].values[0][0] as number) : 0

  const blockedResult = db.exec("SELECT COUNT(*) FROM sync_outbox WHERE status = 'blocked'")
  const blockedCount = blockedResult.length > 0 ? (blockedResult[0].values[0][0] as number) : 0

  const conflictResult = db.exec('SELECT COUNT(*) FROM conflict_cases WHERE resolved_at IS NULL')
  const conflictCount = conflictResult.length > 0 ? Number(conflictResult[0].values[0][0] || 0) : 0

  const stateResult = db.exec(
    `SELECT
      last_sync_at,
      COALESCE(last_cursor, cursor),
      last_successful_sync_at,
      last_attempted_sync_at,
      COALESCE(low_bandwidth_mode, 0),
      last_sync_error
     FROM sync_state WHERE id = 1`
  )
  const lastSyncAt = stateResult.length > 0 ? (stateResult[0].values[0][0] as string | null) : null
  const cursor = stateResult.length > 0 ? String(stateResult[0].values[0][1] || '') : ''
  const lastSuccessfulSyncAtRaw = stateResult.length > 0 ? (stateResult[0].values[0][2] as string | null) : null
  const lastAttemptedSyncAtRaw = stateResult.length > 0 ? (stateResult[0].values[0][3] as string | null) : null
  const lastSuccessfulSyncAt = lastSuccessfulSyncAtRaw || lastSyncAt || null
  const lastAttemptedSyncAt = lastAttemptedSyncAtRaw || lastSyncAt || null
  const lowBandwidthMode = stateResult.length > 0 ? Number(stateResult[0].values[0][4] || 0) === 1 : false
  const lastError = stateResult.length > 0 ? (stateResult[0].values[0][5] as string | null) : null

  const snapshotMode = isSnapshotSyncEnabled()
  const snapshotRolloutPhase = getSnapshotRolloutPhase()
  const enabledSnapshotDomains = getEnabledSnapshotDomains()

  const domainVersionRows = db.exec(
    `SELECT domain, version, generated_at, checksum
     FROM domain_versions
     ORDER BY domain ASC`
  )
  const snapshotDomainVersions = domainVersionRows.length > 0
    ? domainVersionRows[0].values.map((row: any[]) => ({
      domain: String(row[0] || ''),
      version: String(row[1] || ''),
      generatedAt: String(row[2] || ''),
      checksum: String(row[3] || ''),
    }))
    : []

  let snapshotIntegrityByDomain: Record<string, 'ok' | 'failed' | 'unknown'> = {}
  try {
    const latestReport = db.exec(
      `SELECT report_json
       FROM sync_diagnostic_reports
       ORDER BY datetime(created_at) DESC
       LIMIT 1`
    )
    const rawReport = latestReport.length > 0 ? String(latestReport[0].values?.[0]?.[0] || '') : ''
    if (rawReport) {
      const parsed = JSON.parse(rawReport)
      const integrityRows = Array.isArray(parsed?.domainIntegrity) ? parsed.domainIntegrity : []
      for (const row of integrityRows) {
        const domain = String(row?.domain || '')
        if (!domain) continue
        const status = String(row?.status || 'unknown')
        snapshotIntegrityByDomain[domain] = status === 'failed' ? 'failed' : status === 'ok' ? 'ok' : 'unknown'
      }
    }
  } catch {}
  for (const domain of enabledSnapshotDomains) {
    if (!snapshotIntegrityByDomain[domain]) {
      snapshotIntegrityByDomain[domain] = 'unknown'
    }
  }

  return {
    pendingCount,
    failedCount,
    blockedCount,
    conflictCount,
    lastSyncAt,
    lastSuccessfulSyncAt,
    lastAttemptedSyncAt,
    cursor,
    lowBandwidthMode,
    isOnline: accessToken !== null && lastKnownOnline,
    isSyncing,
    lastError,
    snapshotMode,
    snapshotRolloutPhase,
    enabledSnapshotDomains,
    snapshotIntegrityByDomain,
    snapshotDomainVersions,
  }
}

// ============================================
// Inventory Diagnostics
// ============================================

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
  const db = getDatabase()

  // Detect drift: products where quantity != SUM(active variant quantities)
  const driftRows = db.exec(`
    SELECT p.id, p.name, p.quantity,
           COALESCE(SUM(CASE WHEN pv.is_active = 1 THEN COALESCE(soh.qty_on_hand, 0) ELSE 0 END), 0) as variant_sum
    FROM products p
    LEFT JOIN product_variants pv ON pv.product_id = p.id
    LEFT JOIN stock_on_hand soh
      ON soh.business_id = p.business_id
     AND soh.product_id = p.id
     AND soh.variant_id = COALESCE(pv.variant_id, '')
    WHERE p.is_active = 1
    GROUP BY p.id
    HAVING ABS(p.quantity - variant_sum) > 0
    ORDER BY ABS(p.quantity - variant_sum) DESC
    LIMIT 50
  `)
  const driftProducts = driftRows.length > 0
    ? driftRows[0].values.map((r: any) => ({
        productId: String(r[0]),
        name: String(r[1]),
        productQty: Number(r[2]),
        variantSum: Number(r[3]),
        drift: Number(r[2]) - Number(r[3]),
      }))
    : []

  // Per-SKU quantities + recent deltas (up to last 10 per variant)
  const skuRows = db.exec(`
    SELECT
      pv.variant_id,
      pv.product_id,
      p.name,
      pv.label,
      COALESCE(soh.qty_on_hand, 0) AS qty_on_hand
    FROM product_variants pv
    JOIN products p ON p.id = pv.product_id
    LEFT JOIN stock_on_hand soh
      ON soh.business_id = pv.business_id
     AND soh.product_id = pv.product_id
     AND soh.variant_id = COALESCE(pv.variant_id, '')
    WHERE COALESCE(pv.is_active, 1) = 1
    ORDER BY p.name ASC, pv.label ASC
    LIMIT 200
  `)
  const perSku = skuRows.length > 0
    ? skuRows[0].values.map((r: any) => {
        const variantId = r[0] ? String(r[0]) : null
        const productId = String(r[1])
        const productName = String(r[2] || 'Unnamed Product')
        const variantLabel = r[3] ? String(r[3]) : null
        const qtyOnHand = Number(r[4] || 0)
        const deltasRows = db.exec(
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
        )
        const lastDeltas = deltasRows.length > 0
          ? deltasRows[0].values.map((mv: any) => {
              const prevQty = Number(mv[2])
              const newQty = Number(mv[3])
              if (Number.isFinite(prevQty) && Number.isFinite(newQty)) return newQty - prevQty
              const absQty = Number(mv[1] || 0)
              const action = String(mv[0] || '').toLowerCase()
              if (action === 'removed' || action === 'sold') return -absQty
              if (action === 'added') return absQty
              return 0
            })
          : []
        const lastMovementAt = deltasRows.length > 0 && deltasRows[0].values.length > 0
          ? String(deltasRows[0].values[0][4] || '')
          : null
        return {
          skuKey: variantId || `${productId}:${variantLabel || 'STD'}`,
          productId,
          productName,
          variantId,
          variantLabel,
          qtyOnHand,
          lastDeltas,
          lastMovementAt,
        }
      })
    : []

  // Recent inventory movements
  const moveRows = db.exec(`
    SELECT
      l.id,
      l.product_id,
      p.name,
      l.variant_id,
      pv.label,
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
    LIMIT 50
  `)
  const recentMovements = moveRows.length > 0
    ? moveRows[0].values.map((r: any) => ({
        id: String(r[0]),
        productId: String(r[1]),
        productName: String(r[2] || 'Unnamed Product'),
        variantId: r[3] ? String(r[3]) : null,
        variantLabel: r[4] ? String(r[4]) : null,
        qtyDelta: Number(r[8] || 0) - Number(r[7] || 0),
        action: String(r[5] || ''),
        note: r[9] ? String(r[9]) : null,
        createdAt: String(r[10]),
      }))
    : []

  const dupRows = db.exec(`
    SELECT
      LOWER(TRIM(name)) || '|' || COALESCE(engine_type_id, '') || '|' || LOWER(COALESCE(type, 'other')) as dedupe_key,
      COUNT(*) as c,
      GROUP_CONCAT(id) as ids
    FROM products
    WHERE business_id = (SELECT business_id FROM cached_auth WHERE id = 1)
      AND COALESCE(is_active, 1) = 1
    GROUP BY LOWER(TRIM(name)), COALESCE(engine_type_id, ''), LOWER(COALESCE(type, 'other'))
    HAVING COUNT(*) > 1
    ORDER BY c DESC, dedupe_key ASC
    LIMIT 20
  `)
  const duplicateProducts = dupRows.length > 0
    ? dupRows[0].values.map((r: any) => ({
        key: String(r[0]),
        count: Number(r[1] || 0),
        productIds: String(r[2] || '')
          .split(',')
          .map((id: string) => id.trim())
          .filter((id: string) => id.length > 0),
      }))
    : []

  const aeResult = db.exec('SELECT COUNT(*) FROM applied_events')
  const appliedEventsCount = aeResult.length > 0 ? Number(aeResult[0].values[0][0]) : 0

  const ledgerResult = db.exec('SELECT COUNT(*) FROM inventory_logs')
  const ledgerRowsCount = ledgerResult.length > 0 ? Number(ledgerResult[0].values[0][0]) : 0

  const pendResult = db.exec("SELECT COUNT(*) FROM sync_outbox WHERE status IN ('pending', 'sending')")
  const outboxPendingCount = pendResult.length > 0 ? Number(pendResult[0].values[0][0]) : 0

  const syncResult = db.exec('SELECT last_sync_at FROM sync_state WHERE id = 1')
  const lastSyncAt = syncResult.length > 0 ? (syncResult[0].values[0][0] as string | null) : null

  return {
    perSku,
    driftProducts,
    recentMovements,
    duplicateProducts,
    appliedEventsCount,
    ledgerRowsCount,
    outboxPendingCount,
    lastSyncAt,
  }
}

export async function generateSyncDiagnosticReport(): Promise<any> {
  const report = buildSyncDiagnosticsReport()

  try {
    await runAndPersistDiagnostics({
      generateDiagnosticsReport: async () => report,
      persistDiagnosticsReport: async (nextReport: any) => {
        persistSyncDiagnosticsReport(nextReport)
      },
    })
  } catch {
    persistSyncDiagnosticsReport(report)
  }

  saveDatabase()
  return report
}

function dedupeProductsByNaturalKey(businessId: string): { groupsMerged: number; productsMerged: number } {
  const db = getDatabase()
  const groupsResult = db.exec(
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
  )
  if (groupsResult.length === 0 || groupsResult[0].values.length === 0) {
    return { groupsMerged: 0, productsMerged: 0 }
  }

  const safeRun = (sql: string, params: any[]): void => {
    try {
      db.run(sql, params)
    } catch {}
  }

  let groupsMerged = 0
  let productsMerged = 0
  db.run('BEGIN TRANSACTION')
  try {
    for (const row of groupsResult[0].values) {
      const nameKey = String(row[0] || '')
      const engineKey = String(row[1] || '')
      const typeKey = String(row[2] || '')

      const products = db.exec(
        `SELECT id, name, quantity, updated_at, created_at
         FROM products
         WHERE business_id = ?
           AND COALESCE(is_active, 1) = 1
           AND LOWER(TRIM(name)) = ?
           AND COALESCE(engine_type_id, '') = ?
           AND LOWER(COALESCE(type, 'other')) = ?
         ORDER BY datetime(COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)) DESC, id ASC`,
        [businessId, nameKey, engineKey, typeKey]
      )
      if (products.length === 0 || products[0].values.length < 2) continue

      const canonicalId = String(products[0].values[0][0])
      for (let i = 1; i < products[0].values.length; i += 1) {
        const duplicateId = String(products[0].values[i][0])
        if (!duplicateId || duplicateId === canonicalId) continue

        const dupVariants = db.exec(
          `SELECT variant_id, label, COALESCE(quantity, 0) as quantity
           FROM product_variants
           WHERE business_id = ? AND product_id = ?`,
          [businessId, duplicateId]
        )
        if (dupVariants.length > 0) {
          for (const vRow of dupVariants[0].values) {
            const dupVariantId = String(vRow[0])
            const dupLabel = String(vRow[1] || 'STD')
            const dupQty = Number(vRow[2] || 0)
            const canonicalVariant = db.exec(
              `SELECT variant_id
               FROM product_variants
               WHERE business_id = ? AND product_id = ? AND LOWER(TRIM(label)) = LOWER(TRIM(?))
               LIMIT 1`,
              [businessId, canonicalId, dupLabel]
            )
            if (canonicalVariant.length > 0 && canonicalVariant[0].values.length > 0) {
              const canonicalVariantId = String(canonicalVariant[0].values[0][0])
              if (dupQty !== 0) {
                db.run(
                  'UPDATE product_variants SET quantity = COALESCE(quantity, 0) + ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
                  [dupQty, canonicalVariantId]
                )
              }
              safeRun('UPDATE sale_items SET variant_id = ? WHERE variant_id = ?', [canonicalVariantId, dupVariantId])
              safeRun('UPDATE sale_return_items SET variant_id = ? WHERE variant_id = ?', [canonicalVariantId, dupVariantId])
              safeRun('UPDATE inventory_logs SET variant_id = ?, product_id = ? WHERE variant_id = ?', [canonicalVariantId, canonicalId, dupVariantId])
              db.run('DELETE FROM product_variants WHERE variant_id = ?', [dupVariantId])
            } else {
              db.run(
                'UPDATE product_variants SET product_id = ?, business_id = ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
                [canonicalId, businessId, dupVariantId]
              )
            }
          }
        }

        safeRun('UPDATE inventory_logs SET product_id = ? WHERE product_id = ?', [canonicalId, duplicateId])
        safeRun('UPDATE inventory_batches SET product_id = ? WHERE product_id = ?', [canonicalId, duplicateId])
        safeRun('UPDATE sale_items SET product_id = ? WHERE product_id = ?', [canonicalId, duplicateId])
        safeRun('UPDATE set_items SET product_id = ? WHERE product_id = ?', [canonicalId, duplicateId])
        safeRun('UPDATE sale_return_items SET product_id = ? WHERE product_id = ?', [canonicalId, duplicateId])

        db.run(
          'UPDATE products SET is_active = 0, quantity = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [duplicateId]
        )
        productsMerged += 1
      }

      db.run(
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
      )
      groupsMerged += 1
    }

    db.run('COMMIT')
    if (groupsMerged > 0) {
      safeLog('warn', `[AutoStock Desktop] Product dedupe merged ${productsMerged} duplicate product row(s) across ${groupsMerged} key group(s).`)
    }
    return { groupsMerged, productsMerged }
  } catch (error) {
    try { db.run('ROLLBACK') } catch {}
    throw error
  }
}

// ============================================
// Online Check
// ============================================

async function checkOnline(): Promise<boolean> {
  // Only the configured server. Falling back to production would send test or self-hosted traffic to the live shop.
  const baseCandidates = [getApiBaseUrl()]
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
  // Only the configured server. Falling back to production would send test or self-hosted traffic to the live shop.
  const baseCandidates = [getApiBaseUrl()]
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

// Renewing the 15-minute sign-in. Only the server saying "no" (401/403) ends the session.
// A sleeping or restarting server, a timeout or no connection is NOT a logout: the tokens
// are kept, this throws a "can't reach the server" error, and the next sync tries again.
// One renewal at a time: the server swaps the renewal token on each use, so two at once
// would make the second look invalid and sign the user out.
let refreshInFlight: Promise<boolean> | null = null

async function tryRefreshToken(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = refreshTokenOnce().finally(() => {
      refreshInFlight = null
    })
  }
  return refreshInFlight
}

const SERVER_UNREACHABLE = "Can't reach the server right now. Your work is saved and will sync later."

async function refreshTokenOnce(): Promise<boolean> {
  if (!refreshToken) return false

  let response: Response
  try {
    const deviceId = getDeviceId()
    response = await fetchWithBaseFallback('/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        refresh_token: refreshToken,
        device_id: deviceId,
      }),
    }, 45000)
  } catch {
    throw new Error(SERVER_UNREACHABLE)
  }

  if (response.status === 401 || response.status === 403) {
    clearTokens()
    return false
  }
  if (!response.ok) {
    throw new Error(SERVER_UNREACHABLE)
  }

  try {
    const data: any = await response.json()
    accessToken = data.access_token
    if (data.refresh_token) {
      refreshToken = data.refresh_token
    }

    // Update cached auth
    const db = getDatabase()
    db.run(
      `UPDATE cached_auth
       SET access_token_encrypted = ?,
           refresh_token_encrypted = COALESCE(?, refresh_token_encrypted),
           token_expires_at = ?,
           last_online_login = ?
       WHERE id = 1`,
      [encryptToken(accessToken), encryptToken(data.refresh_token) || null, data.token_expires_at, new Date().toISOString()]
    )
    saveDatabase()

    return true
  } catch {
    throw new Error(SERVER_UNREACHABLE)
  }
}

function markReadyEventsAsSending(events: any[]): void {
  if (events.length === 0) return
  const db = getDatabase()
  const now = nowIso()
  for (const event of events) {
    db.run(
      `UPDATE sync_outbox
       SET status = 'sending',
           last_attempt_at = ?,
           last_error = NULL,
           last_error_code = NULL,
           last_error_message = NULL
       WHERE event_id = ?`,
      [now, event.event_id]
    )
  }
}

function resetStuckSendingEvents(): number {
  const db = getDatabase()
  const cutoff = new Date(Date.now() - STUCK_SENDING_MS).toISOString()
  const stuck = db.exec(
    `SELECT event_id, retry_count
     FROM sync_outbox
     WHERE status = 'sending'
       AND last_attempt_at IS NOT NULL
       AND datetime(last_attempt_at) <= datetime(?)`,
    [cutoff]
  )
  if (stuck.length === 0 || stuck[0].values.length === 0) return 0
  let count = 0
  for (const row of stuck[0].values) {
    const eventId = String(row[0])
    const retryCount = Number(row[1] || 0) + 1
    const retryAt = new Date(Date.now() + computeBackoff(retryCount)).toISOString()
    db.run(
      `UPDATE sync_outbox
       SET status = 'failed',
           retry_count = ?,
           next_retry_at = ?,
           last_error = 'Timed out while sending. Marked for retry.',
           last_error_code = 'TIMEOUT',
           last_error_message = 'Timed out while sending. Marked for retry.'
       WHERE event_id = ?`,
      [retryCount, retryAt, eventId]
    )
    count += 1
  }
  return count
}

function readReadyOutboxEvents(limit: number): any[] {
  const db = getDatabase()
  const rows = db.exec(
    `SELECT event_id, business_id, device_id, seq, event_type, payload_json, created_at, retry_count, correlation_id
     FROM sync_outbox
     WHERE status IN ('pending', 'failed')
       AND (next_retry_at IS NULL OR datetime(next_retry_at) <= datetime('now'))
     ORDER BY seq
     LIMIT ${limit}`
  )
  if (rows.length === 0) return []
  return rows[0].values.map((row: any[]) => ({
    event_id: row[0],
    business_id: row[1],
    device_id: row[2],
    seq: row[3],
    event_type: row[4],
    payload_json: row[5],
    created_at: row[6],
    retry_count: Number(row[7] || 0),
    correlation_id: row[8] || null,
  }))
}

function handlePushResults(events: any[], results: SyncEventResult[]): number {
  const db = getDatabase()
  const now = nowIso()
  const eventById = new Map(events.map((event) => [event.event_id, event]))
  const handled = new Set<string>()
  let ackLastSeq = 0

  for (const result of results) {
    const eventId = String(result?.eventId || '')
    if (!eventId) continue
    const event = eventById.get(eventId)
    if (!event) continue
    handled.add(eventId)

    if (result.status === 'applied' || result.status === 'duplicate') {
      db.run(
        `UPDATE sync_outbox
         SET status = 'sent',
             server_ack_at = ?,
             next_retry_at = NULL,
             last_error = NULL,
             last_error_code = NULL,
             last_error_message = NULL
         WHERE event_id = ?`,
        [now, eventId]
      )
      ackLastSeq = Math.max(ackLastSeq, Number(event.seq || 0))
      let parsedPayload: any = null
      try {
        parsedPayload = JSON.parse(event.payload_json || '{}')
      } catch {}
      appendActivityLog({
        source: 'push',
        eventId,
        eventType: event.event_type,
        payload: parsedPayload,
        summary: result.status === 'duplicate'
          ? `Duplicate acknowledged: ${summarizeEvent(event.event_type, parsedPayload)}`
          : `Pushed: ${summarizeEvent(event.event_type, parsedPayload)}`,
      })
      continue
    }

    if (result.status === 'conflict') {
      const message = result.message || 'Conflicting edits found. Choose which version to keep.'
      db.run(
        `UPDATE sync_outbox
         SET status = 'blocked',
             next_retry_at = NULL,
             last_error = ?,
             last_error_code = COALESCE(?, 'CONFLICT'),
             last_error_message = ?
         WHERE event_id = ?`,
        [message, result.errorCode || 'CONFLICT', message, eventId]
      )
      let localPayload = '{}'
      try {
        localPayload = JSON.stringify(JSON.parse(event.payload_json || '{}'))
      } catch {
        localPayload = JSON.stringify({ raw: event.payload_json || '' })
      }
      const serverPayload = JSON.stringify(result.conflict?.serverSnapshot || {})
      const conflictId = require('crypto').randomUUID()
      db.run(
        `INSERT INTO conflict_cases
          (id, event_id, entity_type, entity_id, local_payload_json, server_payload_json, created_at, resolved_at, resolution_choice)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
        [
          conflictId,
          eventId,
          result.conflict?.entityType || 'unknown',
          result.conflict?.entityId || '',
          localPayload,
          serverPayload,
          now,
        ]
      )
      continue
    }

    const rejected = classifyRejection(result.errorCode)
    const retryCount = Number(event.retry_count || 0) + 1
    const retryAt = rejected.retryable ? new Date(Date.now() + computeBackoff(retryCount)).toISOString() : null
    const message = result.message || 'Event rejected by server.'

    if (!rejected.retryable && event.event_type === 'INVENTORY_MOVEMENT_CREATED') {
      try {
        reverseRejectedInventoryMovement(event, message)
      } catch (err) {
        console.error('[AutoStock Desktop] Failed to reverse rejected inventory movement', event.event_id, err)
      }
    }

    db.run(
      `UPDATE sync_outbox
       SET status = 'failed',
           retry_count = ?,
           next_retry_at = ?,
           last_error = ?,
           last_error_code = ?,
           last_error_message = ?
       WHERE event_id = ?`,
      [retryCount, retryAt, message, rejected.errorCode, message, eventId]
    )
  }

  // Any sending event without explicit result is treated as failed safely.
  for (const event of events) {
    if (handled.has(event.event_id)) continue
    const retryCount = Number(event.retry_count || 0) + 1
    const retryAt = new Date(Date.now() + computeBackoff(retryCount)).toISOString()
    db.run(
      `UPDATE sync_outbox
       SET status = 'failed',
           retry_count = ?,
           next_retry_at = ?,
           last_error = 'No server result returned for event.',
           last_error_code = 'MISSING_RESULT',
           last_error_message = 'No server result returned for event.'
       WHERE event_id = ?`,
      [retryCount, retryAt, event.event_id]
    )
  }

  db.run("DELETE FROM sync_outbox WHERE status = 'sent'")
  return ackLastSeq
}

// Reverses the local optimistic quantity change for an INVENTORY_MOVEMENT_CREATED event
// that the server terminally rejected (e.g. insufficient stock for a business with
// oversell disabled). We reverse the specific delta that was applied rather than trying
// to "resync" a snapshot — variant quantity is always locally-derived from movement
// deltas (see applyProductVariantUpdated), so an inverse-delta correction is safe
// regardless of what else has happened to the variant in the meantime.
function reverseRejectedInventoryMovement(event: any, serverMessage: string): void {
  const db = getDatabase()

  const alreadyReversed = db.exec('SELECT 1 FROM sync_outbox_reversals WHERE event_id = ?', [event.event_id])
  if (alreadyReversed.length > 0 && alreadyReversed[0].values.length > 0) return

  let payload: any
  try {
    payload = JSON.parse(event.payload_json || '{}')
  } catch {
    return
  }

  const productId = String(payload?.product_id || '').trim()
  const variantId = payload?.variant_id ? String(payload.variant_id).trim() : null
  const movementId = String(payload?.movement_id || '').trim()
  const qtyDelta = Number(payload?.qty_delta)
  const businessId = String(payload?.business_id || event.business_id || '').trim()
  const performedByUserId = String(payload?.performed_by_user_id || '').trim()
  if (!productId || !variantId || !movementId || !Number.isFinite(qtyDelta) || !businessId || !performedByUserId) return

  const variantRow = db.exec('SELECT quantity FROM product_variants WHERE variant_id = ?', [variantId])
  const previousQuantity = variantRow.length > 0 && variantRow[0].values.length > 0
    ? Number(variantRow[0].values[0][0] || 0)
    : 0
  const inverseDelta = -qtyDelta
  const newQuantity = previousQuantity + inverseDelta
  const now = nowIso()
  const crypto = require('crypto')
  const newMovementId = crypto.randomUUID()
  const note = `Reversal of rejected movement ${movementId}: ${serverMessage}`

  db.run(
    'UPDATE product_variants SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
    [newQuantity, variantId]
  )
  db.run(
    `UPDATE products
     SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [productId, productId]
  )
  db.run(
    `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'System (sync correction)', ?, ?)`,
    [
      crypto.randomUUID(), productId, inverseDelta >= 0 ? 'added' : 'removed', Math.abs(inverseDelta),
      previousQuantity, newQuantity, performedByUserId, note, variantId,
    ]
  )

  const deviceId = getDeviceId()
  const seq = getNextSeq()
  createOutboxEvent(
    newMovementId,
    businessId,
    deviceId,
    seq,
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
  )

  const correctionId = crypto.randomUUID()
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
  )

  db.run('INSERT OR REPLACE INTO sync_outbox_reversals (event_id, reversed_at) VALUES (?, ?)', [event.event_id, now])
  saveDatabase()

  appendActivityLog({
    source: 'push',
    eventId: event.event_id,
    eventType: event.event_type,
    payload,
    summary: `Stock change reversed (server rejected): ${serverMessage}`,
  })
}

const SNAPSHOT_DOMAIN_ORDER = ['settings', 'catalog', 'sales', 'payments', 'customers', 'inventory']

function isSnapshotSyncEnabled(): boolean {
  const raw =
    process.env.SYNC_SNAPSHOT_MODE ||
    process.env.VITE_SYNC_SNAPSHOT_MODE ||
    readEnvValueFromFile('SYNC_SNAPSHOT_MODE') ||
    readEnvValueFromFile('VITE_SYNC_SNAPSHOT_MODE')
  return parseSnapshotMode(raw)
}

function getEnabledSnapshotDomains(): string[] {
  const rawDomains =
    process.env.SNAPSHOT_DOMAINS ||
    process.env.VITE_SNAPSHOT_DOMAINS ||
    readEnvValueFromFile('SNAPSHOT_DOMAINS') ||
    readEnvValueFromFile('VITE_SNAPSHOT_DOMAINS')
  const rawPhase =
    process.env.SNAPSHOT_ROLLOUT_PHASE ||
    process.env.VITE_SNAPSHOT_ROLLOUT_PHASE ||
    readEnvValueFromFile('SNAPSHOT_ROLLOUT_PHASE') ||
    readEnvValueFromFile('VITE_SNAPSHOT_ROLLOUT_PHASE')
  const resolved = resolveSnapshotDomains({
    rawDomains: rawDomains || '',
    rawPhase: rawPhase || '',
  })
  if (!resolved || resolved.length === 0) return SNAPSHOT_DOMAIN_ORDER
  return resolved
}

function getSnapshotRolloutPhase(): 1 | 2 | 3 | 4 {
  const raw =
    process.env.SNAPSHOT_ROLLOUT_PHASE ||
    process.env.VITE_SNAPSHOT_ROLLOUT_PHASE ||
    readEnvValueFromFile('SNAPSHOT_ROLLOUT_PHASE') ||
    readEnvValueFromFile('VITE_SNAPSHOT_ROLLOUT_PHASE') ||
    '1'
  const parsed = Number.parseInt(String(raw || '1').trim(), 10)
  if (!Number.isFinite(parsed) || parsed <= 1) return 1
  if (parsed >= 4) return 4
  if (parsed >= 3) return 3
  return 2
}

function getBusinessIdFromCache(): string {
  const db = getDatabase()
  const authResult = db.exec('SELECT business_id FROM cached_auth WHERE id = 1')
  if (authResult.length === 0 || authResult[0].values.length === 0) {
    throw new Error('Cannot sync: business not loaded. Please login online.')
  }
  const businessId = String(authResult[0].values[0][0] || '')
  if (!businessId) throw new Error('Cannot sync: business not loaded. Please login online.')
  return businessId
}

async function fetchJsonWithAuth(pathname: string, timeoutMs: number = SYNC_REQUEST_TIMEOUT_MS): Promise<any> {
  let token = accessToken
  if (!token) {
    hydrateTokensFromCache()
    token = accessToken
  }
  if (!token) throw new Error('Not authenticated')

  let response = await fetchWithBaseFallback(pathname, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  }, timeoutMs)

  if (response.status === 401) {
    const refreshed = await tryRefreshToken()
    if (!refreshed || !accessToken) {
      clearTokens()
      notifySessionInvalidated('Authentication expired')
      throw new Error('Authentication expired')
    }
    response = await fetchWithBaseFallback(pathname, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    }, timeoutMs)
  }

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`Snapshot request failed: ${response.status} ${errorText}`)
  }

  return response.json()
}

function applySnapshotTombstones(db: any, domain: string, tombstones: any[]): void {
  if (!Array.isArray(tombstones) || tombstones.length === 0) return
  const deleteByEntity = (entityType: string, entityId: string) => {
    if (!entityType || !entityId) return
    if (entityType === 'product') {
      db.run('DELETE FROM products WHERE id = ?', [entityId])
      db.run('DELETE FROM product_variants WHERE product_id = ?', [entityId])
      db.run('DELETE FROM set_items WHERE product_id = ?', [entityId])
      return
    }
    if (entityType === 'variant') {
      db.run('DELETE FROM product_variants WHERE variant_id = ?', [entityId])
      return
    }
    if (entityType === 'set') {
      db.run('DELETE FROM set_items WHERE set_id = ?', [entityId])
      db.run('DELETE FROM sets WHERE id = ?', [entityId])
      return
    }
    if (entityType === 'engine_type') {
      db.run('DELETE FROM engine_types WHERE id = ?', [entityId])
      return
    }
    if (entityType === 'customer') {
      db.run('DELETE FROM customers WHERE id = ?', [entityId])
      return
    }
    if (entityType === 'sale') {
      db.run('DELETE FROM sale_return_items WHERE return_id IN (SELECT id FROM sale_returns WHERE sale_id = ?)', [entityId])
      db.run('DELETE FROM sale_returns WHERE sale_id = ?', [entityId])
      db.run('DELETE FROM sale_items WHERE sale_id = ?', [entityId])
      db.run('DELETE FROM invoices WHERE sale_id = ?', [entityId])
      db.run('DELETE FROM sales WHERE id = ?', [entityId])
      return
    }
    if (entityType === 'payment') {
      db.run('DELETE FROM payments WHERE id = ?', [entityId])
      return
    }
    if (entityType === 'user') {
      db.run('DELETE FROM users WHERE id = ?', [entityId])
      return
    }
  }

  for (const tombstone of tombstones) {
    const entityType = String(tombstone?.entity_type || '')
    const entityId = String(tombstone?.entity_id || '')
    if (!entityType || !entityId) continue
    deleteByEntity(entityType, entityId)
    db.run(
      `INSERT OR REPLACE INTO tombstones_local (entity_type, entity_id, deleted_at)
       VALUES (?, ?, ?)`,
      [entityType, entityId, tombstone?.deleted_at || nowIso()]
    )
  }
}

function upsertById(db: any, table: string, conflictTarget: string, columns: string[], rows: any[]): void {
  if (!Array.isArray(rows) || rows.length === 0) return
  const placeholders = columns.map(() => '?').join(', ')
  const updates = columns
    .filter((column) => column !== conflictTarget)
    .map((column) => `${column} = excluded.${column}`)
    .join(', ')
  const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders}) ON CONFLICT(${conflictTarget}) DO UPDATE SET ${updates}`
  for (const row of rows) {
    const values = columns.map((column) => (row as any)?.[column] ?? null)
    db.run(sql, values)
  }
}

type SnapshotTableSpec = {
  dataKey: string
  table: string
  keyColumns: string[]
}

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
}

function assertSafeIdentifier(value: string): void {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) {
    throw new Error(`Unsafe SQL identifier: ${value}`)
  }
}

function sqlResultToObjects(result: any[]): Record<string, any>[] {
  if (!Array.isArray(result) || result.length === 0) return []
  const first = result[0]
  const columns = Array.isArray(first.columns) ? first.columns : []
  const values = Array.isArray(first.values) ? first.values : []
  return values.map((row: any[]) => {
    const mapped: Record<string, any> = {}
    for (let i = 0; i < columns.length; i += 1) {
      mapped[String(columns[i])] = row[i]
    }
    return mapped
  })
}

function normalizeIntegrityKeyPart(value: unknown): string {
  if (value === null || value === undefined) return ''
  return String(value)
}

function buildIntegrityCompositeKey(row: Record<string, any>, keyColumns: string[]): string {
  return keyColumns.map((column) => normalizeIntegrityKeyPart(row?.[column])).join('|')
}

function selectRowsForIntegrity(
  db: any,
  table: string,
  keyColumns: string[],
  payloadRows: any[],
): Record<string, any>[] {
  if (!Array.isArray(payloadRows) || payloadRows.length === 0) return []
  assertSafeIdentifier(table)
  for (const column of keyColumns) assertSafeIdentifier(column)

  const selectedColumns = Array.from(
    new Set(
      payloadRows.flatMap((row) =>
        row && typeof row === 'object'
          ? Object.keys(row as Record<string, any>)
          : []
      ),
    ),
  ).sort()
  if (selectedColumns.length === 0) {
    selectedColumns.push(...keyColumns)
  }
  for (const column of selectedColumns) assertSafeIdentifier(column)

  const expectedTypeByColumn = new Map<string, string>()
  for (const column of selectedColumns) {
    for (const row of payloadRows) {
      const next = row?.[column]
      if (next === null || next === undefined) continue
      expectedTypeByColumn.set(column, typeof next)
      break
    }
  }

  const keySet = new Set<string>()
  for (const row of payloadRows) {
    if (!row || typeof row !== 'object') continue
    keySet.add(buildIntegrityCompositeKey(row as Record<string, any>, keyColumns))
  }
  if (keySet.size === 0) return []

  const keys = Array.from(keySet)
  const keyExpr = keyColumns
    .map((column) => `COALESCE(CAST(${column} AS TEXT), '')`)
    .join(` || '|' || `)
  const placeholders = keys.map(() => '?').join(', ')
  const orderBy = keyColumns.join(', ')
  const sql = `SELECT ${selectedColumns.join(', ')} FROM ${table} WHERE (${keyExpr}) IN (${placeholders}) ORDER BY ${orderBy}`
  const rows = sqlResultToObjects(db.exec(sql, keys))
  return rows.map((row) => {
    const normalized: Record<string, any> = {}
    for (const column of selectedColumns) {
      const raw = row[column]
      if (raw === undefined || raw === null) {
        normalized[column] = null
        continue
      }
      const expectedType = expectedTypeByColumn.get(column)
      if (expectedType === 'boolean') {
        normalized[column] = Number(raw) !== 0
      } else if (expectedType === 'number') {
        normalized[column] = Number(raw)
      } else if (expectedType === 'string') {
        normalized[column] = String(raw)
      } else {
        normalized[column] = raw
      }
    }
    return normalized
  })
}

function selectTombstonesForIntegrity(db: any, domain: string, payloadTombstones: any[]): Record<string, any>[] {
  if (!Array.isArray(payloadTombstones) || payloadTombstones.length === 0) return []
  const keySet = new Set<string>()
  for (const row of payloadTombstones) {
    const entityType = String(row?.entity_type || '')
    const entityId = String(row?.entity_id || '')
    if (!entityType || !entityId) continue
    keySet.add(`${entityType}|${entityId}`)
  }
  if (keySet.size === 0) return []
  const keys = Array.from(keySet)
  const placeholders = keys.map(() => '?').join(', ')
  const rows = sqlResultToObjects(
    db.exec(
      `SELECT entity_type, entity_id, deleted_at
       FROM tombstones_local
       WHERE (COALESCE(entity_type, '') || '|' || COALESCE(entity_id, '')) IN (${placeholders})
       ORDER BY entity_type ASC, entity_id ASC, deleted_at ASC`,
      keys,
    ),
  )
  return rows.map((row) => ({
    domain,
    entity_type: String(row.entity_type || ''),
    entity_id: String(row.entity_id || ''),
    deleted_at: String(row.deleted_at || ''),
  }))
}

function normalizeSnapshotIntegrityData(domain: string, data: any): any {
  if (!data || typeof data !== 'object') return {}
  const normalized: Record<string, any> = {}
  const keys = Object.keys(data).sort()
  for (const key of keys) {
    const value = (data as Record<string, any>)[key]
    if (!Array.isArray(value)) {
      normalized[key] = value ?? null
      continue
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
          const left = `${a.domain}|${a.entity_type}|${a.entity_id}|${a.deleted_at}`
          const right = `${b.domain}|${b.entity_type}|${b.entity_id}|${b.deleted_at}`
          return left.localeCompare(right)
        })
      continue
    }
    normalized[key] = value
      .map((row: any) => (row && typeof row === 'object' ? row : {}))
      .sort((a: any, b: any) => checksumObject(a).localeCompare(checksumObject(b)))
  }
  return normalized
}

function buildLocalSnapshotIntegrityData(db: any, domain: string, data: any): any {
  const next: Record<string, any> = {}
  const specs = SNAPSHOT_INTEGRITY_TABLES[domain] || []
  for (const spec of specs) {
    const payloadRows = Array.isArray(data?.[spec.dataKey]) ? data[spec.dataKey] : []
    const rows = selectRowsForIntegrity(db, spec.table, spec.keyColumns, payloadRows)
    if (spec.dataKey === 'stockOnHand') {
      next[spec.dataKey] = rows.map((row) => ({
        ...row,
        variant_id: row.variant_id === '' ? null : row.variant_id,
      }))
    } else {
      next[spec.dataKey] = rows
    }
  }
  next.tombstones = selectTombstonesForIntegrity(db, domain, Array.isArray(data?.tombstones) ? data.tombstones : [])
  return normalizeSnapshotIntegrityData(domain, next)
}

function countSnapshotRows(value: any): number {
  if (!value || typeof value !== 'object') return 0
  return Object.values(value as Record<string, unknown>).reduce<number>((sum, entry) => {
    if (Array.isArray(entry)) return sum + entry.length
    return sum
  }, 0)
}

function applyDomainSnapshotLocal(domain: string, snapshot: any): {
  domain: string
  version: string
  generatedAt?: string
  expectedChecksum: string
  computedChecksum: string
  expectedRowCount: number
  actualRowCount: number
  applyDurationMs: number
  status: 'ok' | 'failed'
  error?: string
} {
  const db = getDatabase()
  const data = snapshot?.data || {}
  const meta = snapshot?.meta || {}
  const startedAt = Date.now()

  db.run('BEGIN TRANSACTION')
  try {
    applySnapshotTombstones(db, domain, data.tombstones || [])

    if (domain === 'catalog') {
      upsertById(db, 'products', 'id', ['id', 'business_id', 'engine_type_id', 'name', 'type', 'price', 'cost_price', 'quantity', 'is_active', 'updated_at'], data.products || [])
      upsertById(db, 'product_variants', 'variant_id', ['variant_id', 'business_id', 'product_id', 'label', 'numeric_value', 'price_override', 'quantity', 'is_active', 'updated_at'], data.variants || [])
      upsertById(db, 'engine_types', 'id', ['id', 'business_id', 'name', 'is_active', 'updated_at'], data.engineTypes || [])
      upsertById(db, 'sets', 'id', ['id', 'business_id', 'engine_type_id', 'name', 'price', 'is_active', 'updated_at'], data.sets || [])

      const setIds = new Set((data.sets || []).map((row: any) => String(row?.id || '')).filter(Boolean))
      for (const setId of setIds) {
        db.run('DELETE FROM set_items WHERE set_id = ?', [setId])
      }
      for (const row of (data.setItems || [])) {
        db.run(
          `INSERT OR REPLACE INTO set_items (id, set_id, product_id, qty_required, created_at)
           VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
          [row?.id || `${row?.set_id || ''}:${row?.product_id || ''}`, row?.set_id || null, row?.product_id || null, Number(row?.qty_required || 1)]
        )
      }

      for (const row of (data.variantLabels || [])) {
        db.run(
          `INSERT INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))
           ON CONFLICT(business_id, label) DO UPDATE SET
             id = excluded.id,
             numeric_value = excluded.numeric_value,
             is_active = excluded.is_active,
             updated_at = excluded.updated_at`,
          [
            row?.id || require('crypto').randomUUID(),
            row?.business_id || getBusinessIdFromCache(),
            row?.label || null,
            row?.numeric_value ?? null,
            row?.is_active ? 1 : 0,
            row?.created_at || null,
            row?.updated_at || nowIso(),
          ]
        )
      }
    } else if (domain === 'customers') {
      upsertById(db, 'customers', 'id', ['id', 'business_id', 'name', 'phone', 'business_name', 'address', 'is_active', 'is_blocked', 'credit_limit', 'credit_balance', 'updated_at'], data.customers || [])
    } else if (domain === 'sales') {
      const saleIds = new Set((data.sales || []).map((row: any) => String(row?.id || '')).filter(Boolean))
      for (const saleId of saleIds) {
        db.run('DELETE FROM sale_return_items WHERE return_id IN (SELECT id FROM sale_returns WHERE sale_id = ?)', [saleId])
        db.run('DELETE FROM sale_returns WHERE sale_id = ?', [saleId])
        db.run('DELETE FROM sale_items WHERE sale_id = ?', [saleId])
        db.run('DELETE FROM invoices WHERE sale_id = ?', [saleId])
      }
      upsertById(db, 'sales', 'id', ['id', 'business_id', 'customer_id', 'customer_name', 'subtotal', 'total', 'status', 'payment_method', 'created_by', 'created_by_name', 'created_by_role', 'created_at'], data.sales || [])
      for (const row of (data.saleItems || [])) {
        db.run(
          `INSERT OR REPLACE INTO sale_items (id, sale_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            row?.id || require('crypto').randomUUID(),
            row?.sale_id || null,
            row?.product_id || null,
            row?.set_id || null,
            row?.variant_id || null,
            Number(row?.quantity || 0),
            Number(row?.unit_price || 0),
            Number(row?.subtotal || 0),
            Number(row?.cost_total || 0),
            Number((row as any)?.profit_total || (Number(row?.subtotal || 0) - Number(row?.cost_total || 0))),
            row?.item_name || 'Item',
            row?.created_at || nowIso(),
          ]
        )
      }
      upsertById(db, 'sale_returns', 'id', ['id', 'business_id', 'sale_id', 'customer_id', 'return_type', 'total_refund', 'note', 'created_by', 'created_by_name', 'created_at'], data.saleReturns || [])
      for (const row of (data.saleReturnItems || [])) {
        db.run(
          `INSERT OR REPLACE INTO sale_return_items (id, return_id, sale_item_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, item_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [row?.id || require('crypto').randomUUID(), row?.return_id || null, row?.sale_item_id || null, row?.product_id || null, row?.set_id || null, row?.variant_id || null, Number(row?.quantity || 0), Number(row?.unit_price || 0), Number(row?.subtotal || 0), Number(row?.cost_total || 0), row?.item_name || 'Returned item', row?.created_at || nowIso()]
        )
      }
      upsertById(db, 'invoices', 'id', ['id', 'business_id', 'sale_id', 'invoice_number', 'created_at'], data.invoices || [])
    } else if (domain === 'payments') {
      upsertById(db, 'payments', 'id', ['id', 'business_id', 'customer_id', 'amount', 'payment_method', 'note', 'recorded_by', 'created_at'], data.payments || [])
    } else if (domain === 'settings') {
      upsertById(db, 'businesses', 'id', ['id', 'name', 'address_street', 'address_city', 'address_state', 'phone', 'email', 'allow_oversell', 'updated_at'], data.businesses || [])
      for (const row of (data.paymentDetails || [])) {
        db.run(
          `INSERT INTO payment_details (id, business_id, bank_name, account_name, account_number, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))
           ON CONFLICT(business_id) DO UPDATE SET
            id = excluded.id,
            bank_name = excluded.bank_name,
            account_name = excluded.account_name,
            account_number = excluded.account_number,
            notes = excluded.notes,
            updated_at = excluded.updated_at`,
          [row?.id || require('crypto').randomUUID(), row?.business_id || getBusinessIdFromCache(), row?.bank_name || null, row?.account_name || null, row?.account_number || null, row?.notes || null, row?.created_at || null, row?.updated_at || nowIso()]
        )
      }
      for (const row of (data.users || [])) {
        db.run(
          `INSERT INTO users (id, business_id, full_name, email, phone, password_hash, role, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'synced-placeholder', ?, ?, COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))
           ON CONFLICT(id) DO UPDATE SET
             business_id = excluded.business_id,
             full_name = excluded.full_name,
             email = excluded.email,
             phone = excluded.phone,
             role = excluded.role,
             is_active = excluded.is_active,
             updated_at = excluded.updated_at`,
          [row?.id || null, row?.business_id || getBusinessIdFromCache(), row?.full_name || 'Synced User', row?.email || null, row?.phone || null, row?.role || 'employee', row?.is_active ? 1 : 0, row?.created_at || null, row?.updated_at || null]
        )
      }
    } else if (domain === 'inventory') {
      const businessId = getBusinessIdFromCache()
      db.run('DELETE FROM stock_on_hand WHERE business_id = ?', [businessId])
      db.run('UPDATE product_variants SET quantity = 0, updated_at = CURRENT_TIMESTAMP WHERE business_id = ?', [businessId])
      db.run('UPDATE products SET quantity = 0, updated_at = CURRENT_TIMESTAMP WHERE business_id = ?', [businessId])
      const totals = new Map<string, number>()
      for (const row of (data.stockOnHand || [])) {
        const productId = String(row?.product_id || '')
        if (!productId) continue
        const qty = Number(row?.qty_on_hand || 0)
        const variantId = row?.variant_id == null ? '' : String(row?.variant_id || '')
        db.run(
          `INSERT OR REPLACE INTO stock_on_hand (business_id, product_id, variant_id, qty_on_hand, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
          [businessId, productId, variantId, qty, row?.updated_at || nowIso()]
        )
        totals.set(productId, (totals.get(productId) || 0) + qty)
        if (row?.variant_id) {
          db.run(
            'UPDATE product_variants SET quantity = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE variant_id = ?',
            [qty, row?.updated_at || nowIso(), row.variant_id]
          )
        }
      }
      for (const [productId, qty] of totals.entries()) {
        db.run('UPDATE products SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [qty, productId])
      }
    }

    const normalizedExpectedData = normalizeSnapshotIntegrityData(domain, data)
    const normalizedLocalData = buildLocalSnapshotIntegrityData(db, domain, data)
    const expectedChecksum = String(meta?.checksum || '')
    const computedChecksum = checksumObject(normalizedLocalData)
    const expectedRowCount = Number.isFinite(Number(meta?.rowCount))
      ? Number(meta?.rowCount)
      : countSnapshotRows(normalizedExpectedData)
    const actualRowCount = countSnapshotRows(normalizedLocalData)

    if (!expectedChecksum || computedChecksum !== expectedChecksum) {
      const error: any = new Error(`Integrity failure: domain ${domain}`)
      error.code = 'SNAPSHOT_INTEGRITY_CHECKSUM_MISMATCH'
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
      }
      throw error
    }

    if (actualRowCount !== expectedRowCount) {
      const error: any = new Error(`Integrity failure: domain ${domain}`)
      error.code = 'SNAPSHOT_INTEGRITY_ROWCOUNT_MISMATCH'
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
      }
      throw error
    }

    db.run(
      `INSERT INTO domain_versions (domain, version, generated_at, checksum)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(domain) DO UPDATE SET
         version = excluded.version,
         generated_at = excluded.generated_at,
         checksum = excluded.checksum`,
      [domain, meta?.version || '0', meta?.generatedAt || nowIso(), meta?.checksum || checksumObject(data)]
    )
    db.run(
      `INSERT OR REPLACE INTO snapshot_cache (domain, version, generated_at, checksum, payload_json)
       VALUES (?, ?, ?, ?, ?)`,
      [domain, meta?.version || '0', meta?.generatedAt || nowIso(), meta?.checksum || checksumObject(data), JSON.stringify(snapshot || {})]
    )

    db.run('COMMIT')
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
    }
  } catch (error) {
    try { db.run('ROLLBACK') } catch {}
    const message = String((error as any)?.message || error || `Failed to apply ${domain} snapshot`)
    if ((error as any)?.integrity) {
      throw error
    }
    const wrapped: any = new Error(message)
    wrapped.code = 'SNAPSHOT_APPLY_FAILED'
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
    }
    throw wrapped
  }
}

function rebuildDashboardStatsFromReadModels(): void {
  const db = getDatabase()
  const businessId = getBusinessIdFromCache()
  const now = nowIso()
  const today = new Date().toISOString().slice(0, 10)

  // Sale-level query (no sale_items join) to avoid fan-out on salesCount/revenue.
  // Void detection: check BOTH sale_returns AND sales.status = 'VOID'.
  const saleLevelToday = db.exec(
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
     WHERE s.business_id = ? AND date(s.created_at) = ?`,
    [businessId, businessId, businessId, businessId, today]
  )
  // Item-level query for profit (JOIN fan-out is correct here since profit is per-item)
  const profitTodayRows = db.exec(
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
    [businessId, businessId, businessId, businessId, today]
  )

  const nowDate = new Date()
  const rangeEnd = nowDate.toISOString()
  const weekStartDate = new Date(nowDate)
  weekStartDate.setDate(weekStartDate.getDate() - weekStartDate.getDay())
  weekStartDate.setHours(0, 0, 0, 0)
  const monthStartDate = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1)
  monthStartDate.setHours(0, 0, 0, 0)

  const readRangeMetrics = (startIso: string, endIso: string): { salesCount: number; revenue: number; profit: number } => {
    // Sale-level: salesCount + revenue (no sale_items join)
    const saleLevel = db.exec(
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
      [businessId, businessId, businessId, businessId, startIso, endIso]
    )
    // Item-level: profit
    const profitRows = db.exec(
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
      [businessId, businessId, businessId, businessId, startIso, endIso]
    )
    return {
      salesCount: Number(saleLevel[0]?.values?.[0]?.[0] || 0),
      revenue: Number(saleLevel[0]?.values?.[0]?.[1] || 0),
      profit: Number(profitRows[0]?.values?.[0]?.[0] || 0),
    }
  }

  const weekPayload = readRangeMetrics(weekStartDate.toISOString(), rangeEnd)
  const monthPayload = readRangeMetrics(monthStartDate.toISOString(), rangeEnd)
  const stockSummary = db.exec(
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
    [businessId]
  )
  const outstanding = db.exec(
    `SELECT COUNT(*) AS c FROM customers
     WHERE business_id = ? AND COALESCE(is_active, 1) = 1 AND COALESCE(credit_balance, 0) > 0`,
    [businessId]
  )

  const todayPayload = {
    salesCount: Number(saleLevelToday[0]?.values?.[0]?.[0] || 0),
    revenue: Number(saleLevelToday[0]?.values?.[0]?.[1] || 0),
    profit: Number(profitTodayRows[0]?.values?.[0]?.[0] || 0),
  }
  const inventoryPayload = {
    totalQty: Number(stockSummary[0]?.values?.[0]?.[0] || 0),
    negativeVariants: Number(stockSummary[0]?.values?.[0]?.[1] || 0),
    outstandingCreditCustomers: Number(outstanding[0]?.values?.[0]?.[0] || 0),
  }

  // Employee breakdown (week) — grouped by created_by_name
  const employeeBreakdownRows = db.exec(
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
    [businessId, businessId, businessId, weekStartDate.toISOString(), rangeEnd]
  )
  const employeeBreakdown = sqlResultToObjects(employeeBreakdownRows).map((r: any) => ({
    name: String(r.name || 'Unknown'),
    salesCount: Number(r.sales_count || 0),
    revenue: Number(r.revenue || 0),
  }))

  // Top products (week) — by revenue from sale_items
  const topProductsWeekRows = db.exec(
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
    [businessId, businessId, businessId, weekStartDate.toISOString(), rangeEnd]
  )
  const topProductsWeek = sqlResultToObjects(topProductsWeekRows).map((r: any) => ({
    name: String(r.name || 'Unknown'),
    qty: Number(r.qty || 0),
    revenue: Number(r.revenue || 0),
  }))

  // Top products (month)
  const topProductsMonthRows = db.exec(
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
    [businessId, businessId, businessId, monthStartDate.toISOString(), rangeEnd]
  )
  const topProductsMonth = sqlResultToObjects(topProductsMonthRows).map((r: any) => ({
    name: String(r.name || 'Unknown'),
    qty: Number(r.qty || 0),
    revenue: Number(r.revenue || 0),
  }))

  db.run('DELETE FROM dashboard_stats')
  db.run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['today', JSON.stringify(todayPayload), now])
  db.run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['week', JSON.stringify(weekPayload), now])
  db.run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['month', JSON.stringify(monthPayload), now])
  db.run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['inventory', JSON.stringify(inventoryPayload), now])
  db.run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['employeeBreakdown', JSON.stringify(employeeBreakdown), now])
  db.run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['topProductsWeek', JSON.stringify(topProductsWeek), now])
  db.run('INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', ['topProductsMonth', JSON.stringify(topProductsMonth), now])
}

function runSnapshotInvariantChecks(db: any, businessId: string): Array<{
  code: string
  ok: boolean
  details?: string
  sampleIds?: string[]
}> {
  const toSampleIds = (result: any[], colName: string): string[] =>
    sqlResultToObjects(result)
      .map((row) => String(row?.[colName] || ''))
      .filter(Boolean)
      .slice(0, 50)

  const orphanLineItemSamples = toSampleIds(
    db.exec(
      `SELECT si.id
       FROM sale_items si
       LEFT JOIN sales s ON s.id = si.sale_id
       WHERE s.id IS NULL
       ORDER BY si.id ASC
       LIMIT 50`,
    ),
    'id',
  )

  const orphanPaymentAllocSamples = toSampleIds(
    db.exec(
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
    ),
    'id',
  )

  const missingStockCoverageSamples = toSampleIds(
    db.exec(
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
    ),
    'variant_id',
  )

  const allowOversellResult = db.exec(
    `SELECT COALESCE(allow_oversell, 0)
     FROM businesses
     WHERE id = ?
     LIMIT 1`,
    [businessId],
  )
  const allowOversell = allowOversellResult.length > 0
    ? Number(allowOversellResult[0].values?.[0]?.[0] || 0) === 1
    : false
  const negativeStockSamples = allowOversell
    ? []
    : toSampleIds(
        db.exec(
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
        ),
        'id',
      )

  const customerBalanceMismatchSamples = toSampleIds(
    db.exec(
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
    ),
    'id',
  )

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
  ]
}

function buildSyncDiagnosticsReport(params: {
  syncAttemptId?: string
  serverCursor?: string
  domainIntegrity?: Array<{
    domain: string
    version: string
    generatedAt?: string
    expectedChecksum: string
    computedChecksum: string
    expectedRowCount: number
    actualRowCount: number
    applyDurationMs: number
    status: 'ok' | 'failed'
    error?: string
  }>
  invariants?: Array<{ code: string; ok: boolean; details?: string; sampleIds?: string[] }>
} = {}): any {
  const db = getDatabase()
  const businessId = getBusinessIdFromCache()
  const generatedAt = nowIso()
  const cursorResult = db.exec('SELECT COALESCE(last_cursor, cursor, \'\') FROM sync_state WHERE id = 1')
  const lastCursor = cursorResult.length > 0 ? String(cursorResult[0].values[0][0] || '') : ''

  const counts = {
    products: Number(db.exec('SELECT COUNT(*) FROM products')[0]?.values?.[0]?.[0] || 0),
    customers: Number(db.exec('SELECT COUNT(*) FROM customers')[0]?.values?.[0]?.[0] || 0),
    sales: Number(db.exec('SELECT COUNT(*) FROM sales')[0]?.values?.[0]?.[0] || 0),
    payments: Number(db.exec('SELECT COUNT(*) FROM payments')[0]?.values?.[0]?.[0] || 0),
    stockRows: Number(db.exec('SELECT COUNT(*) FROM stock_on_hand')[0]?.values?.[0]?.[0] || 0),
  }

  const domainVersionRows = db.exec('SELECT domain, version, checksum FROM domain_versions ORDER BY domain ASC')
  const domainVersions: Record<string, string> = {}
  const checksums: Record<string, string> = {}
  if (domainVersionRows.length > 0) {
    for (const row of domainVersionRows[0].values) {
      const domain = String(row[0] || '')
      if (!domain) continue
      domainVersions[domain] = String(row[1] || '')
      checksums[domain] = String(row[2] || '')
    }
  }

  const invariantResults = params.invariants || runSnapshotInvariantChecks(db, businessId)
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
    invariants: invariantResults,
  }
}

function persistSyncDiagnosticsReport(report: any): void {
  const db = getDatabase()
  db.run(
    `INSERT OR REPLACE INTO sync_diagnostic_reports (id, created_at, report_json)
     VALUES (?, ?, ?)`,
    [require('crypto').randomUUID(), nowIso(), JSON.stringify(report)]
  )
}

async function runSnapshotSyncCycle(options: { attemptedAt: string }): Promise<{ success: boolean; error?: string }> {
  const syncAttemptId = require('crypto').randomUUID()
  const domainIntegrity: Array<{
    domain: string
    version: string
    generatedAt?: string
    expectedChecksum: string
    computedChecksum: string
    expectedRowCount: number
    actualRowCount: number
    applyDurationMs: number
    status: 'ok' | 'failed'
    error?: string
  }> = []
  let invariantsFromApply: Array<{ code: string; ok: boolean; details?: string; sampleIds?: string[] }> = []
  let serverCursor = ''

  const result = await runSnapshotConvergentSync({
    enabled: isSnapshotSyncEnabled(),
    enabledDomains: getEnabledSnapshotDomains() as any,
    adapter: {
      getLastCursor: async () => {
        const db = getDatabase()
        const cursorResult = db.exec('SELECT COALESCE(last_cursor, cursor, \'\') FROM sync_state WHERE id = 1')
        return cursorResult.length > 0 ? String(cursorResult[0].values[0][0] || '') : ''
      },
      pushOutbox: async () => {
        const db = getDatabase()
        const deviceId = getDeviceId()
        const businessId = getBusinessIdFromCache()
        const events = readReadyOutboxEvents(BATCH_SIZE)
        if (events.length === 0) {
          return {
            results: [],
            serverTime: nowIso(),
            serverCursorAfterApply: '0',
            canPullSnapshots: true,
          }
        }

        markReadyEventsAsSending(events)
        let token = accessToken as string
        const payload = buildSyncRequestPayload({
          businessId,
          deviceId,
          cursor: '',
          events,
        })
        let response = await fetchWithBaseFallback('/sync/events', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        }, SYNC_REQUEST_TIMEOUT_MS)

        if (response.status === 401) {
          const refreshed = await tryRefreshToken()
          if (!refreshed || !accessToken) {
            clearTokens()
            notifySessionInvalidated('Authentication expired')
            throw new Error('Authentication expired')
          }
          token = accessToken
          response = await fetchWithBaseFallback('/sync/events', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(payload),
          }, SYNC_REQUEST_TIMEOUT_MS)
        }
        if (!response.ok) {
          const errorText = await response.text()
          throw new Error(`Sync push failed: ${response.status} ${errorText}`)
        }

        const body: any = await response.json()
        const results = Array.isArray(body?.results)
          ? body.results.map((row: any) => ({
            eventId: String(row?.eventId || row?.event_id || ''),
            status: row?.status,
            errorCode: row?.errorCode,
            message: row?.message,
            conflict: row?.conflict,
          }))
          : []
        const ackLastSeq = handlePushResults(events, results as any)
        db.run(
          `UPDATE sync_state
           SET last_seq_sent = CASE WHEN ? > last_seq_sent THEN ? ELSE last_seq_sent END
           WHERE id = 1`,
          [ackLastSeq, ackLastSeq]
        )
        return {
          results,
          serverTime: String(body?.serverTime || nowIso()),
          serverCursorAfterApply: String(body?.serverCursorAfterApply || '0'),
          canPullSnapshots: body?.canPullSnapshots !== false,
        }
      },
      fetchSnapshotManifest: async (sinceCursor: string) =>
        fetchJsonWithAuth(`/sync/snapshots/manifest?sinceCursor=${encodeURIComponent(sinceCursor || '')}`),
      fetchDomainSnapshot: async (domain: string, sinceCursor: string) =>
        fetchJsonWithAuth(`/sync/snapshots/${domain}?sinceCursor=${encodeURIComponent(sinceCursor || '')}`),
      applyDomainSnapshot: async (domain: string, snapshot: any) => {
        try {
          const integrity = applyDomainSnapshotLocal(domain, snapshot)
          domainIntegrity.push(integrity)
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
          }
          domainIntegrity.push(fallback)
          throw error
        }
      },
      postApplyRebuild: async () => {
        const db = getDatabase()
        const businessId = getBusinessIdFromCache()
        // Backfill missing cost/profit on sale_items (same as mobile's backfillSaleItemCostsAndProfit)
        db.run(
          `UPDATE sale_items
           SET cost_total = (
             SELECT COALESCE(p.cost_price, 0) * sale_items.quantity
             FROM products p WHERE p.id = sale_items.product_id
           )
           WHERE product_id IS NOT NULL AND subtotal > 0 AND (cost_total IS NULL OR cost_total = 0)`
        )
        db.run(
          `UPDATE sale_items
           SET cost_total = (
             SELECT COALESCE(SUM(si.qty_required * sale_items.quantity * p.cost_price), 0)
             FROM set_items si JOIN products p ON p.id = si.product_id
             WHERE si.set_id = sale_items.set_id
           )
           WHERE set_id IS NOT NULL AND subtotal > 0 AND (cost_total IS NULL OR cost_total = 0)`
        )
        db.run(
          `UPDATE sale_items
           SET profit_total = subtotal - COALESCE(cost_total, 0)
           WHERE subtotal > 0 AND (profit_total IS NULL OR profit_total = 0 OR ABS(profit_total - subtotal) < 0.0001)`
        )
        db.run(
          `UPDATE sales
           SET created_by_name = (
             SELECT COALESCE(u.full_name, sales.created_by_name)
             FROM users u WHERE u.id = sales.created_by
           )
           WHERE created_by IS NOT NULL AND (created_by_name IS NULL OR TRIM(created_by_name) = '')`
        )
        recalculateProductQuantitiesFromVariants(businessId)
        repairCustomerProjectionLocal(businessId)
        rebuildDashboardStatsFromReadModels()
        invariantsFromApply = runSnapshotInvariantChecks(db, businessId)
        const firstFailure = invariantsFromApply.find((entry) => !entry.ok)
        if (firstFailure) {
          const error: any = new Error(`Integrity failure: invariant ${firstFailure.code}`)
          error.code = 'SNAPSHOT_INVARIANT_FAILED'
          error.invariants = invariantsFromApply
          throw error
        }
      },
      updateSyncState: async (next: any) => {
        const db = getDatabase()
        serverCursor = String(next?.lastCursor || serverCursor || '')
        db.run(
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
          ]
        )
        saveDatabase()
      },
    },
  } as any)

  const report = buildSyncDiagnosticsReport({
    syncAttemptId,
    serverCursor: result.success
      ? (result.cursorAfter || serverCursor || '')
      : (serverCursor || ''),
    domainIntegrity,
    invariants: invariantsFromApply.length > 0 ? invariantsFromApply : undefined,
  })
  persistSyncDiagnosticsReport(report)
  saveDatabase()

  if (!result.success) {
    return { success: false, error: result.error || 'Snapshot sync failed' }
  }
  return { success: true }
}

// ============================================
// Core Sync Logic
// ============================================

export async function syncNow(options: { reason?: string; forcePull?: boolean } = {}): Promise<{ success: boolean; error?: string }> {
  if (isSyncing) {
    return { success: false, error: 'Sync already in progress' }
  }

  clearOrphanedSyncLockIfIdle()
  const lockToken = acquireSyncLock()
  if (!lockToken) {
    return { success: false, error: 'Sync already in progress' }
  }

  isSyncing = true
  notifyRenderer('sync:status-changed', { isSyncing: true })

  if (!accessToken) {
    hydrateTokensFromCache()
  }

  if (!accessToken) {
    releaseSyncLock(lockToken)
    isSyncing = false
    notifyRenderer('sync:status-changed', { isSyncing: false })
    return { success: false, error: 'Not authenticated' }
  }

  const db = getDatabase()
  db.run(
    `UPDATE sync_state
     SET last_attempted_sync_at = ?,
         last_sync_error = NULL
     WHERE id = 1`,
    [nowIso()]
  )

  const online = await checkOnline()
  lastKnownOnline = online
  if (!online) {
    const offlineMessage = "You're offline. Showing last synced data."
    db.run(
      `UPDATE sync_state
       SET last_sync_error = ?
       WHERE id = 1`,
      [offlineMessage]
    )
    saveDatabase()
    releaseSyncLock(lockToken)
    isSyncing = false
    notifyRenderer('sync:status-changed', { isSyncing: false })
    return { success: false, error: offlineMessage }
  }

  try {
    const deviceId = getDeviceId()

    const authResult = db.exec('SELECT business_id FROM cached_auth WHERE id = 1')
    if (authResult.length === 0 || authResult[0].values.length === 0) {
      return { success: false, error: 'Cannot sync: business not loaded. Please login online.' }
    }

    const businessId = authResult[0].values[0][0] as string
    ensureOneTimeVariantResyncRepair()
    ensureOneTimeFullStatePush(businessId, deviceId)
    ensureOneTimePaymentReplayPush(businessId, deviceId)
    ensureOneTimeCustomerReplayPush(businessId, deviceId)
    resetStuckSendingEvents()

    if (isSnapshotSyncEnabled()) {
      const snapshotResult = await runSnapshotSyncCycle({ attemptedAt: nowIso() })
      if (!snapshotResult.success) {
        const message = snapshotResult.error || 'Snapshot sync failed'
        throw new Error(message)
      }
      rebuildDashboardStatsFromReadModels()
      saveDatabase()
      notifyRenderer('sync:status-changed', getSyncStatus())
      return { success: true }
    }

    const readyCount = getReadyOutboxCount()
    // Opening or returning to the app always checks for other devices' sales.
    const returningToApp = options.reason === 'app_active' || options.reason === 'immediate:app_active' || options.reason === 'immediate:startup'
    const shouldPull = options.forcePull || options.reason === 'manual' || returningToApp || readyCount > 0 || isPullDue()
    if (readyCount === 0 && !shouldPull) {
      rebuildDashboardStatsFromReadModels()
      saveDatabase()
      notifyRenderer('sync:status-changed', getSyncStatus())
      return { success: true }
    }

    const events = readReadyOutboxEvents(BATCH_SIZE)
    markReadyEventsAsSending(events)

    const cursorResult = db.exec('SELECT COALESCE(last_cursor, cursor, \'\') FROM sync_state WHERE id = 1')
    const cursor = cursorResult.length > 0 ? String(cursorResult[0].values[0][0] || '') : ''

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
      nextCursor = syncResponse.cursor ?? nextCursor

      if (page === 0 && Array.isArray(syncResponse.results) && events.length > 0) {
        const mappedResults: SyncEventResult[] = syncResponse.results.map((result: any) => ({
          eventId: String(result?.eventId || result?.event_id || ''),
          status: result?.status,
          errorCode: result?.errorCode,
          message: result?.message,
          conflict: result?.conflict,
        }))
        ackLastSeq = Math.max(ackLastSeq, handlePushResults(events, mappedResults))
      } else if (page === 0 && syncResponse.ack?.last_seq_accepted) {
        ackLastSeq = Math.max(ackLastSeq, Number(syncResponse.ack.last_seq_accepted || 0))
        if (ackLastSeq > 0) {
          db.run(
            `UPDATE sync_outbox
             SET status = 'sent',
                 server_ack_at = ?,
                 next_retry_at = NULL,
                 last_error = NULL,
                 last_error_code = NULL,
                 last_error_message = NULL
             WHERE seq <= ? AND status IN ('sending', 'pending', 'failed')`,
            [nowIso(), ackLastSeq]
          )
          db.run("DELETE FROM sync_outbox WHERE status = 'sent'")
        }
      }

      if (syncResponse.events && syncResponse.events.length > 0) {
        await applyRemoteEventsWithRetry(syncResponse.events)
        for (const remoteEvent of syncResponse.events) {
          let payload: any = null
          try {
            payload = typeof remoteEvent.payload_json === 'string'
              ? JSON.parse(remoteEvent.payload_json)
              : remoteEvent.payload_json
          } catch {}
          appendActivityLog({
            source: 'pull',
            eventId: remoteEvent.event_id,
            eventType: remoteEvent.event_type,
            payload,
            summary: `Pulled: ${summarizeEvent(remoteEvent.event_type, payload)}`,
          })
        }
        appliedAnyRemoteEvents = true
      }

      if (!syncResponse.events || syncResponse.events.length < REMOTE_PAGE_SIZE) {
        break
      }
    }

    if (appliedAnyRemoteEvents) {
      db.run(
        `UPDATE sale_items
         SET cost_total = (
           SELECT COALESCE(p.cost_price, 0) * sale_items.quantity
           FROM products p WHERE p.id = sale_items.product_id
         )
         WHERE product_id IS NOT NULL AND subtotal > 0 AND (cost_total IS NULL OR cost_total = 0)`
      )
      db.run(
        `UPDATE sale_items
         SET cost_total = (
           SELECT COALESCE(SUM(si.qty_required * sale_items.quantity * p.cost_price), 0)
           FROM set_items si JOIN products p ON p.id = si.product_id
           WHERE si.set_id = sale_items.set_id
         )
         WHERE set_id IS NOT NULL AND subtotal > 0 AND (cost_total IS NULL OR cost_total = 0)`
      )
      db.run(
        `UPDATE sale_items
         SET profit_total = subtotal - COALESCE(cost_total, 0)
         WHERE subtotal > 0 AND (profit_total IS NULL OR profit_total = 0 OR ABS(profit_total - subtotal) < 0.0001)`
      )
      db.run(
        `UPDATE sales
         SET created_by_name = (
           SELECT COALESCE(u.full_name, sales.created_by_name)
           FROM users u WHERE u.id = sales.created_by
         )
         WHERE created_by IS NOT NULL AND (created_by_name IS NULL OR TRIM(created_by_name) = '')`
      )
    }

    await ensureOneTimePaymentReapplyRepair()
    await ensureOneTimeInventoryRebuildRepair(businessId)
    dedupeProductsByNaturalKey(businessId)
    recalculateProductQuantitiesFromVariants(businessId)
    repairCustomerProjectionLocal(businessId)
    rebuildDashboardStatsFromReadModels()

    const syncCompletedAt = nowIso()
    const readyAfterSync = getReadyOutboxCount()
    const failedAfterSync = db.exec("SELECT COUNT(*) FROM sync_outbox WHERE status = 'failed'")
    const failedCount = failedAfterSync.length > 0 ? Number(failedAfterSync[0].values[0][0] || 0) : 0

    db.run(
      `UPDATE sync_state
       SET cursor = ?,
           last_cursor = ?,
           last_sync_at = ?,
           last_seq_sent = CASE WHEN ? > last_seq_sent THEN ? ELSE last_seq_sent END,
           last_successful_sync_at = CASE WHEN ? = 0 AND ? = 0 THEN ? ELSE last_successful_sync_at END,
           last_sync_error = CASE WHEN ? = 0 AND ? = 0 THEN NULL ELSE last_sync_error END
       WHERE id = 1`,
      [
        nextCursor,
        nextCursor,
        syncCompletedAt,
        ackLastSeq,
        ackLastSeq,
        readyAfterSync,
        failedCount,
        syncCompletedAt,
        readyAfterSync,
        failedCount,
      ]
    )

    saveDatabase()
    notifyRenderer('sync:status-changed', getSyncStatus())
    return { success: true }
  } catch (err: any) {
    const message = err?.message || 'Sync failed'
    setFailedStateForSending(message, 'SYNC_ERROR')
    db.run(
      `UPDATE sync_state
       SET last_sync_error = ?
       WHERE id = 1`,
      [message]
    )
    saveDatabase()
    return { success: false, error: message }
  } finally {
    releaseSyncLock(lockToken)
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

function ensureOneTimeCustomerReplayPush(businessId: string, deviceId: string): void {
  const db = getDatabase()
  const marker = db.exec('SELECT event_id FROM applied_events WHERE event_id = ?', [CUSTOMER_REPLAY_PUSH_MARKER])
  if (marker.length > 0 && marker[0].values.length > 0) return

  const rows = db.exec(
    `SELECT id, name, phone, business_name, address, is_active, is_blocked, credit_limit, credit_balance, created_at, updated_at
     FROM customers
     WHERE business_id = ?
     ORDER BY datetime(COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)) ASC, id ASC`,
    [businessId]
  )
  const customers = rows.length > 0 ? rows[0].values : []

  let nextSeq = getNextSeq()
  const crypto = require('crypto')
  for (const row of customers) {
    const customerId = String(row[0])
    const createdAt = String(row[9] || row[10] || new Date().toISOString())
    const updatedAt = String(row[10] || row[9] || new Date().toISOString())

    const createdPayload = {
      customer_id: customerId,
      business_id: businessId,
      name: String(row[1] || ''),
      phone: row[2] ? String(row[2]) : null,
      business_name: row[3] ? String(row[3]) : null,
      address: row[4] ? String(row[4]) : null,
      is_active: Number(row[5]) === 1,
      is_blocked: Number(row[6]) === 1,
      credit_limit: Number(row[7] || 0),
      created_at: createdAt,
    }
    db.run(
      `INSERT INTO sync_outbox (event_id, business_id, device_id, seq, event_type, payload_json, created_at, status, retry_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
      [crypto.randomUUID(), businessId, deviceId, nextSeq++, 'CUSTOMER_CREATED', JSON.stringify(createdPayload), createdAt]
    )

    const updatedPayload = {
      customer_id: customerId,
      business_id: businessId,
      name: String(row[1] || ''),
      phone: row[2] ? String(row[2]) : null,
      business_name: row[3] ? String(row[3]) : null,
      address: row[4] ? String(row[4]) : null,
      is_active: Number(row[5]) === 1,
      is_blocked: Number(row[6]) === 1,
      credit_limit: Number(row[7] || 0),
      // credit_balance intentionally omitted — each device derives it locally
      // from SUM(customer_ledger.balance_delta). Pushing a snapshot here would
      // overwrite correctly-computed balances on other devices.
      updated_at: updatedAt,
      force: true,
    }
    db.run(
      `INSERT INTO sync_outbox (event_id, business_id, device_id, seq, event_type, payload_json, created_at, status, retry_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
      [crypto.randomUUID(), businessId, deviceId, nextSeq++, 'CUSTOMER_UPDATED', JSON.stringify(updatedPayload), updatedAt]
    )
  }

  db.run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [
    CUSTOMER_REPLAY_PUSH_MARKER,
    new Date().toISOString(),
  ])
  saveDatabase()
  if (customers.length > 0) {
    safeLog('log', `[AutoStock Desktop] Repair: queued ${customers.length} customer replay event(s)`)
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
  insertAppliedEvent(db, event.event_id, 'pull_apply')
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
    db.run('UPDATE payments SET customer_id = ? WHERE customer_id = ?', [resolvedCustomerId, p.customer_id])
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
  // Do NOT accept credit_balance from remote events — the local ledger is the
  // sole source of truth for credit_balance.  postPullRecompute derives it from
  // SUM(customer_ledger.balance_delta).  Accepting a remote value would overwrite
  // the locally-computed balance with a potentially stale snapshot from another device.
  db.run(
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
      typeof p.credit_limit === 'number' ? p.credit_limit : null,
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
  if (!(customerRow.length > 0 && customerRow[0].values.length > 0) && p.customer_name && String(p.customer_name).trim()) {
    const createdId = applyCustomerCreated({
      customer_id: resolvedCustomerId,
      business_id: p.business_id,
      name: String(p.customer_name).trim(),
      created_at: p.created_at || new Date().toISOString(),
    })
    resolvedCustomerId = createdId || resolvedCustomerId
    customerRow = db.exec(
      'SELECT id, COALESCE(credit_balance, 0), COALESCE(is_blocked, 0) FROM customers WHERE id = ? AND business_id = ? LIMIT 1',
      [resolvedCustomerId, p.business_id]
    )
  }
  if (!(customerRow.length > 0 && customerRow[0].values.length > 0)) {
    throw new Error(`dependency_missing:customer:${String(resolvedCustomerId || p.customer_id || '')}`)
  }
  if (Number(customerRow[0].values[0][2]) === 1) return

  // Always record payment with the full amount. postPullRecompute will
  // recalculate the canonical credit_balance from ledger SUM, so we don't
  // need to clip to the current (possibly stale) balance.
  const previousBalance = Number(customerRow[0].values[0][1]) || 0
  const nextBalance = Math.max(0, previousBalance - amount)

  db.run(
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
        amount,
        -amount,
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
  const paymentMethod = String(p.payment_method ?? p.paymentMethod ?? '').toLowerCase()
  const total = Number(p.totals?.total ?? p.total ?? 0) || 0
  const delta = paymentMethod.includes('credit') ? total : 0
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
        (p.payment_method ?? p.paymentMethod ?? null),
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

    const incomingSaleItemId = item.sale_item_id ? String(item.sale_item_id) : null
    const resolvedProductId = item.product_id ? String(item.product_id) : null
    const resolvedSetId = item.set_id ? String(item.set_id) : null
    const incomingVariantId = item.variant_id ? String(item.variant_id) : null
    const incomingUnitPrice = Number(item.unit_price ?? item.unitPrice ?? 0) || 0

    // Resolve the correct local sale_item_id
    let resolvedSaleItemId: string | null = null
    if (incomingSaleItemId && soldQtyBySaleItem.has(incomingSaleItemId)) {
      resolvedSaleItemId = incomingSaleItemId
    } else {
      // Signature matching: find sale_item by product/set/variant/price
      const bySignature = db.exec(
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
          resolvedProductId || '',
          resolvedSetId || '',
          incomingVariantId || '',
          incomingUnitPrice,
        ]
      )
      if (bySignature.length > 0 && bySignature[0].values.length > 0) {
        for (const candidate of bySignature[0].values) {
          const candidateId = String(candidate[0])
          const sold = Number(soldQtyBySaleItem.get(candidateId) || 0)
          const returned = Number(returnedQtyBySaleItem.get(candidateId) || 0)
          const remaining = Math.max(0, sold - returned)
          if (remaining > 0) {
            resolvedSaleItemId = candidateId
            break
          }
        }
      }
    }

    let qty = requestedQty
    if (resolvedSaleItemId) {
      const sold = Number(soldQtyBySaleItem.get(resolvedSaleItemId) || 0)
      const returned = Number(returnedQtyBySaleItem.get(resolvedSaleItemId) || 0)
      const remaining = Math.max(0, sold - returned)
      qty = Math.min(requestedQty, remaining)
      returnedQtyBySaleItem.set(resolvedSaleItemId, returned + qty)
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
        resolvedSaleItemId ?? null,
        item.product_id ?? null,
        item.set_id ?? null,
        item.variant_id ?? null,
        qty,
        incomingUnitPrice,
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

// ============================================
// Post-Pull Recompute (customer credit balances)
// Mirrors mobile repairCustomerProjectionLocal
// ============================================

function relinkPaymentReferencesToCanonicalCustomers(businessId: string): number {
  const db = getDatabase()
  let updated = 0
  db.run(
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
  )
  const changesResult1 = db.exec('SELECT changes()')
  updated += changesResult1.length > 0 ? Number(changesResult1[0].values[0][0]) || 0 : 0

  db.run(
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
  )
  const changesResult2 = db.exec('SELECT changes()')
  updated += changesResult2.length > 0 ? Number(changesResult2[0].values[0][0]) || 0 : 0
  return updated
}

function backfillMissingPaymentLedgerEntries(businessId: string): number {
  const db = getDatabase()
  const missingResult = db.exec(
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
  )
  if (missingResult.length === 0 || missingResult[0].values.length === 0) return 0

  const crypto = require('crypto')
  let inserted = 0
  for (const row of missingResult[0].values) {
    const paymentId = String(row[0])
    const customerId = String(row[1] || '').trim()
    if (!customerId) continue
    const customerExists = db.exec('SELECT 1 FROM customers WHERE id = ? AND business_id = ?', [customerId, businessId])
    if (!(customerExists.length > 0 && customerExists[0].values.length > 0)) continue
    const amount = Math.max(0, Number(row[2] || 0))
    if (amount <= 0) continue

    const balanceResult = db.exec(
      'SELECT COALESCE(SUM(balance_delta), 0) FROM customer_ledger WHERE business_id = ? AND customer_id = ?',
      [businessId, customerId]
    )
    const runningBalance = balanceResult.length > 0 ? Number(balanceResult[0].values[0][0]) || 0 : 0
    const nextBalance = Math.max(0, runningBalance - amount)

    db.run(
      `INSERT INTO customer_ledger
        (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
       VALUES (?, ?, ?, 'payment', ?, ?, ?, 'payment', ?, ?, ?, ?)`,
      [
        crypto.randomUUID(),
        businessId,
        customerId,
        amount,
        -amount,
        nextBalance,
        paymentId,
        String(row[3] || 'Payment received'),
        row[4] || null,
        row[5] || new Date().toISOString(),
      ]
    )
    inserted += 1
  }
  return inserted
}

function recalculateCustomerBalancesFromLedger(businessId: string): void {
  const db = getDatabase()
  // Recalculate from ledger for customers that have ledger entries
  db.run(
    `UPDATE customers
     SET credit_balance = (
       SELECT COALESCE(SUM(cl.balance_delta), 0)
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
  )
  // Zero out customers that have credit_balance > 0 but NO ledger entries at all.
  // This catches ghost balances set by stale CUSTOMER_UPDATED events from other devices.
  db.run(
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
  )
}

function repairCustomerProjectionLocal(businessId: string): { relinked: number; backfilled: number } {
  const relinked = relinkPaymentReferencesToCanonicalCustomers(businessId)
  const backfilled = backfillMissingPaymentLedgerEntries(businessId)
  recalculateCustomerBalancesFromLedger(businessId)
  return { relinked, backfilled }
}

/**
 * One-time async repair: fetch ALL events from server, find PAYMENT_RECORDED events
 * that were "applied" (in applied_events) but silently dropped by the old appliedAmount<=0
 * guard (no row in payments table). Remove from applied_events and re-apply so the
 * payment + ledger rows are created. Must run BEFORE repairCustomerProjectionLocal so
 * the subsequent balance recalc picks up the newly-created ledger entries.
 */
async function ensureOneTimePaymentReapplyRepair(): Promise<void> {
  const db = getDatabase()
  const markerResult = db.exec('SELECT event_id FROM applied_events WHERE event_id = ?', [PAYMENT_REAPPLY_REPAIR_MARKER])
  if (markerResult.length > 0 && markerResult[0].values.length > 0) return

  let cursor = ''
  let reappliedCount = 0

  for (let page = 0; page < MAX_REMOTE_PAGES; page++) {
    let response: Response
    try {
      response = await fetchWithAuthRefresh(
        `/sync/changes?cursor=${encodeURIComponent(cursor)}&limit=${REMOTE_PAGE_SIZE}`,
        { method: 'GET', headers: { 'Content-Type': 'application/json' } }
      )
    } catch {
      break // Offline — skip repair, will retry next sync
    }
    if (!response.ok) break
    let data: any
    try {
      data = await response.json() as any
    } catch {
      break
    }
    const changes = Array.isArray(data?.changes) ? data.changes : []
    if (changes.length === 0) break

    for (const event of changes) {
      if (String(event?.event_type) !== 'PAYMENT_RECORDED') continue
      try {
        const payload = typeof event.payload_json === 'string'
          ? JSON.parse(event.payload_json)
          : event.payload_json
        if (!payload?.payment_id) continue
        const paymentExists = db.exec('SELECT 1 FROM payments WHERE id = ? LIMIT 1', [payload.payment_id])
        if (!(paymentExists.length > 0 && paymentExists[0].values.length > 0)) {
          // Event was marked as applied but payment was silently dropped — clear and re-apply
          db.run('DELETE FROM applied_events WHERE event_id = ?', [event.event_id])
          applyRemoteEvent(event)
          reappliedCount++
        }
      } catch {}
    }

    const nextCursor = String(data?.nextCursor || cursor || '')
    if (!nextCursor || nextCursor === cursor) break
    cursor = nextCursor
    if (changes.length < REMOTE_PAGE_SIZE) break
  }

  db.run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [
    PAYMENT_REAPPLY_REPAIR_MARKER,
    new Date().toISOString(),
  ])
  saveDatabase()
  if (reappliedCount > 0) {
    safeLog('log', `[AutoStock Desktop] Repair: re-applied ${reappliedCount} previously-dropped PAYMENT_RECORDED event(s)`)
  }
}

async function ensureOneTimeInventoryRebuildRepair(businessId: string): Promise<void> {
  const db = getDatabase()
  const markerResult = db.exec('SELECT event_id FROM applied_events WHERE event_id = ?', [INVENTORY_REBUILD_REPAIR_MARKER])
  if (markerResult.length > 0 && markerResult[0].values.length > 0) return

  try {
    const result = await rebuildInventoryProjectionFromServerForRepair(businessId)
    safeLog('log', `[AutoStock Desktop] One-time inventory rebuild: adjusted ${result.productsAdjusted} products, ${result.variantsAdjusted} variants`)
  } catch (err: any) {
    safeLog('warn', `[AutoStock Desktop] One-time inventory rebuild failed (will retry next sync): ${err?.message || err}`)
    return // Do not set marker — retry next sync
  }

  db.run('INSERT OR IGNORE INTO applied_events (event_id, applied_at) VALUES (?, ?)', [
    INVENTORY_REBUILD_REPAIR_MARKER,
    new Date().toISOString(),
  ])
  saveDatabase()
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
  // Do NOT accept quantity from remote events — variant quantity is derived
  // locally from INVENTORY_MOVEMENT_CREATED deltas.  Accepting a remote snapshot
  // would overwrite the locally-computed stock with a potentially stale value.
  db.run(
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
  // Reset remaining batch quantities to keep FIFO baseline aligned after full resets.
  db.run('UPDATE inventory_batches SET qty_remaining = 0 WHERE business_id = ?', [p.business_id])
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
  // Reset remaining batch quantities to keep FIFO baseline aligned after full resets.
  db.run('UPDATE inventory_batches SET qty_remaining = 0 WHERE business_id = ?', [p.business_id])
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
  const threshold = Number(p.low_stock_threshold)
  if (p.low_stock_threshold !== undefined && Number.isFinite(threshold) && threshold >= 1) {
    db.run(
      'UPDATE businesses SET low_stock_threshold = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE id = ?',
      [Math.round(threshold), p.updated_at || null, p.business_id]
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

function sizePricesJson(raw: any): string | null {
  if (!raw || typeof raw !== 'object') return null
  const clean: Record<string, number> = {}
  for (const [label, price] of Object.entries(raw)) {
    const n = Number(price)
    if (label && Number.isFinite(n) && n > 0) clean[label] = n
  }
  return Object.keys(clean).length ? JSON.stringify(clean) : null
}

function applySetCreated(p: any): void {
  const db = getDatabase()
  const exists = db.exec('SELECT 1 FROM sets WHERE id = ?', [p.set_id])
  if (exists.length > 0 && exists[0].values.length > 0) return

  db.run(
    'INSERT INTO sets (id, business_id, engine_type_id, name, price, size_prices, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [p.set_id, p.business_id, p.engine_type_id, p.name, p.price, sizePricesJson(p.size_prices), p.created_at]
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
  // Older apps don't send size prices; only replace them when the event carries them.
  if (p.size_prices !== undefined) {
    db.run('UPDATE sets SET size_prices = ? WHERE id = ?', [sizePricesJson(p.size_prices), p.set_id])
  }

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
  syncTimer = setInterval(async () => {
    if (accessToken) {
      const previousOnline = lastKnownOnline
      const online = await checkOnline().catch(() => false)
      lastKnownOnline = online
      if (online && !previousOnline) {
        scheduleImmediateSync('network_regained')
      }
      const hasWork = getReadyOutboxCount() > 0 || isPullDue()
      if (hasWork) {
        syncNow({ reason: 'interval' }).catch(() => {})
      }
    }
  }, SYNC_INTERVAL_MS)
}

export function stopAutoSync(): void {
  if (syncTimer) {
    clearInterval(syncTimer)
    syncTimer = null
  }
}

export function setLowBandwidthMode(enabled: boolean): void {
  const db = getDatabase()
  db.run('UPDATE sync_state SET low_bandwidth_mode = ? WHERE id = 1', [enabled ? 1 : 0])
  saveDatabase()
  notifyRenderer('sync:status-changed', getSyncStatus())
}

export function retryOutboxEvent(eventId: string): void {
  if (!eventId) return
  const db = getDatabase()
  db.run(
    `UPDATE sync_outbox
     SET status = 'pending',
         next_retry_at = NULL,
         last_error = NULL,
         last_error_code = NULL,
         last_error_message = NULL
     WHERE event_id = ?`,
    [eventId]
  )
  saveDatabase()
  scheduleImmediateSync('manual_retry')
}

export function resolveConflictCase(caseId: string, resolutionChoice: 'keep_local' | 'keep_server' | 'merge'): { success: boolean; error?: string } {
  if (!caseId) {
    return { success: false, error: 'Conflict case is required.' }
  }
  const db = getDatabase()
  const rows = db.exec(
    `SELECT event_id, local_payload_json, server_payload_json
     FROM conflict_cases
     WHERE id = ? AND resolved_at IS NULL`,
    [caseId]
  )
  if (rows.length === 0 || rows[0].values.length === 0) {
    return { success: false, error: 'Conflict case not found.' }
  }

  const eventId = String(rows[0].values[0][0])
  const localPayloadRaw = String(rows[0].values[0][1] || '{}')
  const serverPayloadRaw = String(rows[0].values[0][2] || '{}')
  const resolvedAt = nowIso()

  if (resolutionChoice === 'keep_server') {
    db.run(
      `UPDATE sync_outbox
       SET status = 'sent',
           server_ack_at = ?,
           next_retry_at = NULL,
           last_error = NULL,
           last_error_code = NULL,
           last_error_message = NULL
       WHERE event_id = ?`,
      [resolvedAt, eventId]
    )
    db.run(
      `UPDATE conflict_cases
       SET resolved_at = ?, resolution_choice = ?
       WHERE id = ?`,
      [resolvedAt, resolutionChoice, caseId]
    )

    try {
      const snapshot = JSON.parse(serverPayloadRaw)
      const payload = snapshot?.payload
      const eventType = snapshot?.eventType
      if (eventType && payload) {
        applyRemoteEvent({
          event_id: snapshot.eventId || `manual_conflict_${caseId}`,
          event_type: eventType,
          payload_json: JSON.stringify(payload),
          business_id: payload.business_id || '',
          created_at: snapshot.updatedAt || resolvedAt,
        }).catch(() => {})
      }
    } catch {}

    db.run('DELETE FROM sync_outbox WHERE status = \'sent\'')
    saveDatabase()
    return { success: true }
  }

  let localPayload: any = {}
  try {
    localPayload = JSON.parse(localPayloadRaw)
  } catch {
    localPayload = { raw: localPayloadRaw }
  }

  const existing = db.exec(
    `SELECT business_id, device_id, seq, event_type, created_at, correlation_id
     FROM sync_outbox
     WHERE event_id = ?`,
    [eventId]
  )
  if (existing.length === 0 || existing[0].values.length === 0) {
    return { success: false, error: 'Outbox event for conflict not found.' }
  }
  const row = existing[0].values[0]
  const businessId = String(row[0] || '')
  const deviceId = String(row[1] || getDeviceId())
  const eventType = String(row[3] || '')
  const originalCorrelationId = row[5] ? String(row[5]) : null
  const nextSeq = getNextSeq()
  const newEventId = require('crypto').randomUUID()
  const payload = {
    ...localPayload,
    force: true,
    conflict_ref_event_id: eventId,
  }
  const correlationId = originalCorrelationId || eventId
  db.run(
    `INSERT INTO sync_outbox
      (event_id, business_id, device_id, seq, event_type, payload_json, created_at, status, retry_count, correlation_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)`,
    [newEventId, businessId, deviceId, nextSeq, eventType, JSON.stringify(payload), nowIso(), correlationId]
  )
  db.run(
    `UPDATE sync_outbox
     SET status = 'sent',
         server_ack_at = ?,
         next_retry_at = NULL,
         last_error = NULL,
         last_error_code = NULL,
         last_error_message = NULL
     WHERE event_id = ?`,
    [resolvedAt, eventId]
  )
  db.run(
    `UPDATE conflict_cases
     SET resolved_at = ?, resolution_choice = ?
     WHERE id = ?`,
    [resolvedAt, resolutionChoice, caseId]
  )
  db.run('DELETE FROM sync_outbox WHERE status = \'sent\'')
  saveDatabase()
  scheduleImmediateSync('conflict_resolution')
  return { success: true }
}

// ============================================
// Inventory Rebuild from Server Events
// Replays ALL inventory-affecting events from server to compute
// authoritative per-variant quantities and overwrites local state.
// ============================================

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
])

async function rebuildInventoryProjectionFromServerForRepair(
  businessId: string
): Promise<{ productsAdjusted: number; variantsAdjusted: number }> {
  const db = getDatabase()
  const toInt = (value: any): number => {
    const num = Number(value)
    return Number.isFinite(num) ? Math.trunc(num) : 0
  }

  type VariantState = {
    variantId: string
    productId: string
    label: string
    qty: number
    isActive: boolean
  }

  const variantById = new Map<string, VariantState>()
  const variantIdsByProduct = new Map<string, Set<string>>()
  const productFallbackQty = new Map<string, number>()
  const setComponentsBySetId = new Map<string, Array<{ productId: string; qtyRequired: number }>>()

  const registerVariant = (state: VariantState): VariantState => {
    variantById.set(state.variantId, state)
    if (!variantIdsByProduct.has(state.productId)) {
      variantIdsByProduct.set(state.productId, new Set<string>())
    }
    variantIdsByProduct.get(state.productId)!.add(state.variantId)
    return state
  }

  const findVariantByLabel = (productId: string, label: string): VariantState | undefined => {
    const ids = variantIdsByProduct.get(productId)
    if (!ids || ids.size === 0) return undefined
    const target = String(label || '').trim().toLowerCase()
    for (const variantId of ids) {
      const state = variantById.get(variantId)
      if (!state) continue
      if (String(state.label || '').trim().toLowerCase() === target) return state
    }
    return undefined
  }

  const applyQtyDelta = (
    productId: string,
    qtyDelta: number,
    incomingVariantId: string,
    incomingVariantLabel: string
  ) => {
    let target = incomingVariantId ? variantById.get(incomingVariantId) : undefined
    if (!target && incomingVariantLabel) {
      target = findVariantByLabel(productId, incomingVariantLabel)
    }
    if (!target) {
      target = findVariantByLabel(productId, 'STD')
    }
    if (!target) {
      const syntheticId = incomingVariantId || `__repair__${productId}__${incomingVariantLabel || 'STD'}`
      target = registerVariant({
        variantId: syntheticId,
        productId,
        label: incomingVariantLabel || 'STD',
        qty: 0,
        isActive: true,
      })
    }
    target.qty += qtyDelta
    registerVariant(target)
  }

  // Pull ALL events from server using a shadow device_id so include_self
  // filtering does not hide this device's own events.
  const remoteEvents: any[] = []
  const shadowDeviceId = `repair-shadow-${getDeviceId()}`
  let cursor = ''
  const token = accessToken as string
  if (!token) {
    safeLog('warn', '[AutoStock Desktop] rebuildInventory: no access token, skipping')
    return { productsAdjusted: 0, variantsAdjusted: 0 }
  }

  for (let page = 0; page < MAX_REMOTE_PAGES * 20; page += 1) {
    const syncPayload = buildSyncRequestPayload({
      businessId,
      deviceId: shadowDeviceId,
      cursor,
      events: [],
    })
    const response = await fetchWithBaseFallback('/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify(syncPayload),
    }, SYNC_REQUEST_TIMEOUT_MS)

    if (!response.ok) break
    const syncResponse: any = await response.json()
    const changes = Array.isArray(syncResponse.events) ? syncResponse.events : []
    if (changes.length === 0) break

    for (const event of changes) {
      if (INVENTORY_REPAIR_EVENT_TYPES.has(String(event?.event_type || ''))) {
        remoteEvents.push(event)
      }
    }

    const nextCursor = String(syncResponse.cursor || cursor || '')
    if (!nextCursor || nextCursor === cursor) break
    cursor = nextCursor
    if (changes.length < REMOTE_PAGE_SIZE) break
  }

  // Replay events in server order to build authoritative variant state
  for (const event of remoteEvents) {
    let payload: any = null
    try {
      payload = typeof event?.payload_json === 'string' ? JSON.parse(event.payload_json) : event?.payload_json
    } catch {
      payload = null
    }
    if (!payload || payload.business_id !== businessId) continue

    const eventType = String(event?.event_type || '')
    if (eventType === 'PRODUCT_CREATED') {
      const productId = String(payload.product_id || '')
      if (!productId) continue
      productFallbackQty.set(productId, toInt(payload.quantity))
      continue
    }

    if (eventType === 'PRODUCT_VARIANT_CREATED') {
      const variantId = String(payload.variant_id || '')
      const productId = String(payload.product_id || '')
      if (!variantId || !productId) continue
      registerVariant({
        variantId,
        productId,
        label: String(payload.label || 'STD'),
        qty: toInt(payload.quantity),
        isActive: payload.is_active === undefined ? true : !!payload.is_active,
      })
      continue
    }

    if (eventType === 'PRODUCT_VARIANT_UPDATED') {
      const productId = String(payload.product_id || '')
      const variantId = payload.variant_id ? String(payload.variant_id) : ''
      const label = payload.label ? String(payload.label) : ''

      let target = variantId ? variantById.get(variantId) : undefined
      if (!target && productId && label) {
        target = findVariantByLabel(productId, label)
      }
      if (!target && variantId && productId) {
        target = registerVariant({
          variantId,
          productId,
          label: label || 'STD',
          qty: 0,
          isActive: true,
        })
      }
      if (!target) continue

      if (label) target.label = label
      if (payload.is_active !== undefined) target.isActive = !!payload.is_active
      if (Object.prototype.hasOwnProperty.call(payload, 'quantity') && payload.quantity !== null) {
        target.qty = toInt(payload.quantity)
      }
      registerVariant(target)
      continue
    }

    if (eventType === 'SET_CREATED' || eventType === 'SET_UPDATED') {
      const setId = String(payload.set_id || '')
      if (!setId) continue
      const components: Array<{ productId: string; qtyRequired: number }> = []
      for (const raw of (Array.isArray(payload.items) ? payload.items : [])) {
        const componentProductId = String(raw?.product_id || '')
        if (!componentProductId) continue
        const qtyRequired = Math.max(1, toInt(raw?.qty_required))
        components.push({ productId: componentProductId, qtyRequired })
      }
      setComponentsBySetId.set(setId, components)
      continue
    }

    if (eventType === 'INVENTORY_RESET_ALL' || eventType === 'INVENTORY_RESET_APPLIED') {
      for (const state of variantById.values()) {
        state.qty = 0
      }
      for (const productId of productFallbackQty.keys()) {
        productFallbackQty.set(productId, 0)
      }
      continue
    }

    if (eventType === 'INVENTORY_MOVEMENT_CREATED') {
      const productId = String(payload.product_id || '')
      if (!productId) continue
      const qtyDelta = toInt(payload.qty_delta)
      const incomingVariantId = payload.variant_id ? String(payload.variant_id) : ''
      const incomingVariantLabel = payload.variant_label ? String(payload.variant_label) : ''
      applyQtyDelta(productId, qtyDelta, incomingVariantId, incomingVariantLabel)
      continue
    }

    if (eventType === 'SALE_RETURNED' || eventType === 'SALE_VOIDED') {
      const items = Array.isArray(payload.items) ? payload.items : []
      for (const item of items) {
        const qty = toInt(item?.qty)
        if (qty <= 0) continue

        const incomingVariantId = item?.variant_id ? String(item.variant_id) : ''
        const incomingVariantLabel = item?.variant_label ? String(item.variant_label) : ''
        const productId = item?.product_id ? String(item.product_id) : ''
        if (productId) {
          applyQtyDelta(productId, qty, incomingVariantId, incomingVariantLabel)
          continue
        }

        const setId = item?.set_id ? String(item.set_id) : ''
        if (!setId) continue
        const components = setComponentsBySetId.get(setId) || []
        for (const component of components) {
          applyQtyDelta(
            component.productId,
            qty * Math.max(1, toInt(component.qtyRequired)),
            '',
            incomingVariantLabel
          )
        }
      }
    }
  }

  // Compute authoritative per-product quantities
  const productTargetQty = new Map<string, number>()
  for (const [productId, qty] of productFallbackQty.entries()) {
    productTargetQty.set(productId, toInt(qty))
  }
  for (const [productId, variantIds] of variantIdsByProduct.entries()) {
    let hasActiveVariant = false
    let sum = 0
    for (const variantId of variantIds) {
      const state = variantById.get(variantId)
      if (!state || !state.isActive) continue
      hasActiveVariant = true
      sum += toInt(state.qty)
    }
    if (hasActiveVariant || !productTargetQty.has(productId)) {
      productTargetQty.set(productId, sum)
    }
  }

  // Overwrite local variant & product quantities with computed values
  const localProductsResult = db.exec(
    'SELECT id, COALESCE(quantity, 0) FROM products WHERE business_id = ?',
    [businessId]
  )
  const localProducts = localProductsResult.length > 0
    ? localProductsResult[0].values.map((row: any) => ({ id: String(row[0]), quantity: Number(row[1]) || 0 }))
    : []

  let productsAdjusted = 0
  let variantsAdjusted = 0

  for (const product of localProducts) {
    const productId = String(product.id)
    const targetProductQty = productTargetQty.has(productId)
      ? toInt(productTargetQty.get(productId))
      : toInt(product.quantity)

    const localVariantsResult = db.exec(
      `SELECT variant_id, label, COALESCE(quantity, 0), COALESCE(is_active, 1)
       FROM product_variants
       WHERE business_id = ? AND product_id = ? AND COALESCE(is_active, 1) = 1
       ORDER BY CASE WHEN label = 'STD' THEN 0 ELSE 1 END, variant_id`,
      [businessId, productId]
    )
    const localVariants = localVariantsResult.length > 0
      ? localVariantsResult[0].values.map((row: any) => ({
          variant_id: String(row[0]),
          label: String(row[1]),
          quantity: Number(row[2]) || 0,
          is_active: Number(row[3]),
        }))
      : []

    if (localVariants.length > 0) {
      const variantIds = variantIdsByProduct.get(productId) || new Set<string>()
      const serverById = new Map<string, VariantState>()
      const serverByLabel = new Map<string, VariantState[]>()
      for (const variantId of variantIds) {
        const state = variantById.get(variantId)
        if (!state || !state.isActive) continue
        serverById.set(variantId, state)
        const labelKey = String(state.label || '').trim().toLowerCase()
        if (!serverByLabel.has(labelKey)) {
          serverByLabel.set(labelKey, [])
        }
        serverByLabel.get(labelKey)!.push(state)
      }

      const consumedServerIds = new Set<string>()
      const localNext = new Map<string, number>()
      let assigned = 0

      for (const localVariant of localVariants) {
        let matched = serverById.get(localVariant.variant_id)
        if (!matched) {
          const labelKey = String(localVariant.label || '').trim().toLowerCase()
          const bucket = serverByLabel.get(labelKey) || []
          matched = bucket.find((state) => !consumedServerIds.has(state.variantId))
        }
        const nextQty = matched ? toInt(matched.qty) : 0
        localNext.set(localVariant.variant_id, nextQty)
        if (matched) consumedServerIds.add(matched.variantId)
        assigned += nextQty
      }

      const delta = targetProductQty - assigned
      if (delta !== 0) {
        const preferred = localVariants.find((v: any) => String(v.label || '').toUpperCase() === 'STD') || localVariants[0]
        localNext.set(preferred.variant_id, toInt((localNext.get(preferred.variant_id) || 0) + delta))
      }

      for (const localVariant of localVariants) {
        const currentQty = toInt(localVariant.quantity)
        const nextQty = toInt(localNext.get(localVariant.variant_id))
        if (currentQty !== nextQty) {
          db.run(
            'UPDATE product_variants SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
            [nextQty, localVariant.variant_id]
          )
          variantsAdjusted += 1
        }
      }
    }

    if (toInt(product.quantity) !== targetProductQty) {
      db.run('UPDATE products SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [targetProductQty, productId])
      productsAdjusted += 1
    }
  }

  safeLog('log', `[AutoStock Desktop] rebuildInventory: adjusted ${productsAdjusted} products, ${variantsAdjusted} variants`)
  return { productsAdjusted, variantsAdjusted }
}

export async function repairSync(): Promise<{
  success: boolean
  report?: { eventsRetried: number; eventsStillFailing: number; conflictsFound: number; invalidEvents: number; resetFromSending: number }
  error?: string
}> {
  try {
    const db = getDatabase()
    let invalidEvents = 0
    const invalid = db.exec(
      `SELECT event_id
       FROM sync_outbox
       WHERE event_id IS NULL OR TRIM(event_id) = ''
          OR event_type IS NULL OR TRIM(event_type) = ''`
    )
    if (invalid.length > 0 && invalid[0].values.length > 0) {
      invalidEvents = invalid[0].values.length
      for (const row of invalid[0].values) {
        db.run('DELETE FROM sync_outbox WHERE event_id = ?', [row[0]])
      }
    }

    const resetFromSending = resetStuckSendingEvents()
    db.run(
      `UPDATE sync_outbox
       SET status = 'pending',
           next_retry_at = NULL
       WHERE status = 'failed'`
    )
    // Safe full re-pull: reset cursor only. Keep applied_events dedupe history
    // so already-applied remote events are not re-applied.
    db.run("UPDATE sync_state SET cursor = '', last_cursor = '' WHERE id = 1")
    const readyBefore = getReadyOutboxCount()
    const pullResult = await syncNow({ reason: 'repair_sync', forcePull: true })
    if (!pullResult.success) {
      return { success: false, error: pullResult.error || 'Repair sync failed.' }
    }
    const stillFailingRows = db.exec("SELECT COUNT(*) FROM sync_outbox WHERE status = 'failed'")
    const eventsStillFailing = stillFailingRows.length > 0 ? Number(stillFailingRows[0].values[0][0] || 0) : 0
    const conflictRows = db.exec('SELECT COUNT(*) FROM conflict_cases WHERE resolved_at IS NULL')
    const conflictsFound = conflictRows.length > 0 ? Number(conflictRows[0].values[0][0] || 0) : 0

    const repairBusinessId = String(
      db.exec('SELECT business_id FROM cached_auth WHERE id = 1')[0]?.values?.[0]?.[0] || ''
    )
    if (repairBusinessId) {
      try {
        await rebuildInventoryProjectionFromServerForRepair(repairBusinessId)
      } catch (rebuildErr: any) {
        safeLog('warn', `[AutoStock Desktop] rebuildInventory failed during repair: ${rebuildErr?.message || rebuildErr}`)
      }
    }
    recalculateProductQuantitiesFromVariants(repairBusinessId)
    repairCustomerProjectionLocal(repairBusinessId)
    saveDatabase()

    return {
      success: true,
      report: {
        eventsRetried: readyBefore,
        eventsStillFailing,
        conflictsFound,
        invalidEvents,
        resetFromSending,
      },
    }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Repair sync failed.' }
  }
}

function ensureOneTimeVariantResyncRepair(): void {
  const db = getDatabase()
  const marker = db.exec('SELECT event_id FROM applied_events WHERE event_id = ?', [VARIANT_RESYNC_REPAIR_MARKER])
  if (marker.length > 0 && marker[0].values.length > 0) return
  db.run("UPDATE sync_state SET cursor = '', last_cursor = '' WHERE id = 1")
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
  const os = require('os')
  const defaultDeviceName = `${os.hostname() || 'Desktop'}-${os.platform()}`

  const response = await fetchWithBaseFallback('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email_or_phone: emailOrPhone,
      password,
      device_id: deviceId,
      device_name: defaultDeviceName,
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
      encryptToken(data.refresh_token),
      encryptToken(data.access_token),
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
  const os = require('os')
  const defaultDeviceName = `${os.hostname() || 'Desktop'}-${os.platform()}`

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
      device_name: defaultDeviceName,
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
      encryptToken(data.refresh_token),
      encryptToken(data.access_token),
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
      encryptToken(data.refresh_token),
      encryptToken(data.access_token),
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

export async function adminResetEmployeePasswordOnline(userId: string, newPassword: string): Promise<any> {
  const response = await fetchWithAuthRefresh('/auth/admin-reset-employee-password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ user_id: userId, new_password: newPassword }),
  })

  if (!response.ok) {
    const err: any = await response.json().catch(() => ({ message: 'Failed to reset password' }))
    throw new Error(err.message || 'Failed to reset password')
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
    refreshToken = decryptToken(tokenResult[0].values[0][0] as string | null)
    accessToken = decryptToken(tokenResult[0].values[0][1] as string | null)
  }

  // Keep desktop behavior aligned with mobile: if cached tokens exist after offline login,
  // start background auto-sync so attempted/success timestamps continue updating.
  if (accessToken) {
    startAutoSync()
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
    refresh_token: decryptToken(result[0].values[0][2] as string | null),
    access_token: decryptToken(result[0].values[0][3] as string | null),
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
