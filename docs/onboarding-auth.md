# AutoStock v6 — Onboarding & Auth Documentation

## Overview

v6 adds a guided onboarding wizard and enhanced auth flows to get new shops to "first value" in 10-20 minutes. The system supports offline-first multi-device usage with a 30-day offline login window.

---

## Architecture

### Platforms
- **Desktop**: Electron + React + SQLite (sql.js/WASM)
- **Mobile**: Expo React Native + expo-sqlite
- **API**: NestJS + TypeORM + PostgreSQL

### Auth Token Flow
```
Signup/Login (online) → Server returns access_token + refresh_token
→ Tokens cached locally (cached_auth table) for offline fallback
→ Device registered with server (device_registry table)
→ 30-day session window for offline login
```

---

## Auth Flows

### 1. App Launch Decision Tree

```
App launches
├── No local auth token → Show auth screens (Login / Signup)
├── Token exists + online → Validate with server
│   ├── Valid → Enter app (check onboarding)
│   ├── Invalid → Force sign out, show login
│   └── DEVICE_REVOKED → Show revocation screen
└── Token exists + offline
    ├── last_online_auth_at <= 30 days → Allow offline login
    └── last_online_auth_at > 30 days → Require online signin
```

### 2. Signup (Owner)

**Screens**: Create Account → (auto) Create Business → (auto) Register Device

**Fields**:
- Full Name, Email/Phone, Password, Business Name

**Flow**:
1. POST `/auth/register/owner` with device_id + device_name
2. Server creates business + user + device_registry entry
3. Returns access_token, refresh_token, user_profile, business_name
4. Client caches auth, initializes local DB
5. Redirects to onboarding wizard

### 3. Signin

**Screens**: Sign In (Email/Phone + Password)

**Flow**:
1. Try online: POST `/auth/login` with device_id + device_name
2. If offline: validate against cached_auth (30-day TTL)
3. Device auto-registered/updated on successful online login

### 4. Forgot Password

- Online-only: POST `/auth/forgot-password`
- Server acknowledges without revealing if account exists
- Desktop: `/forgot-password` route
- Mobile: TODO (link from login screen)

### 5. Sign Out

- Clears tokens and session
- Local DB remains but is "locked" (requires re-login)
- cached_auth preserved for offline re-login with same credentials

### 6. Device Revocation

**Owner can**:
- View all registered devices: GET `/auth/devices`
- Revoke a device: POST `/auth/devices/revoke`

**Revoked device behavior**:
- Server returns DEVICE_REVOKED error on auth/sync calls
- Client shows blocking "Device Revoked" screen
- Desktop: allows backup export before blocking
- No further app usage until re-authorized

---

## Onboarding Wizard

### Trigger Conditions
- After owner signup (new business, onboarding_complete = 0)
- After signin when business has onboarding_complete = 0
- Manually from Settings (if re-run is needed)

### Steps (7 screens, 0-6)

| Step | Title | Required | Description |
|------|-------|----------|-------------|
| 0 | Welcome | - | Explains offline-first, offers "Start" or "Restore from backup" |
| 1 | Business Basics | Yes | Edit business name, allow oversell toggle, shows currency (NGN) |
| 2 | Add First Product | Yes | Product name, type, engine type, price, cost, initial stock |
| 3 | Add First Customer | No | Customer name + phone (can skip) |
| 4 | Record First Sale | Yes | Sells the product created in step 2, shows stock/revenue update |
| 5 | Sync & Offline | Info | Education screen about online/offline/multi-device sync |
| 6 | Backup | Recommended | Prompts backup creation, offers "Remind me later" |

### Completion
- Sets `onboarding_complete = 1` on the business record
- Redirects to dashboard (owner) or sales (employee)

---

## API Endpoints

