import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const baseUrl = process.env.API_BASE_URL || 'http://localhost:3000';

function log(step) {
  console.log(`[api-e2e] ${step}`);
}

async function post(path, body, token) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }

  return { status: res.status, json };
}

async function get(path, token) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'GET',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });

  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }

  return { status: res.status, json };
}

async function run() {
  const suffix = crypto.randomUUID().slice(0, 8);
  const email = `owner.e2e.${suffix}@example.com`;
  const password = 'password123';
  const deviceId = `e2e-device-${suffix}`;

  log('register owner');
  const register = await post('/auth/register/owner', {
    business_name: `AutoStock E2E ${suffix}`,
    full_name: 'E2E Owner',
    email,
    password,
    device_id: deviceId,
  });

  assert.equal(register.status, 201, `register failed: ${JSON.stringify(register.json)}`);
  assert.ok(register.json.access_token, 'register missing access_token');
  assert.ok(register.json.refresh_token, 'register missing refresh_token');
  assert.equal(register.json.user_profile.role, 'owner', 'register role mismatch');

  log('login owner');
  const login = await post('/auth/login', {
    email_or_phone: email,
    password,
    device_id: deviceId,
  });

  assert.equal(login.status, 201, `login failed: ${JSON.stringify(login.json)}`);
  assert.ok(login.json.access_token, 'login missing access_token');

  log('sync empty batch');
  const sync = await post('/sync', {
    business_id: login.json.user_profile.business_id,
    device_id: deviceId,
    cursor: '0',
    events: [],
  }, login.json.access_token);

  assert.equal(sync.status, 201, `sync failed: ${JSON.stringify(sync.json)}`);
  assert.equal(sync.json.ack.last_seq_accepted, 0, 'unexpected ack for empty sync');
  assert.ok(Array.isArray(sync.json.events), 'sync events must be array');

  log('list devices');
  const devices = await get('/auth/devices', login.json.access_token);
  assert.equal(devices.status, 200, `devices list failed: ${JSON.stringify(devices.json)}`);
  assert.ok(Array.isArray(devices.json), 'devices list payload must be array');
  const currentDevice = devices.json.find((d) => d.device_id === deviceId);
  assert.ok(currentDevice, 'current device should exist in registry');
  assert.equal(Boolean(currentDevice.is_revoked), false, 'current device should start active');

  log('revoke device');
  const revoke = await post('/auth/devices/revoke', {
    device_id: deviceId,
    reason: 'e2e test',
    requester_device_id: deviceId,
  }, login.json.access_token);
  assert.equal(revoke.status, 201, `revoke failed: ${JSON.stringify(revoke.json)}`);
  assert.equal(revoke.json.success, true, 'revoke response success expected');

  log('sync rejected for revoked device');
  const revokedSync = await post('/sync', {
    business_id: login.json.user_profile.business_id,
    device_id: deviceId,
    cursor: sync.json.cursor || '0',
    events: [],
  }, login.json.access_token);
  assert.equal(revokedSync.status, 403, `revoked sync should fail: ${JSON.stringify(revokedSync.json)}`);

  log('PASS');
}

run().catch((err) => {
  console.error('[api-e2e] FAIL', err);
  process.exit(1);
});
