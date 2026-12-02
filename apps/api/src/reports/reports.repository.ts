import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export interface ReportFilterScope {
  categoryId?: string | null;
  productId?: string | null;
  customerId?: string | null;
}

export interface NetItemRow {
  saleId: string;
  day: string;
  createdAt: string;
  customerId: string | null;
  customerName: string;
  productId: string | null;
  variantId: string | null;
  itemName: string;
  productName: string;
  category: string;
  netQty: number;
  netRevenue: number;
  netCost: number;
}

export interface ReturnItemRow {
  day: string;
  productId: string | null;
  variantId: string | null;
  variantLabel: string | null;
  productName: string;
  returnQty: number;
  returnAmount: number;
}

export interface ProductDimRow {
  productId: string;
  productName: string;
  category: string;
  costPrice: number;
}

export interface VariantDimRow {
  variantId: string;
  productId: string;
  label: string;
}

export interface VariantBaselineRow {
  variantId: string;
  productId: string;
  quantity: number;
  createdAt: string;
}

export interface ProductBaselineRow {
  productId: string;
  quantity: number;
  createdAt: string;
}

export interface InventoryMovementRow {
  productId: string;
  variantId: string | null;
  variantLabel: string | null;
  qtyDelta: number;
  unitCost: number | null;
  createdAt: string;
}

export interface SkuLastSoldRow {
  productId: string | null;
  variantId: string | null;
  lastSoldAt: string;
}

export interface CustomerLastPurchaseRow {
  customerKey: string;
  customerId: string | null;
  customerName: string;
  lastPurchaseAt: string;
}

@Injectable()
export class ReportsRepository {
  private ensuredIndexes = false;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async ensureIndexes(): Promise<void> {
    if (this.ensuredIndexes) return;

    const statements = [
      `CREATE INDEX IF NOT EXISTS idx_event_log_business_type_created_at
       ON event_log (business_id, event_type, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_event_log_business_sale_id
       ON event_log (business_id, (payload_json->>'sale_id'))
       WHERE event_type IN ('SALE_CREATED', 'SALE_RETURNED', 'SALE_VOIDED')`,
      `CREATE INDEX IF NOT EXISTS idx_event_log_business_product_id
       ON event_log (business_id, (payload_json->>'product_id'))
       WHERE event_type IN ('PRODUCT_CREATED', 'PRODUCT_UPDATED', 'INVENTORY_MOVEMENT_CREATED')`,
      `CREATE INDEX IF NOT EXISTS idx_event_log_business_variant_id
       ON event_log (business_id, (payload_json->>'variant_id'))
       WHERE event_type IN ('PRODUCT_VARIANT_CREATED', 'PRODUCT_VARIANT_UPDATED', 'INVENTORY_MOVEMENT_CREATED')`,
      `CREATE INDEX IF NOT EXISTS idx_event_log_payload_gin
       ON event_log USING GIN (payload_json)`,
    ];

    for (const sql of statements) {
      await this.dataSource.query(sql);
    }

    this.ensuredIndexes = true;
  }

