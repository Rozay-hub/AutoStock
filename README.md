# AutoStock Monorepo

AutoStock is an offline-first inventory and sales system for auto-parts businesses, with shared sync across:

- Windows Desktop (`apps/desktop`) - Electron + React + Vite + local SQLite (`sql.js`)
- Android Mobile (`apps/mobile`) - Expo React Native + local SQLite (`expo-sqlite`)
- Backend API (`apps/api`) - NestJS + Postgres (deployed on Railway)

## Core Features

- Owner and Employee authentication
- Offline-first local data entry (sales, inventory, products, sets, engine types)
- Event-based multi-device sync (`/sync`) with idempotent apply via event IDs
- Revenue/profit reporting and dashboard metrics
- Reconciliation support for negative stock (offline oversell allowed)

## Monorepo Structure

```text
apps/
  api/         NestJS API
  desktop/     Electron desktop app
  mobile/      Expo React Native mobile app
packages/
  core/        Shared event/domain helpers
  schema/      Shared contracts/types
tests/
  e2e/         API e2e tests
```

## Production Backend

API base URL (used by desktop + mobile):

`https://autostockapi-production.up.railway.app`

Required backend env vars (Railway):

- `DATABASE_URL`
- `JWT_ACCESS_SECRET`
- `JWT_REFRESH_SECRET`
- `CORS_ORIGINS`

## Local Development

Prerequisites:

- Node.js 20+
- npm 10+
- Android device/emulator for mobile testing

Install dependencies:

```bash
npm install
cd apps/mobile && npm install
```

### Run Desktop (Dev)

From repo root:

```bash
npm run dev:desktop
```

### Run Mobile (Dev - Expo Go)

From repo root:

```bash
npm run dev:mobile
```

Or from mobile app directory:

```bash
cd apps/mobile
npx expo start
```

Make sure mobile API URL points to Railway:

- `EXPO_PUBLIC_API_URL=https://autostockapi-production.up.railway.app`

### Run API (Optional local API work)

```bash
npm run dev:api
```

## Build & Packaging

### Desktop Production Installer (Squirrel.Windows, via Electron Forge)

From `apps/desktop`:

```bash
npm run make
```

This runs `electron-forge make`, which compiles the app and packages it via `@electron-forge/maker-squirrel`
(config in `apps/desktop/forge.config.js`).

Output:

- `apps/desktop/out/make/squirrel.windows/x64/AutoStock-Setup.exe` (plus the generated `.nupkg`/`RELEASES` files
  Squirrel needs for auto-update)

### Mobile APK (EAS)

From `apps/mobile`:

```bash
npx eas build -p android --profile preview --non-interactive
```

Then get build link:

```bash
npx eas build:list --platform android --limit 1 --non-interactive
```

## Sync Model (High Level)

1. User logs in online at least once.
2. Local mutations create outbox events (`sync_outbox`).
3. Clients push events to `/sync` with `business_id`, `device_id`, `cursor`.
4. Server acknowledges accepted sequence and returns remote events.
5. Clients apply remote events locally, tracking `applied_events` for idempotency.

## Testing Checklist (Manual)

- Desktop owner creates products/sets/sales -> mobile sync reflects changes.
- Mobile employee creates offline sales -> desktop pulls after reconnect.
- Repeated sync does not create duplicate rows.
- Revenue and profit values remain coherent across desktop/mobile dashboards.

## Notes

- Docker is not required for normal app usage.
- The deployed Railway backend + Railway Postgres are the source of truth.
- Desktop and mobile both support offline operation after first successful online login.
