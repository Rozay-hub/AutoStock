# AutoStock Sync V5

## Scope
V5 upgrades sync reliability, visibility, and self-healing while preserving the existing event-based outbox architecture and server idempotency by `event_id`.

## Sync States
- `pending`: queued and ready to send.
- `sending`: currently in-flight to server.
- `sent`: server acknowledged (`applied` or `duplicate`), then cleaned from outbox.
- `failed`: send failed or rejected (with error metadata).
- `blocked`: conflict detected, waiting for user resolution.

Status source:
- Desktop/Mobile read from local `sync_outbox`, `conflict_cases`, and `sync_state`.
- Sync indicator states:
  - Synced: online, no pending/failed/conflicts.
  - Syncing: active sync job or pending sends.
  - Error: failed or blocked/conflict items exist.
  - Offline: network unavailable.

## Local Schema Additions
- `sync_outbox` adds:
  - `next_retry_at`, `last_attempt_at`
  - `last_error_code`, `last_error_message`
  - `server_ack_at`, `correlation_id`
  - expanded status check to include `sending`, `blocked`
- `sync_state` adds:
  - `last_attempted_sync_at`, `last_successful_sync_at`, `last_cursor`
  - `low_bandwidth_mode`
  - `sync_lock_token`, `sync_lock_acquired_at`
  - `last_sync_error`
- New tables:
  - `conflict_cases`
  - `sync_activity_log`

## Retry Policy
- Base: `5s`
- Factor: `2x`
- Max: `5m`
- Jitter: `+/-20%`
- Retry only when online.
- `4xx` validation/forbidden style rejections are non-auto-retry (manual retry only).
- Stuck `sending` events older than threshold are reset to `failed` with retry schedule.

## Push/Pull Flow
1. Client marks ready events `sending`.
2. Client posts `/sync` (legacy compatible) and consumes per-event `results`.
3. Result handling:
   - `applied|duplicate` -> `sent` + activity log
   - `rejected` -> `failed` (retryable or manual)
   - `conflict` -> `blocked` + `conflict_cases` row
4. Pull events are applied locally and logged to `sync_activity_log`.
5. `last_successful_sync_at` updates only when no ready/failed items remain after cycle.

## Conflict Flow
Backend:
- New endpoints:
  - `POST /sync/events`
  - `GET /sync/changes`
- Existing `POST /sync` kept for compatibility and now includes `results`.
- Conflict checks for:
  - `PRODUCT_UPDATED`
  - `INVENTORY_MOVEMENT_CREATED`
  - `CUSTOMER_UPDATED`
- Uses client last-seen timestamps from payload (`client_last_seen_updated_at` / `base_updated_at`) against latest server event snapshot.

Client:
- On conflict: outbox event becomes `blocked`, case stored in `conflict_cases`.
- User must choose:
  - `Keep Local`: creates forced replacement event (`force=true`) with new `event_id` and correlation to original.
  - `Keep Server`: drops local event and applies server snapshot locally.
  - `Merge`: current implementation routes through forced resend path for supported entities.

## Repair Sync
Repair action executes:
1. Outbox integrity check (invalid IDs/types removed).
2. Stuck `sending` reset to retryable `failed`.
3. Sync run with forced pull.
4. Local invariant reconcile (`products.quantity` recalculated from variants).
5. Report returned:
   - retried events
   - still failing events
   - conflicts found
   - invalid events removed
   - stuck-sending resets

## Notes
- Existing module/table/service names were preserved where possible.
- `/sync` remains backward compatible for older clients while exposing V5 result metadata.
