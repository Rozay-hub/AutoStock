import * as SQLite from 'expo-sqlite';

const db = SQLite.openDatabaseSync('autostock-mobile.db');
const DEFAULT_VARIANT_LABELS: Array<{ label: string; numeric: number | null }> = [
  { label: 'STD', numeric: null },
  { label: '0.25', numeric: 0.25 },
  { label: '0.50', numeric: 0.5 },
  { label: '0.75', numeric: 0.75 },
  { label: '1.00', numeric: 1.0 },
];

const SCHEMA_STATEMENTS = [
  'PRAGMA journal_mode = WAL',
  'PRAGMA foreign_keys = ON',

  `CREATE TABLE IF NOT EXISTS businesses (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, address_street TEXT, address_city TEXT,
    address_state TEXT, phone TEXT, email TEXT, logo_path TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, full_name TEXT NOT NULL, email TEXT, phone TEXT,
    password_hash TEXT, role TEXT CHECK (role IN ('owner','employee')) NOT NULL, is_active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id)
  )`,
  `CREATE TABLE IF NOT EXISTS engine_types (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, name TEXT NOT NULL, is_active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id)
  )`,
  `CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, engine_type_id TEXT, name TEXT NOT NULL,
    type TEXT CHECK (type IN ('main','conrod','other')) DEFAULT 'other',
    price REAL DEFAULT 0, cost_price REAL DEFAULT 0, quantity INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id), FOREIGN KEY (engine_type_id) REFERENCES engine_types(id)
  )`,
  `CREATE TABLE IF NOT EXISTS business_variant_labels (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, label TEXT NOT NULL, numeric_value REAL,
    is_active INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id), UNIQUE (business_id, label)
  )`,
  `CREATE TABLE IF NOT EXISTS product_variants (
    variant_id TEXT PRIMARY KEY, business_id TEXT NOT NULL, product_id TEXT NOT NULL, label TEXT NOT NULL,
    numeric_value REAL, price_override REAL, quantity INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id), FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
    UNIQUE (product_id, label, business_id)
  )`,
  `CREATE TABLE IF NOT EXISTS sets (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, engine_type_id TEXT, name TEXT NOT NULL,
    price REAL DEFAULT 0, is_active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id), FOREIGN KEY (engine_type_id) REFERENCES engine_types(id)
  )`,
  `CREATE TABLE IF NOT EXISTS set_items (
    id TEXT PRIMARY KEY, set_id TEXT NOT NULL, product_id TEXT NOT NULL, qty_required INTEGER DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (set_id) REFERENCES sets(id) ON DELETE CASCADE, FOREIGN KEY (product_id) REFERENCES products(id)
  )`,
  `CREATE TABLE IF NOT EXISTS inventory_logs (
    id TEXT PRIMARY KEY, product_id TEXT NOT NULL,
    action TEXT CHECK (action IN ('added','removed','sold','reset')) NOT NULL,
    quantity INTEGER NOT NULL, previous_quantity INTEGER NOT NULL, new_quantity INTEGER NOT NULL,
    performed_by TEXT NOT NULL, performed_by_name TEXT NOT NULL, note TEXT, variant_id TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (product_id) REFERENCES products(id)
  )`,
  `CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, name TEXT NOT NULL, phone TEXT,
    business_name TEXT, address TEXT, is_active INTEGER DEFAULT 1, is_blocked INTEGER DEFAULT 0,
    credit_limit REAL DEFAULT 0, credit_balance REAL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id)
  )`,
  `CREATE TABLE IF NOT EXISTS customer_ledger (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, customer_id TEXT NOT NULL,
    entry_type TEXT NOT NULL CHECK(entry_type IN ('purchase','payment','return','adjustment')),
    amount REAL DEFAULT 0, balance_delta REAL DEFAULT 0, balance_after REAL DEFAULT 0,
    reference_type TEXT, reference_id TEXT, note TEXT, created_by TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id),
    FOREIGN KEY (customer_id) REFERENCES customers(id),
    FOREIGN KEY (created_by) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, customer_id TEXT NOT NULL,
    amount REAL NOT NULL, payment_method TEXT NOT NULL, note TEXT, recorded_by TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id),
    FOREIGN KEY (customer_id) REFERENCES customers(id),
    FOREIGN KEY (recorded_by) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS sales (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, customer_id TEXT, customer_name TEXT,
    subtotal REAL DEFAULT 0, total REAL DEFAULT 0, payment_method TEXT,
    created_by TEXT NOT NULL, created_by_name TEXT NOT NULL, created_by_role TEXT NOT NULL, notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id)
  )`,
  `CREATE TABLE IF NOT EXISTS sale_items (
    id TEXT PRIMARY KEY, sale_id TEXT NOT NULL, product_id TEXT, set_id TEXT,
    variant_id TEXT,
    quantity INTEGER NOT NULL, unit_price REAL NOT NULL, subtotal REAL NOT NULL,
    cost_total REAL DEFAULT 0, profit_total REAL DEFAULT 0, item_name TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS sale_returns (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, sale_id TEXT NOT NULL, customer_id TEXT,
    return_type TEXT NOT NULL CHECK(return_type IN ('refund', 'void')) DEFAULT 'refund',
    total_refund REAL DEFAULT 0, note TEXT, created_by TEXT, created_by_name TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id),
    FOREIGN KEY (sale_id) REFERENCES sales(id),
    FOREIGN KEY (customer_id) REFERENCES customers(id),
    FOREIGN KEY (created_by) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS sale_return_items (
    id TEXT PRIMARY KEY, return_id TEXT NOT NULL, sale_item_id TEXT, product_id TEXT, set_id TEXT, variant_id TEXT,
    quantity INTEGER NOT NULL, unit_price REAL NOT NULL, subtotal REAL NOT NULL, cost_total REAL DEFAULT 0,
    item_name TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (return_id) REFERENCES sale_returns(id) ON DELETE CASCADE,
    FOREIGN KEY (sale_item_id) REFERENCES sale_items(id),
    FOREIGN KEY (product_id) REFERENCES products(id),
    FOREIGN KEY (set_id) REFERENCES sets(id)
  )`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, event_type TEXT NOT NULL, entity_type TEXT, entity_id TEXT,
    payload_json TEXT, created_by TEXT, created_by_name TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id),
    FOREIGN KEY (created_by) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS device_registry_local (
    device_id TEXT PRIMARY KEY, business_id TEXT NOT NULL, user_id TEXT, device_name TEXT, last_seen_at TEXT,
    is_revoked INTEGER DEFAULT 0, revoked_at TEXT, revoked_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id)
  )`,
  `CREATE TABLE IF NOT EXISTS inventory_batches (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, product_id TEXT NOT NULL,
    qty_added INTEGER NOT NULL, qty_remaining INTEGER NOT NULL, unit_cost REAL NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id), FOREIGN KEY (product_id) REFERENCES products(id)
  )`,
  `CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, sale_id TEXT NOT NULL UNIQUE,
    invoice_number INTEGER NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id), FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS payment_details (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL UNIQUE,
    bank_name TEXT, account_number TEXT, account_name TEXT, notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_id) REFERENCES businesses(id)
  )`,

  // Sync tables
  `CREATE TABLE IF NOT EXISTS sync_outbox (
    event_id TEXT PRIMARY KEY, business_id TEXT NOT NULL, device_id TEXT NOT NULL, seq INTEGER NOT NULL,
    event_type TEXT NOT NULL, payload_json TEXT NOT NULL, created_at TEXT NOT NULL,
    status TEXT DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
    retry_count INTEGER DEFAULT 0, last_error TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS idx_sync_outbox_status ON sync_outbox(status)',
  'CREATE INDEX IF NOT EXISTS idx_sync_outbox_seq ON sync_outbox(seq)',

  `CREATE TABLE IF NOT EXISTS sync_state (
    id INTEGER PRIMARY KEY CHECK(id = 1), device_id TEXT NOT NULL,
    cursor TEXT DEFAULT '', last_sync_at TEXT, last_seq_sent INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS applied_events (event_id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS cached_auth (
    id INTEGER PRIMARY KEY CHECK(id = 1), user_id TEXT NOT NULL, business_id TEXT NOT NULL,
    user_profile_json TEXT NOT NULL, password_hash TEXT NOT NULL, last_online_login TEXT NOT NULL,
    refresh_token_encrypted TEXT, access_token_encrypted TEXT, token_expires_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS report_snapshots (
    id TEXT PRIMARY KEY,
    report_type TEXT NOT NULL,
    filter_hash TEXT NOT NULL,
    generated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS report_filter_state (
    report_type TEXT PRIMARY KEY,
    filters_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  // Indexes
  'CREATE INDEX IF NOT EXISTS idx_products_business ON products(business_id)',
  'CREATE INDEX IF NOT EXISTS idx_products_engine ON products(engine_type_id)',
  'CREATE INDEX IF NOT EXISTS idx_variant_labels_business ON business_variant_labels(business_id)',
  'CREATE INDEX IF NOT EXISTS idx_product_variants_product ON product_variants(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_product_variants_business ON product_variants(business_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_business ON sales(business_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at)',
  'CREATE INDEX IF NOT EXISTS idx_inventory_logs_product ON inventory_logs(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_batches_product ON inventory_batches(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_customer_ledger_business ON customer_ledger(business_id)',
  'CREATE INDEX IF NOT EXISTS idx_customer_ledger_customer ON customer_ledger(customer_id)',
  'CREATE INDEX IF NOT EXISTS idx_customer_ledger_ref ON customer_ledger(reference_type, reference_id)',
  'CREATE INDEX IF NOT EXISTS idx_payments_business ON payments(business_id)',
  'CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id)',
  'CREATE INDEX IF NOT EXISTS idx_sale_returns_business ON sale_returns(business_id)',
  'CREATE INDEX IF NOT EXISTS idx_sale_returns_sale ON sale_returns(sale_id)',
  'CREATE INDEX IF NOT EXISTS idx_sale_return_items_return ON sale_return_items(return_id)',
  'CREATE INDEX IF NOT EXISTS idx_audit_logs_business_created ON audit_logs(business_id, created_at)',
  'CREATE INDEX IF NOT EXISTS idx_device_registry_local_business ON device_registry_local(business_id)',
  'CREATE INDEX IF NOT EXISTS idx_report_snapshots_lookup ON report_snapshots(report_type, filter_hash, generated_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_report_snapshots_type_created ON report_snapshots(report_type, created_at DESC)',
];

export function ensureSchema(): void {
  for (const stmt of SCHEMA_STATEMENTS) {
    db.execSync(stmt);
  }

  // Backward-compatible migration for older installs where payment_details
  // was created without notes/timestamps.
  ensurePaymentDetailsColumns();
  ensureVariantSchema();
  ensureCustomerSchema();
  ensurePaymentsSchema();
  if (!columnExists('businesses', 'allow_oversell')) {
    db.runSync('ALTER TABLE businesses ADD COLUMN allow_oversell INTEGER DEFAULT 0');
  }

  const rows = db.getAllSync<{ device_id: string }>('SELECT device_id FROM sync_state WHERE id = 1');
  if (rows.length === 0) {
    const deviceId = generateUUID();
    db.runSync("INSERT OR IGNORE INTO sync_state (id, device_id, cursor, last_seq_sent) VALUES (1, ?, '', 0)", [deviceId]);
  }

  backfillSaleItemCostsAndProfit();
}

export function getSqliteVersion(): string {
  const rows = db.getAllSync<{ version: string }>('SELECT sqlite_version() AS version');
  return rows[0]?.version || 'unknown';
}

export function getDatabase(): SQLite.SQLiteDatabase { return db; }

export function query<T = any>(sql: string, params?: any[]): T[] {
  return db.getAllSync<T>(sql, params ?? []);
}

export function getOne<T = any>(sql: string, params?: any[]): T | null {
  const rows = db.getAllSync<T>(sql, params ?? []);
  return rows[0] ?? null;
}

export function run(sql: string, params?: any[]): void {
  db.runSync(sql, params ?? []);
}

export function transact(queries: { sql: string; params?: any[] }[]): void {
  db.withTransactionSync(() => {
    for (const q of queries) { db.runSync(q.sql, q.params ?? []); }
  });
}

export function backfillSaleItemCostsAndProfit(): void {
  db.withTransactionSync(() => {
    db.runSync(
      `UPDATE sales
       SET created_by_name = (
         SELECT COALESCE(u.full_name, sales.created_by_name)
         FROM users u
         WHERE u.id = sales.created_by
       )
       WHERE created_by IS NOT NULL
         AND (created_by_name IS NULL OR TRIM(created_by_name) = '')`
    );

    db.runSync(
      `UPDATE sale_items
       SET cost_total = (
         SELECT COALESCE(p.cost_price, 0) * sale_items.quantity
         FROM products p
         WHERE p.id = sale_items.product_id
       )
       WHERE product_id IS NOT NULL
         AND subtotal > 0
         AND (cost_total IS NULL OR cost_total = 0)`
    );

    db.runSync(
      `UPDATE sale_items
       SET cost_total = (
         SELECT COALESCE(SUM(si.qty_required * sale_items.quantity * p.cost_price), 0)
         FROM set_items si
         JOIN products p ON p.id = si.product_id
         WHERE si.set_id = sale_items.set_id
       )
       WHERE set_id IS NOT NULL
         AND subtotal > 0
         AND (cost_total IS NULL OR cost_total = 0)`
    );

    db.runSync(
      `UPDATE sale_items
       SET profit_total = subtotal - COALESCE(cost_total, 0)
       WHERE subtotal > 0
         AND (
           profit_total IS NULL
           OR profit_total = 0
           OR ABS(profit_total - subtotal) < 0.0001
         )`
    );
  });
}

function ensurePaymentDetailsColumns(): void {
  const columns = db.getAllSync<{ name: string }>('PRAGMA table_info(payment_details)');
  if (!columns || columns.length === 0) return;

  const names = new Set(columns.map((c) => c.name));
  if (!names.has('notes')) {
    db.runSync('ALTER TABLE payment_details ADD COLUMN notes TEXT');
  }
  if (!names.has('created_at')) {
    db.runSync('ALTER TABLE payment_details ADD COLUMN created_at TEXT DEFAULT CURRENT_TIMESTAMP');
  }
  if (!names.has('updated_at')) {
    db.runSync('ALTER TABLE payment_details ADD COLUMN updated_at TEXT DEFAULT CURRENT_TIMESTAMP');
  }
}

function columnExists(table: string, column: string): boolean {
  const columns = db.getAllSync<{ name: string }>(`PRAGMA table_info(${table})`);
  return columns.some((c) => c.name === column);
}

function ensureVariantSchema(): void {
  if (!columnExists('business_variant_labels', 'numeric_value')) {
    db.runSync('ALTER TABLE business_variant_labels ADD COLUMN numeric_value REAL');
  }
  if (!columnExists('business_variant_labels', 'is_active')) {
    db.runSync('ALTER TABLE business_variant_labels ADD COLUMN is_active INTEGER DEFAULT 1');
  }
  // Backfill NULL is_active values for legacy rows
  db.runSync('UPDATE business_variant_labels SET is_active = 1 WHERE is_active IS NULL');
  if (!columnExists('product_variants', 'numeric_value')) {
    db.runSync('ALTER TABLE product_variants ADD COLUMN numeric_value REAL');
  }
  if (!columnExists('product_variants', 'price_override')) {
    db.runSync('ALTER TABLE product_variants ADD COLUMN price_override REAL');
  }
  if (!columnExists('product_variants', 'quantity')) {
    db.runSync('ALTER TABLE product_variants ADD COLUMN quantity INTEGER DEFAULT 0');
  }
  if (!columnExists('product_variants', 'is_active')) {
    db.runSync('ALTER TABLE product_variants ADD COLUMN is_active INTEGER DEFAULT 1');
  }
  // Backfill NULL is_active values for legacy rows
  db.runSync('UPDATE product_variants SET is_active = 1 WHERE is_active IS NULL');

  if (!columnExists('sale_items', 'variant_id')) {
    db.runSync('ALTER TABLE sale_items ADD COLUMN variant_id TEXT');
  }
  if (!columnExists('inventory_logs', 'variant_id')) {
    db.runSync('ALTER TABLE inventory_logs ADD COLUMN variant_id TEXT');
  }
  db.runSync('CREATE INDEX IF NOT EXISTS idx_sale_items_variant ON sale_items(variant_id)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_inventory_logs_variant ON inventory_logs(variant_id)');

  const businesses = db.getAllSync<{ id: string }>('SELECT id FROM businesses');
  for (const business of businesses) {
    ensureDefaultVariantLabelsForBusiness(business.id);
  }
  const productBusinesses = db.getAllSync<{ business_id: string }>('SELECT DISTINCT business_id FROM products');
  for (const row of productBusinesses) {
    ensureDefaultVariantLabelsForBusiness(row.business_id);
  }

  db.runSync(
    `INSERT OR IGNORE INTO product_variants (
      variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at
    )
    SELECT lower(hex(randomblob(16))), p.business_id, p.id, 'STD', NULL, NULL, COALESCE(p.quantity, 0), 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM products p`
  );

  db.runSync(
    `INSERT OR IGNORE INTO product_variants (
      variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at
    )
    SELECT lower(hex(randomblob(16))), p.business_id, p.id, v.label, v.numeric_value, NULL,
      CASE WHEN v.label = 'STD' THEN COALESCE(p.quantity, 0) ELSE 0 END,
      1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM products p
    JOIN business_variant_labels v ON v.business_id = p.business_id
    WHERE v.is_active = 1`
  );

  db.runSync(
    `UPDATE sale_items
     SET variant_id = (
       SELECT pv.variant_id
       FROM product_variants pv
       WHERE pv.product_id = sale_items.product_id
         AND pv.business_id = (SELECT s.business_id FROM sales s WHERE s.id = sale_items.sale_id)
         AND pv.label = 'STD'
       LIMIT 1
     )
     WHERE product_id IS NOT NULL
       AND (variant_id IS NULL OR TRIM(variant_id) = '')`
  );

  db.runSync(
    `UPDATE inventory_logs
     SET variant_id = (
       SELECT pv.variant_id
       FROM product_variants pv
       WHERE pv.product_id = inventory_logs.product_id
         AND pv.label = 'STD'
       LIMIT 1
     )
     WHERE variant_id IS NULL OR TRIM(variant_id) = ''`
  );

  db.runSync(
    `UPDATE products
     SET quantity = COALESCE((
       SELECT SUM(COALESCE(pv.quantity, 0))
       FROM product_variants pv
       WHERE pv.product_id = products.id
         AND pv.is_active = 1
     ), 0),
     updated_at = CURRENT_TIMESTAMP`
  );
}

function ensureCustomerSchema(): void {
  if (!columnExists('customers', 'business_name')) {
    db.runSync('ALTER TABLE customers ADD COLUMN business_name TEXT');
  }
  if (!columnExists('customers', 'address')) {
    db.runSync('ALTER TABLE customers ADD COLUMN address TEXT');
  }
  if (!columnExists('customers', 'is_active')) {
    db.runSync('ALTER TABLE customers ADD COLUMN is_active INTEGER DEFAULT 1');
  }
  if (!columnExists('customers', 'is_blocked')) {
    db.runSync('ALTER TABLE customers ADD COLUMN is_blocked INTEGER DEFAULT 0');
  }
  if (!columnExists('customers', 'credit_limit')) {
    db.runSync('ALTER TABLE customers ADD COLUMN credit_limit REAL DEFAULT 0');
  }
  if (!columnExists('customers', 'credit_balance')) {
    db.runSync('ALTER TABLE customers ADD COLUMN credit_balance REAL DEFAULT 0');
  }
  if (!columnExists('customers', 'updated_at')) {
    db.runSync('ALTER TABLE customers ADD COLUMN updated_at TEXT DEFAULT CURRENT_TIMESTAMP');
  }

  db.runSync('UPDATE customers SET is_active = 1 WHERE is_active IS NULL');
  db.runSync('UPDATE customers SET is_blocked = 0 WHERE is_blocked IS NULL');
  db.runSync('UPDATE customers SET credit_limit = 0 WHERE credit_limit IS NULL');
  db.runSync('UPDATE customers SET credit_balance = 0 WHERE credit_balance IS NULL');
  db.runSync('UPDATE customers SET updated_at = COALESCE(updated_at, created_at, CURRENT_TIMESTAMP) WHERE updated_at IS NULL OR TRIM(updated_at) = \'\'');

  db.runSync('CREATE INDEX IF NOT EXISTS idx_customer_ledger_business ON customer_ledger(business_id)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_customer_ledger_customer ON customer_ledger(customer_id)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_customer_ledger_ref ON customer_ledger(reference_type, reference_id)');

  // Backfill missing customer rows from historical sales using customer_name.
  db.runSync(
    `INSERT OR IGNORE INTO customers
      (id, business_id, name, phone, business_name, address, is_active, is_blocked, credit_limit, credit_balance, created_at, updated_at)
     SELECT
      lower(hex(randomblob(16))),
      s.business_id,
      TRIM(s.customer_name),
      NULL,
      NULL,
      NULL,
      1,
      0,
      0,
      0,
      COALESCE(s.created_at, CURRENT_TIMESTAMP),
      CURRENT_TIMESTAMP
     FROM sales s
     WHERE s.customer_name IS NOT NULL
       AND TRIM(s.customer_name) <> ''`
  );

  db.runSync(
    `UPDATE sales
     SET customer_id = (
       SELECT c.id
       FROM customers c
       WHERE c.business_id = sales.business_id
         AND LOWER(TRIM(c.name)) = LOWER(TRIM(sales.customer_name))
       LIMIT 1
     )
     WHERE (customer_id IS NULL OR TRIM(customer_id) = '')
       AND customer_name IS NOT NULL
       AND TRIM(customer_name) <> ''`
  );

  // One-time dedupe: keep the oldest customer per normalized name per business.
  const duplicateGroups = db.getAllSync<{ business_id: string; normalized_name: string; cnt: number }>(
    `SELECT business_id, LOWER(TRIM(name)) AS normalized_name, COUNT(*) AS cnt
     FROM customers
     WHERE name IS NOT NULL AND TRIM(name) <> ''
     GROUP BY business_id, LOWER(TRIM(name))
     HAVING COUNT(*) > 1`
  );

  for (const group of duplicateGroups) {
    const rows = db.getAllSync<{ id: string }>(
      `SELECT id
       FROM customers
       WHERE business_id = ? AND LOWER(TRIM(name)) = ?
       ORDER BY datetime(COALESCE(created_at, CURRENT_TIMESTAMP)) ASC, id ASC`,
      [group.business_id, group.normalized_name]
    );
    const canonicalId = rows[0]?.id;
    if (!canonicalId) continue;

    for (const dup of rows.slice(1)) {
      db.runSync('UPDATE sales SET customer_id = ? WHERE customer_id = ?', [canonicalId, dup.id]);
      db.runSync('UPDATE customer_ledger SET customer_id = ? WHERE customer_id = ?', [canonicalId, dup.id]);
      db.runSync('UPDATE payments SET customer_id = ? WHERE customer_id = ?', [canonicalId, dup.id]);
      db.runSync('DELETE FROM customers WHERE id = ?', [dup.id]);
    }
  }

  // Recompute customer balances from merged ledger history.
  db.runSync(
    `UPDATE customers
     SET credit_balance = COALESCE(
       (
         SELECT cl.balance_after
         FROM customer_ledger cl
         WHERE cl.business_id = customers.business_id
           AND cl.customer_id = customers.id
         ORDER BY datetime(COALESCE(cl.created_at, CURRENT_TIMESTAMP)) DESC, cl.id DESC
         LIMIT 1
       ),
       (
         SELECT COALESCE(SUM(cl2.balance_delta), 0)
         FROM customer_ledger cl2
         WHERE cl2.business_id = customers.business_id
           AND cl2.customer_id = customers.id
       ),
       0
     ),
     updated_at = COALESCE(updated_at, CURRENT_TIMESTAMP)`
  );

  db.runSync('CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_business_name_norm ON customers(business_id, LOWER(TRIM(name)))');
}

function ensurePaymentsSchema(): void {
  db.runSync(`
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY, business_id TEXT NOT NULL, customer_id TEXT NOT NULL,
      amount REAL NOT NULL, payment_method TEXT NOT NULL, note TEXT, recorded_by TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (customer_id) REFERENCES customers(id),
      FOREIGN KEY (recorded_by) REFERENCES users(id)
    )
  `);
  db.runSync('CREATE INDEX IF NOT EXISTS idx_payments_business ON payments(business_id)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id)');
}

export function ensureDefaultVariantLabelsForBusiness(businessId: string): void {
  if (!businessId) return;
  for (const entry of DEFAULT_VARIANT_LABELS) {
    db.runSync(
      `INSERT OR IGNORE INTO business_variant_labels
        (id, business_id, label, numeric_value, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [generateUUID(), businessId, entry.label, entry.numeric]
    );
  }
}

