# AutoStock Mobile

Expo React Native mobile shell with `expo-sqlite` local storage and API bootstrap calls.

## Run

1. Install workspace deps from repo root:
   `npm install`
2. Start mobile app:
   `npm run dev:mobile`

## API URL

Set `EXPO_PUBLIC_API_URL` before launch (defaults to `http://localhost:3000`):

`$env:EXPO_PUBLIC_API_URL="http://localhost:3000"`

## Current Scope

- Local SQLite initialization (`sync_*` tables via `@autostock/schema`)
- Owner registration call to `/auth/register/owner`
- Baseline app shell for next screens (inventory, sales, sync)
