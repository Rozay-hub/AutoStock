import { getOne, query, run } from '@/lib/db'
import type { ReportFilters, ReportType } from '@/pages/reports/reportCatalog'

export interface ReportPayload {
  meta?: {
    reportType?: string
    generatedAt?: string
    filters?: Record<string, any>
    currency?: string
  }
  kpis?: Record<string, any>
  series?: Record<string, any>
  tables?: Record<string, any[]>
}

export interface CachedSnapshot {
  id: string
  reportType: string
  filterHash: string
  generatedAt: string
  payload: ReportPayload
  createdAt: string
}

export async function ensureReportCacheTables(): Promise<void> {
  await run(
    `CREATE TABLE IF NOT EXISTS report_snapshots (
      id TEXT PRIMARY KEY,
      report_type TEXT NOT NULL,
      filter_hash TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
  )
  await run(
    `CREATE INDEX IF NOT EXISTS idx_report_snapshots_lookup
     ON report_snapshots(report_type, filter_hash, generated_at DESC)`,
  )
  await run(
    `CREATE INDEX IF NOT EXISTS idx_report_snapshots_type_created
     ON report_snapshots(report_type, created_at DESC)`,
  )
  await run(
    `CREATE TABLE IF NOT EXISTS report_filter_state (
      report_type TEXT PRIMARY KEY,
      filters_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
  )
}

export async function getFilterHash(filters: Record<string, any>): Promise<string> {
  const normalized = stableStringify(filters)
  return fnv1aHash(normalized)
}

export async function saveSnapshot(
  reportType: ReportType,
  filterHash: string,
  payload: ReportPayload,
): Promise<void> {
  const now = new Date().toISOString()
  const generatedAt = payload.meta?.generatedAt || now
  const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${reportType}-${Date.now()}`

  await run(
    `INSERT INTO report_snapshots (id, report_type, filter_hash, generated_at, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, reportType, filterHash, generatedAt, JSON.stringify(payload), now],
  )

  await run(
    `DELETE FROM report_snapshots
     WHERE id IN (
       SELECT id
       FROM report_snapshots
       WHERE report_type = ?
       ORDER BY datetime(created_at) DESC
       LIMIT -1 OFFSET 20
     )`,
    [reportType],
  )
}

export async function getLatestSnapshot(
  reportType: ReportType,
  filterHash?: string,
): Promise<CachedSnapshot | null> {
  const row = filterHash
    ? await getOne<any>(
        `SELECT id, report_type, filter_hash, generated_at, payload_json, created_at
         FROM report_snapshots
         WHERE report_type = ? AND filter_hash = ?
         ORDER BY datetime(created_at) DESC
         LIMIT 1`,
        [reportType, filterHash],
      )
    : await getOne<any>(
        `SELECT id, report_type, filter_hash, generated_at, payload_json, created_at
         FROM report_snapshots
         WHERE report_type = ?
         ORDER BY datetime(created_at) DESC
         LIMIT 1`,
        [reportType],
      )

  if (!row) return null
  return parseSnapshotRow(row)
}

export async function getLatestSnapshotsByType(): Promise<Record<string, CachedSnapshot>> {
  const rows = await query<any>(
    `SELECT rs.id, rs.report_type, rs.filter_hash, rs.generated_at, rs.payload_json, rs.created_at
     FROM report_snapshots rs
     JOIN (
       SELECT report_type, MAX(datetime(created_at)) as max_created_at
       FROM report_snapshots
       GROUP BY report_type
     ) latest
       ON latest.report_type = rs.report_type
      AND datetime(rs.created_at) = latest.max_created_at`,
  )

  const result: Record<string, CachedSnapshot> = {}
  for (const row of rows) {
    const parsed = parseSnapshotRow(row)
    if (parsed) {
      result[parsed.reportType] = parsed
    }
  }
  return result
}

export async function saveFilterState(reportType: ReportType, filters: ReportFilters): Promise<void> {
  const now = new Date().toISOString()
  await run(
    `INSERT INTO report_filter_state (report_type, filters_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(report_type) DO UPDATE SET
       filters_json = excluded.filters_json,
       updated_at = excluded.updated_at`,
    [reportType, JSON.stringify(filters), now],
  )
}

export async function getFilterState(reportType: ReportType): Promise<ReportFilters | null> {
  const row = await getOne<{ filters_json: string }>(
    'SELECT filters_json FROM report_filter_state WHERE report_type = ? LIMIT 1',
    [reportType],
  )
  if (!row) return null
  try {
    return JSON.parse(row.filters_json) as ReportFilters
  } catch {
    return null
  }
}

function parseSnapshotRow(row: any): CachedSnapshot | null {
  if (!row) return null
  try {
    return {
      id: String(row.id),
      reportType: String(row.report_type),
      filterHash: String(row.filter_hash),
      generatedAt: String(row.generated_at),
      payload: JSON.parse(String(row.payload_json || '{}')) as ReportPayload,
      createdAt: String(row.created_at),
    }
  } catch {
    return null
  }
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    const keys = Object.keys(obj).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function fnv1aHash(text: string): string {
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

