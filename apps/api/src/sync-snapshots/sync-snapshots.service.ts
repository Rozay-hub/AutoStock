import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { Repository } from 'typeorm';
import type {
  CatalogSnapshotData,
  CustomersSnapshotData,
  DomainSnapshotResponse,
  InventorySnapshotData,
  PaymentsSnapshotData,
  SettingsSnapshotData,
  SnapshotDomainName,
  SnapshotManifestResponse,
  SyncDiagnosticsInvariant,
  SalesSnapshotData,
} from '@autostock/schema';
import { SnapshotRequestAuditEntity } from '../entities';
import { SNAPSHOT_DOMAINS, type SnapshotDomain } from './sync-snapshots.dto';
import { SyncSnapshotsRepository } from './sync-snapshots.repository';

const DOMAIN_EVENT_TYPES: Record<SnapshotDomainName, string[]> = {
  catalog: [
    'PRODUCT_CREATED',
    'PRODUCT_UPDATED',
    'PRODUCT_VARIANT_CREATED',
    'PRODUCT_VARIANT_UPDATED',
    'ENGINE_TYPE_CREATED',
    'ENGINE_TYPE_UPDATED',
    'ENGINE_TYPE_DEACTIVATED',
    'SET_CREATED',
    'SET_UPDATED',
    'VARIANT_LABEL_CREATED',
    'VARIANT_LABEL_DEACTIVATED',
  ],
  customers: [
    'CUSTOMER_CREATED',
    'CUSTOMER_UPDATED',
    'CUSTOMER_BLOCKED',
    'PAYMENT_RECORDED',
    'SALE_CREATED',
    'SALE_RETURNED',
    'SALE_VOIDED',
  ],
  sales: ['SALE_CREATED', 'SALE_RETURNED', 'SALE_VOIDED'],
  payments: ['PAYMENT_RECORDED'],
  inventory: [
    'PRODUCT_CREATED',
    'PRODUCT_VARIANT_CREATED',
    'PRODUCT_VARIANT_UPDATED',
    'INVENTORY_MOVEMENT_CREATED',
    'INVENTORY_RESET_APPLIED',
    'INVENTORY_RESET_ALL',
    'SALE_RETURNED',
    'SALE_VOIDED',
  ],
  settings: [
    'BUSINESS_UPDATED',
    'SETTINGS_UPDATED',
    'PAYMENT_DETAILS_UPDATED',
    'USER_CREATED',
    'EMPLOYEE_DEACTIVATED',
    'EMPLOYEE_REACTIVATED',
  ],
};

const SNAPSHOT_PHASE_DOMAIN_MATRIX: Record<number, SnapshotDomainName[]> = {
  1: ['inventory', 'settings'],
  2: ['inventory', 'settings', 'sales', 'payments'],
  3: ['inventory', 'settings', 'sales', 'payments', 'customers'],
  4: ['inventory', 'settings', 'sales', 'payments', 'customers', 'catalog'],
};

@Injectable()
export class SyncSnapshotsService {
  constructor(
    private readonly snapshotsRepo: SyncSnapshotsRepository,
    @InjectRepository(SnapshotRequestAuditEntity)
    private readonly snapshotAuditRepo: Repository<SnapshotRequestAuditEntity>,
  ) {}

  async getManifest(
    businessId: string,
    sinceCursorRaw?: string,
  ): Promise<SnapshotManifestResponse> {
    const startedAtMs = Date.now();
    await this.snapshotsRepo.ensureSnapshotIndexes();

    const sinceCursor = this.parseCursor(sinceCursorRaw);
    const currentCursor = await this.snapshotsRepo.getCurrentCursor(businessId);
    if (!this.isSnapshotModeEnabled()) {
      const response = {
        serverTime: new Date().toISOString(),
        baseCursor: String(sinceCursorRaw || '0'),
        currentCursor,
        domains: [],
      };
      await this.recordSnapshotAudit({
        businessId,
        domain: 'manifest',
        status: 'success',
        sinceCursor: String(sinceCursorRaw || '0'),
        responseCursor: currentCursor,
        rowCount: 0,
        checksum: null,
        durationMs: Date.now() - startedAtMs,
      });
      return response;
    }

    const enabledDomains = this.getConfiguredSnapshotDomains();
    const domains: SnapshotManifestResponse['domains'] = [];

    for (const domain of SNAPSHOT_DOMAINS) {
      if (!enabledDomains.has(domain)) continue;
      const eventSeq = this.parseCursor(
        await this.snapshotsRepo.getLatestDomainSeq(businessId, DOMAIN_EVENT_TYPES[domain]),
      );
      const tombstoneSeq = this.parseCursor(
        await this.snapshotsRepo.getLatestTombstoneSeq(businessId, domain),
      );
      const version = String(Math.max(eventSeq, tombstoneSeq));
      const changed = sinceCursor <= 0 || eventSeq > sinceCursor || tombstoneSeq > sinceCursor;
      if (!changed) continue;

      const [eventCount, tombstoneCount] = await Promise.all([
        this.snapshotsRepo.getDomainEventCount(
          businessId,
          DOMAIN_EVENT_TYPES[domain],
          sinceCursor,
        ),
        this.snapshotsRepo.getTombstoneCountSince(businessId, domain, sinceCursor),
      ]);

      domains.push({
        name: domain,
        version,
        sizeEstimate: eventCount + tombstoneCount,
        checksum: this.hash({ domain, version, eventCount, tombstoneCount }),
      });
    }

    const response = {
      serverTime: new Date().toISOString(),
      baseCursor: String(sinceCursorRaw || '0'),
      currentCursor,
      domains,
    };
    await this.recordSnapshotAudit({
      businessId,
      domain: 'manifest',
      status: 'success',
      sinceCursor: String(sinceCursorRaw || '0'),
      responseCursor: currentCursor,
      rowCount: domains.length,
      checksum: this.hash(response.domains),
      durationMs: Date.now() - startedAtMs,
    });
    return response;
  }