### Auth
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/auth/login` | No | Login with email/phone + password + device_id |
| POST | `/auth/register/owner` | No | Owner signup (creates business) |
| POST | `/auth/register` | No | Employee signup (requires invite code) |
| POST | `/auth/refresh` | No | Refresh access token |
| POST | `/auth/forgot-password` | No | Initiate password reset |
| GET | `/auth/me` | JWT | Get current user profile |
| GET | `/auth/devices` | JWT (owner) | List registered devices |
| POST | `/auth/devices/revoke` | JWT (owner) | Revoke a device |

### Request/Response Examples

**Login Request**:
```json
{
  "email_or_phone": "user@example.com",
  "password": "secret123",
  "device_id": "uuid-v4",
  "device_name": "DESKTOP-ABC-win32"
}
```

**Login Response**:
```json
{
  "access_token": "jwt...",
  "refresh_token": "uuid-uuid",
  "user_profile": {
    "id": "uuid",
    "business_id": "uuid",
    "full_name": "Rozay",
    "email": "user@example.com",
    "phone": null,
    "role": "owner"
  },
  "business_name": "Rozay Auto Parts",
  "server_time": "2026-02-26T10:00:00.000Z",
  "token_expires_at": "2026-02-26T10:15:00.000Z"
}
```

---

## Database Changes

### SQLite Migration 026 (Desktop + Mobile)
```sql
ALTER TABLE businesses ADD COLUMN onboarding_complete INTEGER DEFAULT 0;
ALTER TABLE businesses ADD COLUMN backup_nag_snooze_until TEXT;

CREATE TABLE IF NOT EXISTS local_settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
```

### PostgreSQL (API — auto-synced via TypeORM)
- `device_registry.device_name` already exists (nullable varchar)
- Business entity: no changes needed (onboarding_complete is client-only)

---

## File Changes Summary

### Desktop (`apps/desktop/`)
| File | Change |
|------|--------|
| `electron/database/index.ts` | Migration 026, DB namespacing (per-business files), legacy migration, switchDatabase() |
| `electron/main.ts` | DB switch on login/register, business:list/switch IPC handlers |
| `electron/preload.ts` | Exposed business.list/activeId/switchTo APIs |
| `electron/sync-engine.ts` | Device name in login/register API calls |
| `src/vite-env.d.ts` | Added business API type declarations |
| `src/App.tsx` | Onboarding route, forgot-password route, device revoked handler |
| `src/components/layout/AppLayout.tsx` | Switch Business button + modal in sidebar |
| `src/pages/onboarding/OnboardingWizard.tsx` | **NEW** — 7-step wizard component |
| `src/pages/auth/ForgotPasswordPage.tsx` | **NEW** — forgot password form |
| `src/pages/auth/DeviceRevokedScreen.tsx` | **NEW** — revocation blocking screen |
| `src/pages/auth/LoginPage.tsx` | Added "Forgot password?" link |

### Mobile (`apps/mobile/`)
| File | Change |
|------|--------|
| `App.tsx` | Onboarding nav check, device revoked handler |
| `src/lib/db.ts` | DB namespacing (per-business files), registry DB, switchDatabase(), legacy migration |
| `src/lib/auth.ts` | Device name + switchDatabase() on login/register |
| `src/screens/OnboardingWizardScreen.tsx` | **NEW** — 7-step wizard (React Native) |
| `src/screens/DeviceRevokedScreen.tsx` | **NEW** — revocation blocking screen |

### API (`apps/api/`)
| File | Change |
|------|--------|
| `src/auth/auth.controller.ts` | forgot-password, reset-password, GET /me endpoints |
| `src/auth/auth.service.ts` | forgotPassword() with Resend email, resetPassword(), getMe() |
| `src/auth/auth.dto.ts` | ForgotPasswordDto, ResetPasswordDto, device_name fields |
| `src/auth/auth.module.ts` | Added PasswordResetTokenEntity, EmailService |
| `src/auth/email.service.ts` | **NEW** — Resend email integration |
| `src/entities/password-reset-token.entity.ts` | **NEW** — password_reset_tokens table |
| `src/entities/index.ts` | Exported PasswordResetTokenEntity |

---

## How to Run Locally

### Desktop
```bash
cd apps/desktop
npm run dev
```

### Mobile
```bash
cd apps/mobile
npx expo start
```

### API
```bash
cd apps/api
npm run start:dev
```

---

## Manual QA Checklist

### Auth
- [ ] Owner signup creates account + business, redirects to onboarding
- [ ] Signin works online, falls back to offline
- [ ] Offline login rejected after 30 days
- [ ] "Forgot password" shows success message after submit
- [ ] Device name appears in device management list
- [ ] Revoking a device shows blocking screen on revoked device
- [ ] Sign out clears session, preserves local DB

### Onboarding Wizard
- [ ] Wizard appears after fresh owner signup
- [ ] Wizard appears after signin to un-onboarded business
- [ ] Step 0: Welcome screen shows, "Start" advances
- [ ] Step 1: Business name saves, oversell toggle works
- [ ] Step 2: Product created with variants and stock
- [ ] Step 3: Customer creation optional (skip works)
- [ ] Step 4: Sale recorded, stock decremented, revenue shown
- [ ] Step 5: Sync status displayed correctly
- [ ] Step 6: Backup prompt shown, "Remind me later" works
- [ ] Completing wizard sets onboarding_complete = 1
- [ ] Dashboard loads after wizard completion
- [ ] Wizard does NOT show again after completion

### Multi-Device
- [ ] Second device login prompts device registration
- [ ] Device appears in owner's device list
- [ ] Revoking device blocks it

---

## Password Reset (Resend Email)

### Flow
1. User submits email via `POST /auth/forgot-password`
2. Server generates a bcrypt-hashed token stored in `password_reset_tokens` table (1-hour TTL)
3. Plain token sent via Resend email to the user's email address
4. User clicks reset link → `POST /auth/reset-password` with `{ token, new_password }`
5. Server verifies token hash, updates password, marks token as used

### Environment Variables
| Variable | Description | Default |
|----------|-------------|---------|
| `RESEND_API_KEY` | Resend API key for sending emails | None (logs to console in dev) |
| `RESEND_FROM` | Sender address | `AutoStock <noreply@autostock.app>` |
| `APP_URL` | Base URL for reset links | `https://autostock.app` |

