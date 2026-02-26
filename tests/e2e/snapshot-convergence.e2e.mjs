import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const initSqlJs = require('sql.js');
const { runSnapshotConvergentSync } = require('../../packages/core/dist/snapshot-sync/engine.js');

const REMOTE_PAGE_SIZE = 500;
const ALL_SNAPSHOT_DOMAINS = ['settings', 'catalog', 'customers', 'sales', 'payments', 'inventory'];
const TMP_DIR = path.join(process.cwd(), 'tests', 'e2e', '.snapshot-convergence');
const baseUrl = process.env.API_BASE_URL || 'http://localhost:3000';

const TABLE_HASH_SPECS = [
  { name: 'products', sql: 'SELECT id, business_id, engine_type_id, name, type, price, cost_price, quantity, is_active FROM products ORDER BY id ASC' },
  { name: 'variants', sql: 'SELECT variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active FROM product_variants ORDER BY variant_id ASC' },
  { name: 'categories_projection', sql: 'SELECT type, COUNT(*) AS count FROM products GROUP BY type ORDER BY type ASC' },
  { name: 'customers', sql: 'SELECT id, business_id, name, phone, business_name, address, is_active, is_blocked, credit_limit, credit_balance FROM customers ORDER BY id ASC' },
  { name: 'sales', sql: 'SELECT id, business_id, customer_id, customer_name, subtotal, total, status, payment_method, created_by, created_by_name, created_by_role, created_at FROM sales ORDER BY id ASC' },
  { name: 'sale_items', sql: 'SELECT id, sale_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name FROM sale_items ORDER BY id ASC' },
  { name: 'invoices', sql: 'SELECT id, business_id, sale_id, invoice_number, created_at FROM invoices ORDER BY id ASC' },
  { name: 'payments', sql: 'SELECT id, business_id, customer_id, amount, payment_method, note, recorded_by, created_at FROM payments ORDER BY id ASC' },
  { name: 'payment_allocations_projection', sql: "SELECT id, business_id, customer_id, reference_type, reference_id, amount, balance_delta, balance_after FROM customer_ledger WHERE reference_type = 'payment' ORDER BY id ASC" },
  { name: 'stock_on_hand', sql: 'SELECT business_id, product_id, variant_id, qty_on_hand FROM stock_on_hand ORDER BY business_id ASC, product_id ASC, variant_id ASC' },
  { name: 'settings_businesses', sql: 'SELECT id, name, address_street, address_city, address_state, phone, email, allow_oversell FROM businesses ORDER BY id ASC' },
  { name: 'settings_payment_details', sql: 'SELECT business_id, bank_name, account_name, account_number, notes FROM payment_details ORDER BY business_id ASC' },
  { name: 'dashboard_stats', sql: 'SELECT key, value_json FROM dashboard_stats ORDER BY key ASC' },
  { name: 'domain_versions', sql: 'SELECT domain, version FROM domain_versions ORDER BY domain ASC' },
];

const SNAPSHOT_INTEGRITY_TABLES = {
  catalog: [
    { dataKey: 'products', table: 'products', keyColumns: ['id'] },
    { dataKey: 'variants', table: 'product_variants', keyColumns: ['variant_id'] },
    { dataKey: 'engineTypes', table: 'engine_types', keyColumns: ['id'] },
    { dataKey: 'sets', table: 'sets', keyColumns: ['id'] },
    { dataKey: 'setItems', table: 'set_items', keyColumns: ['id'] },
    { dataKey: 'variantLabels', table: 'business_variant_labels', keyColumns: ['business_id', 'label'] },
  ],
  customers: [
    { dataKey: 'customers', table: 'customers', keyColumns: ['id'] },
    { dataKey: 'customerLedger', table: 'customer_ledger', keyColumns: ['id'] },
  ],
  sales: [
    { dataKey: 'sales', table: 'sales', keyColumns: ['id'] },
    { dataKey: 'saleItems', table: 'sale_items', keyColumns: ['id'] },
    { dataKey: 'saleReturns', table: 'sale_returns', keyColumns: ['id'] },
    { dataKey: 'saleReturnItems', table: 'sale_return_items', keyColumns: ['id'] },
    { dataKey: 'invoices', table: 'invoices', keyColumns: ['id'] },
  ],
  payments: [{ dataKey: 'payments', table: 'payments', keyColumns: ['id'] }],
  inventory: [{ dataKey: 'stockOnHand', table: 'stock_on_hand', keyColumns: ['business_id', 'product_id', 'variant_id'] }],
  settings: [
    { dataKey: 'businesses', table: 'businesses', keyColumns: ['id'] },
    { dataKey: 'paymentDetails', table: 'payment_details', keyColumns: ['business_id'] },
    { dataKey: 'users', table: 'users', keyColumns: ['id'] },
  ],
};

let SQL;

function log(message) {
  console.log(`[snapshot-convergence] ${message}`);
}

function nowIso() {
  return new Date().toISOString();
}

function randomUuid() {
  return crypto.randomUUID();
}