  async getDomainSnapshot(
    businessId: string,
    domain: SnapshotDomain,
    sinceCursorRaw?: string,
    version?: string,
  ): Promise<DomainSnapshotResponse> {
    const startedAtMs = Date.now();
    await this.snapshotsRepo.ensureSnapshotIndexes();
    this.assertDomainEnabled(domain);

    const sinceCursor = this.parseCursor(sinceCursorRaw);
    const currentCursor = await this.snapshotsRepo.getCurrentCursor(businessId);
    const eventSeq = this.parseCursor(
      await this.snapshotsRepo.getLatestDomainSeq(businessId, DOMAIN_EVENT_TYPES[domain]),
    );
    const tombstoneSeq = this.parseCursor(
      await this.snapshotsRepo.getLatestTombstoneSeq(businessId, domain),
    );
    const resolvedVersion = version || String(Math.max(eventSeq, tombstoneSeq));

    try {
      const payload =
        domain === 'catalog'
          ? await this.buildCatalogSnapshot(businessId, sinceCursor)
          : domain === 'customers'
            ? await this.buildCustomersSnapshot(businessId, sinceCursor)
            : domain === 'sales'
              ? await this.buildSalesSnapshot(businessId, sinceCursor)
              : domain === 'payments'
                ? await this.buildPaymentsSnapshot(businessId, sinceCursor)
                : domain === 'inventory'
                  ? await this.buildInventorySnapshot(businessId, sinceCursor)
                  : await this.buildSettingsSnapshot(businessId, sinceCursor);

      const normalizedPayload = this.normalizeSnapshotPayloadForChecksum(
        domain,
        payload as unknown as Record<string, unknown>,
      );
      const checksum = this.hash(normalizedPayload);
      const rowCount = this.countSnapshotRows(payload);
      const generatedAt = new Date().toISOString();
      const response: DomainSnapshotResponse = {
        meta: {
          domain,
          version: resolvedVersion,
          generatedAt,
          cursor: currentCursor,
          checksum,
          rowCount,
        },
        data: payload as any,
      };
      await this.recordSnapshotAudit({
        businessId,
        domain,
        status: 'success',
        sinceCursor: String(sinceCursorRaw || '0'),
        requestedVersion: version || null,
        resolvedVersion,
        responseCursor: currentCursor,
        rowCount,
        checksum,
        durationMs: Date.now() - startedAtMs,
      });
      return response;
    } catch (error: any) {
      // Classify error type for better diagnostics
      let errorType = 'UNKNOWN_ERROR';
      if (error?.name === 'QueryFailedError' || error?.code?.startsWith('22')) {
        errorType = 'QUERY_ERROR';
      } else if (error?.name === 'TimeoutError' || error?.message?.toLowerCase().includes('timeout')) {
        errorType = 'TIMEOUT_ERROR';
      } else if (error?.name === 'ForbiddenException' || error?.message?.toLowerCase().includes('forbidden')) {
        errorType = 'PERMISSION_ERROR';
      } else if (error?.message?.includes('SNAPSHOT_VERSION_MISMATCH')) {
        errorType = 'VERSION_MISMATCH';
      } else if (error?.message) {
        errorType = 'APPLICATION_ERROR';
      }

      await this.recordSnapshotAudit({
        businessId,
        domain,
        status: 'error',
        sinceCursor: String(sinceCursorRaw || '0'),
        requestedVersion: version || null,
        resolvedVersion,
        responseCursor: currentCursor,
        rowCount: null,
        checksum: null,
        durationMs: Date.now() - startedAtMs,
        errorType,
        errorMessage: String(error?.message || error || 'SNAPSHOT_GENERATION_FAILED'),
        stackTrace: error?.stack ? String(error.stack).substring(0, 5000) : null,
      });
      throw error;
    }
  }

  async getDiagnostics(businessId: string): Promise<{
    serverTime: string;
    lastCursor: string;
    domainVersions: Record<string, string>;
    counts: {
      products: number;
      customers: number;
      sales: number;
      payments: number;
      stockRows: number;
    };
    checksums: Record<string, string>;
    invariants: SyncDiagnosticsInvariant[];
    snapshotRequests24h: Array<{
      domain: string;
      total: number;
      success: number;
      error: number;
      p95DurationMs: number;
    }>;
    snapshotGenerationErrors24h: Array<{
      domain: string;
      errorCount: number;
      lastErrorAt: string;
      lastErrorMessage: string | null;
    }>;
    eventApplyFailureRates24h: Array<{
      eventType: string;
      total: number;
      rejected: number;
      conflict: number;
      failureRatePct: number;
    }>;
  }> {
    const [catalog, customers, sales, payments, inventory] = await Promise.all([
      this.getDomainSnapshot(businessId, 'catalog', '0'),
      this.getDomainSnapshot(businessId, 'customers', '0'),
      this.getDomainSnapshot(businessId, 'sales', '0'),
      this.getDomainSnapshot(businessId, 'payments', '0'),
      this.getDomainSnapshot(businessId, 'inventory', '0'),
    ]);
    const [snapshotRequests24h, snapshotGenerationErrors24h, eventApplyFailureRates24h] = await Promise.all([
      this.getSnapshotRequestStats24h(businessId),
      this.getSnapshotErrors24h(businessId),
      this.getEventApplyFailureRates24h(businessId),
    ]);

    const stockRows = (inventory.data as InventorySnapshotData).stockOnHand;
    const negativeStock = stockRows.filter((row: any) => Number(row.qty_on_hand || 0) < 0).length;
    const orphanReturnRefs = await this.countOrphanSaleReturns(businessId);

    return {
      serverTime: new Date().toISOString(),
      lastCursor: await this.snapshotsRepo.getCurrentCursor(businessId),
      domainVersions: {
        catalog: catalog.meta.version,
        customers: customers.meta.version,
        sales: sales.meta.version,
        payments: payments.meta.version,
        inventory: inventory.meta.version,
      },
      counts: {
        products: (catalog.data as CatalogSnapshotData).products.length,
        customers: (customers.data as CustomersSnapshotData).customers.length,
        sales: (sales.data as SalesSnapshotData).sales.length,
        payments: (payments.data as PaymentsSnapshotData).payments.length,
        stockRows: stockRows.length,
      },
      checksums: {
        catalog: catalog.meta.checksum,
        customers: customers.meta.checksum,
        sales: sales.meta.checksum,
        payments: payments.meta.checksum,
        inventory: inventory.meta.checksum,
      },
      invariants: [
        {
          code: 'NO_ORPHAN_SALE_RETURNS',
          ok: orphanReturnRefs === 0,
          details: orphanReturnRefs === 0 ? undefined : `${orphanReturnRefs} return events reference unknown sales.`,
        },
        {
          code: 'NO_NEGATIVE_STOCK',
          ok: negativeStock === 0,
          details: negativeStock === 0 ? undefined : `${negativeStock} stock rows have qty_on_hand < 0.`,
        },
      ],
      snapshotRequests24h,
      snapshotGenerationErrors24h,
      eventApplyFailureRates24h,
    };
  }

