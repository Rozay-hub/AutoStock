# AutoStock V4 Baseline Snapshot

Date: 2026-02-21T18:19:45.9430127+01:00  
Scope: Desktop + Mobile pre-change runtime baseline for V4 UI architecture pass

## Runtime State

- Desktop dev server started (`npm run dev -w apps/desktop`)
  - Vite port detected: `5173`
  - Electron processes detected during baseline session
- Mobile Expo dev server started (`npx expo start`)
  - Metro port detected: `8081`

## Baseline Logs Saved

- `desktop-dev-live.log`
  - Observed repeated sync loop calls:
    - `syncNow: 0 pending outbox events`
    - `/sync response status=201 ack=0 remote_events=0`
- `expo-dev-live.log`
  - Observed Metro startup for mobile app

## Baseline Behavior Verification

Because this session is terminal-only, interactive UI actions (tap/click flows) cannot be fully executed from here.

- Login works: `MANUAL VERIFICATION REQUIRED`
- Sale creation works: `MANUAL VERIFICATION REQUIRED`
- Sync works: `PARTIALLY VERIFIED FROM LOGS` (desktop sync loop active with 201 responses)
- Inventory updates work: `MANUAL VERIFICATION REQUIRED`

## Screenshots

- `MANUAL CAPTURE REQUIRED` from desktop and mobile simulator/device for:
  - Login screen
  - New Sale flow
  - Inventory update flow
  - Sync indicator states

