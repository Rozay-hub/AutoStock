import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { sha256Hex } from '@autostock/core';
import { query, getOne, run, generateUUID, ensureDefaultVariantLabelsForBusiness, switchDatabase } from './db';
import { getApiUrl } from './api';
import { setTokens, clearTokens, getDeviceId, startAutoSync, stopAutoSync } from './sync-engine';

function getDefaultDeviceName(): string {
  return `Mobile-${Platform.OS}`;
}

export interface UserProfile {
  id: string;
  business_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  role: 'owner' | 'employee';
}

export interface AuthState {
  user: UserProfile | null;
  businessId: string | null;
  businessName: string | null;
  isOffline: boolean;
}

export async function loginOnline(emailOrPhone: string, password: string): Promise<AuthState> {
  const deviceId = getDeviceId();

  const res = await fetch(`${getApiUrl()}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email_or_phone: emailOrPhone, password, device_id: deviceId, device_name: getDefaultDeviceName() }),
  });

  if (!res.ok) {
    const err: any = await res.json().catch(() => ({ message: 'Login failed' }));
    throw new Error(err.message || 'Login failed');
  }

  const data: any = await res.json();
  await setTokens(data.access_token, data.refresh_token);

  // Switch to business-specific database
  switchDatabase(data.user_profile.business_id, data.business_name || 'My Business');

  // Cache auth for offline
  const simpleHash = await hashPassword(password);
  run(
    `INSERT OR REPLACE INTO cached_auth (id, user_id, business_id, user_profile_json, password_hash, last_online_login, refresh_token_encrypted, access_token_encrypted, token_expires_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [data.user_profile.id, data.user_profile.business_id, JSON.stringify(data.user_profile),
     simpleHash, new Date().toISOString(), data.refresh_token, data.access_token, data.token_expires_at]
  );

  // Ensure business exists locally
  const existing = getOne('SELECT 1 FROM businesses WHERE id = ?', [data.user_profile.business_id]);
  if (!existing) {
    run('INSERT INTO businesses (id, name) VALUES (?, ?)',
      [data.user_profile.business_id, data.business_name || 'My Business']);
  }
  ensureDefaultVariantLabelsForBusiness(data.user_profile.business_id);

  // Mark onboarding complete for returning owners (they already set up via server)
  run('UPDATE businesses SET onboarding_complete = 1 WHERE id = ?', [data.user_profile.business_id]);

  // Ensure user exists locally
  const existingUser = getOne('SELECT 1 FROM users WHERE id = ?', [data.user_profile.id]);
  if (!existingUser) {
    run('INSERT INTO users (id, business_id, full_name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [data.user_profile.id, data.user_profile.business_id, data.user_profile.full_name,
       data.user_profile.email, data.user_profile.phone, simpleHash, data.user_profile.role]);
  }

  startAutoSync();

  return {
    user: data.user_profile,
    businessId: data.user_profile.business_id,
    businessName: data.business_name || 'My Business',
    isOffline: false,
  };
}