  private async buildCatalogSnapshot(businessId: string, sinceCursor: number): Promise<CatalogSnapshotData> {
    const includeAll = sinceCursor <= 0;
    const [changedProducts, changedVariants, changedSets, changedEngines] = await Promise.all([
      includeAll ? Promise.resolve<string[]>([]) : this.fetchChangedIds(businessId, sinceCursor, ['PRODUCT_CREATED', 'PRODUCT_UPDATED', 'PRODUCT_VARIANT_CREATED', 'PRODUCT_VARIANT_UPDATED'], 'product_id'),
      includeAll ? Promise.resolve<string[]>([]) : this.fetchChangedIds(businessId, sinceCursor, ['PRODUCT_VARIANT_CREATED', 'PRODUCT_VARIANT_UPDATED'], 'variant_id'),
      includeAll ? Promise.resolve<string[]>([]) : this.fetchChangedIds(businessId, sinceCursor, ['SET_CREATED', 'SET_UPDATED'], 'set_id'),
      includeAll ? Promise.resolve<string[]>([]) : this.fetchChangedIds(businessId, sinceCursor, ['ENGINE_TYPE_CREATED', 'ENGINE_TYPE_UPDATED', 'ENGINE_TYPE_DEACTIVATED'], 'engine_type_id'),
    ]);

    const products = await this.snapshotsRepo.query<Record<string, any>>(
      `
      WITH latest AS (
        SELECT DISTINCT ON (NULLIF(e.payload_json->>'product_id', ''))
          NULLIF(e.payload_json->>'product_id', '') AS id,
          e.payload_json,
          e.created_at,
          e.server_seq
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('PRODUCT_CREATED', 'PRODUCT_UPDATED')
          AND NULLIF(e.payload_json->>'product_id', '') IS NOT NULL
        ORDER BY NULLIF(e.payload_json->>'product_id', ''), e.server_seq DESC
      )
      SELECT
        id,
        $1::text AS business_id,
        NULLIF(payload_json->>'engine_type_id', '') AS engine_type_id,
        COALESCE(NULLIF(payload_json->>'name', ''), 'Unnamed product') AS name,
        COALESCE(NULLIF(payload_json->>'type', ''), 'other') AS type,
        COALESCE((payload_json->>'price')::numeric, 0)::float8 AS price,
        COALESCE((payload_json->>'cost_price')::numeric, 0)::float8 AS cost_price,
        COALESCE((payload_json->>'quantity')::numeric, 0)::float8 AS quantity,
        COALESCE((payload_json->>'is_active')::boolean, true) AS is_active,
        COALESCE(NULLIF(payload_json->>'updated_at', ''), NULLIF(payload_json->>'created_at', ''), created_at::text) AS updated_at
      FROM latest
      WHERE $2::boolean OR id = ANY($3::text[])
      ORDER BY name ASC, id ASC
      `,
      [businessId, includeAll, changedProducts],
    );

    const variants = await this.snapshotsRepo.query<Record<string, any>>(
      `
      WITH latest AS (
        SELECT DISTINCT ON (NULLIF(e.payload_json->>'variant_id', ''))
          NULLIF(e.payload_json->>'variant_id', '') AS variant_id,
          e.payload_json,
          e.created_at,
          e.server_seq
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('PRODUCT_VARIANT_CREATED', 'PRODUCT_VARIANT_UPDATED')
          AND NULLIF(e.payload_json->>'variant_id', '') IS NOT NULL
        ORDER BY NULLIF(e.payload_json->>'variant_id', ''), e.server_seq DESC
      )
      SELECT
        variant_id,
        $1::text AS business_id,
        NULLIF(payload_json->>'product_id', '') AS product_id,
        COALESCE(NULLIF(payload_json->>'label', ''), 'STD') AS label,
        CASE WHEN NULLIF(payload_json->>'numeric_value', '') IS NULL THEN NULL ELSE (payload_json->>'numeric_value')::float8 END AS numeric_value,
        CASE WHEN NULLIF(payload_json->>'price_override', '') IS NULL THEN NULL ELSE (payload_json->>'price_override')::float8 END AS price_override,
        COALESCE((payload_json->>'quantity')::numeric, 0)::float8 AS quantity,
        COALESCE((payload_json->>'is_active')::boolean, true) AS is_active,
        COALESCE(NULLIF(payload_json->>'updated_at', ''), NULLIF(payload_json->>'created_at', ''), created_at::text) AS updated_at
      FROM latest
      WHERE $2::boolean OR variant_id = ANY($3::text[])
      ORDER BY product_id ASC, label ASC, variant_id ASC
      `,
      [businessId, includeAll, changedVariants],
    );

    const engineTypes = await this.snapshotsRepo.query<Record<string, any>>(
      `
      WITH latest AS (
        SELECT DISTINCT ON (NULLIF(e.payload_json->>'engine_type_id', ''))
          NULLIF(e.payload_json->>'engine_type_id', '') AS id,
          e.event_type,
          e.payload_json,
          e.created_at,
          e.server_seq
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('ENGINE_TYPE_CREATED', 'ENGINE_TYPE_UPDATED', 'ENGINE_TYPE_DEACTIVATED')
          AND NULLIF(e.payload_json->>'engine_type_id', '') IS NOT NULL
        ORDER BY NULLIF(e.payload_json->>'engine_type_id', ''), e.server_seq DESC
      )
      SELECT
        id,
        $1::text AS business_id,
        COALESCE(NULLIF(payload_json->>'name', ''), 'Unnamed engine') AS name,
        CASE WHEN event_type = 'ENGINE_TYPE_DEACTIVATED' THEN false ELSE COALESCE((payload_json->>'is_active')::boolean, true) END AS is_active,
        COALESCE(NULLIF(payload_json->>'updated_at', ''), NULLIF(payload_json->>'created_at', ''), created_at::text) AS updated_at
      FROM latest
      WHERE $2::boolean OR id = ANY($3::text[])
      ORDER BY name ASC, id ASC
      `,
      [businessId, includeAll, changedEngines],
    );

    const sets = await this.snapshotsRepo.query<Record<string, any>>(
      `
      WITH latest AS (
        SELECT DISTINCT ON (NULLIF(e.payload_json->>'set_id', ''))
          NULLIF(e.payload_json->>'set_id', '') AS id,
          e.payload_json,
          e.created_at,
          e.server_seq
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('SET_CREATED', 'SET_UPDATED')
          AND NULLIF(e.payload_json->>'set_id', '') IS NOT NULL
        ORDER BY NULLIF(e.payload_json->>'set_id', ''), e.server_seq DESC
      )
      SELECT
        id,
        $1::text AS business_id,
        NULLIF(payload_json->>'engine_type_id', '') AS engine_type_id,
        COALESCE(NULLIF(payload_json->>'name', ''), 'Unnamed set') AS name,
        COALESCE((payload_json->>'price')::numeric, 0)::float8 AS price,
        COALESCE((payload_json->>'is_active')::boolean, true) AS is_active,
        COALESCE(NULLIF(payload_json->>'updated_at', ''), NULLIF(payload_json->>'created_at', ''), created_at::text) AS updated_at
      FROM latest
      WHERE $2::boolean OR id = ANY($3::text[])
      ORDER BY name ASC, id ASC
      `,
      [businessId, includeAll, changedSets],
    );

    const setItems = await this.snapshotsRepo.query<Record<string, any>>(
      `
      WITH latest AS (
        SELECT DISTINCT ON (NULLIF(e.payload_json->>'set_id', ''))
          NULLIF(e.payload_json->>'set_id', '') AS set_id,
          e.payload_json,
          e.server_seq
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('SET_CREATED', 'SET_UPDATED')
          AND NULLIF(e.payload_json->>'set_id', '') IS NOT NULL
        ORDER BY NULLIF(e.payload_json->>'set_id', ''), e.server_seq DESC
      )
      SELECT
        CONCAT(set_id, ':', items.ordinality) AS id,
        set_id,
        NULLIF(items.value->>'product_id', '') AS product_id,
        COALESCE((items.value->>'qty_required')::numeric, 1)::float8 AS qty_required
      FROM latest
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(payload_json->'items', '[]'::jsonb)) WITH ORDINALITY items(value, ordinality)
      WHERE ($2::boolean OR set_id = ANY($3::text[]))
        AND NULLIF(items.value->>'product_id', '') IS NOT NULL
      ORDER BY set_id ASC, id ASC
      `,
      [businessId, includeAll, changedSets],
    );

    const variantLabels = await this.snapshotsRepo.query<Record<string, any>>(
      `
      WITH latest AS (
        SELECT DISTINCT ON (LOWER(NULLIF(e.payload_json->>'label', '')))
          LOWER(NULLIF(e.payload_json->>'label', '')) AS label_key,
          e.event_type,
          e.payload_json,
          e.created_at,
          e.server_seq
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('VARIANT_LABEL_CREATED', 'VARIANT_LABEL_DEACTIVATED')
          AND NULLIF(e.payload_json->>'label', '') IS NOT NULL
        ORDER BY LOWER(NULLIF(e.payload_json->>'label', '')), e.server_seq DESC
      )
      SELECT
        COALESCE(NULLIF(payload_json->>'id', ''), CONCAT('label:', label_key)) AS id,
        $1::text AS business_id,
        COALESCE(NULLIF(payload_json->>'label', ''), label_key) AS label,
        CASE WHEN NULLIF(payload_json->>'numeric_value', '') IS NULL THEN NULL ELSE (payload_json->>'numeric_value')::float8 END AS numeric_value,
        CASE WHEN event_type = 'VARIANT_LABEL_DEACTIVATED' THEN false ELSE COALESCE((payload_json->>'is_active')::boolean, true) END AS is_active,
        COALESCE(NULLIF(payload_json->>'updated_at', ''), NULLIF(payload_json->>'created_at', ''), created_at::text) AS updated_at
      FROM latest
      ORDER BY label ASC
      `,
      [businessId],
    );

    return {
      products,
      variants,
      engineTypes,
      sets,
      setItems,
      variantLabels,
      tombstones: await this.snapshotsRepo.fetchTombstones(businessId, 'catalog', sinceCursor),
    };
  }