  async fetchNetItems(
    businessId: string,
    startInclusive: Date,
    endExclusive: Date,
    filters: ReportFilterScope,
  ): Promise<NetItemRow[]> {
    await this.ensureIndexes();

    // Mapping note:
    // Server report queries derive logical sales/products from event_log JSON payloads
    // because this deployment stores source-of-truth domain mutations in event_log
    // (SALE_*, PRODUCT_*, CUSTOMER_*, INVENTORY_*), not normalized reporting tables.
    const rows = await this.dataSource.query(
      `
      WITH product_dim AS (
        SELECT DISTINCT ON (NULLIF(e.payload_json->>'product_id', ''))
          NULLIF(e.payload_json->>'product_id', '') AS product_id,
          COALESCE(NULLIF(e.payload_json->>'name', ''), 'Unnamed product') AS product_name,
          LOWER(COALESCE(NULLIF(e.payload_json->>'type', ''), 'other')) AS category,
          COALESCE((e.payload_json->>'cost_price')::numeric, 0) AS cost_price
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('PRODUCT_CREATED', 'PRODUCT_UPDATED')
          AND NULLIF(e.payload_json->>'product_id', '') IS NOT NULL
        ORDER BY NULLIF(e.payload_json->>'product_id', ''), e.created_at DESC
      ),
      sale_created AS (
        SELECT
          e.payload_json,
          e.created_at,
          NULLIF(e.payload_json->>'sale_id', '') AS sale_id,
          NULLIF(e.payload_json->>'customer_id', '') AS customer_id,
          COALESCE(NULLIF(e.payload_json->>'customer_name', ''), 'Walk-in') AS customer_name
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type = 'SALE_CREATED'
          AND e.created_at >= $2
          AND e.created_at < $3
      ),
      sale_voided AS (
        SELECT DISTINCT NULLIF(e.payload_json->>'sale_id', '') AS sale_id
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type = 'SALE_VOIDED'
      ),
      sales AS (
        SELECT s.*
        FROM sale_created s
        LEFT JOIN sale_voided v ON v.sale_id = s.sale_id
        WHERE v.sale_id IS NULL
          AND ($6::text IS NULL OR s.customer_id = $6)
      ),
      sale_items AS (
        SELECT
          s.sale_id,
          s.created_at::date AS day,
          s.created_at,
          s.customer_id,
          s.customer_name,
          NULLIF(it->>'product_id', '') AS product_id,
          NULLIF(it->>'variant_id', '') AS variant_id,
          NULLIF(it->>'set_id', '') AS set_id,
          COALESCE(NULLIF(it->>'name', ''), 'Unknown item') AS item_name,
          COALESCE((it->>'qty')::numeric, 0) AS qty,
          COALESCE((it->>'line_total')::numeric, 0) AS line_total,
          COALESCE((it->>'cost_total')::numeric, 0) AS cost_total,
          COALESCE(
            NULLIF(it->>'variant_id', ''),
            NULLIF(it->>'product_id', ''),
            '__name__:' || LOWER(COALESCE(NULLIF(it->>'name', ''), 'unknown'))
          ) AS item_key
        FROM sales s
        CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.payload_json->'items', '[]'::jsonb)) it
      ),
      refund_items AS (
        SELECT
          NULLIF(r.payload_json->>'sale_id', '') AS sale_id,
          COALESCE(
            NULLIF(it->>'variant_id', ''),
            NULLIF(it->>'product_id', ''),
            '__name__:' || LOWER(COALESCE(NULLIF(it->>'name', ''), 'unknown'))
          ) AS item_key,
          SUM(COALESCE((it->>'qty')::numeric, 0)) AS refund_qty,
          SUM(COALESCE((it->>'line_total')::numeric, 0)) AS refund_line_total,
          SUM(COALESCE((it->>'cost_total')::numeric, 0)) AS refund_cost_total
        FROM event_log r
        CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.payload_json->'items', '[]'::jsonb)) it
        WHERE r.business_id = $1
          AND r.event_type = 'SALE_RETURNED'
        GROUP BY
          NULLIF(r.payload_json->>'sale_id', ''),
          COALESCE(
            NULLIF(it->>'variant_id', ''),
            NULLIF(it->>'product_id', ''),
            '__name__:' || LOWER(COALESCE(NULLIF(it->>'name', ''), 'unknown'))
          )
      ),
      item_net AS (
        SELECT
          si.sale_id,
          si.day,
          si.created_at,
          si.customer_id,
          si.customer_name,
          si.product_id,
          si.variant_id,
          si.set_id,
          si.item_name,
          GREATEST(si.qty - COALESCE(ri.refund_qty, 0), 0) AS net_qty,
          GREATEST(si.line_total - COALESCE(ri.refund_line_total, 0), 0) AS net_revenue,
          GREATEST(si.cost_total - COALESCE(ri.refund_cost_total, 0), 0) AS net_cost
        FROM sale_items si
        LEFT JOIN refund_items ri
          ON ri.sale_id = si.sale_id
         AND ri.item_key = si.item_key
      )
      SELECT
        i.sale_id AS sale_id,
        i.day::text AS day,
        i.created_at::text AS created_at,
        i.customer_id AS customer_id,
        i.customer_name AS customer_name,
        i.product_id AS product_id,
        i.variant_id AS variant_id,
        i.item_name AS item_name,
        COALESCE(pd.product_name, i.item_name) AS product_name,
        CASE
          WHEN i.set_id IS NOT NULL THEN 'set'
          ELSE COALESCE(pd.category, 'other')
        END AS category,
        i.net_qty::float8 AS net_qty,
        i.net_revenue::float8 AS net_revenue,
        i.net_cost::float8 AS net_cost
      FROM item_net i
      LEFT JOIN product_dim pd ON pd.product_id = i.product_id
      WHERE ($4::text IS NULL OR (
          CASE
            WHEN i.set_id IS NOT NULL THEN 'set'
            ELSE COALESCE(pd.category, 'other')
          END
        ) = LOWER($4::text))
        AND ($5::text IS NULL OR i.product_id = $5)
      ORDER BY i.day ASC, i.sale_id ASC
      `,
      [
        businessId,
        startInclusive.toISOString(),
        endExclusive.toISOString(),
        filters.categoryId || null,
        filters.productId || null,
        filters.customerId || null,
      ],
    );

    return rows.map((row: any) => ({
      saleId: String(row.sale_id),
      day: String(row.day),
      createdAt: String(row.created_at),
      customerId: row.customer_id ? String(row.customer_id) : null,
      customerName: String(row.customer_name || 'Walk-in'),
      productId: row.product_id ? String(row.product_id) : null,
      variantId: row.variant_id ? String(row.variant_id) : null,
      itemName: String(row.item_name || 'Unknown item'),
      productName: String(row.product_name || row.item_name || 'Unknown item'),
      category: String(row.category || 'other'),
      netQty: this.toNumber(row.net_qty),
      netRevenue: this.toNumber(row.net_revenue),
      netCost: this.toNumber(row.net_cost),
    }));
  }

