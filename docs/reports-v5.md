# AutoStock V5 Advanced Reports Suite

## Scope
AutoStock V5 adds a new reports suite with six reports:

1. Revenue Report
2. Profit Analysis
3. Inventory Valuation (WAC MVP)
4. Inventory Turnover
5. Product Performance
6. Customer Analytics

## Backend Design
- Module: `apps/api/src/reports`
- Endpoints:
  - `GET /reports/revenue`
  - `GET /reports/profit`
  - `GET /reports/valuation`
  - `GET /reports/turnover`
  - `GET /reports/product-performance`
  - `GET /reports/customer-analytics`
- Security: authenticated + owner role (`JwtAuthGuard` + `RolesGuard`)
- Response shape:

```json
{
  "meta": {
    "reportType": "revenue",
    "generatedAt": "2026-02-23T12:00:00.000Z",
    "filters": {},
    "currency": "NGN"
  },
  "kpis": {},
  "series": {},
  "tables": {}
}
```

## Schema Mapping Notes
The current server source-of-truth data is stored in `event_log` payloads (event-based sync), not normalized sales/product/report tables.

Report queries map logical entities from events:
- Sales/orders/invoices: `SALE_CREATED`, `SALE_RETURNED`, `SALE_VOIDED`
- Products/categories/costs: `PRODUCT_CREATED`, `PRODUCT_UPDATED`
- Variants: `PRODUCT_VARIANT_CREATED`, `PRODUCT_VARIANT_UPDATED`
- Inventory flow: `INVENTORY_MOVEMENT_CREATED`
- Customers: `CUSTOMER_CREATED`, `CUSTOMER_UPDATED`

Category mapping (MVP):
- Uses product `type` from product events (`main`, `conrod`, `other`)
- `set` category is derived from sale item rows that reference sets

## Performance
Added backend indexes for report workloads:
- `(business_id, event_type, created_at DESC)`
- expression indexes on payload sale/product/variant IDs
- payload GIN index for JSONB acceleration

## Offline Snapshot Cache
Implemented on desktop + mobile local SQLite:

```sql
report_snapshots(
  id TEXT PRIMARY KEY,
  report_type TEXT NOT NULL,
  filter_hash TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
)
```

Index:
- `(report_type, filter_hash, generated_at DESC)`

Filter-state persistence table:

```sql
report_filter_state(
  report_type TEXT PRIMARY KEY,
  filters_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
)
```

Retention:
- Last 20 snapshots per `report_type`

Behavior:
1. Online success: fetch server report -> render -> persist snapshot.
2. Offline/failure: fallback to latest matching snapshot, then latest report snapshot.
3. Banner indicates cached/offline mode with snapshot timestamp.

## UI Notes
- Desktop:
  - Sidebar `Reports` now opens a Reports Center page.
  - Report detail pages support shared filters, refresh, offline fallback, and CSV export.
- Mobile:
  - Reports screen updated to Reports Center + report detail mode.
  - Export is intentionally desktop-only.

