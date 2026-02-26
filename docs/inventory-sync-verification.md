# Inventory Sync Verification Script

This script validates inventory convergence and idempotency across Desktop and Mobile after the sync fixes.

## Preconditions

- Same business account logged in on:
  - Desktop app
  - Mobile app
- Both devices have Sync Center access.
- Pick one product variant to test, for example:
  - Product: `Engine Oil`
  - Variant label: `STD`
- Record starting quantity from both devices.

## Test 1: Single Device Offline Sales

1. On Mobile, disable network.
2. Create 3 sales for the same SKU (for example `-1` each).
3. Confirm Mobile quantity decreases immediately.
4. Re-enable network on Mobile and run `Sync now`.
5. On Desktop, run `Sync now`.
6. Open Sync Center -> `Inventory` tab on both devices.

Expected:
- Desktop qty matches Mobile qty for that SKU.
- Both match server truth.
- Re-running sync does not change qty again.

## Test 2: Two Devices Sequential Edits

1. On Desktop, receive stock `+10` for a SKU, then sync Desktop.
2. On Mobile, go offline and sell `-3` for same SKU.
3. Re-enable Mobile network and sync Mobile.
4. Sync Desktop.

Expected:
- Both devices converge to `+7` net effect for that sequence.
- `last deltas` in Inventory diagnostics show matching movement history.

## Test 3: Void/Return Correction

1. On Desktop, sell `-2` and sync.
2. On Mobile, void/return `+2` for the same sale path and sync.
3. Sync Desktop.

Expected:
- Quantity returns to original baseline.
- No phantom negative-stock indicator remains.

## Test 4: Repeated Sync Idempotency

1. After convergence, run sync 5 times on Mobile.
2. Run sync 5 times on Desktop.
3. Inspect Inventory diagnostics on both devices.

Expected:
- Qty does not drift after first convergence.
- `Applied events` count may grow only with new events, not from re-applies.
- `Drift products` remains `0` (or unchanged if unrelated legacy drift exists).

## Diagnostics to Capture

For each test, capture on both devices:

1. Sync Center summary:
   - Last successful sync
   - Pending/failed/conflict counts
2. Inventory diagnostics:
   - Qty on hand for tested SKU
   - Last deltas for tested SKU
   - Drift products count
   - Applied events count
   - Ledger rows count

If a mismatch appears:

1. Capture screenshot of `Inventory` tab on both devices.
2. Capture recent sync activity logs.
3. Record tested SKU and exact timestamps.