  async fetchReturnItems(
    businessId: string,
    startInclusive: Date,
    endExclusive: Date,
    filters: Pick<ReportFilterScope, 'categoryId' | 'productId'>,
  ): Promise<ReturnItemRow[]> {
    await this.ensureIndexes();

    const rows = await this.dataSource.query(
      `
      WITH product_dim AS (
        SELECT DISTINCT ON (NULLIF(e.payload_json->>'product_id', ''))
          NULLIF(e.payload_json->>'product_id', '') AS product_id,
          COALESCE(NULLIF(e.payload_json->>'name', ''), 'Unnamed product') AS product_name,
          LOWER(COALESCE(NULLIF(e.payload_json->>'type', ''), 'other')) AS category
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type IN ('PRODUCT_CREATED', 'PRODUCT_UPDATED')
          AND NULLIF(e.payload_json->>'product_id', '') IS NOT NULL
        ORDER BY NULLIF(e.payload_json->>'product_id', ''), e.created_at DESC
      )
      SELECT
        r.created_at::date::text AS day,
        NULLIF(it->>'product_id', '') AS product_id,
        NULLIF(it->>'variant_id', '') AS variant_id,
        NULLIF(it->>'variant_label', '') AS variant_label,
        COALESCE(pd.product_name, COALESCE(NULLIF(it->>'name', ''), 'Unknown item')) AS product_name,
        SUM(COALESCE((it->>'qty')::numeric, 0))::float8 AS return_qty,
        SUM(COALESCE((it->>'line_total')::numeric, 0))::float8 AS return_amount
      FROM event_log r
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.payload_json->'items', '[]'::jsonb)) it
      LEFT JOIN product_dim pd ON pd.product_id = NULLIF(it->>'product_id', '')
      WHERE r.business_id = $1
        AND r.event_type = 'SALE_RETURNED'
        AND r.created_at >= $2
        AND r.created_at < $3
        AND ($4::text IS NULL OR COALESCE(pd.category, 'other') = LOWER($4::text))
        AND ($5::text IS NULL OR NULLIF(it->>'product_id', '') = $5)
      GROUP BY
        r.created_at::date::text,
        NULLIF(it->>'product_id', ''),
        NULLIF(it->>'variant_id', ''),
        NULLIF(it->>'variant_label', ''),
        COALESCE(pd.product_name, COALESCE(NULLIF(it->>'name', ''), 'Unknown item'))
      ORDER BY return_amount DESC
      `,
      [
        businessId,
        startInclusive.toISOString(),
        endExclusive.toISOString(),
        filters.categoryId || null,
        filters.productId || null,
      ],
    );

    return rows.map((row: any) => ({
      day: String(row.day),
      productId: row.product_id ? String(row.product_id) : null,
      variantId: row.variant_id ? String(row.variant_id) : null,
      variantLabel: row.variant_label ? String(row.variant_label) : null,
      productName: String(row.product_name || 'Unknown item'),
      returnQty: this.toNumber(row.return_qty),
      returnAmount: this.toNumber(row.return_amount),
    }));
  }

