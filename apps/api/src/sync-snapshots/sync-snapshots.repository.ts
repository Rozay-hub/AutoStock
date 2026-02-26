import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { SnapshotDomainName, SnapshotTombstoneRow } from '@autostock/schema';

@Injectable()
export class SyncSnapshotsRepository {
  private indexesEnsured = false;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    return this.dataSource.query(sql, params);
  }

  async ensureSnapshotIndexes(): Promise<void> {
    if (this.indexesEnsured) return;

    const statements = [
      `CREATE INDEX IF NOT EXISTS idx_event_log_business_seq
       ON event_log (business_id, server_seq)`,
      `CREATE INDEX IF NOT EXISTS idx_event_log_business_type_created_at
       ON event_log (business_id, event_type, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_event_log_business_sale_id
       ON event_log (business_id, (payload_json->>'sale_id'))
       WHERE event_type IN ('SALE_CREATED', 'SALE_RETURNED', 'SALE_VOIDED')`,
      `CREATE INDEX IF NOT EXISTS idx_event_log_business_payment_id
       ON event_log (business_id, (payload_json->>'payment_id'))
       WHERE event_type = 'PAYMENT_RECORDED'`,
      `CREATE INDEX IF NOT EXISTS idx_event_log_business_customer_id
       ON event_log (business_id, (payload_json->>'customer_id'))
       WHERE event_type IN ('CUSTOMER_CREATED', 'CUSTOMER_UPDATED', 'CUSTOMER_BLOCKED', 'PAYMENT_RECORDED', 'SALE_CREATED')`,
      `CREATE INDEX IF NOT EXISTS idx_event_log_business_product_id
       ON event_log (business_id, (payload_json->>'product_id'))
       WHERE event_type IN ('PRODUCT_CREATED', 'PRODUCT_UPDATED', 'PRODUCT_VARIANT_CREATED', 'PRODUCT_VARIANT_UPDATED', 'INVENTORY_MOVEMENT_CREATED')`,
      `CREATE INDEX IF NOT EXISTS idx_sync_tombstones_business_domain_seq
       ON sync_tombstones (business_id, domain, server_seq)`,
      `CREATE INDEX IF NOT EXISTS idx_sync_tombstones_business_entity
       ON sync_tombstones (business_id, entity_type, entity_id)`,
    ];

    for (const sql of statements) {
      await this.query(sql);
    }

    this.indexesEnsured = true;
  }

  async getCurrentCursor(businessId: string): Promise<string> {
    const rows = await this.query<{ cursor: string | null }>(
      `SELECT COALESCE(MAX(server_seq)::text, '0') AS cursor
       FROM event_log
       WHERE business_id = $1`,
      [businessId],
    );
    return String(rows[0]?.cursor || '0');
  }

  async getLatestDomainSeq(
    businessId: string,
    eventTypes: string[],
  ): Promise<string> {
    if (eventTypes.length === 0) return '0';
    const rows = await this.query<{ seq: string | null }>(
      `SELECT COALESCE(MAX(server_seq)::text, '0') AS seq
       FROM event_log
       WHERE business_id = $1
         AND event_type = ANY($2::text[])`,
      [businessId, eventTypes],
    );
    return String(rows[0]?.seq || '0');
  }

  async getDomainEventCount(
    businessId: string,
    eventTypes: string[],
    sinceSeq: number,
  ): Promise<number> {
    if (eventTypes.length === 0) return 0;
    const rows = await this.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM event_log
       WHERE business_id = $1
         AND event_type = ANY($2::text[])
         AND server_seq > $3`,
      [businessId, eventTypes, sinceSeq],
    );
    return Number(rows[0]?.count || 0);
  }

  async getLatestTombstoneSeq(
    businessId: string,
    domain: SnapshotDomainName,
  ): Promise<string> {
    const rows = await this.query<{ seq: string | null }>(
      `SELECT COALESCE(MAX(server_seq)::text, '0') AS seq
       FROM sync_tombstones
       WHERE business_id = $1
         AND domain = $2`,
      [businessId, domain],
    );
    return String(rows[0]?.seq || '0');
  }

  async getTombstoneCountSince(
    businessId: string,
    domain: SnapshotDomainName,
    sinceSeq: number,
  ): Promise<number> {
    const rows = await this.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM sync_tombstones
       WHERE business_id = $1
         AND domain = $2
         AND server_seq::bigint > $3`,
      [businessId, domain, sinceSeq],
    );
    return Number(rows[0]?.count || 0);
  }

  async fetchTombstones(
    businessId: string,
    domain: SnapshotDomainName,
    sinceSeq: number,
  ): Promise<SnapshotTombstoneRow[]> {
    const rows = await this.query<{
      domain: SnapshotDomainName;
      entity_type: string;
      entity_id: string;
      deleted_at: string;
      server_seq: string;
    }>(
      `SELECT domain, entity_type, entity_id, deleted_at::text, server_seq::text
       FROM sync_tombstones
       WHERE business_id = $1
         AND domain = $2
         AND server_seq::bigint > $3
       ORDER BY server_seq ASC`,
      [businessId, domain, sinceSeq],
    );
    return rows.map((row) => ({
      domain: row.domain,
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      deleted_at: row.deleted_at,
      server_seq: String(row.server_seq),
    }));
  }
}
