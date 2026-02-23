import * as Crypto from 'expo-crypto';
import { getOne, query, run, generateUUID } from './db';

export interface ReportPayload {
  meta?: {
    reportType?: string;
    generatedAt?: string;
    filters?: Record<string, any>;
    currency?: string;
  };
  kpis?: Record<string, any>;
  series?: Record<string, any>;
  tables?: Record<string, any[]>;
}

export interface CachedSnapshot {
  id: string;
  reportType: string;
  filterHash: string;
  generatedAt: string;
  payload: ReportPayload;
  createdAt: string;
}

export async function getFilterHash(filters: Record<string, any>): Promise<string> {
  const normalized = stableStringify(filters);
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA1, normalized);
}

export function saveSnapshot(reportType: string, filterHash: string, payload: ReportPayload): void {
  const now = new Date().toISOString();
  const generatedAt = payload.meta?.generatedAt || now;
  run(
    `INSERT INTO report_snapshots (id, report_type, filter_hash, generated_at, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [generateUUID(), reportType, filterHash, generatedAt, JSON.stringify(payload), now]
  );

  run(
    `DELETE FROM report_snapshots
     WHERE id IN (
       SELECT id FROM report_snapshots
       WHERE report_type = ?
       ORDER BY datetime(created_at) DESC
       LIMIT -1 OFFSET 20
     )`,
    [reportType]
  );
}

export function getLatestSnapshot(reportType: string, filterHash?: string): CachedSnapshot | null {
  const row = filterHash
    ? getOne<any>(
        `SELECT id, report_type, filter_hash, generated_at, payload_json, created_at
         FROM report_snapshots
         WHERE report_type = ? AND filter_hash = ?
         ORDER BY datetime(created_at) DESC
         LIMIT 1`,
        [reportType, filterHash]
      )
    : getOne<any>(
        `SELECT id, report_type, filter_hash, generated_at, payload_json, created_at
         FROM report_snapshots
         WHERE report_type = ?
         ORDER BY datetime(created_at) DESC
         LIMIT 1`,
        [reportType]
      );

  return parseSnapshotRow(row);
}

export function getLatestSnapshotsByType(): Record<string, CachedSnapshot> {
  const rows = query<any>(
    `SELECT rs.id, rs.report_type, rs.filter_hash, rs.generated_at, rs.payload_json, rs.created_at
     FROM report_snapshots rs
     JOIN (
       SELECT report_type, MAX(datetime(created_at)) as max_created_at
       FROM report_snapshots
       GROUP BY report_type
     ) latest
       ON latest.report_type = rs.report_type
      AND datetime(rs.created_at) = latest.max_created_at`
  );

  const result: Record<string, CachedSnapshot> = {};
  for (const row of rows) {
    const parsed = parseSnapshotRow(row);
    if (parsed) {
      result[parsed.reportType] = parsed;
    }
  }
  return result;
}

export function saveFilterState(reportType: string, filters: Record<string, any>): void {
  const now = new Date().toISOString();
  run(
    `INSERT INTO report_filter_state (report_type, filters_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(report_type) DO UPDATE SET
       filters_json = excluded.filters_json,
       updated_at = excluded.updated_at`,
    [reportType, JSON.stringify(filters), now]
  );
}

export function getFilterState<T = any>(reportType: string): T | null {
  const row = getOne<{ filters_json: string }>(
    'SELECT filters_json FROM report_filter_state WHERE report_type = ? LIMIT 1',
    [reportType]
  );
  if (!row) return null;
  try {
    return JSON.parse(row.filters_json) as T;
  } catch {
    return null;
  }
}

function parseSnapshotRow(row: any): CachedSnapshot | null {
  if (!row) return null;
  try {
    return {
      id: String(row.id),
      reportType: String(row.report_type),
      filterHash: String(row.filter_hash),
      generatedAt: String(row.generated_at),
      payload: JSON.parse(String(row.payload_json || '{}')) as ReportPayload,
      createdAt: String(row.created_at),
    };
  } catch {
    return null;
  }
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