### API Endpoints
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/auth/forgot-password` | No | Request password reset email |
| POST | `/auth/reset-password` | No | Reset password with token |

---

## Business Switching (DB Namespacing)

### Architecture
Each business gets its own SQLite database file, enabling clean data isolation and multi-business support.

**Desktop**: `{userData}/databases/autostock_{business_id}.db`
**Mobile**: `autostock_{business_id}.db` (via expo-sqlite)

### Registry
- **Desktop**: `{userData}/db-registry.json` tracks `{ businesses: [...], lastBusinessId }`
- **Mobile**: `autostock-registry.db` SQLite database with `business_registry` and `registry_state` tables

### Legacy Migration
On first launch after upgrade:
1. Detects existing `autostock.db` (desktop) or `autostock-mobile.db` (mobile)
2. Reads the business ID from the `businesses` table
3. Copies/registers the DB under the new namespaced filename
4. Renames legacy file to `*.migrated` (desktop) or marks as migrated (mobile)

### Business Switch Flow
1. Owner clicks "Switch Business" in sidebar
2. Modal shows all registered businesses from registry
3. Selecting a business: saves current DB → closes it → opens new DB → reloads app
4. On mobile: `switchDatabase(businessId)` swaps the module-level `db` variable

### Auto-Switch on Login
- After successful login/signup, the app automatically switches to the business-specific DB
- Desktop: `main.ts` calls `switchDatabase()` in auth IPC handlers
- Mobile: `auth.ts` calls `switchDatabase()` before caching auth data

---

## Known Limitations

1. **Forgot password via SMS**: Only email-based reset is supported. Phone-based reset requires an SMS provider.
2. **Backup on mobile**: The backup prompt in the wizard uses "Remind me later" only. Full backup/restore via share sheet is available in Settings.
3. **Device naming**: Desktop auto-generates from hostname + platform. Mobile uses `Mobile-{platform}`. Custom naming is possible via the API but no UI for renaming yet.
4. **Onboarding re-run**: No explicit "Run Setup Wizard again" button in settings yet. Can be triggered by manually setting `onboarding_complete = 0` in the database.
5. **Business switching on mobile**: No UI button yet — switching happens automatically on login. A settings screen option can be added later.