export function ensureProductVariantsForProduct(
  businessId: string,
  productId: string,
  productQuantitySeed: number = 0
): Array<{ variant_id: string; label: string; quantity: number; price_override: number | null; numeric_value: number | null; created: boolean }> {
  ensureDefaultVariantLabelsForBusiness(businessId);
  const labels = db.getAllSync<{ label: string; numeric_value: number | null; is_active: number }>(
    'SELECT label, numeric_value, is_active FROM business_variant_labels WHERE business_id = ? AND is_active = 1',
    [businessId]
  );
  const existing = db.getAllSync<{ label: string; variant_id: string }>(
    'SELECT label, variant_id FROM product_variants WHERE business_id = ? AND product_id = ?',
    [businessId, productId]
  );
  const existingLabels = new Set(existing.map((row) => row.label));
  const createdLabels = new Set<string>();
  for (const row of labels) {
    const beforeChanges = db.getAllSync<{ changes: number }>('SELECT changes() AS changes')[0]?.changes ?? 0;
    db.runSync(
      `INSERT OR IGNORE INTO product_variants
        (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [
        generateUUID(),
        businessId,
        productId,
        row.label,
        row.numeric_value ?? null,
        row.label === 'STD' ? productQuantitySeed : 0,
        row.is_active ? 1 : 0,
      ]
    );
    const afterChanges = db.getAllSync<{ changes: number }>('SELECT changes() AS changes')[0]?.changes ?? beforeChanges;
    if (!existingLabels.has(row.label) && afterChanges > 0) {
      createdLabels.add(row.label);
    }
  }
  return db.getAllSync<{ variant_id: string; label: string; quantity: number; price_override: number | null; numeric_value: number | null }>(
    `SELECT variant_id, label, quantity, price_override, numeric_value
     FROM product_variants
     WHERE business_id = ? AND product_id = ?
     ORDER BY CASE label WHEN 'STD' THEN 0 WHEN '0.25' THEN 1 WHEN '0.50' THEN 2 WHEN '0.75' THEN 3 WHEN '1.00' THEN 4 ELSE 10 END, label`,
    [businessId, productId]
  ).map((row) => ({ ...row, created: createdLabels.has(row.label) }));
}

export function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