  async fetchProductDimension(businessId: string): Promise<ProductDimRow[]> {
    await this.ensureIndexes();

    const rows = await this.dataSource.query(
      `
      SELECT DISTINCT ON (NULLIF(e.payload_json->>'product_id', ''))
        NULLIF(e.payload_json->>'product_id', '') AS product_id,
        COALESCE(NULLIF(e.payload_json->>'name', ''), 'Unnamed product') AS product_name,
        LOWER(COALESCE(NULLIF(e.payload_json->>'type', ''), 'other')) AS category,
        COALESCE((e.payload_json->>'cost_price')::numeric, 0)::float8 AS cost_price
      FROM event_log e
      WHERE e.business_id = $1
        AND e.event_type IN ('PRODUCT_CREATED', 'PRODUCT_UPDATED')
        AND NULLIF(e.payload_json->>'product_id', '') IS NOT NULL
      ORDER BY NULLIF(e.payload_json->>'product_id', ''), e.created_at DESC
      `,
      [businessId],
    );

    return rows.map((row: any) => ({
      productId: String(row.product_id),
      productName: String(row.product_name || 'Unnamed product'),
      category: String(row.category || 'other'),
      costPrice: this.toNumber(row.cost_price),
    }));
  }

  async fetchVariantDimension(businessId: string): Promise<VariantDimRow[]> {
    await this.ensureIndexes();

    const rows = await this.dataSource.query(
      `
      SELECT DISTINCT ON (NULLIF(e.payload_json->>'variant_id', ''))
        NULLIF(e.payload_json->>'variant_id', '') AS variant_id,
        NULLIF(e.payload_json->>'product_id', '') AS product_id,
        COALESCE(NULLIF(e.payload_json->>'label', ''), 'STD') AS label
      FROM event_log e
      WHERE e.business_id = $1
        AND e.event_type IN ('PRODUCT_VARIANT_CREATED', 'PRODUCT_VARIANT_UPDATED')
        AND NULLIF(e.payload_json->>'variant_id', '') IS NOT NULL
      ORDER BY NULLIF(e.payload_json->>'variant_id', ''), e.created_at DESC
      `,
      [businessId],
    );

    return rows
      .filter((row: any) => !!row.product_id)
      .map((row: any) => ({
        variantId: String(row.variant_id),
        productId: String(row.product_id),
        label: String(row.label || 'STD'),
      }));
  }

  async fetchVariantBaselines(businessId: string): Promise<VariantBaselineRow[]> {
    await this.ensureIndexes();

    const rows = await this.dataSource.query(
      `
      SELECT
        NULLIF(e.payload_json->>'variant_id', '') AS variant_id,
        NULLIF(e.payload_json->>'product_id', '') AS product_id,
        COALESCE((e.payload_json->>'quantity')::numeric, 0)::float8 AS quantity,
        e.created_at::text AS created_at
      FROM event_log e
      WHERE e.business_id = $1
        AND e.event_type = 'PRODUCT_VARIANT_CREATED'
        AND NULLIF(e.payload_json->>'variant_id', '') IS NOT NULL
        AND NULLIF(e.payload_json->>'product_id', '') IS NOT NULL
      `,
      [businessId],
    );

    return rows.map((row: any) => ({
      variantId: String(row.variant_id),
      productId: String(row.product_id),
      quantity: this.toNumber(row.quantity),
      createdAt: String(row.created_at),
    }));
  }

  async fetchProductBaselines(businessId: string): Promise<ProductBaselineRow[]> {
    await this.ensureIndexes();

    const rows = await this.dataSource.query(
      `
      SELECT
        NULLIF(e.payload_json->>'product_id', '') AS product_id,
        COALESCE((e.payload_json->>'quantity')::numeric, 0)::float8 AS quantity,
        e.created_at::text AS created_at
      FROM event_log e
      WHERE e.business_id = $1
        AND e.event_type = 'PRODUCT_CREATED'
        AND NULLIF(e.payload_json->>'product_id', '') IS NOT NULL
      `,
      [businessId],
    );

    return rows.map((row: any) => ({
      productId: String(row.product_id),
      quantity: this.toNumber(row.quantity),
      createdAt: String(row.created_at),
    }));
  }