  private async buildCustomersSnapshot(
    businessId: string,
    sinceCursor: number,
  ): Promise<CustomersSnapshotData> {
    const includeAll = sinceCursor <= 0;
    const changedCustomers = includeAll
      ? []
      : await this.fetchChangedIds(
          businessId,
          sinceCursor,
          ['CUSTOMER_CREATED', 'CUSTOMER_UPDATED', 'CUSTOMER_BLOCKED', 'PAYMENT_RECORDED', 'SALE_CREATED', 'SALE_RETURNED', 'SALE_VOIDED'],
          'customer_id',
        );

    const customers = await this.snapshotsRepo.query<Record<string, any>>(
      `
      WITH latest AS (
        SELECT DISTINCT ON (NULLIF(e.payload_json->>'customer_id', ''))
          NULLIF(e.payload_json->>'customer_id', '') AS id,
          e.payload_json,
          e.created_at,
          e.server_seq
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('CUSTOMER_CREATED', 'CUSTOMER_UPDATED', 'CUSTOMER_BLOCKED')
          AND NULLIF(e.payload_json->>'customer_id', '') IS NOT NULL
        ORDER BY NULLIF(e.payload_json->>'customer_id', ''), e.server_seq DESC
      )
      SELECT
        latest.id,
        $1::text AS business_id,
        COALESCE(NULLIF(latest.payload_json->>'name', ''), 'Unknown customer') AS name,
        NULLIF(latest.payload_json->>'phone', '') AS phone,
        NULLIF(latest.payload_json->>'business_name', '') AS business_name,
        NULLIF(latest.payload_json->>'address', '') AS address,
        COALESCE((latest.payload_json->>'is_active')::boolean, true) AS is_active,
        COALESCE((latest.payload_json->>'is_blocked')::boolean, false) AS is_blocked,
        COALESCE((latest.payload_json->>'credit_limit')::numeric, 0)::float8 AS credit_limit,
        GREATEST(COALESCE((latest.payload_json->>'credit_balance')::numeric, 0)::float8, 0) AS credit_balance,
        COALESCE(NULLIF(latest.payload_json->>'updated_at', ''), NULLIF(latest.payload_json->>'created_at', ''), latest.created_at::text) AS updated_at
      FROM latest
      WHERE $2::boolean OR latest.id = ANY($3::text[])
      ORDER BY name ASC, id ASC
      `,
      [businessId, includeAll, changedCustomers],
    );

    return {
      customers,
      customerLedger: [],
      tombstones: await this.snapshotsRepo.fetchTombstones(businessId, 'customers', sinceCursor),
    };
  }