function stableStringify(value) {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256(value) {
  return crypto.createHash('sha256').update(stableStringify(value)).digest('hex');
}

function normalizeValue(value) {
  if (value === undefined) return null;
  return value;
}

function allRows(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows.map((row) => {
    const next = {};
    for (const [key, value] of Object.entries(row)) {
      next[key] = normalizeValue(value);
    }
    return next;
  });
}

function oneRow(db, sql, params = []) {
  return allRows(db, sql, params)[0] || null;
}

function runSql(db, sql, params = []) {
  db.run(sql, params);
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function removeDir(dirPath) {
  fs.rmSync(dirPath, { recursive: true, force: true });
}

function readCursor(device) {
  const row = oneRow(device.db, 'SELECT COALESCE(last_cursor, cursor, \'\') AS cursor FROM sync_state WHERE id = 1');
  return String(row?.cursor || '0');
}

function persistDevice(device) {
  const data = device.db.export();
  fs.writeFileSync(device.filePath, Buffer.from(data));
}

function createDeviceDb(name, businessId, deviceId) {
  const filePath = path.join(TMP_DIR, `${name}.db`);
  const db = new SQL.Database();
  const schema = [
    `CREATE TABLE IF NOT EXISTS businesses (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      address_street TEXT,
      address_city TEXT,
      address_state TEXT,
      phone TEXT,
      email TEXT,
      allow_oversell INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      role TEXT,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS payment_details (
      id TEXT PRIMARY KEY,
      business_id TEXT UNIQUE,
      bank_name TEXT,
      account_name TEXT,
      account_number TEXT,
      notes TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS engine_types (
      id TEXT PRIMARY KEY,
      business_id TEXT,
      name TEXT,
      is_active INTEGER DEFAULT 1,
      updated_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      engine_type_id TEXT,
      name TEXT,
      type TEXT,
      price REAL DEFAULT 0,
      cost_price REAL DEFAULT 0,
      quantity REAL DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS product_variants (
      variant_id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      label TEXT,
      numeric_value REAL,
      price_override REAL,
      quantity REAL DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS sets (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      engine_type_id TEXT,
      name TEXT,
      price REAL,
      is_active INTEGER DEFAULT 1,
      updated_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS set_items (
      id TEXT PRIMARY KEY,
      set_id TEXT,
      product_id TEXT,
      qty_required REAL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS business_variant_labels (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      label TEXT NOT NULL,
      numeric_value REAL,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (business_id, label)
    )`,
    `CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      name TEXT,
      phone TEXT,
      business_name TEXT,
      address TEXT,
      is_active INTEGER DEFAULT 1,
      is_blocked INTEGER DEFAULT 0,
      credit_limit REAL DEFAULT 0,
      credit_balance REAL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS customer_ledger (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      entry_type TEXT,
      amount REAL DEFAULT 0,
      balance_delta REAL DEFAULT 0,
      balance_after REAL DEFAULT 0,
      reference_type TEXT,
      reference_id TEXT,
      note TEXT,
      created_by TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS sales (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      customer_id TEXT,
      customer_name TEXT,
      subtotal REAL DEFAULT 0,
      total REAL DEFAULT 0,
      status TEXT DEFAULT 'COMPLETED',
      payment_method TEXT,
      created_by TEXT,
      created_by_name TEXT,
      created_by_role TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS sale_items (
      id TEXT PRIMARY KEY,
      sale_id TEXT NOT NULL,
      product_id TEXT,
      set_id TEXT,
      variant_id TEXT,
      quantity REAL DEFAULT 0,
      unit_price REAL DEFAULT 0,
      subtotal REAL DEFAULT 0,
      cost_total REAL DEFAULT 0,
      profit_total REAL DEFAULT 0,
      item_name TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS sale_returns (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      sale_id TEXT NOT NULL,
      customer_id TEXT,
      return_type TEXT,
      total_refund REAL DEFAULT 0,
      note TEXT,
      created_by TEXT,
      created_by_name TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS sale_return_items (
      id TEXT PRIMARY KEY,
      return_id TEXT NOT NULL,
      sale_item_id TEXT,
      product_id TEXT,
      set_id TEXT,
      variant_id TEXT,
      quantity REAL DEFAULT 0,
      unit_price REAL DEFAULT 0,
      subtotal REAL DEFAULT 0,
      cost_total REAL DEFAULT 0,
      item_name TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      sale_id TEXT NOT NULL,
      invoice_number INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      amount REAL DEFAULT 0,
      payment_method TEXT,
      note TEXT,
      recorded_by TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS stock_on_hand (
      business_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      variant_id TEXT NOT NULL DEFAULT '',
      qty_on_hand REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (business_id, product_id, variant_id)
    )`,
    `CREATE TABLE IF NOT EXISTS sync_state (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      device_id TEXT NOT NULL,
      cursor TEXT DEFAULT '',
      last_cursor TEXT DEFAULT '',
      last_sync_at TEXT,
      last_attempted_sync_at TEXT,
      last_successful_sync_at TEXT,
      last_seq_sent INTEGER DEFAULT 0,
      last_sync_error TEXT,
      last_snapshot_manifest_json TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS sync_outbox (
      event_id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      retry_count INTEGER DEFAULT 0,
      last_error TEXT,
      last_error_code TEXT,
      last_error_message TEXT,
      next_retry_at TEXT,
      last_attempt_at TEXT,
      server_ack_at TEXT,
      correlation_id TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS domain_versions (
      domain TEXT PRIMARY KEY,
      version TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      checksum TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS snapshot_cache (
      domain TEXT NOT NULL,
      version TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      checksum TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (domain, version)
    )`,
    `CREATE TABLE IF NOT EXISTS tombstones_local (
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      deleted_at TEXT NOT NULL,
      PRIMARY KEY (entity_type, entity_id)
    )`,
    `CREATE TABLE IF NOT EXISTS sync_diagnostic_reports (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      report_json TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS dashboard_stats (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      computed_at TEXT NOT NULL
    )`,
  ];
  for (const statement of schema) {
    runSql(db, statement);
  }

  runSql(
    db,
    `INSERT INTO sync_state (id, device_id, cursor, last_cursor, last_seq_sent)
     VALUES (1, ?, '0', '0', 0)`,
    [deviceId],
  );
  runSql(
    db,
    `INSERT OR REPLACE INTO businesses (id, name, allow_oversell, created_at, updated_at)
     VALUES (?, ?, 0, ?, ?)`,
    [businessId, 'Snapshot E2E Business', nowIso(), nowIso()],
  );

  const device = {
    name,
    businessId,
    deviceId,
    db,
    filePath,
    lastPushCanPullSnapshots: true,
    lastPushResults: [],
    lastDuplicatePushResults: [],
  };
  persistDevice(device);
  return device;
}

function closeDevice(device) {
  persistDevice(device);
  device.db.close();
}

function makeApiEvent({ businessId, deviceId, seq, eventType, payload, createdAt, eventId }) {
  return {
    event_id: eventId || randomUuid(),
    business_id: businessId,
    device_id: deviceId,
    seq,
    event_type: eventType,
    payload_json: JSON.stringify(payload || {}),
    created_at: createdAt || nowIso(),
  };
}

// SECTION: api + event helpers
async function requestJson(targetPath, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${baseUrl}${targetPath}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { status: response.status, json };
}

async function registerBusiness(label) {
  const suffix = randomUuid().slice(0, 8);
  const response = await requestJson('/auth/register/owner', {
    method: 'POST',
    body: {
      business_name: `AutoStock Snapshot ${label} ${suffix}`,
      full_name: `Owner ${label}`,
      email: `snapshot.${label}.${suffix}@example.com`,
      password: 'password123',
      device_id: `owner-${suffix}`,
    },
  });
  assert.equal(response.status, 201, `owner registration failed: ${JSON.stringify(response.json)}`);
  return {
    token: response.json.access_token,
    businessId: response.json.user_profile.business_id,
    userId: response.json.user_profile.id,
    userName: response.json.user_profile.full_name,
  };
}

async function pushEvents({ token, businessId, deviceId, events }) {
  const response = await requestJson('/sync/events', {
    method: 'POST',
    token,
    body: {
      business_id: businessId,
      device_id: deviceId,
      cursor: '0',
      events,
    },
  });
  assert.equal(response.status, 201, `push events failed: ${JSON.stringify(response.json)}`);
  return response.json;
}

async function seedCatalog({ token, businessId, quantity = 20, withCustomer = false }) {
  const seededAt = nowIso();
  const seedDeviceId = `seed-${randomUuid().slice(0, 8)}`;
  const productId = randomUuid();
  const variantId = randomUuid();
  const customerId = withCustomer ? randomUuid() : null;

  const events = [
    makeApiEvent({
      businessId,
      deviceId: seedDeviceId,
      seq: 1,
      eventType: 'PRODUCT_CREATED',
      createdAt: seededAt,
      payload: {
        product_id: productId,
        business_id: businessId,
        engine_type_id: null,
        name: `P1-${productId.slice(0, 6)}`,
        type: 'main',
        price: 100,
        cost_price: 50,
        quantity: 0,
        is_active: true,
        created_at: seededAt,
      },
    }),
    makeApiEvent({
      businessId,
      deviceId: seedDeviceId,
      seq: 2,
      eventType: 'PRODUCT_VARIANT_CREATED',
      createdAt: seededAt,
      payload: {
        variant_id: variantId,
        business_id: businessId,
        product_id: productId,
        label: 'STD',
        numeric_value: null,
        price_override: null,
        quantity,
        is_active: true,
        created_at: seededAt,
      },
    }),
  ];

  if (withCustomer) {
    events.push(
      makeApiEvent({
        businessId,
        deviceId: seedDeviceId,
        seq: 3,
        eventType: 'CUSTOMER_CREATED',
        createdAt: seededAt,
        payload: {
          customer_id: customerId,
          business_id: businessId,
          name: 'Customer C1',
          phone: '08000000001',
          business_name: null,
          address: null,
          credit_limit: 500,
          credit_balance: 0,
          is_active: true,
          is_blocked: false,
          created_at: seededAt,
          updated_at: seededAt,
        },
      }),
    );
  }

  const pushResult = await pushEvents({
    token,
    businessId,
    deviceId: seedDeviceId,
    events,
  });
  const invalidStatuses = (pushResult.results || []).filter((row) => !['applied', 'duplicate'].includes(String(row.status)));
  assert.equal(invalidStatuses.length, 0, `seed events rejected: ${JSON.stringify(pushResult.results)}`);
  return { productId, variantId, customerId };
}

function nextOutboxSeq(device) {
  const maxOutbox = oneRow(device.db, 'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM sync_outbox');
  const state = oneRow(device.db, 'SELECT COALESCE(last_seq_sent, 0) AS last_seq_sent FROM sync_state WHERE id = 1');
  return Math.max(Number(maxOutbox?.max_seq || 0), Number(state?.last_seq_sent || 0)) + 1;
}

function queueOutboxEvent(device, { eventType, payload, createdAt, eventId }) {
  const seq = nextOutboxSeq(device);
  const nextEventId = eventId || randomUuid();
  runSql(
    device.db,
    `INSERT INTO sync_outbox (
      event_id, business_id, device_id, seq, event_type, payload_json, created_at, status, retry_count
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
    [nextEventId, device.businessId, device.deviceId, seq, eventType, JSON.stringify(payload || {}), createdAt || nowIso()],
  );
  return { eventId: nextEventId, seq };
}

function queueInvalidOutboxEvent(device, { eventType, payload }) {
  const seq = nextOutboxSeq(device);
  const eventId = randomUuid();
  runSql(
    device.db,
    `INSERT INTO sync_outbox (
      event_id, business_id, device_id, seq, event_type, payload_json, created_at, status, retry_count
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
    [eventId, device.businessId, device.deviceId, seq, eventType, JSON.stringify(payload || {}), ''],
  );
  return eventId;
}

function coerceBoolean(value) {
  if (value === true || value === 1 || value === '1') return true;
  return false;
}

function updateStockLocally(device, { productId, variantId, qtyDelta, updatedAt }) {
  const variantKey = variantId || '';
  const existing = oneRow(
    device.db,
    `SELECT COALESCE(qty_on_hand, 0) AS qty_on_hand
     FROM stock_on_hand
     WHERE business_id = ? AND product_id = ? AND variant_id = ?`,
    [device.businessId, productId, variantKey],
  );
  const nextQty = Number(existing?.qty_on_hand || 0) + Number(qtyDelta || 0);
  runSql(
    device.db,
    `INSERT OR REPLACE INTO stock_on_hand (business_id, product_id, variant_id, qty_on_hand, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
    [device.businessId, productId, variantKey, nextQty, updatedAt || nowIso()],
  );
  if (variantId) {
    runSql(
      device.db,
      `UPDATE product_variants
       SET quantity = ?, updated_at = ?
       WHERE variant_id = ?`,
      [nextQty, updatedAt || nowIso(), variantId],
    );
  }
  const total = oneRow(
    device.db,
    `SELECT COALESCE(SUM(qty_on_hand), 0) AS total
     FROM stock_on_hand
     WHERE business_id = ? AND product_id = ?`,
    [device.businessId, productId],
  );
  runSql(
    device.db,
    `UPDATE products
     SET quantity = ?, updated_at = ?
     WHERE id = ?`,
    [Number(total?.total || 0), updatedAt || nowIso(), productId],
  );
}

function offlineCreateSale(device, params) {
  const saleId = params.saleId || randomUuid();
  const now = params.createdAt || nowIso();
  const qty = Number(params.qty || 0);
  const unitPrice = Number(params.unitPrice || 0);
  const subtotal = Number((qty * unitPrice).toFixed(2));
  const total = subtotal;
  const itemId = randomUuid();
  const invoiceNumberRow = oneRow(device.db, 'SELECT COALESCE(MAX(invoice_number), 0) AS max_invoice FROM invoices');
  const invoiceNumber = Number(invoiceNumberRow?.max_invoice || 0) + 1;

  runSql(
    device.db,
    `INSERT INTO sales (
      id, business_id, customer_id, customer_name, subtotal, total, status, payment_method, created_by, created_by_name, created_by_role, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?, ?)`,
    [saleId, device.businessId, params.customerId || null, params.customerName || null, subtotal, total, params.paymentMethod || 'Cash', params.userId, params.userName, params.userRole || 'owner', now],
  );
  runSql(
    device.db,
    `INSERT INTO sale_items (
      id, sale_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name, created_at
    ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [itemId, saleId, params.productId, params.variantId || null, qty, unitPrice, subtotal, Number(params.costTotal || 0), Number(params.profitTotal || subtotal), params.itemName || 'Item', now],
  );
  runSql(
    device.db,
    `INSERT INTO invoices (id, business_id, sale_id, invoice_number, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [randomUuid(), device.businessId, saleId, invoiceNumber, now],
  );

  updateStockLocally(device, {
    productId: params.productId,
    variantId: params.variantId || null,
    qtyDelta: -qty,
    updatedAt: now,
  });

  if (String(params.paymentMethod || '').toLowerCase() === 'credit' && params.customerId) {
    const customer = oneRow(device.db, 'SELECT * FROM customers WHERE id = ?', [params.customerId]);
    const currentBalance = Number(customer?.credit_balance || 0);
    const nextBalance = currentBalance + total;
    runSql(device.db, 'UPDATE customers SET credit_balance = ?, updated_at = ? WHERE id = ?', [nextBalance, now, params.customerId]);
    runSql(
      device.db,
      `INSERT INTO customer_ledger (
        id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at
      ) VALUES (?, ?, ?, 'purchase', ?, ?, ?, 'sale', ?, ?, ?, ?)`,
      [randomUuid(), device.businessId, params.customerId, total, total, nextBalance, saleId, 'Sale created', params.userId, now],
    );

    queueOutboxEvent(device, {
      eventType: 'CUSTOMER_UPDATED',
      createdAt: now,
      payload: {
        customer_id: params.customerId,
        business_id: device.businessId,
        name: customer?.name || params.customerName || 'Customer',
        phone: customer?.phone || null,
        business_name: customer?.business_name || null,
        address: customer?.address || null,
        credit_limit: Number(customer?.credit_limit || 0),
        credit_balance: nextBalance,
        is_active: coerceBoolean(customer?.is_active),
        is_blocked: coerceBoolean(customer?.is_blocked),
        updated_at: now,
      },
    });
  }

  queueOutboxEvent(device, {
    eventType: 'SALE_CREATED',
    createdAt: now,
    payload: {
      sale_id: saleId,
      business_id: device.businessId,
      customer_id: params.customerId || null,
      sold_by_user_id: params.userId,
      sold_by_role: params.userRole || 'owner',
      sold_by_name: params.userName,
      customer_name: params.customerName || null,
      created_at: now,
      payment_method: params.paymentMethod || 'Cash',
      totals: { subtotal, discount: 0, total },
      items: [
        {
          product_id: params.productId,
          set_id: null,
          variant_id: params.variantId || null,
          variant_label: params.variantLabel || 'STD',
          name: params.itemName || 'Item',
          qty,
          unit_price: unitPrice,
          line_total: subtotal,
          cost_total: Number(params.costTotal || 0),
          profit_total: Number(params.profitTotal || subtotal),
          type: 'product',
        },
      ],
    },
  });
  queueOutboxEvent(device, {
    eventType: 'INVENTORY_MOVEMENT_CREATED',
    createdAt: now,
    payload: {
      movement_id: randomUuid(),
      business_id: device.businessId,
      product_id: params.productId,
      variant_id: params.variantId || null,
      variant_label: params.variantLabel || 'STD',
      qty_delta: -qty,
      unit_cost: Number(params.costUnit || 0),
      reason: 'stock_out_sale',
      note: null,
      performed_by_user_id: params.userId,
      created_at: now,
    },
  });

  persistDevice(device);
  return { saleId, invoiceNumber };
}

function offlineRecordPayment(device, params) {
  const now = params.createdAt || nowIso();
  const paymentId = params.paymentId || randomUuid();
  const customer = oneRow(device.db, 'SELECT * FROM customers WHERE id = ?', [params.customerId]);
  assert.ok(customer, `customer not found in local db: ${params.customerId}`);
  const currentBalance = Number(customer.credit_balance || 0);
  const amount = Number(params.amount || 0);
  const nextBalance = Math.max(0, currentBalance - amount);

  runSql(
    device.db,
    `INSERT INTO payments (id, business_id, customer_id, amount, payment_method, note, recorded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [paymentId, device.businessId, params.customerId, amount, params.paymentMethod || 'Cash', params.note || null, params.userId, now],
  );
  runSql(device.db, 'UPDATE customers SET credit_balance = ?, updated_at = ? WHERE id = ?', [nextBalance, now, params.customerId]);
  runSql(
    device.db,
    `INSERT INTO customer_ledger (
      id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at
    ) VALUES (?, ?, ?, 'payment', ?, ?, ?, 'payment', ?, ?, ?, ?)`,
    [randomUuid(), device.businessId, params.customerId, amount, -amount, nextBalance, paymentId, params.note || 'Payment', params.userId, now],
  );

  queueOutboxEvent(device, {
    eventType: 'PAYMENT_RECORDED',
    createdAt: now,
    payload: {
      payment_id: paymentId,
      business_id: device.businessId,
      customer_id: params.customerId,
      customer_name: params.customerName || customer.name || null,
      amount,
      payment_method: params.paymentMethod || 'Cash',
      note: params.note || null,
      recorded_by_user_id: params.userId,
      created_at: now,
    },
  });
  queueOutboxEvent(device, {
    eventType: 'CUSTOMER_UPDATED',
    createdAt: now,
    payload: {
      customer_id: params.customerId,
      business_id: device.businessId,
      name: customer.name || params.customerName || 'Customer',
      phone: customer.phone || null,
      business_name: customer.business_name || null,
      address: customer.address || null,
      credit_limit: Number(customer.credit_limit || 0),
      credit_balance: nextBalance,
      is_active: coerceBoolean(customer.is_active),
      is_blocked: coerceBoolean(customer.is_blocked),
      updated_at: now,
    },
  });

  persistDevice(device);
  return { paymentId, nextBalance };
}

function offlineDeleteSaleWithTombstone(device, saleId) {
  const now = nowIso();
  runSql(device.db, 'DELETE FROM sale_return_items WHERE return_id IN (SELECT id FROM sale_returns WHERE sale_id = ?)', [saleId]);
  runSql(device.db, 'DELETE FROM sale_returns WHERE sale_id = ?', [saleId]);
  runSql(device.db, 'DELETE FROM sale_items WHERE sale_id = ?', [saleId]);
  runSql(device.db, 'DELETE FROM invoices WHERE sale_id = ?', [saleId]);
  runSql(device.db, 'DELETE FROM sales WHERE id = ?', [saleId]);
  queueOutboxEvent(device, {
    eventType: 'SALE_DELETED',
    createdAt: now,
    payload: {
      sale_id: saleId,
      business_id: device.businessId,
      deleted_at: now,
    },
  });
  persistDevice(device);
}

// SECTION: local apply + integrity helpers
function upsertRows(device, table, conflictColumns, rows, customColumns) {
  for (const rawRow of rows || []) {
    const row = rawRow || {};
    const columns = (customColumns || Object.keys(row)).filter((column) => row[column] !== undefined);
    if (columns.length === 0) continue;
    const values = columns.map((column) => row[column]);
    const placeholders = columns.map(() => '?').join(', ');
    const updateColumns = columns.filter((column) => !conflictColumns.includes(column));
    const updateSql = updateColumns.length > 0
      ? `DO UPDATE SET ${updateColumns.map((column) => `${column} = excluded.${column}`).join(', ')}`
      : 'DO NOTHING';
    runSql(
      device.db,
      `INSERT INTO ${table} (${columns.join(', ')})
       VALUES (${placeholders})
       ON CONFLICT(${conflictColumns.join(', ')}) ${updateSql}`,
      values,
    );
  }
}

function applySnapshotTombstones(device, domain, tombstones) {
  for (const tombstone of tombstones || []) {
    const entityType = String(tombstone?.entity_type || '');
    const entityId = String(tombstone?.entity_id || '');
    const deletedAt = String(tombstone?.deleted_at || nowIso());
    if (!entityType || !entityId) continue;

    runSql(
      device.db,
      `INSERT OR REPLACE INTO tombstones_local (entity_type, entity_id, deleted_at)
       VALUES (?, ?, ?)`,
      [entityType, entityId, deletedAt],
    );

    if (entityType === 'sale') {
      runSql(device.db, 'DELETE FROM sale_return_items WHERE return_id IN (SELECT id FROM sale_returns WHERE sale_id = ?)', [entityId]);
      runSql(device.db, 'DELETE FROM sale_returns WHERE sale_id = ?', [entityId]);
      runSql(device.db, 'DELETE FROM sale_items WHERE sale_id = ?', [entityId]);
      runSql(device.db, 'DELETE FROM invoices WHERE sale_id = ?', [entityId]);
      runSql(device.db, 'DELETE FROM sales WHERE id = ?', [entityId]);
    } else if (entityType === 'payment') {
      runSql(device.db, 'DELETE FROM customer_ledger WHERE reference_type = ? AND reference_id = ?', ['payment', entityId]);
      runSql(device.db, 'DELETE FROM payments WHERE id = ?', [entityId]);
    } else if (entityType === 'customer') {
      runSql(device.db, 'DELETE FROM customer_ledger WHERE customer_id = ?', [entityId]);
      runSql(device.db, 'DELETE FROM customers WHERE id = ?', [entityId]);
    } else if (entityType === 'variant') {
      runSql(device.db, 'DELETE FROM stock_on_hand WHERE variant_id = ?', [entityId]);
      runSql(device.db, 'DELETE FROM product_variants WHERE variant_id = ?', [entityId]);
    } else if (entityType === 'product') {
      runSql(device.db, 'DELETE FROM stock_on_hand WHERE product_id = ?', [entityId]);
      runSql(device.db, 'DELETE FROM sale_items WHERE product_id = ?', [entityId]);
      runSql(device.db, 'DELETE FROM product_variants WHERE product_id = ?', [entityId]);
      runSql(device.db, 'DELETE FROM products WHERE id = ?', [entityId]);
    } else if (entityType === 'set') {
      runSql(device.db, 'DELETE FROM set_items WHERE set_id = ?', [entityId]);
      runSql(device.db, 'DELETE FROM sets WHERE id = ?', [entityId]);
    } else if (entityType === 'user') {
      runSql(device.db, 'DELETE FROM users WHERE id = ?', [entityId]);
    } else if (entityType === 'business') {
      runSql(device.db, 'DELETE FROM payment_details WHERE business_id = ?', [entityId]);
      runSql(device.db, 'DELETE FROM businesses WHERE id = ?', [entityId]);
    }
  }
}

function coerceLocalValueToPayload(localValue, payloadValue) {
  if (payloadValue === null || payloadValue === undefined) {
    if (localValue === '' || localValue === undefined) return null;
    return localValue;
  }
  if (typeof payloadValue === 'boolean') {
    return coerceBoolean(localValue);
  }
  if (typeof payloadValue === 'number') {
    return Number(localValue || 0);
  }
  if (typeof payloadValue === 'string') {
    return localValue === null || localValue === undefined ? '' : String(localValue);
  }
  return localValue ?? null;
}

function keyForRow(row, keyColumns) {
  return keyColumns.map((column) => String(row?.[column] ?? '')).join('|');
}

function selectRowsForIntegrity(device, table, keyColumns, payloadRows) {
  if (!Array.isArray(payloadRows) || payloadRows.length === 0) return [];
  const localRows = allRows(device.db, `SELECT * FROM ${table}`);
  const localByKey = new Map(localRows.map((row) => [keyForRow(row, keyColumns), row]));
  const selected = [];

  for (const payloadRow of payloadRows) {
    const localRow = localByKey.get(keyForRow(payloadRow, keyColumns));
    if (!localRow) continue;
    const projected = {};
    for (const column of Object.keys(payloadRow || {})) {
      projected[column] = coerceLocalValueToPayload(localRow[column], payloadRow[column]);
    }
    selected.push(projected);
  }
  return selected;
}

function selectTombstonesForIntegrity(device, domain, payloadTombstones) {
  if (!Array.isArray(payloadTombstones) || payloadTombstones.length === 0) return [];
  const wantedKeys = new Set(
    payloadTombstones
      .map((row) => `${String(row?.entity_type || '')}|${String(row?.entity_id || '')}`)
      .filter((entry) => !entry.startsWith('|')),
  );
  if (wantedKeys.size === 0) return [];
  const local = allRows(device.db, 'SELECT entity_type, entity_id, deleted_at FROM tombstones_local ORDER BY entity_type ASC, entity_id ASC');
  return local
    .filter((row) => wantedKeys.has(`${String(row.entity_type || '')}|${String(row.entity_id || '')}`))
    .map((row) => ({
      domain,
      entity_type: String(row.entity_type || ''),
      entity_id: String(row.entity_id || ''),
      deleted_at: String(row.deleted_at || ''),
    }));
}

function normalizeSnapshotIntegrityData(domain, data) {
  if (!data || typeof data !== 'object') return {};
  const normalized = {};
  const keys = Object.keys(data).sort();
  for (const key of keys) {
    const value = data[key];
    if (!Array.isArray(value)) {
      normalized[key] = value ?? null;
      continue;
    }
    if (key === 'tombstones') {
      normalized[key] = value
        .map((row) => ({
          domain: String(row?.domain || domain),
          entity_type: String(row?.entity_type || ''),
          entity_id: String(row?.entity_id || ''),
          deleted_at: String(row?.deleted_at || ''),
        }))
        .sort((left, right) => {
          const a = `${left.domain}|${left.entity_type}|${left.entity_id}|${left.deleted_at}`;
          const b = `${right.domain}|${right.entity_type}|${right.entity_id}|${right.deleted_at}`;
          return a.localeCompare(b);
        });
      continue;
    }
    normalized[key] = value
      .map((row) => (row && typeof row === 'object' ? row : {}))
      .sort((left, right) => sha256(left).localeCompare(sha256(right)));
  }
  return normalized;
}

function buildLocalSnapshotIntegrityData(device, domain, data) {
  const output = {};
  const specs = SNAPSHOT_INTEGRITY_TABLES[domain] || [];
  for (const spec of specs) {
    const payloadRows = Array.isArray(data?.[spec.dataKey]) ? data[spec.dataKey] : [];
    const rows = selectRowsForIntegrity(device, spec.table, spec.keyColumns, payloadRows);
    output[spec.dataKey] = rows.map((row) => {
      if (spec.dataKey === 'stockOnHand') {
        return { ...row, variant_id: row.variant_id === '' ? null : row.variant_id };
      }
      return row;
    });
  }
  output.tombstones = selectTombstonesForIntegrity(device, domain, Array.isArray(data?.tombstones) ? data.tombstones : []);
  return normalizeSnapshotIntegrityData(domain, output);
}

function countSnapshotRows(snapshotData) {
  if (!snapshotData || typeof snapshotData !== 'object') return 0;
  return Object.values(snapshotData).reduce((sum, value) => sum + (Array.isArray(value) ? value.length : 0), 0);
}

function applyDomainSnapshotLocal(device, domain, snapshot) {
  const data = snapshot?.data || {};
  const meta = snapshot?.meta || {};
  runSql(device.db, 'BEGIN TRANSACTION');
  try {
    applySnapshotTombstones(device, domain, data.tombstones || []);

    if (domain === 'catalog') {
      upsertRows(device, 'products', ['id'], data.products || []);
      upsertRows(device, 'product_variants', ['variant_id'], data.variants || []);
      upsertRows(device, 'engine_types', ['id'], data.engineTypes || []);
      const setIds = [...new Set((data.sets || []).map((row) => String(row?.id || '')).filter(Boolean))];
      for (const setId of setIds) {
        runSql(device.db, 'DELETE FROM set_items WHERE set_id = ?', [setId]);
      }
      upsertRows(device, 'sets', ['id'], data.sets || []);
      upsertRows(device, 'set_items', ['id'], data.setItems || []);
      upsertRows(device, 'business_variant_labels', ['business_id', 'label'], data.variantLabels || []);
    } else if (domain === 'customers') {
      upsertRows(device, 'customers', ['id'], data.customers || []);
      upsertRows(device, 'customer_ledger', ['id'], data.customerLedger || []);
    } else if (domain === 'sales') {
      const saleIds = [...new Set((data.sales || []).map((row) => String(row?.id || '')).filter(Boolean))];
      for (const saleId of saleIds) {
        runSql(device.db, 'DELETE FROM sale_return_items WHERE return_id IN (SELECT id FROM sale_returns WHERE sale_id = ?)', [saleId]);
        runSql(device.db, 'DELETE FROM sale_returns WHERE sale_id = ?', [saleId]);
        runSql(device.db, 'DELETE FROM sale_items WHERE sale_id = ?', [saleId]);
        runSql(device.db, 'DELETE FROM invoices WHERE sale_id = ?', [saleId]);
      }
      upsertRows(device, 'sales', ['id'], data.sales || []);
      upsertRows(device, 'sale_items', ['id'], data.saleItems || []);
      upsertRows(device, 'sale_returns', ['id'], data.saleReturns || []);
      upsertRows(device, 'sale_return_items', ['id'], data.saleReturnItems || []);
      upsertRows(device, 'invoices', ['id'], data.invoices || []);
    } else if (domain === 'payments') {
      upsertRows(device, 'payments', ['id'], data.payments || []);
    } else if (domain === 'inventory') {
      const rows = data.stockOnHand || [];
      const businessId = String(rows[0]?.business_id || device.businessId);
      runSql(device.db, 'DELETE FROM stock_on_hand WHERE business_id = ?', [businessId]);
      runSql(device.db, 'UPDATE product_variants SET quantity = 0 WHERE business_id = ?', [businessId]);
      runSql(device.db, 'UPDATE products SET quantity = 0 WHERE business_id = ?', [businessId]);

      const totals = new Map();
      for (const row of rows) {
        const productId = String(row?.product_id || '');
        if (!productId) continue;
        const qty = Number(row?.qty_on_hand || 0);
        const variantId = row?.variant_id == null ? '' : String(row.variant_id);
        runSql(
          device.db,
          `INSERT OR REPLACE INTO stock_on_hand (business_id, product_id, variant_id, qty_on_hand, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
          [businessId, productId, variantId, qty, row?.updated_at || nowIso()],
        );
        totals.set(productId, (totals.get(productId) || 0) + qty);
        if (variantId) {
          runSql(device.db, 'UPDATE product_variants SET quantity = ?, updated_at = ? WHERE variant_id = ?', [qty, row?.updated_at || nowIso(), variantId]);
        }
      }
      for (const [productId, qty] of totals.entries()) {
        runSql(device.db, 'UPDATE products SET quantity = ?, updated_at = ? WHERE id = ?', [qty, nowIso(), productId]);
      }
    } else if (domain === 'settings') {
      upsertRows(device, 'businesses', ['id'], data.businesses || []);
      upsertRows(device, 'payment_details', ['business_id'], data.paymentDetails || []);
      upsertRows(device, 'users', ['id'], data.users || []);
    }

    const expectedChecksum = String(meta?.checksum || '');
    const expectedRowCount = Number.isFinite(Number(meta?.rowCount))
      ? Number(meta?.rowCount)
      : countSnapshotRows(normalizeSnapshotIntegrityData(domain, data));
    const localIntegrityData = buildLocalSnapshotIntegrityData(device, domain, data);
    const computedChecksum = sha256(localIntegrityData);
    const actualRowCount = countSnapshotRows(localIntegrityData);
    if (!expectedChecksum || computedChecksum !== expectedChecksum) {
      throw new Error(`checksum mismatch for ${domain}: expected=${expectedChecksum} actual=${computedChecksum}`);
    }
    if (actualRowCount !== expectedRowCount) {
      throw new Error(`row count mismatch for ${domain}: expected=${expectedRowCount} actual=${actualRowCount}`);
    }

    runSql(
      device.db,
      `INSERT INTO domain_versions (domain, version, generated_at, checksum)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(domain) DO UPDATE SET
         version = excluded.version,
         generated_at = excluded.generated_at,
         checksum = excluded.checksum`,
      [domain, String(meta?.version || '0'), String(meta?.generatedAt || nowIso()), expectedChecksum],
    );
    runSql(
      device.db,
      `INSERT OR REPLACE INTO snapshot_cache (domain, version, generated_at, checksum, payload_json)
       VALUES (?, ?, ?, ?, ?)`,
      [domain, String(meta?.version || '0'), String(meta?.generatedAt || nowIso()), expectedChecksum, JSON.stringify(snapshot || {})],
    );
    runSql(device.db, 'COMMIT');
  } catch (error) {
    try { runSql(device.db, 'ROLLBACK'); } catch {}
    throw error;
  }
}

function rebuildDashboardStats(device) {
  const businessId = device.businessId;
  const now = new Date();
  const endIso = now.toISOString();
  const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);
  const weekStart = new Date(now); weekStart.setDate(weekStart.getDate() - weekStart.getDay()); weekStart.setHours(0, 0, 0, 0);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1); monthStart.setHours(0, 0, 0, 0);

  const readSales = (startIso, endRangeIso) => {
    const row = oneRow(
      device.db,
      `SELECT
         COALESCE(COUNT(*), 0) AS sales_count,
         COALESCE(SUM(CASE WHEN UPPER(COALESCE(status, 'COMPLETED')) = 'VOID' THEN 0 ELSE COALESCE(total, 0) END), 0) AS revenue
       FROM sales
       WHERE business_id = ?
         AND datetime(created_at) >= datetime(?)
         AND datetime(created_at) <= datetime(?)`,
      [businessId, startIso, endRangeIso],
    );
    const revenue = Number(row?.revenue || 0);
    return { salesCount: Number(row?.sales_count || 0), revenue, profit: revenue };
  };

  const inventory = oneRow(
    device.db,
    `SELECT
       COALESCE(SUM(qty_on_hand), 0) AS total_qty,
       COALESCE(SUM(CASE WHEN qty_on_hand < 0 THEN 1 ELSE 0 END), 0) AS negative_variants
     FROM stock_on_hand
     WHERE business_id = ?`,
    [businessId],
  );
  const outstanding = oneRow(
    device.db,
    `SELECT COUNT(*) AS count
     FROM customers
     WHERE business_id = ?
       AND COALESCE(is_active, 1) = 1
       AND COALESCE(credit_balance, 0) > 0`,
    [businessId],
  );

  const payloads = {
    today: readSales(todayStart.toISOString(), endIso),
    week: readSales(weekStart.toISOString(), endIso),
    month: readSales(monthStart.toISOString(), endIso),
    inventory: {
      totalQty: Number(inventory?.total_qty || 0),
      negativeVariants: Number(inventory?.negative_variants || 0),
      outstandingCreditCustomers: Number(outstanding?.count || 0),
    },
  };
  runSql(device.db, 'DELETE FROM dashboard_stats');
  for (const [key, value] of Object.entries(payloads)) {
    runSql(device.db, 'INSERT INTO dashboard_stats (key, value_json, computed_at) VALUES (?, ?, ?)', [key, JSON.stringify(value), nowIso()]);
  }
}

// SECTION: sync adapter helpers
function normalizePushResults(results) {
  if (!Array.isArray(results)) return [];
  return results.map((row) => ({
    eventId: String(row?.eventId || row?.event_id || ''),
    status: String(row?.status || ''),
    errorCode: row?.errorCode ? String(row.errorCode) : undefined,
    message: row?.message ? String(row.message) : undefined,
  }));
}

async function runDeviceSync(device, auth, options = {}) {
  const allowFailure = options.allowFailure === true;
  let pushCanPullSnapshots = true;
  let pushResults = [];
  let duplicatePushResults = [];
  const attemptedAt = nowIso();

  const result = await runSnapshotConvergentSync({
    enabled: true,
    enabledDomains: ALL_SNAPSHOT_DOMAINS,
    adapter: {
      getLastCursor: async () => readCursor(device),
      pushOutbox: async () => {
        const pendingRows = allRows(
          device.db,
          `SELECT event_id, business_id, device_id, seq, event_type, payload_json, created_at
           FROM sync_outbox
           WHERE status = 'pending'
           ORDER BY seq ASC`,
        );
        if (pendingRows.length === 0) {
          pushCanPullSnapshots = true;
          pushResults = [];
          duplicatePushResults = [];
          return { results: [], serverTime: nowIso(), serverCursorAfterApply: '0', canPullSnapshots: true };
        }

        for (const row of pendingRows) {
          runSql(device.db, 'UPDATE sync_outbox SET status = ?, last_attempt_at = ? WHERE event_id = ?', ['sending', nowIso(), row.event_id]);
        }
        const payloadEvents = pendingRows.map((row) => ({
          event_id: row.event_id,
          business_id: row.business_id,
          device_id: row.device_id,
          seq: Number(row.seq || 0),
          event_type: row.event_type,
          payload_json: row.payload_json,
          created_at: row.created_at,
        }));

        const pushResponse = await requestJson('/sync/events', {
          method: 'POST',
          token: auth.token,
          body: { business_id: device.businessId, device_id: device.deviceId, cursor: readCursor(device), events: payloadEvents },
        });
        assert.equal(pushResponse.status, 201, `sync/events failed for ${device.name}: ${JSON.stringify(pushResponse.json)}`);

        if (options.duplicatePush === true) {
          const duplicateResponse = await requestJson('/sync/events', {
            method: 'POST',
            token: auth.token,
            body: { business_id: device.businessId, device_id: device.deviceId, cursor: readCursor(device), events: payloadEvents },
          });
          assert.equal(duplicateResponse.status, 201, `duplicate push failed for ${device.name}: ${JSON.stringify(duplicateResponse.json)}`);
          duplicatePushResults = normalizePushResults(duplicateResponse.json?.results || []);
        } else {
          duplicatePushResults = [];
        }

        pushResults = normalizePushResults(pushResponse.json?.results || []);
        pushCanPullSnapshots = pushResponse.json?.canPullSnapshots !== false
          && !pushResults.some((row) => row.status === 'rejected' || row.status === 'conflict');

        const byEventId = new Map(pushResults.map((row) => [row.eventId, row]));
        let maxAcceptedSeq = 0;
        for (const row of pendingRows) {
          const resultRow = byEventId.get(String(row.event_id));
          if (!resultRow) {
            runSql(device.db, `UPDATE sync_outbox SET status='failed', last_error=?, last_error_code=?, last_error_message=? WHERE event_id=?`, ['Missing server result', 'MISSING_RESULT', 'Missing server result', row.event_id]);
            continue;
          }
          if (resultRow.status === 'applied' || resultRow.status === 'duplicate') {
            runSql(device.db, `UPDATE sync_outbox SET status='sent', server_ack_at=?, last_error=NULL, last_error_code=NULL, last_error_message=NULL WHERE event_id=?`, [nowIso(), row.event_id]);
            maxAcceptedSeq = Math.max(maxAcceptedSeq, Number(row.seq || 0));
          } else {
            runSql(
              device.db,
              `UPDATE sync_outbox SET status='failed', last_error=?, last_error_code=?, last_error_message=? WHERE event_id=?`,
              [resultRow.message || resultRow.errorCode || `status:${resultRow.status}`, resultRow.errorCode || resultRow.status || 'REJECTED', resultRow.message || resultRow.errorCode || `status:${resultRow.status}`, row.event_id],
            );
          }
        }
        if (maxAcceptedSeq > 0) {
          runSql(
            device.db,
            `UPDATE sync_state
             SET last_seq_sent = CASE WHEN ? > COALESCE(last_seq_sent, 0) THEN ? ELSE COALESCE(last_seq_sent, 0) END
             WHERE id = 1`,
            [maxAcceptedSeq, maxAcceptedSeq],
          );
        }
        runSql(device.db, "DELETE FROM sync_outbox WHERE status = 'sent'");

        return {
          results: pushResults,
          serverTime: String(pushResponse.json?.serverTime || nowIso()),
          serverCursorAfterApply: String(pushResponse.json?.serverCursorAfterApply || '0'),
          canPullSnapshots: pushCanPullSnapshots,
        };
      },
      fetchSnapshotManifest: async (sinceCursor) => {
        const response = await requestJson(`/sync/snapshots/manifest?sinceCursor=${encodeURIComponent(sinceCursor || '')}`, { token: auth.token });
        assert.equal(response.status, 200, `manifest failed for ${device.name}: ${JSON.stringify(response.json)}`);
        return response.json;
      },
      fetchDomainSnapshot: async (domain, sinceCursor) => {
        const response = await requestJson(`/sync/snapshots/${domain}?sinceCursor=${encodeURIComponent(sinceCursor || '')}`, { token: auth.token });
        assert.equal(response.status, 200, `snapshot ${domain} failed for ${device.name}: ${JSON.stringify(response.json)}`);
        return response.json;
      },
      applyDomainSnapshot: async (domain, snapshot) => {
        applyDomainSnapshotLocal(device, domain, snapshot);
      },
      postApplyRebuild: async () => {
        rebuildDashboardStats(device);
      },
      updateSyncState: async (next) => {
        runSql(
          device.db,
          `UPDATE sync_state
           SET cursor = ?,
               last_cursor = ?,
               last_snapshot_manifest_json = ?,
               last_attempted_sync_at = ?,
               last_successful_sync_at = CASE WHEN ? <> '' THEN ? ELSE last_successful_sync_at END,
               last_sync_at = CASE WHEN ? <> '' THEN ? ELSE last_sync_at END,
               last_sync_error = ?
           WHERE id = 1`,
          [
            String(next?.lastCursor || ''),
            String(next?.lastCursor || ''),
            String(next?.lastSnapshotManifestJson || ''),
            String(next?.lastAttemptedSyncAt || attemptedAt),
            String(next?.lastSuccessfulSyncAt || ''),
            String(next?.lastSuccessfulSyncAt || ''),
            String(next?.lastSuccessfulSyncAt || ''),
            String(next?.lastSuccessfulSyncAt || ''),
            next?.lastError || null,
          ],
        );
      },
    },
  });

  device.lastPushCanPullSnapshots = pushCanPullSnapshots;
  device.lastPushResults = pushResults;
  device.lastDuplicatePushResults = duplicatePushResults;
  persistDevice(device);
  const mergedResult = { ...result, pushCanPullSnapshots, pushResults, duplicatePushResults };
  if (!allowFailure && mergedResult.success !== true) {
    throw new Error(`sync failed for ${device.name}: ${String(mergedResult.error || 'unknown error')}`);
  }
  return mergedResult;
}

async function assertConverged(deviceA, deviceB) {
  const perTableHashes = {};
  for (const spec of TABLE_HASH_SPECS) {
    const rowsA = allRows(deviceA.db, spec.sql);
    const rowsB = allRows(deviceB.db, spec.sql);
    assert.equal(rowsA.length, rowsB.length, `row count mismatch for ${spec.name}`);
    const hashA = sha256(rowsA);
    const hashB = sha256(rowsB);
    assert.equal(hashA, hashB, `content hash mismatch for ${spec.name}`);
    perTableHashes[spec.name] = hashA;
  }
  return { perTableHashes, globalHash: sha256(perTableHashes) };
}

function getStockQty(device, variantId) {
  const row = oneRow(
    device.db,
    `SELECT COALESCE(qty_on_hand, 0) AS qty
     FROM stock_on_hand
     WHERE business_id = ? AND variant_id = ?`,
    [device.businessId, variantId || ''],
  );
  return Number(row?.qty || 0);
}

function countRowsBySql(device, sql, params = []) {
  const row = oneRow(device.db, sql, params);
  return Number(row?.count || 0);
}

async function fetchSalesSnapshot(token, sinceCursor = '0') {
  const response = await requestJson(`/sync/snapshots/sales?sinceCursor=${encodeURIComponent(sinceCursor)}`, { token });
  assert.equal(response.status, 200, `sales snapshot failed: ${JSON.stringify(response.json)}`);
  return response.json;
}

// SECTION: scenarios
async function scenario1BasicDualOfflineSales() {
  log('Scenario 1: basic dual offline sales converge');
  const auth = await registerBusiness('scenario1');
  const seed = await seedCatalog({ token: auth.token, businessId: auth.businessId, quantity: 20, withCustomer: false });
  const deviceA = createDeviceDb('scenario1-deviceA', auth.businessId, `deviceA-${randomUuid().slice(0, 8)}`);
  const deviceB = createDeviceDb('scenario1-deviceB', auth.businessId, `deviceB-${randomUuid().slice(0, 8)}`);

  await runDeviceSync(deviceA, auth);
  await runDeviceSync(deviceB, auth);

  const saleA = offlineCreateSale(deviceA, {
    saleId: randomUuid(),
    productId: seed.productId,
    variantId: seed.variantId,
    variantLabel: 'STD',
    qty: 3,
    unitPrice: 100,
    paymentMethod: 'Cash',
    userId: auth.userId,
    userName: auth.userName,
    userRole: 'owner',
    itemName: 'P1',
  });
  const saleB = offlineCreateSale(deviceB, {
    saleId: randomUuid(),
    productId: seed.productId,
    variantId: seed.variantId,
    variantLabel: 'STD',
    qty: 2,
    unitPrice: 100,
    paymentMethod: 'Cash',
    userId: auth.userId,
    userName: auth.userName,
    userRole: 'owner',
    itemName: 'P1',
  });

  await runDeviceSync(deviceA, auth);
  await runDeviceSync(deviceB, auth);
  await runDeviceSync(deviceA, auth);

  assert.equal(getStockQty(deviceA, seed.variantId), 15, 'deviceA stock should be 15');
  assert.equal(getStockQty(deviceB, seed.variantId), 15, 'deviceB stock should be 15');
  assert.equal(countRowsBySql(deviceA, 'SELECT COUNT(*) AS count FROM sales WHERE id IN (?, ?)', [saleA.saleId, saleB.saleId]), 2);
  assert.equal(countRowsBySql(deviceB, 'SELECT COUNT(*) AS count FROM sales WHERE id IN (?, ?)', [saleA.saleId, saleB.saleId]), 2);
  assert.equal(countRowsBySql(deviceA, 'SELECT COUNT(*) AS count FROM sale_items WHERE sale_id IN (?, ?)', [saleA.saleId, saleB.saleId]), 2);
  assert.equal(countRowsBySql(deviceB, 'SELECT COUNT(*) AS count FROM sale_items WHERE sale_id IN (?, ?)', [saleA.saleId, saleB.saleId]), 2);
  await assertConverged(deviceA, deviceB);

  closeDevice(deviceA);
  closeDevice(deviceB);
}

async function scenario2PaymentSettlesInvoice() {
  log('Scenario 2: payment settles invoice');
  const auth = await registerBusiness('scenario2');
  const seed = await seedCatalog({ token: auth.token, businessId: auth.businessId, quantity: 50, withCustomer: true });
  assert.ok(seed.customerId, 'seed customer required');
  const deviceA = createDeviceDb('scenario2-deviceA', auth.businessId, `deviceA-${randomUuid().slice(0, 8)}`);
  const deviceB = createDeviceDb('scenario2-deviceB', auth.businessId, `deviceB-${randomUuid().slice(0, 8)}`);

  await runDeviceSync(deviceA, auth);
  await runDeviceSync(deviceB, auth);

  const sale = offlineCreateSale(deviceA, {
    saleId: randomUuid(),
    productId: seed.productId,
    variantId: seed.variantId,
    variantLabel: 'STD',
    qty: 1,
    unitPrice: 100,
    paymentMethod: 'Credit',
    customerId: seed.customerId,
    customerName: 'Customer C1',
    userId: auth.userId,
    userName: auth.userName,
    userRole: 'owner',
    itemName: 'P1',
  });

  await runDeviceSync(deviceA, auth);
  const payment = offlineRecordPayment(deviceB, {
    paymentId: randomUuid(),
    customerId: seed.customerId,
    customerName: 'Customer C1',
    amount: 100,
    paymentMethod: 'Cash',
    note: 'Settled in full',
    userId: auth.userId,
  });
  await runDeviceSync(deviceB, auth);
  await runDeviceSync(deviceA, auth);

  assert.equal(countRowsBySql(deviceA, 'SELECT COUNT(*) AS count FROM payments WHERE id = ?', [payment.paymentId]), 1);
  assert.equal(countRowsBySql(deviceB, 'SELECT COUNT(*) AS count FROM payments WHERE id = ?', [payment.paymentId]), 1);
  const balanceA = oneRow(deviceA.db, 'SELECT COALESCE(credit_balance, 0) AS balance FROM customers WHERE id = ?', [seed.customerId]);
  const balanceB = oneRow(deviceB.db, 'SELECT COALESCE(credit_balance, 0) AS balance FROM customers WHERE id = ?', [seed.customerId]);
  assert.equal(Number(balanceA?.balance || 0), 0, 'deviceA customer balance should be zero');
  assert.equal(Number(balanceB?.balance || 0), 0, 'deviceB customer balance should be zero');
  assert.equal(countRowsBySql(deviceA, 'SELECT COUNT(*) AS count FROM sales WHERE id = ?', [sale.saleId]), 1);
  assert.equal(countRowsBySql(deviceB, 'SELECT COUNT(*) AS count FROM sales WHERE id = ?', [sale.saleId]), 1);
  await assertConverged(deviceA, deviceB);

  closeDevice(deviceA);
  closeDevice(deviceB);
}

async function scenario3TombstoneVoidDelete() {
  log('Scenario 3: tombstone/void propagation');
  const auth = await registerBusiness('scenario3');
  const seed = await seedCatalog({ token: auth.token, businessId: auth.businessId, quantity: 15, withCustomer: false });
  const deviceA = createDeviceDb('scenario3-deviceA', auth.businessId, `deviceA-${randomUuid().slice(0, 8)}`);
  const deviceB = createDeviceDb('scenario3-deviceB', auth.businessId, `deviceB-${randomUuid().slice(0, 8)}`);

  await runDeviceSync(deviceA, auth);
  await runDeviceSync(deviceB, auth);

  const sale = offlineCreateSale(deviceA, {
    saleId: randomUuid(),
    productId: seed.productId,
    variantId: seed.variantId,
    variantLabel: 'STD',
    qty: 2,
    unitPrice: 100,
    paymentMethod: 'Cash',
    userId: auth.userId,
    userName: auth.userName,
    userRole: 'owner',
    itemName: 'P1',
  });

  await runDeviceSync(deviceA, auth);
  await runDeviceSync(deviceB, auth);
  offlineDeleteSaleWithTombstone(deviceB, sale.saleId);
  await runDeviceSync(deviceB, auth);
  await runDeviceSync(deviceA, auth);

  assert.equal(countRowsBySql(deviceA, 'SELECT COUNT(*) AS count FROM sales WHERE id = ?', [sale.saleId]), 0);
  assert.equal(countRowsBySql(deviceB, 'SELECT COUNT(*) AS count FROM sales WHERE id = ?', [sale.saleId]), 0);
  assert.equal(countRowsBySql(deviceA, 'SELECT COUNT(*) AS count FROM sale_items WHERE sale_id = ?', [sale.saleId]), 0);
  assert.equal(countRowsBySql(deviceB, 'SELECT COUNT(*) AS count FROM sale_items WHERE sale_id = ?', [sale.saleId]), 0);
  assert.equal(countRowsBySql(deviceA, 'SELECT COUNT(*) AS count FROM invoices WHERE sale_id = ?', [sale.saleId]), 0);
  assert.equal(countRowsBySql(deviceB, 'SELECT COUNT(*) AS count FROM invoices WHERE sale_id = ?', [sale.saleId]), 0);
  await assertConverged(deviceA, deviceB);

  closeDevice(deviceA);
  closeDevice(deviceB);
}

async function scenario4RetryDuplicateIdempotency() {
  log('Scenario 4: retry/duplicate idempotency');
  const auth = await registerBusiness('scenario4');
  const seed = await seedCatalog({ token: auth.token, businessId: auth.businessId, quantity: 30, withCustomer: false });
  const deviceA = createDeviceDb('scenario4-deviceA', auth.businessId, `deviceA-${randomUuid().slice(0, 8)}`);
  const deviceB = createDeviceDb('scenario4-deviceB', auth.businessId, `deviceB-${randomUuid().slice(0, 8)}`);

  await runDeviceSync(deviceA, auth);
  await runDeviceSync(deviceB, auth);

  const sale = offlineCreateSale(deviceA, {
    saleId: randomUuid(),
    productId: seed.productId,
    variantId: seed.variantId,
    variantLabel: 'STD',
    qty: 4,
    unitPrice: 100,
    paymentMethod: 'Cash',
    userId: auth.userId,
    userName: auth.userName,
    userRole: 'owner',
    itemName: 'P1',
  });

  const syncAResult = await runDeviceSync(deviceA, auth, { duplicatePush: true });
  const duplicateStatuses = syncAResult.duplicatePushResults.map((row) => row.status);
  assert.ok(duplicateStatuses.includes('duplicate'), `expected duplicate status in duplicate push: ${JSON.stringify(syncAResult.duplicatePushResults)}`);
  await runDeviceSync(deviceB, auth);
  await runDeviceSync(deviceA, auth);

  const salesSnapshot = await fetchSalesSnapshot(auth.token, '0');
  const saleRows = Array.isArray(salesSnapshot?.data?.sales) ? salesSnapshot.data.sales : [];
  const occurrences = saleRows.filter((row) => String(row?.id || '') === sale.saleId).length;
  assert.equal(occurrences, 1, 'server should contain exactly one logical sale for duplicate push');
  assert.equal(getStockQty(deviceA, seed.variantId), 26, 'deviceA stock should decrement once');
  assert.equal(getStockQty(deviceB, seed.variantId), 26, 'deviceB stock should decrement once');

  const converged = await assertConverged(deviceA, deviceB);
  const baselineHash = converged.globalHash;
  const domainVersionsHashBefore = sha256(allRows(deviceA.db, 'SELECT domain, version FROM domain_versions ORDER BY domain ASC'));

  for (let i = 0; i < 5; i += 1) {
    await runDeviceSync(deviceA, auth);
    await runDeviceSync(deviceB, auth);
    const check = await assertConverged(deviceA, deviceB);
    assert.equal(check.globalHash, baselineHash, `state drift after idempotency cycle ${i + 1}`);
  }

  const domainVersionsHashAfter = sha256(allRows(deviceA.db, 'SELECT domain, version FROM domain_versions ORDER BY domain ASC'));
  assert.equal(domainVersionsHashAfter, domainVersionsHashBefore, 'domain_versions should remain stable after idempotent cycles');

  closeDevice(deviceA);
  closeDevice(deviceB);
}

async function scenario5PartialPushFailureBlocksPull() {
  log('Scenario 5: partial push failure blocks snapshot pull');
  const auth = await registerBusiness('scenario5');
  const seed = await seedCatalog({ token: auth.token, businessId: auth.businessId, quantity: 20, withCustomer: false });
  const deviceA = createDeviceDb('scenario5-deviceA', auth.businessId, `deviceA-${randomUuid().slice(0, 8)}`);
  const deviceB = createDeviceDb('scenario5-deviceB', auth.businessId, `deviceB-${randomUuid().slice(0, 8)}`);

  await runDeviceSync(deviceA, auth);
  await runDeviceSync(deviceB, auth);

  const remoteSale = offlineCreateSale(deviceB, {
    saleId: randomUuid(),
    productId: seed.productId,
    variantId: seed.variantId,
    variantLabel: 'STD',
    qty: 1,
    unitPrice: 100,
    paymentMethod: 'Cash',
    userId: auth.userId,
    userName: auth.userName,
    userRole: 'owner',
    itemName: 'P1',
  });
  await runDeviceSync(deviceB, auth);

  const invalidEventId = queueInvalidOutboxEvent(deviceA, {
    eventType: 'SALE_CREATED',
    payload: { sale_id: randomUuid(), business_id: auth.businessId },
  });
  const cursorBefore = readCursor(deviceA);
  const failedSync = await runDeviceSync(deviceA, auth, { allowFailure: true });
  assert.equal(failedSync.success, false, 'sync should fail when one outbox event is rejected');
  assert.equal(failedSync.error, 'UNRESOLVED_WRITES', `expected unresolved writes error, got ${failedSync.error}`);
  assert.equal(failedSync.pushCanPullSnapshots, false, 'canPullSnapshots should be false after rejected event');
  assert.equal(readCursor(deviceA), cursorBefore, 'cursor must not advance on unresolved writes');
  assert.equal(countRowsBySql(deviceA, 'SELECT COUNT(*) AS count FROM sync_outbox WHERE event_id = ? AND status = ?', [invalidEventId, 'failed']), 1, 'failed event should remain in outbox');
  assert.equal(countRowsBySql(deviceA, 'SELECT COUNT(*) AS count FROM sales WHERE id = ?', [remoteSale.saleId]), 0, 'snapshot pull should be blocked, remote sale must be absent');

  runSql(deviceA.db, 'DELETE FROM sync_outbox WHERE event_id = ?', [invalidEventId]);
  persistDevice(deviceA);
  const recovered = await runDeviceSync(deviceA, auth);
  assert.equal(recovered.success, true, `sync should recover after removing invalid event: ${recovered.error || ''}`);
  assert.equal(countRowsBySql(deviceA, 'SELECT COUNT(*) AS count FROM sales WHERE id = ?', [remoteSale.saleId]), 1, 'remote sale should appear after recovery sync');
  await assertConverged(deviceA, deviceB);

  closeDevice(deviceA);
  closeDevice(deviceB);
}

async function scenario6IncrementalBoundary() {
  log('Scenario 6: incremental boundary correctness');
  const auth = await registerBusiness('scenario6');
  const totalSales = REMOTE_PAGE_SIZE + 120;
  const seed = await seedCatalog({ token: auth.token, businessId: auth.businessId, quantity: totalSales + 300, withCustomer: false });
  const deviceA = createDeviceDb('scenario6-deviceA', auth.businessId, `deviceA-${randomUuid().slice(0, 8)}`);
  const deviceB = createDeviceDb('scenario6-deviceB', auth.businessId, `deviceB-${randomUuid().slice(0, 8)}`);

  await runDeviceSync(deviceA, auth);
  await runDeviceSync(deviceB, auth);

  const expectedSaleIds = [];
  for (let i = 0; i < totalSales; i += 1) {
    const created = offlineCreateSale(deviceA, {
      saleId: randomUuid(),
      productId: seed.productId,
      variantId: seed.variantId,
      variantLabel: 'STD',
      qty: 1,
      unitPrice: 10,
      paymentMethod: 'Cash',
      userId: auth.userId,
      userName: auth.userName,
      userRole: 'owner',
      itemName: `P1-${i}`,
      createdAt: new Date(Date.now() + i * 10).toISOString(),
    });
    expectedSaleIds.push(created.saleId);
  }

  await runDeviceSync(deviceA, auth);
  await runDeviceSync(deviceB, auth);
  await runDeviceSync(deviceA, auth);

  const salesA = allRows(deviceA.db, 'SELECT id FROM sales ORDER BY id ASC').map((row) => String(row.id));
  const salesB = allRows(deviceB.db, 'SELECT id FROM sales ORDER BY id ASC').map((row) => String(row.id));
  const setA = new Set(salesA);
  const setB = new Set(salesB);
  assert.equal(setA.size, salesA.length, 'deviceA should not contain duplicate sales rows');
  assert.equal(setB.size, salesB.length, 'deviceB should not contain duplicate sales rows');
  for (const saleId of expectedSaleIds) {
    assert.ok(setA.has(saleId), `deviceA missing sale ${saleId}`);
    assert.ok(setB.has(saleId), `deviceB missing sale ${saleId}`);
  }
  await assertConverged(deviceA, deviceB);

  closeDevice(deviceA);
  closeDevice(deviceB);
}

// SECTION: runner
async function runAll() {
  removeDir(TMP_DIR);
  ensureDir(TMP_DIR);

  const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
  SQL = await initSqlJs({
    locateFile: (file) => (file === 'sql-wasm.wasm' ? wasmPath : file),
  });

  log(`API base URL: ${baseUrl}`);
  await scenario1BasicDualOfflineSales();
  await scenario2PaymentSettlesInvoice();
  await scenario3TombstoneVoidDelete();
  await scenario4RetryDuplicateIdempotency();
  await scenario5PartialPushFailureBlocksPull();
  await scenario6IncrementalBoundary();
  log('PASS - all snapshot convergence scenarios completed');
}

runAll().catch((error) => {
  console.error('[snapshot-convergence] FAIL', error);
  process.exit(1);
});