  async fetchInventoryMovements(
    businessId: string,
    endExclusive: Date,
  ): Promise<InventoryMovementRow[]> {
    await this.ensureIndexes();

    const rows = await this.dataSource.query(
      `
      SELECT
        NULLIF(e.payload_json->>'product_id', '') AS product_id,
        NULLIF(e.payload_json->>'variant_id', '') AS variant_id,
        NULLIF(e.payload_json->>'variant_label', '') AS variant_label,
        COALESCE((e.payload_json->>'qty_delta')::numeric, 0)::float8 AS qty_delta,
        CASE
          WHEN NULLIF(e.payload_json->>'unit_cost', '') IS NULL THEN NULL
          ELSE (e.payload_json->>'unit_cost')::float8
        END AS unit_cost,
        e.created_at::text AS created_at
      FROM event_log e
      WHERE e.business_id = $1
        AND e.event_type = 'INVENTORY_MOVEMENT_CREATED'
        AND e.created_at < $2
        AND NULLIF(e.payload_json->>'product_id', '') IS NOT NULL

      UNION ALL

      -- Refunds and voids put stock back on every device (sync-engine applySaleReversalCommon),
      -- but they send SALE_RETURNED / SALE_VOIDED, not an inventory movement. Count them here
      -- the same way: part lines go back to their size, set lines go back as their parts.
      SELECT * FROM (
        WITH variant_dim AS (
          SELECT DISTINCT ON (NULLIF(v.payload_json->>'variant_id', ''))
            NULLIF(v.payload_json->>'variant_id', '') AS variant_id,
            NULLIF(v.payload_json->>'product_id', '') AS product_id,
            v.payload_json->>'label' AS label
          FROM event_log v
          WHERE v.business_id = $1
            AND v.event_type IN ('PRODUCT_VARIANT_CREATED', 'PRODUCT_VARIANT_UPDATED')
            AND NULLIF(v.payload_json->>'variant_id', '') IS NOT NULL
          ORDER BY NULLIF(v.payload_json->>'variant_id', ''), v.created_at DESC
        ),
        set_dim AS (
          SELECT DISTINCT ON (NULLIF(st.payload_json->>'set_id', ''))
            NULLIF(st.payload_json->>'set_id', '') AS set_id,
            COALESCE(st.payload_json->'items', '[]'::jsonb) AS items
          FROM event_log st
          WHERE st.business_id = $1
            AND st.event_type IN ('SET_CREATED', 'SET_UPDATED')
            AND NULLIF(st.payload_json->>'set_id', '') IS NOT NULL
          ORDER BY NULLIF(st.payload_json->>'set_id', ''), st.created_at DESC
        ),
        reversal_items AS (
          SELECT r.created_at, it
          FROM event_log r
          CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.payload_json->'items', '[]'::jsonb)) it
          WHERE r.business_id = $1
            AND r.event_type IN ('SALE_RETURNED', 'SALE_VOIDED')
            AND r.created_at < $2
            AND COALESCE((it->>'qty')::numeric, 0) > 0
        ),
        restock_lines AS (
          SELECT
            ri.created_at,
            NULLIF(ri.it->>'product_id', '') AS product_id,
            NULLIF(ri.it->>'variant_id', '') AS variant_id,
            NULLIF(ri.it->>'variant_label', '') AS variant_label,
            (ri.it->>'qty')::numeric AS qty
          FROM reversal_items ri
          WHERE NULLIF(ri.it->>'product_id', '') IS NOT NULL
          UNION ALL
          SELECT
            ri.created_at,
            NULLIF(si->>'product_id', '') AS product_id,
            NULL AS variant_id,
            NULLIF(ri.it->>'variant_label', '') AS variant_label,
            (ri.it->>'qty')::numeric * GREATEST(1, COALESCE((si->>'qty_required')::numeric, 1)) AS qty
          FROM reversal_items ri
          JOIN set_dim sd ON sd.set_id = NULLIF(ri.it->>'set_id', '')
          CROSS JOIN LATERAL jsonb_array_elements(sd.items) si
          WHERE NULLIF(ri.it->>'product_id', '') IS NULL
            AND NULLIF(si->>'product_id', '') IS NOT NULL
        )
        SELECT
          rl.product_id,
          COALESCE(
            (SELECT vd.variant_id FROM variant_dim vd WHERE vd.variant_id = rl.variant_id AND vd.product_id = rl.product_id LIMIT 1),
            (SELECT vd.variant_id FROM variant_dim vd WHERE vd.product_id = rl.product_id AND vd.label = rl.variant_label LIMIT 1),
            (SELECT vd.variant_id FROM variant_dim vd WHERE vd.product_id = rl.product_id AND vd.label = 'STD' LIMIT 1),
            rl.variant_id
          ) AS variant_id,
          rl.variant_label,
          rl.qty::float8 AS qty_delta,
          NULL::float8 AS unit_cost,
          rl.created_at::text AS created_at
        FROM restock_lines rl
      ) restocks

      ORDER BY created_at ASC
      `,
      [businessId, endExclusive.toISOString()],
    );

    return rows.map((row: any) => ({
      productId: String(row.product_id),
      variantId: row.variant_id ? String(row.variant_id) : null,
      variantLabel: row.variant_label ? String(row.variant_label) : null,
      qtyDelta: this.toNumber(row.qty_delta),
      unitCost: row.unit_cost === null || row.unit_cost === undefined ? null : this.toNumber(row.unit_cost),
      createdAt: String(row.created_at),
    }));
  }