  private async buildSalesSnapshot(
    businessId: string,
    sinceCursor: number,
  ): Promise<SalesSnapshotData> {
    const includeAll = sinceCursor <= 0;
    const changedSales = includeAll
      ? []
      : await this.fetchChangedIds(businessId, sinceCursor, ['SALE_CREATED', 'SALE_RETURNED', 'SALE_VOIDED'], 'sale_id');

    const sales = await this.snapshotsRepo.query<Record<string, any>>(
      `
      WITH latest_created AS (
        SELECT DISTINCT ON (NULLIF(e.payload_json->>'sale_id', ''))
          NULLIF(e.payload_json->>'sale_id', '') AS id,
          e.payload_json,
          e.created_at,
          e.server_seq
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type = 'SALE_CREATED'
          AND NULLIF(e.payload_json->>'sale_id', '') IS NOT NULL
        ORDER BY NULLIF(e.payload_json->>'sale_id', ''), e.server_seq DESC
      ),
      voided AS (
        SELECT DISTINCT NULLIF(e.payload_json->>'sale_id', '') AS sale_id
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('SALE_VOIDED', 'SALE_RETURNED')
          AND (
            e.event_type = 'SALE_VOIDED'
            OR COALESCE(NULLIF(e.payload_json->>'return_type', ''), 'refund') = 'void'
          )
      )
      SELECT
        latest_created.id,
        $1::text AS business_id,
        NULLIF(payload_json->>'customer_id', '') AS customer_id,
        NULLIF(payload_json->>'customer_name', '') AS customer_name,
        COALESCE((payload_json->'totals'->>'subtotal')::numeric, COALESCE((payload_json->>'subtotal')::numeric, 0))::float8 AS subtotal,
        COALESCE((payload_json->'totals'->>'total')::numeric, COALESCE((payload_json->>'total')::numeric, 0))::float8 AS total,
        CASE WHEN voided.sale_id IS NULL THEN 'COMPLETED' ELSE 'VOID' END AS status,
        COALESCE(NULLIF(payload_json->>'payment_method', ''), 'Cash') AS payment_method,
        NULLIF(payload_json->>'sold_by_user_id', '') AS created_by,
        COALESCE(NULLIF(payload_json->>'sold_by_name', ''), 'Synced User') AS created_by_name,
        COALESCE(NULLIF(payload_json->>'sold_by_role', ''), 'employee') AS created_by_role,
        COALESCE(NULLIF(payload_json->>'created_at', ''), latest_created.created_at::text) AS created_at
      FROM latest_created
      LEFT JOIN voided ON voided.sale_id = latest_created.id
      WHERE $2::boolean OR latest_created.id = ANY($3::text[])
      ORDER BY created_at ASC, id ASC
      `,
      [businessId, includeAll, changedSales],
    );

    const saleItems = await this.snapshotsRepo.query<Record<string, any>>(
      `
      WITH latest_created AS (
        SELECT DISTINCT ON (NULLIF(e.payload_json->>'sale_id', ''))
          NULLIF(e.payload_json->>'sale_id', '') AS sale_id,
          e.payload_json,
          e.created_at,
          e.server_seq
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type = 'SALE_CREATED'
          AND NULLIF(e.payload_json->>'sale_id', '') IS NOT NULL
        ORDER BY NULLIF(e.payload_json->>'sale_id', ''), e.server_seq DESC
      )
      SELECT
        CONCAT(sale_id, ':', items.ordinality) AS id,
        sale_id,
        NULLIF(items.value->>'product_id', '') AS product_id,
        NULLIF(items.value->>'set_id', '') AS set_id,
        NULLIF(items.value->>'variant_id', '') AS variant_id,
        COALESCE((items.value->>'qty')::numeric, 0)::float8 AS quantity,
        COALESCE((items.value->>'unit_price')::numeric, 0)::float8 AS unit_price,
        COALESCE((items.value->>'line_total')::numeric, 0)::float8 AS subtotal,
        COALESCE((items.value->>'cost_total')::numeric, 0)::float8 AS cost_total,
        COALESCE(NULLIF(items.value->>'name', ''), 'Item') AS item_name,
        COALESCE(NULLIF(payload_json->>'created_at', ''), latest_created.created_at::text) AS created_at
      FROM latest_created
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(payload_json->'items', '[]'::jsonb)) WITH ORDINALITY items(value, ordinality)
      WHERE $2::boolean OR sale_id = ANY($3::text[])
      ORDER BY sale_id ASC, id ASC
      `,
      [businessId, includeAll, changedSales],
    );

    const saleReturns = await this.snapshotsRepo.query<Record<string, any>>(
      `
      WITH returns AS (
        SELECT
          e.event_type,
          e.payload_json,
          e.created_at,
          e.server_seq,
          CASE WHEN e.event_type = 'SALE_RETURNED' THEN NULLIF(e.payload_json->>'return_id', '') ELSE NULLIF(e.payload_json->>'void_id', '') END AS id,
          NULLIF(e.payload_json->>'sale_id', '') AS sale_id
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('SALE_RETURNED', 'SALE_VOIDED')
      ),
      latest AS (
        SELECT DISTINCT ON (id) * FROM returns WHERE id IS NOT NULL ORDER BY id, server_seq DESC
      )
      SELECT
        id,
        $1::text AS business_id,
        sale_id,
        NULLIF(payload_json->>'customer_id', '') AS customer_id,
        CASE WHEN event_type = 'SALE_VOIDED' THEN 'void' ELSE COALESCE(NULLIF(payload_json->>'return_type', ''), 'refund') END AS return_type,
        CASE
          WHEN event_type = 'SALE_VOIDED'
            THEN COALESCE((SELECT SUM(COALESCE((i.value->>'line_total')::numeric, 0)) FROM jsonb_array_elements(COALESCE(payload_json->'items', '[]'::jsonb)) i(value)), 0)::float8
          ELSE COALESCE((payload_json->>'total_refund')::numeric, 0)::float8
        END AS total_refund,
        COALESCE(NULLIF(payload_json->>'note', ''), NULLIF(payload_json->>'reason', '')) AS note,
        NULLIF(payload_json->>'created_by_user_id', '') AS created_by,
        NULLIF(payload_json->>'created_by_name', '') AS created_by_name,
        COALESCE(NULLIF(payload_json->>'created_at', ''), created_at::text) AS created_at
      FROM latest
      WHERE ($2::boolean OR sale_id = ANY($3::text[]))
      ORDER BY created_at ASC, id ASC
      `,
      [businessId, includeAll, changedSales],
    );

    const saleReturnItems = await this.snapshotsRepo.query<Record<string, any>>(
      `
      WITH returns AS (
        SELECT
          e.event_type,
          e.payload_json,
          e.created_at,
          e.server_seq,
          CASE WHEN e.event_type = 'SALE_RETURNED' THEN NULLIF(e.payload_json->>'return_id', '') ELSE NULLIF(e.payload_json->>'void_id', '') END AS return_id,
          NULLIF(e.payload_json->>'sale_id', '') AS sale_id
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('SALE_RETURNED', 'SALE_VOIDED')
      ),
      latest AS (
        SELECT DISTINCT ON (return_id) * FROM returns WHERE return_id IS NOT NULL ORDER BY return_id, server_seq DESC
      )
      SELECT
        CONCAT(return_id, ':', items.ordinality) AS id,
        return_id,
        NULLIF(items.value->>'sale_item_id', '') AS sale_item_id,
        NULLIF(items.value->>'product_id', '') AS product_id,
        NULLIF(items.value->>'set_id', '') AS set_id,
        NULLIF(items.value->>'variant_id', '') AS variant_id,
        COALESCE((items.value->>'qty')::numeric, 0)::float8 AS quantity,
        COALESCE((items.value->>'unit_price')::numeric, 0)::float8 AS unit_price,
        COALESCE((items.value->>'line_total')::numeric, 0)::float8 AS subtotal,
        COALESCE((items.value->>'cost_total')::numeric, 0)::float8 AS cost_total,
        COALESCE(NULLIF(items.value->>'name', ''), 'Returned item') AS item_name,
        COALESCE(NULLIF(payload_json->>'created_at', ''), created_at::text) AS created_at
      FROM latest
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(payload_json->'items', '[]'::jsonb)) WITH ORDINALITY items(value, ordinality)
      WHERE ($2::boolean OR sale_id = ANY($3::text[]))
      ORDER BY return_id ASC, id ASC
      `,
      [businessId, includeAll, changedSales],
    );

    const invoices = await this.snapshotsRepo.query<Record<string, any>>(
      `
      WITH all_sales AS (
        SELECT
          NULLIF(e.payload_json->>'sale_id', '') AS sale_id,
          MIN(COALESCE(NULLIF(e.payload_json->>'created_at', ''), e.created_at::text)) AS created_at
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type = 'SALE_CREATED'
          AND NULLIF(e.payload_json->>'sale_id', '') IS NOT NULL
        GROUP BY NULLIF(e.payload_json->>'sale_id', '')
      ),
      numbered AS (
        SELECT
          sale_id,
          created_at,
          ROW_NUMBER() OVER (ORDER BY created_at ASC, sale_id ASC) AS invoice_number
        FROM all_sales
      )
      SELECT
        CONCAT('inv:', sale_id) AS id,
        $1::text AS business_id,
        sale_id,
        invoice_number::int AS invoice_number,
        created_at
      FROM numbered
      WHERE ($2::boolean OR sale_id = ANY($3::text[]))
      ORDER BY invoice_number ASC
      `,
      [businessId, includeAll, changedSales],
    );

    return {
      sales,
      saleItems,
      saleReturns,
      saleReturnItems,
      invoices,
      tombstones: await this.snapshotsRepo.fetchTombstones(businessId, 'sales', sinceCursor),
    };
  }

