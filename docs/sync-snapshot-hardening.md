# Snapshot-Convergent Sync Hardening

This document captures the final hardening pass for Snapshot-Convergent Sync.

## What Was Added

### 1) Dual-client convergence E2E

- Scripted harness at `tests/e2e/snapshot-convergence.e2e.mjs`.
- Runner at `tests/e2e/run-snapshot-e2e.mjs` boots API on a random local port and executes the scenarios.
- Added npm script:
  - `npm run test:e2e:snapshot`
- Included in full e2e chain:
  - `npm run test:e2e`

The harness simulates two clients using separate SQLite DB files and runs sync through the shared `@autostock/core` `runSnapshotConvergentSync` engine.

Implemented scenarios:

1. Basic dual offline sales convergence.
2. Payment settles invoice debt.
3. Tombstone/void propagation without ghost rows.
4. Duplicate/retry idempotency, including 5 repeated stable sync cycles.
5. Partial push failure blocks snapshot pull and cursor advance, then recovery after fix.
6. Incremental/pagination boundary correctness (> `REMOTE_PAGE_SIZE`).

Convergence assertion compares row counts and SHA-256 table hashes across:

- `products`, `product_variants` (and category projection),
- `customers`,
- `sales`, `sale_items`, `invoices`,
- `payments`, payment allocation projection (`customer_ledger` payment refs),
- `stock_on_hand`,
- `businesses`/`payment_details` (settings projection),
- `dashboard_stats`,
- `domain_versions`.

Ignored device-local-only tables:

- `sync_outbox`,
- sync state timestamps,
- `snapshot_cache`,
- `sync_diagnostic_reports`.

### 2) Client integrity checks and invariants

Desktop and mobile sync engines now enforce after each domain apply:

- checksum verification (`meta.checksum` vs local recompute),
- row-count verification (`meta.rowCount` or derived expected count vs local count),
- fail-fast behavior:
  - set sync error as `Integrity failure: domain <domain>`,
  - persist detailed `sync_diagnostic_reports`,
  - do not advance cursor on failure.

Post-apply invariant checks:

- no orphan `sale_items` to missing `sales`,
- no orphan payment allocation references (`customer_ledger` `reference_type='payment'` without matching payment/invoice),
- `stock_on_hand` coverage for active SKUs,
- negative stock guard when `allow_oversell = false`,
- customer `credit_balance` consistency against ledger sums.

Diagnostics payload includes:

- `syncAttemptId`,
- `serverCursor`,
- per-domain integrity fields:
  - `version`, `generatedAt`,
  - `expectedChecksum`, `computedChecksum`,
  - `expectedRowCount`, `actualRowCount`,
  - `applyDurationMs`, `status`, `error`,
- invariant `sampleIds` (max 50).

Desktop export and mobile share include these fields through persisted report JSON.

### 3) Legacy read-path enforcement

Read-model helper APIs were added and used on key flows:

- `getStockOnHand(skuId)` reads `stock_on_hand`,
- `getDashboardStats()` reads `dashboard_stats`,
- `getCustomerBalance(customerId)` reads read model state.

Guardrails were added:

- Desktop: `apps/desktop/src/lib/snapshot-read-guard.ts`
- Mobile: `apps/mobile/src/lib/snapshot-read-guard.ts`

Behavior in snapshot mode:

- dev: throw on legacy path usage,
- prod: log error and return safe fallback.

Guarded legacy paths include:

- desktop/mobile analytics helpers (`apps/*/src/lib/analytics.ts`),
- desktop valuation report path (`apps/desktop/src/pages/reports/ReportsPage.tsx`) now blocked in snapshot mode with explicit UI message.

### 4) Rollout defaults and diagnostics telemetry

Rollout domain defaults are phase-based when `SNAPSHOT_DOMAINS` is unset:

- Phase 1: `inventory`, `settings`
- Phase 2: `inventory`, `settings`, `sales`, `payments`
- Phase 3: Phase 2 + `customers`
- Phase 4: Phase 3 + `catalog`

Server diagnostics (`/internal/sync/diagnostics`) now include:

- last 24h snapshot request stats per domain (total/success/error/p95 latency),
- last 24h snapshot generation errors,
- last 24h event apply failure rates by event type.

## How To Run

### Snapshot convergence e2e only

```bash
npm run test:e2e:snapshot
```

### Full e2e chain

```bash
npm run test:e2e
```

Optional env flags:

- `SYNC_SNAPSHOT_MODE=1`
- `SNAPSHOT_DOMAINS=inventory,settings,sales,payments,customers,catalog`
- `SNAPSHOT_ROLLOUT_PHASE=1|2|3|4`

Client-side equivalents:

- Desktop may also read `VITE_SYNC_SNAPSHOT_MODE`, `VITE_SNAPSHOT_DOMAINS`, `VITE_SNAPSHOT_ROLLOUT_PHASE`.
- Mobile may also read `EXPO_PUBLIC_SYNC_SNAPSHOT_MODE`, `EXPO_PUBLIC_SNAPSHOT_DOMAINS`, `EXPO_PUBLIC_SNAPSHOT_ROLLOUT_PHASE`.

## Mismatch Investigation Playbook

1. Open latest `sync_diagnostic_reports` row and inspect:
   - `domainIntegrity` failures,
   - `invariants` failures and `sampleIds`.
2. If checksum mismatch:
   - compare server domain snapshot payload for the same `domain/version`,
   - recompute local normalized payload checksum,
   - verify tombstone handling for that domain.
3. If row-count mismatch:
   - compare expected table set for that domain,
   - validate upsert/delete paths and domain tombstone application.
4. If invariant failure:
   - use `sampleIds` to query local rows and identify missing parent/ref rows.
5. Query `/internal/sync/diagnostics` for:
   - recent snapshot generation errors,
   - elevated event reject/conflict rates by event type.

## Rollout Notes

- Keep `SYNC_SNAPSHOT_MODE` enabled only for cohorts under active monitoring.
- Advance `SNAPSHOT_ROLLOUT_PHASE` gradually.
- Prefer explicit `SNAPSHOT_DOMAINS` only for temporary overrides or incident response.