  async fetchLastSoldBySku(businessId: string): Promise<SkuLastSoldRow[]> {
    await this.ensureIndexes();

    const rows = await this.dataSource.query(
      `
      WITH sale_created AS (
        SELECT
          e.payload_json,
          e.created_at,
          NULLIF(e.payload_json->>'sale_id', '') AS sale_id
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type = 'SALE_CREATED'
      ),
      sale_voided AS (
        SELECT DISTINCT NULLIF(e.payload_json->>'sale_id', '') AS sale_id
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type = 'SALE_VOIDED'
      ),
      sales AS (
        SELECT s.*
        FROM sale_created s
        LEFT JOIN sale_voided v ON v.sale_id = s.sale_id
        WHERE v.sale_id IS NULL
      )
      SELECT
        NULLIF(it->>'product_id', '') AS product_id,
        NULLIF(it->>'variant_id', '') AS variant_id,
        MAX(s.created_at)::text AS last_sold_at
      FROM sales s
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.payload_json->'items', '[]'::jsonb)) it
      GROUP BY
        NULLIF(it->>'product_id', ''),
        NULLIF(it->>'variant_id', '')
      `,
      [businessId],
    );

    return rows.map((row: any) => ({
      productId: row.product_id ? String(row.product_id) : null,
      variantId: row.variant_id ? String(row.variant_id) : null,
      lastSoldAt: String(row.last_sold_at),
    }));
  }

  async fetchLastPurchaseByCustomer(businessId: string): Promise<CustomerLastPurchaseRow[]> {
    await this.ensureIndexes();

    const rows = await this.dataSource.query(
      `
      WITH sale_created AS (
        SELECT
          e.created_at,
          NULLIF(e.payload_json->>'sale_id', '') AS sale_id,
          NULLIF(e.payload_json->>'customer_id', '') AS customer_id,
          COALESCE(NULLIF(e.payload_json->>'customer_name', ''), 'Walk-in') AS customer_name
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type = 'SALE_CREATED'
      ),
      sale_voided AS (
        SELECT DISTINCT NULLIF(e.payload_json->>'sale_id', '') AS sale_id
        FROM event_log e
        WHERE e.business_id = $1
          AND e.event_type = 'SALE_VOIDED'
      ),
      sales AS (
        SELECT
          s.created_at,
          s.customer_id,
          s.customer_name,
          COALESCE(s.customer_id, '__name__:' || LOWER(s.customer_name)) AS customer_key
        FROM sale_created s
        LEFT JOIN sale_voided v ON v.sale_id = s.sale_id
        WHERE v.sale_id IS NULL
      )
      SELECT
        customer_key,
        customer_id,
        customer_name,
        MAX(created_at)::text AS last_purchase_at
      FROM sales
      GROUP BY customer_key, customer_id, customer_name
      `,
      [businessId],
    );

    return rows.map((row: any) => ({
      customerKey: String(row.customer_key),
      customerId: row.customer_id ? String(row.customer_id) : null,
      customerName: String(row.customer_name || 'Walk-in'),
      lastPurchaseAt: String(row.last_purchase_at),
    }));
  }

  private toNumber(value: unknown): number {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : 0;
  }
}