  private async buildPaymentsSnapshot(
    businessId: string,
    sinceCursor: number,
  ): Promise<PaymentsSnapshotData> {
    const includeAll = sinceCursor <= 0;
    const changedPayments = includeAll
      ? []
      : await this.fetchChangedIds(businessId, sinceCursor, ['PAYMENT_RECORDED'], 'payment_id');

    const payments = await this.snapshotsRepo.query<Record<string, any>>(
      `
      WITH latest AS (
        SELECT DISTINCT ON (NULLIF(e.payload_json->>'payment_id', ''))
          NULLIF(e.payload_json->>'payment_id', '') AS id,
          e.payload_json,
          e.created_at,
          e.server_seq
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type = 'PAYMENT_RECORDED'
          AND NULLIF(e.payload_json->>'payment_id', '') IS NOT NULL
        ORDER BY NULLIF(e.payload_json->>'payment_id', ''), e.server_seq DESC
      )
      SELECT
        id,
        $1::text AS business_id,
        NULLIF(payload_json->>'customer_id', '') AS customer_id,
        NULLIF(payload_json->>'customer_name', '') AS customer_name,
        COALESCE((payload_json->>'amount')::numeric, 0)::float8 AS amount,
        COALESCE(NULLIF(payload_json->>'payment_method', ''), 'Cash') AS payment_method,
        NULLIF(payload_json->>'note', '') AS note,
        NULLIF(payload_json->>'recorded_by_user_id', '') AS recorded_by,
        COALESCE(NULLIF(payload_json->>'created_at', ''), created_at::text) AS created_at
      FROM latest
      WHERE ($2::boolean OR id = ANY($3::text[]))
      ORDER BY created_at ASC, id ASC
      `,
      [businessId, includeAll, changedPayments],
    );

    return {
      payments,
      tombstones: await this.snapshotsRepo.fetchTombstones(businessId, 'payments', sinceCursor),
    };
  }

  private async buildInventorySnapshot(
    businessId: string,
    sinceCursor: number,
  ): Promise<InventorySnapshotData> {
    const [products, variants, variantBaselines, productBaselines, movements, resetMovements] = await Promise.all([
      this.snapshotsRepo.query<{ product_id: string; product_name: string; category: string; is_active: boolean }>(
        `
        SELECT DISTINCT ON (NULLIF(e.payload_json->>'product_id', ''))
          NULLIF(e.payload_json->>'product_id', '') AS product_id,
          COALESCE(NULLIF(e.payload_json->>'name', ''), 'Unnamed product') AS product_name,
          LOWER(COALESCE(NULLIF(e.payload_json->>'type', ''), 'other')) AS category,
          COALESCE((e.payload_json->>'is_active')::boolean, true) AS is_active
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('PRODUCT_CREATED', 'PRODUCT_UPDATED')
          AND NULLIF(e.payload_json->>'product_id', '') IS NOT NULL
        ORDER BY NULLIF(e.payload_json->>'product_id', ''), e.server_seq DESC
        `,
        [businessId],
      ),
      this.snapshotsRepo.query<{ variant_id: string; product_id: string; label: string; is_active: boolean }>(
        `
        SELECT DISTINCT ON (NULLIF(e.payload_json->>'variant_id', ''))
          NULLIF(e.payload_json->>'variant_id', '') AS variant_id,
          NULLIF(e.payload_json->>'product_id', '') AS product_id,
          COALESCE(NULLIF(e.payload_json->>'label', ''), 'STD') AS label,
          COALESCE((e.payload_json->>'is_active')::boolean, true) AS is_active
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('PRODUCT_VARIANT_CREATED', 'PRODUCT_VARIANT_UPDATED')
          AND NULLIF(e.payload_json->>'variant_id', '') IS NOT NULL
          AND NULLIF(e.payload_json->>'product_id', '') IS NOT NULL
        ORDER BY NULLIF(e.payload_json->>'variant_id', ''), e.server_seq DESC
        `,
        [businessId],
      ),
      this.snapshotsRepo.query<{ variant_id: string; product_id: string; quantity: number }>(
        `
        SELECT
          NULLIF(e.payload_json->>'variant_id', '') AS variant_id,
          NULLIF(e.payload_json->>'product_id', '') AS product_id,
          COALESCE((e.payload_json->>'quantity')::numeric, 0)::float8 AS quantity
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type = 'PRODUCT_VARIANT_CREATED'
          AND NULLIF(e.payload_json->>'variant_id', '') IS NOT NULL
          AND NULLIF(e.payload_json->>'product_id', '') IS NOT NULL
        `,
        [businessId],
      ),
      this.snapshotsRepo.query<{ product_id: string; quantity: number }>(
        `
        SELECT
          NULLIF(e.payload_json->>'product_id', '') AS product_id,
          COALESCE((e.payload_json->>'quantity')::numeric, 0)::float8 AS quantity
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type = 'PRODUCT_CREATED'
          AND NULLIF(e.payload_json->>'product_id', '') IS NOT NULL
        `,
        [businessId],
      ),
      this.snapshotsRepo.query<{ product_id: string; variant_id: string | null; variant_label: string | null; qty_delta: number }>(
        `
        SELECT
          NULLIF(e.payload_json->>'product_id', '') AS product_id,
          NULLIF(e.payload_json->>'variant_id', '') AS variant_id,
          NULLIF(e.payload_json->>'variant_label', '') AS variant_label,
          COALESCE((e.payload_json->>'qty_delta')::numeric, 0)::float8 AS qty_delta
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type = 'INVENTORY_MOVEMENT_CREATED'
          AND NULLIF(e.payload_json->>'product_id', '') IS NOT NULL
        `,
        [businessId],
      ),
      this.snapshotsRepo.query<{ product_id: string; variant_id: string | null; variant_label: string | null; qty_delta: number }>(
        `
        SELECT
          NULLIF(items.value->>'product_id', '') AS product_id,
          NULLIF(items.value->>'variant_id', '') AS variant_id,
          NULLIF(items.value->>'variant_label', '') AS variant_label,
          COALESCE((items.value->>'qty_delta')::numeric, 0)::float8 AS qty_delta
        FROM event_log e
        CROSS JOIN LATERAL jsonb_array_elements(COALESCE(e.payload_json->'movements', '[]'::jsonb)) items(value)
        WHERE e.business_id = $1
          AND e.event_type = 'INVENTORY_RESET_APPLIED'
          AND NULLIF(items.value->>'product_id', '') IS NOT NULL
        `,
        [businessId],
      ),
    ]);

    const productsWithVariants = new Set(variants.map((row) => row.product_id));

    type StockState = { productId: string; variantId: string | null; qty: number };
    const stock = new Map<string, StockState>();

    const keyFor = (productId: string, variantId: string | null) =>
      variantId ? `variant:${variantId}` : `product:${productId}`;
    const ensure = (productId: string, variantId: string | null): StockState => {
      const key = keyFor(productId, variantId);
      let row = stock.get(key);
      if (!row) {
        row = { productId, variantId, qty: 0 };
        stock.set(key, row);
      }
      return row;
    };

    for (const variant of variants) ensure(variant.product_id, variant.variant_id);
    for (const product of products) {
      if (!productsWithVariants.has(product.product_id)) ensure(product.product_id, null);
    }

    for (const row of variantBaselines) ensure(row.product_id, row.variant_id).qty += Number(row.quantity || 0);
    for (const row of productBaselines) {
      if (!productsWithVariants.has(row.product_id)) ensure(row.product_id, null).qty += Number(row.quantity || 0);
    }

    for (const move of [...movements, ...resetMovements]) {
      const variantId = move.variant_id ? String(move.variant_id) : null;
      ensure(move.product_id, variantId).qty += Number(move.qty_delta || 0);
    }

    const stockOnHand = [...stock.values()].map((row) => {
      return {
        business_id: businessId,
        product_id: row.productId,
        variant_id: row.variantId,
        qty_on_hand: row.qty,
      };
    }).sort((a, b) => {
      if (a.product_id !== b.product_id) return a.product_id.localeCompare(b.product_id);
      return String(a.variant_id || '').localeCompare(String(b.variant_id || ''));
    });

    return {
      stockOnHand,
      tombstones: await this.snapshotsRepo.fetchTombstones(businessId, 'inventory', sinceCursor),
    };
  }