export async function registerOwnerOnline(params: {
  businessName: string; fullName: string; email: string; phone: string; password: string;
}): Promise<AuthState> {
  const deviceId = getDeviceId();

  const res = await fetch(`${getApiUrl()}/auth/register/owner`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      business_name: params.businessName, full_name: params.fullName,
      email: params.email || undefined, phone: params.phone || undefined,
      password: params.password, device_id: deviceId, device_name: getDefaultDeviceName(),
    }),
  });

  if (!res.ok) {
    const err: any = await res.json().catch(() => ({ message: 'Registration failed' }));
    throw new Error(err.message || 'Registration failed');
  }

  const data: any = await res.json();
  await setTokens(data.access_token, data.refresh_token);

  // Switch to business-specific database
  switchDatabase(data.user_profile.business_id, params.businessName);

  const simpleHash = await hashPassword(params.password);

  // Create business + user locally
  // Upsert, never REPLACE: REPLACE deletes the row and resets the shop's settings.
  run('INSERT INTO businesses (id, name) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name',
    [data.user_profile.business_id, params.businessName]);
  ensureDefaultVariantLabelsForBusiness(data.user_profile.business_id);
  run('INSERT OR REPLACE INTO users (id, business_id, full_name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [data.user_profile.id, data.user_profile.business_id, data.user_profile.full_name,
     data.user_profile.email, data.user_profile.phone, simpleHash, 'owner']);

  // Cache auth
  run(
    `INSERT OR REPLACE INTO cached_auth (id, user_id, business_id, user_profile_json, password_hash, last_online_login, refresh_token_encrypted, access_token_encrypted, token_expires_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [data.user_profile.id, data.user_profile.business_id, JSON.stringify(data.user_profile),
     simpleHash, new Date().toISOString(), data.refresh_token, data.access_token, data.token_expires_at]
  );

  startAutoSync();

  return {
    user: data.user_profile,
    businessId: data.user_profile.business_id,
    businessName: params.businessName,
    isOffline: false,
  };
}

export async function registerEmployeeOnline(params: {
  fullName: string; email: string; phone: string; password: string; inviteCode: string;
}): Promise<AuthState> {
  const deviceId = getDeviceId();

  const res = await fetch(`${getApiUrl()}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      full_name: params.fullName,
      email: params.email || undefined,
      phone: params.phone || undefined,
      password: params.password,
      invite_code: params.inviteCode.trim().toUpperCase(),
      device_id: deviceId,
    }),
  });

  if (!res.ok) {
    const err: any = await res.json().catch(() => ({ message: 'Registration failed' }));
    throw new Error(err.message || 'Registration failed');
  }

  const data: any = await res.json();
  await setTokens(data.access_token, data.refresh_token);

  // Switch to business-specific database
  switchDatabase(data.user_profile.business_id, data.business_name || 'My Business');

  const simpleHash = await hashPassword(params.password);

  // Upsert, never REPLACE: REPLACE deletes the row and resets the shop's settings.
  run('INSERT INTO businesses (id, name) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name',
    [data.user_profile.business_id, data.business_name || 'My Business']);
  ensureDefaultVariantLabelsForBusiness(data.user_profile.business_id);
  run('INSERT OR REPLACE INTO users (id, business_id, full_name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [data.user_profile.id, data.user_profile.business_id, data.user_profile.full_name,
     data.user_profile.email, data.user_profile.phone, simpleHash, 'employee']);

  run(
    `INSERT OR REPLACE INTO cached_auth (id, user_id, business_id, user_profile_json, password_hash, last_online_login, refresh_token_encrypted, access_token_encrypted, token_expires_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [data.user_profile.id, data.user_profile.business_id, JSON.stringify(data.user_profile),
     simpleHash, new Date().toISOString(), data.refresh_token, data.access_token, data.token_expires_at]
  );

  startAutoSync();

  return {
    user: data.user_profile,
    businessId: data.user_profile.business_id,
    businessName: data.business_name || 'My Business',
    isOffline: false,
  };
}

export function loginOffline(emailOrPhone: string, password: string): AuthState {
  const row = getOne<{ user_profile_json: string; password_hash: string; last_online_login: string }>(
    'SELECT user_profile_json, password_hash, last_online_login FROM cached_auth WHERE id = 1'
  );
  if (!row) throw new Error('No cached session. Connect to internet to sign in.');

  // Check 30-day expiry
  const lastLogin = new Date(row.last_online_login);
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  if (lastLogin < thirtyDaysAgo) throw new Error('Offline session expired. Connect to internet to sign in.');

  // Simple password check
  if (!verifyPassword(password, row.password_hash)) throw new Error('Invalid credentials');

  const profile: UserProfile = JSON.parse(row.user_profile_json);
  const localUser = getOne<{ is_active: number }>('SELECT is_active FROM users WHERE id = ?', [profile.id]);
  if (localUser && Number(localUser.is_active) !== 1) {
    throw new Error('Account deactivated. Contact your business owner.');
  }
  const business = getOne<{ name: string }>('SELECT name FROM businesses WHERE id = ?', [profile.business_id]);

  return {
    user: profile,
    businessId: profile.business_id,
    businessName: business?.name || 'My Business',
    isOffline: true,
  };
}

export function getCachedAuth(): AuthState | null {
  const row = getOne<{ user_profile_json: string; business_id: string }>(
    'SELECT user_profile_json, business_id FROM cached_auth WHERE id = 1'
  );
  if (!row) return null;
  const profile: UserProfile = JSON.parse(row.user_profile_json);
  const business = getOne<{ name: string }>('SELECT name FROM businesses WHERE id = ?', [row.business_id]);
  return { user: profile, businessId: row.business_id, businessName: business?.name || 'My Business', isOffline: true };
}

export async function logout(): Promise<void> {
  await clearTokens();
  stopAutoSync();
  // NOTE: We intentionally do NOT delete cached_auth here.
  // This allows re-login offline with the same credentials.
  // cached_auth is only overwritten on a new successful online login.
}

// Salted, iterated SHA-256 for the offline-login cache. There's no native bcrypt binding
// on RN without a custom dev client, so we stretch the pure-JS sha256Hex (already shared via
// @autostock/core for sync checksums) with a per-install random salt instead of a single round.
const HASH_ITERATIONS = 10000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function stretchedHash(password: string, saltHex: string, iterations: number): string {
  let value = sha256Hex(`${saltHex}:${password}`);
  for (let i = 1; i < iterations; i += 1) {
    value = sha256Hex(`${value}:${saltHex}`);
  }
  return value;
}

async function hashPassword(password: string): Promise<string> {
  const saltHex = bytesToHex(await Crypto.getRandomBytesAsync(16));
  const hash = stretchedHash(password, saltHex, HASH_ITERATIONS);
  return `pbkdf2js:${HASH_ITERATIONS}:${saltHex}:${hash}`;
}

function verifyPassword(password: string, hash: string): boolean {
  if (hash.startsWith('pbkdf2js:')) {
    const [, iterationsStr, saltHex, expected] = hash.split(':');
    const iterations = parseInt(iterationsStr, 10);
    return stretchedHash(password, saltHex, iterations) === expected;
  }
  if (hash.startsWith('simple:')) {
    // Legacy format from before this fix — reversible base64, kept only so existing
    // cached sessions can still verify offline. Upgraded to pbkdf2js on next online login.
    const encoded = btoa(password + ':autostock-salt-v1');
    return hash === `simple:${encoded}`;
  }
  // Fallback: if hash was set by desktop (bcrypt), we can't verify it on mobile.
  return false;
}