  private async buildSettingsSnapshot(
    businessId: string,
    sinceCursor: number,
  ): Promise<SettingsSnapshotData> {
    const businesses = await this.snapshotsRepo.query<Record<string, any>>(
      `
      SELECT
        b.id,
        b.name,
        b.address_street,
        b.address_city,
        b.address_state,
        b.phone,
        b.email,
        COALESCE(b.allow_oversell, false) AS allow_oversell,
        b.created_at::text AS created_at,
        b.updated_at::text AS updated_at
      FROM businesses b
      WHERE b.id = $1
      `,
      [businessId],
    );

    const paymentDetails = await this.snapshotsRepo.query<Record<string, any>>(
      `
      SELECT
        COALESCE(NULLIF(payload_json->>'id', ''), CONCAT('payment:', $1::text)) AS id,
        $1::text AS business_id,
        NULLIF(payload_json->>'bank_name', '') AS bank_name,
        NULLIF(payload_json->>'account_name', '') AS account_name,
        NULLIF(payload_json->>'account_number', '') AS account_number,
        NULLIF(payload_json->>'notes', '') AS notes,
        COALESCE(NULLIF(payload_json->>'created_at', ''), created_at::text) AS created_at,
        COALESCE(NULLIF(payload_json->>'updated_at', ''), created_at::text) AS updated_at
      FROM event_log
      WHERE business_id = $1::uuid
        AND event_type = 'PAYMENT_DETAILS_UPDATED'
      ORDER BY server_seq DESC
      LIMIT 1
      `,
      [businessId],
    );

    const users = await this.snapshotsRepo.query<Record<string, any>>(
      `
      SELECT
        u.id,
        u.business_id,
        u.full_name,
        u.email,
        u.phone,
        u.role,
        u.is_active,
        u.created_at::text AS created_at,
        u.updated_at::text AS updated_at
      FROM users u
      WHERE u.business_id = $1
      ORDER BY u.role ASC, u.full_name ASC, u.id ASC
      `,
      [businessId],
    );

    return {
      businesses,
      paymentDetails,
      users,
      tombstones: await this.snapshotsRepo.fetchTombstones(businessId, 'settings', sinceCursor),
    };
  }

  private async fetchChangedIds(
    businessId: string,
    sinceCursor: number,
    eventTypes: string[],
    payloadKey: string,
  ): Promise<string[]> {
    const rows = await this.snapshotsRepo.query<{ id: string }>(
      `
      SELECT DISTINCT NULLIF(e.payload_json->>$4, '') AS id
      FROM event_log e
      WHERE e.business_id = $1
        AND e.server_seq::bigint > $2
        AND e.event_type = ANY($3::text[])
        AND NULLIF(e.payload_json->>$4, '') IS NOT NULL
      `,
      [businessId, sinceCursor, eventTypes, payloadKey],
    );
    return rows.map((row) => String(row.id)).filter(Boolean);
  }

  private async countOrphanSaleReturns(businessId: string): Promise<number> {
    const rows = await this.snapshotsRepo.query<{ count: string }>(
      `
      SELECT COUNT(*)::text AS count
      FROM event_log r
      WHERE r.business_id = $1
        AND r.event_type IN ('SALE_RETURNED', 'SALE_VOIDED')
        AND NULLIF(r.payload_json->>'sale_id', '') IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM event_log s
          WHERE s.business_id = $1
            AND s.event_type = 'SALE_CREATED'
            AND NULLIF(s.payload_json->>'sale_id', '') = NULLIF(r.payload_json->>'sale_id', '')
        )
      `,
      [businessId],
    );
    return Number(rows[0]?.count || 0);
  }

  private parseCursor(raw?: string): number {
    if (!raw || !String(raw).trim()) return 0;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    return Math.floor(parsed);
  }

  private countSnapshotRows(payload: unknown): number {
    if (!payload || typeof payload !== 'object') return 0;
    return Object.values(payload as Record<string, unknown>).reduce<number>(
      (sum, value) => {
        if (Array.isArray(value)) return sum + value.length;
        return sum;
      },
      0,
    );
  }

  private normalizeSnapshotPayloadForChecksum(
    domain: SnapshotDomainName,
    payload: Record<string, unknown>,
  ): Record<string, unknown> {
    const normalized: Record<string, unknown> = {};
    for (const key of Object.keys(payload).sort()) {
      const value = payload[key];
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
        .sort((a: any, b: any) => this.hash(a).localeCompare(this.hash(b)));
    }
    return normalized;
  }

  private async recordSnapshotAudit(params: {
    businessId: string;
    domain: string;
    status: 'success' | 'error';
    sinceCursor?: string | null;
    requestedVersion?: string | null;
    resolvedVersion?: string | null;
    responseCursor?: string | null;
    rowCount?: number | null;
    checksum?: string | null;
    durationMs: number;
    errorMessage?: string | null;
    errorType?: string | null;
    stackTrace?: string | null;
  }): Promise<void> {
    try {
      await this.snapshotAuditRepo.insert(
        this.snapshotAuditRepo.create({
          business_id: params.businessId,
          domain: params.domain,
          status: params.status,
          since_cursor: params.sinceCursor || null,
          requested_version: params.requestedVersion || null,
          resolved_version: params.resolvedVersion || null,
          response_cursor: params.responseCursor || null,
          row_count: params.rowCount ?? null,
          checksum: params.checksum || null,
          duration_ms: Math.max(0, Math.trunc(params.durationMs)),
          error_type: params.errorType || null,
          error_message: params.errorMessage || null,
          stack_trace: params.stackTrace || null,
        }),
      );
    } catch {
      // Do not fail sync endpoints if diagnostics persistence fails.
    }
  }

  private async getSnapshotRequestStats24h(businessId: string): Promise<Array<{
    domain: string;
    total: number;
    success: number;
    error: number;
    p95DurationMs: number;
  }>> {
    const rows = await this.snapshotsRepo.query<{
      domain: string;
      total: string;
      success: string;
      error: string;
      p95_duration_ms: number;
    }>(
      `
      SELECT
        domain,
        COUNT(*)::text AS total,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END)::text AS success,
        SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END)::text AS error,
        COALESCE(
          PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY duration_ms),
          0
        )::float8 AS p95_duration_ms
      FROM snapshot_request_audit
      WHERE business_id = $1
        AND created_at >= (NOW() - INTERVAL '24 hours')
        AND domain <> 'manifest'
      GROUP BY domain
      ORDER BY domain ASC
      `,
      [businessId],
    );
    return rows.map((row) => ({
      domain: row.domain,
      total: Number(row.total || 0),
      success: Number(row.success || 0),
      error: Number(row.error || 0),
      p95DurationMs: Number(row.p95_duration_ms || 0),
    }));
  }

  private async getSnapshotErrors24h(businessId: string): Promise<Array<{
    domain: string;
    errorCount: number;
    lastErrorAt: string;
    lastErrorMessage: string | null;
  }>> {
    const rows = await this.snapshotsRepo.query<{
      domain: string;
      error_count: string;
      last_error_at: string;
      last_error_message: string | null;
    }>(
      `
      WITH errors AS (
        SELECT
          domain,
          COUNT(*)::text AS error_count,
          MAX(created_at)::text AS last_error_at
        FROM snapshot_request_audit
        WHERE business_id = $1
          AND status = 'error'
          AND created_at >= (NOW() - INTERVAL '24 hours')
        GROUP BY domain
      )
      SELECT
        e.domain,
        e.error_count,
        e.last_error_at,
        last_row.error_message AS last_error_message
      FROM errors e
      LEFT JOIN LATERAL (
        SELECT error_message
        FROM snapshot_request_audit s
        WHERE s.business_id = $1
          AND s.domain = e.domain
          AND s.status = 'error'
        ORDER BY s.created_at DESC
        LIMIT 1
      ) last_row ON true
      ORDER BY e.domain ASC
      `,
      [businessId],
    );
    return rows.map((row) => ({
      domain: row.domain,
      errorCount: Number(row.error_count || 0),
      lastErrorAt: String(row.last_error_at || ''),
      lastErrorMessage: row.last_error_message || null,
    }));
  }

  private async getEventApplyFailureRates24h(businessId: string): Promise<Array<{
    eventType: string;
    total: number;
    rejected: number;
    conflict: number;
    failureRatePct: number;
  }>> {
    const rows = await this.snapshotsRepo.query<{
      event_type: string;
      total: string;
      rejected: string;
      conflict: string;
      failure_rate_pct: number;
    }>(
      `
      SELECT
        event_type,
        COUNT(*)::text AS total,
        SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END)::text AS rejected,
        SUM(CASE WHEN status = 'conflict' THEN 1 ELSE 0 END)::text AS conflict,
        COALESCE(
          ROUND(
            (
              SUM(CASE WHEN status IN ('rejected', 'conflict') THEN 1 ELSE 0 END)::numeric
              / NULLIF(COUNT(*), 0)
            ) * 100,
            2
          ),
          0
        )::float8 AS failure_rate_pct
      FROM sync_ingest_audit
      WHERE business_id = $1
        AND created_at >= (NOW() - INTERVAL '24 hours')
      GROUP BY event_type
      ORDER BY failure_rate_pct DESC, event_type ASC
      `,
      [businessId],
    );
    return rows.map((row) => ({
      eventType: row.event_type,
      total: Number(row.total || 0),
      rejected: Number(row.rejected || 0),
      conflict: Number(row.conflict || 0),
      failureRatePct: Number(row.failure_rate_pct || 0),
    }));
  }

  private stableStringify(value: unknown): string {
    if (value === null || value === undefined) return 'null';
    if (Array.isArray(value)) {
      return `[${value.map((item) => this.stableStringify(item)).join(',')}]`;
    }
    if (typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj).sort();
      return `{${keys.map((key) => `${JSON.stringify(key)}:${this.stableStringify(obj[key])}`).join(',')}}`;
    }
    return JSON.stringify(value);
  }

  private hash(value: unknown): string {
    return createHash('sha256').update(this.stableStringify(value)).digest('hex');
  }

  private isSnapshotModeEnabled(): boolean {
    const raw = String(process.env.SYNC_SNAPSHOT_MODE || '').trim().toLowerCase();
    return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
  }

  private getConfiguredSnapshotDomains(): Set<SnapshotDomainName> {
    const raw = String(process.env.SNAPSHOT_DOMAINS || '').trim();
    const all = new Set<SnapshotDomainName>(SNAPSHOT_DOMAINS as unknown as SnapshotDomainName[]);
    if (!raw) {
      const rolloutRaw = String(process.env.SNAPSHOT_ROLLOUT_PHASE || '').trim();
      const rolloutPhase = this.parseRolloutPhase(rolloutRaw);
      return new Set<SnapshotDomainName>(SNAPSHOT_PHASE_DOMAIN_MATRIX[rolloutPhase]);
    }

    let items: string[] = [];
    if (raw.startsWith('[')) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) items = parsed.map((entry) => String(entry || '').trim());
      } catch {
        items = [];
      }
    } else {
      items = raw.split(',').map((entry) => entry.trim());
    }

    const allowed = new Set<SnapshotDomainName>();
    for (const item of items) {
      if (all.has(item as SnapshotDomainName)) {
        allowed.add(item as SnapshotDomainName);
      }
    }
    if (allowed.size > 0) return allowed;
    const rolloutRaw = String(process.env.SNAPSHOT_ROLLOUT_PHASE || '').trim();
    const rolloutPhase = this.parseRolloutPhase(rolloutRaw);
    return new Set<SnapshotDomainName>(SNAPSHOT_PHASE_DOMAIN_MATRIX[rolloutPhase]);
  }

  private parseRolloutPhase(raw: string): 1 | 2 | 3 | 4 {
    const parsed = Number(raw || 1);
    if (!Number.isFinite(parsed) || parsed <= 1) return 1;
    if (parsed >= 4) return 4;
    if (parsed >= 3) return 3;
    return 2;
  }

  private assertDomainEnabled(domain: SnapshotDomain): void {
    if (!this.isSnapshotModeEnabled()) {
      throw new BadRequestException('Snapshot mode is disabled.');
    }
    if (!this.getConfiguredSnapshotDomains().has(domain)) {
      throw new BadRequestException(`Snapshot domain "${domain}" is not enabled.`);
    }
  }
}
