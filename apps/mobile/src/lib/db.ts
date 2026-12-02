import * as SQLite from 'expo-sqlite';

// --- Business Registry ---
interface BusinessRegistryEntry {
  id: string;
  name: string;
  dbFile: string;
  lastUsedAt: string;
}

// ---------------------------------------------------------------------------
// Lazy initialization
// ---------------------------------------------------------------------------
// Opening SQLite databases at module-load time fails on Hermes + React Native
// new architecture (Fabric/Bridgeless): openDatabaseSync returns a JSI object
// whose internal sqlite3* handle is null because the JS runtime is not fully
// initialised yet. Any subsequent execSync / prepareSync call then throws
// java.lang.NullPointerException.
//
// Fix: defer ALL openDatabaseSync calls until the first exported function is
// called. By that point the caller is always inside a React useEffect or an
// event handler — both of which run after the full RN runtime is ready.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Reconnect once if a connection was closed underneath us
// ---------------------------------------------------------------------------
// On Android the native connection can be closed while the app still holds the JS
// handle (an old handle to the same file being cleaned up, a reload in Expo Go). The next
// call then fails with "Call to function 'NativeDatabase.prepareSync' has been rejected
// ... NullPointerException" — seen at sign-in on an Android tablet. Both handles below
// are wrapped: a call that hits a closed connection reopens the file and runs once more.
function isDeadConnection(error: unknown): boolean {
  const message = String((error as any)?.message || error || '');
  return /NullPointerException|has been rejected|database is closed|Access to closed resource/i.test(message);
}

function resilientDb(open: () => SQLite.SQLiteDatabase): SQLite.SQLiteDatabase {
  let handle = open();
  return new Proxy({} as SQLite.SQLiteDatabase, {
    get(_target, prop) {
      const value = (handle as any)[prop];
      if (typeof value !== 'function') return value;
      return (...args: any[]) => {
        try {
          return (handle as any)[prop](...args);
        } catch (error) {
          if (prop === 'closeSync' || !isDeadConnection(error)) throw error;
          console.warn('[DB] connection was closed; reopening and retrying', String(prop));
          handle = open();
          return (handle as any)[prop](...args);
        }
      };
    },
  });
}

let _initialized = false;
let registryDb: SQLite.SQLiteDatabase;
let dbName: string;
let db: SQLite.SQLiteDatabase;

function initDatabases(): void {
  if (_initialized) return;
  _initialized = true;

  // 1. Open the registry (always 'autostock-registry.db')
  registryDb = resilientDb(() => SQLite.openDatabaseSync('autostock-registry.db'));
  registryDb.execSync(`
    CREATE TABLE IF NOT EXISTS business_registry (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      db_file TEXT NOT NULL,
      last_used_at TEXT NOT NULL
    )
  `);
  registryDb.execSync(`
    CREATE TABLE IF NOT EXISTS registry_state (
      key TEXT PRIMARY KEY,
      value TEXT
    )
  `);

  // 2. Try to migrate legacy single-file DB (autostock-mobile.db → per-business)
  migrateLegacyMobileDb();

  // 3. Open the main business DB
  dbName = resolveDbName();
  db = resilientDb(() => SQLite.openDatabaseSync(dbName));
}

function getRegistryLastBusinessId(): string | null {
  const rows = registryDb.getAllSync<{ value: string }>(
    "SELECT value FROM registry_state WHERE key = 'last_business_id'"
  );
  return rows[0]?.value || null;
}

function setRegistryLastBusinessId(businessId: string): void {
  registryDb.runSync(
    "INSERT OR REPLACE INTO registry_state (key, value) VALUES ('last_business_id', ?)",
    [businessId]
  );
}

export function registerBusiness(businessId: string, businessName: string): void {
  initDatabases();
  const dbFile = `autostock_${businessId}.db`;
  registryDb.runSync(
    `INSERT OR REPLACE INTO business_registry (id, name, db_file, last_used_at)
     VALUES (?, ?, ?, ?)`,
    [businessId, businessName, dbFile, new Date().toISOString()]
  );
  setRegistryLastBusinessId(businessId);
}

export function listRegisteredBusinesses(): BusinessRegistryEntry[] {
  initDatabases();
  return registryDb.getAllSync<BusinessRegistryEntry>(
    'SELECT id, name, db_file AS dbFile, last_used_at AS lastUsedAt FROM business_registry ORDER BY last_used_at DESC'
  );
}

export function getActiveBusinessId(): string | null {
  initDatabases();
  return getRegistryLastBusinessId();
}

// Migrate legacy single-file DB if it exists.
// Called only from initDatabases(), so registryDb is already open.
function migrateLegacyMobileDb(): void {
  let legacyDb: SQLite.SQLiteDatabase | null = null;
  try {
    legacyDb = SQLite.openDatabaseSync('autostock-mobile.db');
    const businesses = legacyDb.getAllSync<{ id: string; name: string }>('SELECT id, name FROM businesses LIMIT 1');
    if (businesses.length === 0) return;

    const businessId = businesses[0].id;
    const businessName = businesses[0].name || 'My Business';

    const existing = registryDb.getAllSync<{ id: string }>(
      'SELECT id FROM business_registry WHERE id = ?', [businessId]
    );
    if (existing.length > 0) return;

    registerBusiness(businessId, businessName);
    registryDb.runSync(
      "INSERT OR REPLACE INTO registry_state (key, value) VALUES ('legacy_migrated', 'true')"
    );
  } catch {
    // Legacy DB doesn't exist or has no schema yet — skip.
  } finally {
    // Always close legacyDb explicitly. If resolveDbName() returns
    // 'autostock-mobile.db', the main `db` opens the same file; leaving
    // legacyDb open (and later GC'd) would invalidate that handle.
    try { legacyDb?.closeSync(); } catch {}
  }
}

function resolveDbName(): string {
  const legacyMigrated = registryDb.getAllSync<{ value: string }>(
    "SELECT value FROM registry_state WHERE key = 'legacy_migrated'"
  );

  const lastBusinessId = getRegistryLastBusinessId();

  if (lastBusinessId) {
    const entry = registryDb.getAllSync<{ db_file: string }>(
      'SELECT db_file FROM business_registry WHERE id = ?', [lastBusinessId]
    );
    if (entry.length > 0) return entry[0].db_file;
  }

  if (legacyMigrated.length > 0 && lastBusinessId) {
    return `autostock_${lastBusinessId}.db`;
  }

  return 'autostock-mobile.db';
}

export function switchDatabase(businessId: string, businessName?: string): void {
  initDatabases();
  if (businessName) {
    registerBusiness(businessId, businessName);
  }
  setRegistryLastBusinessId(businessId);

  const entry = registryDb.getAllSync<{ db_file: string }>(
    'SELECT db_file FROM business_registry WHERE id = ?', [businessId]
  );
  const newDbName = entry[0]?.db_file || `autostock_${businessId}.db`;

  // Only reopen when the file actually changes. Opening the same file a second time and
  // dropping the old handle let Android close the shared connection when the old handle
  // was cleaned up, so the next call failed with "prepareSync has been rejected ...
  // NullPointerException" (seen at sign-in on an Android tablet).
  if (newDbName !== dbName) {
    try { db.closeSync(); } catch {}
    dbName = newDbName;
    db = resilientDb(() => SQLite.openDatabaseSync(dbName));
  }
  ensureSchema();
}

// Closes the live handle on the active business's db file so it's safe to overwrite
// that file on disk (e.g. restoring a backup) without corrupting an open WAL-mode connection.
export function closeActiveDatabase(): void {
  initDatabases();
  try { db.closeSync(); } catch {}
}

// Reopens the active business's db file after it's been replaced on disk (e.g. post-restore),
// running the normal migrations and returning whatever business row the new file contains so
// the caller can verify it's actually an AutoStock backup for the expected business.
export function reopenActiveDatabase(): { businessId: string | null; businessName: string | null } {
  db = resilientDb(() => SQLite.openDatabaseSync(dbName));
  ensureSchema();
  const rows = db.getAllSync<{ id: string; name: string }>('SELECT id, name FROM businesses LIMIT 1');
  return { businessId: rows[0]?.id ?? null, businessName: rows[0]?.name ?? null };
}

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
    type TEXT DEFAULT 'other',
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
    subtotal REAL DEFAULT 0, total REAL DEFAULT 0, status TEXT DEFAULT 'COMPLETED', payment_method TEXT,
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

  // Sync tables (repo mapping: sync_outbox == outbox_events logical role)
  `CREATE TABLE IF NOT EXISTS sync_outbox (
    event_id TEXT PRIMARY KEY, business_id TEXT NOT NULL, device_id TEXT NOT NULL, seq INTEGER NOT NULL,
    event_type TEXT NOT NULL, payload_json TEXT NOT NULL, created_at TEXT NOT NULL,
    status TEXT DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','blocked')),
    retry_count INTEGER DEFAULT 0, last_error TEXT,
    next_retry_at TEXT, last_attempt_at TEXT, last_error_code TEXT, last_error_message TEXT,
    server_ack_at TEXT, correlation_id TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS idx_sync_outbox_status ON sync_outbox(status)',
  'CREATE INDEX IF NOT EXISTS idx_sync_outbox_seq ON sync_outbox(seq)',
  // V5-only columns (next_retry_at/correlation_id) are indexed in ensureSyncV5Schema()
  // after compatibility migrations run on legacy installs.

  `CREATE TABLE IF NOT EXISTS sync_state (
    id INTEGER PRIMARY KEY CHECK(id = 1), device_id TEXT NOT NULL,
    cursor TEXT DEFAULT '', last_sync_at TEXT, last_seq_sent INTEGER DEFAULT 0,
    last_attempted_sync_at TEXT, last_successful_sync_at TEXT, last_cursor TEXT,
    low_bandwidth_mode INTEGER DEFAULT 0, sync_lock_token TEXT, sync_lock_acquired_at TEXT, last_sync_error TEXT,
    last_snapshot_manifest_json TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS conflict_cases (
    id TEXT PRIMARY KEY, event_id TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
    local_payload_json TEXT NOT NULL, server_payload_json TEXT NOT NULL, created_at TEXT NOT NULL,
    resolved_at TEXT, resolution_choice TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS idx_conflict_cases_event ON conflict_cases(event_id)',
  'CREATE INDEX IF NOT EXISTS idx_conflict_cases_resolved ON conflict_cases(resolved_at)',
  `CREATE TABLE IF NOT EXISTS sync_activity_log (
    id TEXT PRIMARY KEY, source TEXT NOT NULL CHECK(source IN ('push','pull')), event_id TEXT,
    entity_type TEXT, entity_id TEXT, summary_text TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_sync_activity_created ON sync_activity_log(created_at DESC)',
  `CREATE TABLE IF NOT EXISTS applied_events (event_id TEXT PRIMARY KEY, applied_at TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'pull_apply')`,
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
  `CREATE TABLE IF NOT EXISTS stock_on_hand (
    business_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    variant_id TEXT NOT NULL DEFAULT '',
    qty_on_hand REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (business_id, product_id, variant_id)
  )`,

  // Schema migrations tracking
  `CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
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
  'CREATE INDEX IF NOT EXISTS idx_domain_versions_version ON domain_versions(version)',
  'CREATE INDEX IF NOT EXISTS idx_snapshot_cache_domain_generated ON snapshot_cache(domain, generated_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_tombstones_local_deleted ON tombstones_local(deleted_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_sync_diagnostic_reports_created ON sync_diagnostic_reports(created_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_stock_on_hand_business ON stock_on_hand(business_id)',
  'CREATE INDEX IF NOT EXISTS idx_stock_on_hand_product ON stock_on_hand(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_stock_on_hand_variant ON stock_on_hand(variant_id)',
];

export function ensureSchema(): void {
  initDatabases();
  for (const stmt of SCHEMA_STATEMENTS) {
    db.execSync(stmt);
  }

  // Backward-compatible migration for older installs where payment_details
  // was created without notes/timestamps.
  // Each step is named in the error, so a start-up failure says which part broke.
  const step = (name: string, fn: () => void) => {
    try {
      fn();
    } catch (e: any) {
      throw new Error(`Start-up step "${name}" failed: ${e?.message || e}`);
    }
  };
  step('payment details', ensurePaymentDetailsColumns);
  step('sizes', ensureVariantSchema);
  step('customers', ensureCustomerSchema);
  step('payments', ensurePaymentsSchema);
  step('sale status', ensureSalesStatusColumn);
  step('sync queue', ensureSyncV5Schema);
  step('snapshots', ensureSnapshotSchema);
  step('migrations', ensureMigrationTracking);
  if (!columnExists('businesses', 'allow_oversell')) {
    db.runSync('ALTER TABLE businesses ADD COLUMN allow_oversell INTEGER DEFAULT 0');
  }
  if (!columnExists('businesses', 'onboarding_complete')) {
    db.runSync('ALTER TABLE businesses ADD COLUMN onboarding_complete INTEGER DEFAULT 0');
  }
  if (!columnExists('businesses', 'backup_nag_snooze_until')) {
    db.runSync('ALTER TABLE businesses ADD COLUMN backup_nag_snooze_until TEXT');
  }
  // A set can carry its own price per size (JSON {"0.25": 95000}); empty means the main price.
  if (!columnExists('sets', 'size_prices')) {
    db.runSync('ALTER TABLE sets ADD COLUMN size_prices TEXT');
  }
  if (!columnExists('businesses', 'low_stock_threshold')) {
    db.runSync('ALTER TABLE businesses ADD COLUMN low_stock_threshold INTEGER DEFAULT 2');
  }

  // Local settings table for app-level preferences
  db.execSync(`
    CREATE TABLE IF NOT EXISTS local_settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const rows = db.getAllSync<{ device_id: string }>('SELECT device_id FROM sync_state WHERE id = 1');
  if (rows.length === 0) {
    const deviceId = generateUUID();
    db.runSync("INSERT OR IGNORE INTO sync_state (id, device_id, cursor, last_seq_sent) VALUES (1, ?, '', 0)", [deviceId]);
  }

  step('sale costs', backfillSaleItemCostsAndProfit);
}

export function getSqliteVersion(): string {
  initDatabases();
  const rows = db.getAllSync<{ version: string }>('SELECT sqlite_version() AS version');
  return rows[0]?.version || 'unknown';
}

export function getDatabase(): SQLite.SQLiteDatabase { initDatabases(); return db; }

export function query<T = any>(sql: string, params?: any[]): T[] {
  initDatabases();
  return db.getAllSync<T>(sql, params ?? []);
}

export function getOne<T = any>(sql: string, params?: any[]): T | null {
  initDatabases();
  const rows = db.getAllSync<T>(sql, params ?? []);
  return rows[0] ?? null;
}

export function run(sql: string, params?: any[]): void {
  initDatabases();
  db.runSync(sql, params ?? []);
}

export function transact(queries: { sql: string; params?: any[] }[]): void {
  initDatabases();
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

  // Start-up tidy of customer rows. It must never stop the app opening, so it runs guarded:
  // a failure here used to abort the whole start-up ("FOREIGN KEY constraint failed").
  try {
    repairCustomersFromSales();
  } catch (e: any) {
    console.warn('[DB] customer tidy skipped:', e?.message || e);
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

const WALK_IN_NAMES = "('walk-in', 'walk in', 'walkin', 'walk-in customer')";

// Gives older sales that only carry a customer name a customer row, and merges duplicate
// customers. Rules that keep it safe with foreign keys on:
// - only creates a customer when none with that name exists, once per name, never for walk-ins,
//   and only for a business that exists locally;
// - when merging duplicates, keeps the customer that other records already point to
//   (ledger, payments, refunds), so customers synced from other devices keep their ids;
// - repoints every table that references customers before deleting a duplicate.
function repairCustomersFromSales(): void {
  db.runSync(
    `INSERT OR IGNORE INTO customers
      (id, business_id, name, phone, business_name, address, is_active, is_blocked, credit_limit, credit_balance, created_at, updated_at)
     SELECT
      lower(hex(randomblob(16))), s.business_id, MIN(TRIM(s.customer_name)), NULL, NULL, NULL, 1, 0, 0, 0,
      MIN(COALESCE(s.created_at, CURRENT_TIMESTAMP)), CURRENT_TIMESTAMP
     FROM sales s
     WHERE s.customer_name IS NOT NULL
       AND TRIM(s.customer_name) <> ''
       AND LOWER(TRIM(s.customer_name)) NOT IN ${WALK_IN_NAMES}
       AND (s.customer_id IS NULL OR TRIM(s.customer_id) = '')
       AND EXISTS (SELECT 1 FROM businesses b WHERE b.id = s.business_id)
       AND NOT EXISTS (
         SELECT 1 FROM customers c
         WHERE c.business_id = s.business_id AND LOWER(TRIM(c.name)) = LOWER(TRIM(s.customer_name))
       )
     GROUP BY s.business_id, LOWER(TRIM(s.customer_name))`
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
       AND TRIM(customer_name) <> ''
       AND LOWER(TRIM(customer_name)) NOT IN ${WALK_IN_NAMES}`
  );

  const duplicateGroups = db.getAllSync<{ business_id: string; normalized_name: string }>(
    `SELECT business_id, LOWER(TRIM(name)) AS normalized_name
     FROM customers
     WHERE name IS NOT NULL AND TRIM(name) <> ''
     GROUP BY business_id, LOWER(TRIM(name))
     HAVING COUNT(*) > 1`
  );

  for (const group of duplicateGroups) {
    const rows = db.getAllSync<{ id: string }>(
      `SELECT c.id
       FROM customers c
       WHERE c.business_id = ? AND LOWER(TRIM(c.name)) = ?
       ORDER BY
         (EXISTS (SELECT 1 FROM customer_ledger cl WHERE cl.customer_id = c.id)
          OR EXISTS (SELECT 1 FROM payments p WHERE p.customer_id = c.id)
          OR EXISTS (SELECT 1 FROM sale_returns r WHERE r.customer_id = c.id)) DESC,
         (c.phone IS NOT NULL AND TRIM(c.phone) <> '') DESC,
         datetime(COALESCE(c.created_at, CURRENT_TIMESTAMP)) ASC,
         c.id ASC`,
      [group.business_id, group.normalized_name]
    );
    const canonicalId = rows[0]?.id;
    if (!canonicalId) continue;

    for (const dup of rows.slice(1)) {
      try {
        db.withTransactionSync(() => {
          db.runSync('UPDATE sales SET customer_id = ? WHERE customer_id = ?', [canonicalId, dup.id]);
          db.runSync('UPDATE customer_ledger SET customer_id = ? WHERE customer_id = ?', [canonicalId, dup.id]);
          db.runSync('UPDATE payments SET customer_id = ? WHERE customer_id = ?', [canonicalId, dup.id]);
          db.runSync('UPDATE sale_returns SET customer_id = ? WHERE customer_id = ?', [canonicalId, dup.id]);
          db.runSync('DELETE FROM customers WHERE id = ?', [dup.id]);
        });
      } catch (e: any) {
        console.warn('[DB] could not merge duplicate customer', dup.id, e?.message || e);
      }
    }
  }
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

function ensureSalesStatusColumn(): void {
  if (!columnExists('sales', 'status')) {
    db.runSync("ALTER TABLE sales ADD COLUMN status TEXT DEFAULT 'COMPLETED'");
  }
}

function ensureSyncV5Schema(): void {
  if (syncOutboxNeedsUpgrade()) {
    db.runSync('ALTER TABLE sync_outbox RENAME TO sync_outbox_legacy_v5');
    db.runSync(`
      CREATE TABLE sync_outbox (
        event_id TEXT PRIMARY KEY, business_id TEXT NOT NULL, device_id TEXT NOT NULL, seq INTEGER NOT NULL,
        event_type TEXT NOT NULL, payload_json TEXT NOT NULL, created_at TEXT NOT NULL,
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','blocked')),
        retry_count INTEGER DEFAULT 0, last_error TEXT,
        next_retry_at TEXT, last_attempt_at TEXT, last_error_code TEXT, last_error_message TEXT,
        server_ack_at TEXT, correlation_id TEXT
      )
    `);
    db.runSync(`
      INSERT INTO sync_outbox (
        event_id, business_id, device_id, seq, event_type, payload_json, created_at,
        status, retry_count, last_error, next_retry_at, last_attempt_at,
        last_error_code, last_error_message, server_ack_at, correlation_id
      )
      SELECT
        event_id, business_id, device_id, seq, event_type, payload_json, created_at,
        CASE WHEN status IN ('pending','sent','failed') THEN status ELSE 'pending' END,
        COALESCE(retry_count, 0), last_error, NULL, NULL, NULL, NULL, NULL, NULL
      FROM sync_outbox_legacy_v5
    `);
    db.runSync('DROP TABLE sync_outbox_legacy_v5');
  }

  if (!columnExists('sync_outbox', 'next_retry_at')) {
    db.runSync('ALTER TABLE sync_outbox ADD COLUMN next_retry_at TEXT');
  }
  if (!columnExists('sync_outbox', 'last_attempt_at')) {
    db.runSync('ALTER TABLE sync_outbox ADD COLUMN last_attempt_at TEXT');
  }
  if (!columnExists('sync_outbox', 'last_error_code')) {
    db.runSync('ALTER TABLE sync_outbox ADD COLUMN last_error_code TEXT');
  }
  if (!columnExists('sync_outbox', 'last_error_message')) {
    db.runSync('ALTER TABLE sync_outbox ADD COLUMN last_error_message TEXT');
  }
  if (!columnExists('sync_outbox', 'server_ack_at')) {
    db.runSync('ALTER TABLE sync_outbox ADD COLUMN server_ack_at TEXT');
  }
  if (!columnExists('sync_outbox', 'correlation_id')) {
    db.runSync('ALTER TABLE sync_outbox ADD COLUMN correlation_id TEXT');
  }

  db.runSync('CREATE INDEX IF NOT EXISTS idx_sync_outbox_status ON sync_outbox(status)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_sync_outbox_seq ON sync_outbox(seq)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_sync_outbox_next_retry ON sync_outbox(next_retry_at)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_sync_outbox_correlation ON sync_outbox(correlation_id)');

  if (!columnExists('sync_state', 'last_attempted_sync_at')) {
    db.runSync('ALTER TABLE sync_state ADD COLUMN last_attempted_sync_at TEXT');
  }
  if (!columnExists('sync_state', 'last_successful_sync_at')) {
    db.runSync('ALTER TABLE sync_state ADD COLUMN last_successful_sync_at TEXT');
  }
  if (!columnExists('sync_state', 'last_cursor')) {
    db.runSync('ALTER TABLE sync_state ADD COLUMN last_cursor TEXT');
  }
  if (!columnExists('sync_state', 'low_bandwidth_mode')) {
    db.runSync('ALTER TABLE sync_state ADD COLUMN low_bandwidth_mode INTEGER DEFAULT 0');
  }
  if (!columnExists('sync_state', 'sync_lock_token')) {
    db.runSync('ALTER TABLE sync_state ADD COLUMN sync_lock_token TEXT');
  }
  if (!columnExists('sync_state', 'sync_lock_acquired_at')) {
    db.runSync('ALTER TABLE sync_state ADD COLUMN sync_lock_acquired_at TEXT');
  }
  if (!columnExists('sync_state', 'last_sync_error')) {
    db.runSync('ALTER TABLE sync_state ADD COLUMN last_sync_error TEXT');
  }
  db.runSync('UPDATE sync_state SET last_cursor = COALESCE(last_cursor, cursor) WHERE id = 1');

  db.runSync(`
    CREATE TABLE IF NOT EXISTS conflict_cases (
      id TEXT PRIMARY KEY, event_id TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
      local_payload_json TEXT NOT NULL, server_payload_json TEXT NOT NULL, created_at TEXT NOT NULL,
      resolved_at TEXT, resolution_choice TEXT
    )
  `);
  db.runSync('CREATE INDEX IF NOT EXISTS idx_conflict_cases_event ON conflict_cases(event_id)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_conflict_cases_resolved ON conflict_cases(resolved_at)');

  db.runSync(`
    CREATE TABLE IF NOT EXISTS sync_activity_log (
      id TEXT PRIMARY KEY, source TEXT NOT NULL CHECK(source IN ('push','pull')), event_id TEXT,
      entity_type TEXT, entity_id TEXT, summary_text TEXT NOT NULL, created_at TEXT NOT NULL
    )
  `);
  db.runSync('CREATE INDEX IF NOT EXISTS idx_sync_activity_created ON sync_activity_log(created_at DESC)');

  if (!columnExists('applied_events', 'source')) {
    db.runSync("ALTER TABLE applied_events ADD COLUMN source TEXT NOT NULL DEFAULT 'pull_apply'");
  }
}

function ensureSnapshotSchema(): void {
  if (!columnExists('sync_state', 'last_snapshot_manifest_json')) {
    db.runSync('ALTER TABLE sync_state ADD COLUMN last_snapshot_manifest_json TEXT');
  }

  db.runSync(`
    CREATE TABLE IF NOT EXISTS domain_versions (
      domain TEXT PRIMARY KEY,
      version TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      checksum TEXT NOT NULL
    )
  `);
  db.runSync(`
    CREATE TABLE IF NOT EXISTS snapshot_cache (
      domain TEXT NOT NULL,
      version TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      checksum TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (domain, version)
    )
  `);
  db.runSync(`
    CREATE TABLE IF NOT EXISTS tombstones_local (
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      deleted_at TEXT NOT NULL,
      PRIMARY KEY (entity_type, entity_id)
    )
  `);
  db.runSync(`
    CREATE TABLE IF NOT EXISTS sync_diagnostic_reports (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      report_json TEXT NOT NULL
    )
  `);
  db.runSync(`
    CREATE TABLE IF NOT EXISTS dashboard_stats (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      computed_at TEXT NOT NULL
    )
  `);
  db.runSync(`
    CREATE TABLE IF NOT EXISTS stock_on_hand (
      business_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      variant_id TEXT NOT NULL DEFAULT '',
      qty_on_hand REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (business_id, product_id, variant_id)
    )
  `);

  db.runSync('CREATE INDEX IF NOT EXISTS idx_domain_versions_version ON domain_versions(version)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_snapshot_cache_domain_generated ON snapshot_cache(domain, generated_at DESC)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_tombstones_local_deleted ON tombstones_local(deleted_at DESC)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_sync_diagnostic_reports_created ON sync_diagnostic_reports(created_at DESC)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_stock_on_hand_business ON stock_on_hand(business_id)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_stock_on_hand_product ON stock_on_hand(product_id)');
  db.runSync('CREATE INDEX IF NOT EXISTS idx_stock_on_hand_variant ON stock_on_hand(variant_id)');
}

/**
 * Numbered migrations for schema changes.
 * Each migration runs once and is tracked in schema_migrations table.
 */
function ensureMigrationTracking(): void {
  // Migration 1: Baseline schema (all CREATE TABLE IF NOT EXISTS statements)
  // This migration is implicitly applied by the initial schema setup
  applyMigration(1, 'baseline_schema', () => {
    // Baseline already applied via SCHEMA_STATEMENTS
    // This just records that migration 1 is complete
  });

  // Migration 2: Add variant_id column to inventory_logs (if not exists)
  applyMigration(2, 'add_inventory_logs_variant_id', () => {
    if (!columnExists('inventory_logs', 'variant_id')) {
      db.runSync('ALTER TABLE inventory_logs ADD COLUMN variant_id TEXT DEFAULT \'\'');
    }
  });

  // Migration 3: Idempotency guard for reversing a terminally-rejected
  // INVENTORY_MOVEMENT_CREATED event exactly once (see reverseRejectedInventoryMovement).
  applyMigration(3, 'add_sync_outbox_reversals', () => {
    db.execSync(`
      CREATE TABLE IF NOT EXISTS sync_outbox_reversals (
        event_id TEXT PRIMARY KEY,
        reversed_at TEXT NOT NULL
      )
    `);
  });

  // Migration 4: Widen products.type CHECK constraint to allow piston_ring/cylinder_liner
  //
  // IMPORTANT: this rebuilds `products` by creating the replacement under a temporary
  // name and renaming it into place afterward — it must NEVER rename the live `products`
  // table directly. SQLite's ALTER TABLE ... RENAME automatically rewrites the stored
  // FOREIGN KEY clause of any other table that references the renamed table by name, so
  // renaming `products` (which product_variants/set_items/inventory_logs/
  // sale_return_items/inventory_batches all reference) silently repoints those tables'
  // schemas at the soon-to-be-dropped legacy copy, permanently orphaning them once it's
  // dropped — with `PRAGMA foreign_keys = ON` (enabled above), every subsequent write to
  // any of those five tables then fails with "FOREIGN KEY constraint failed". This
  // shipped in an earlier build; migration 5 below repairs any device that already hit it.
  applyMigration(4, 'widen_products_type_check', () => {
    if (productsTypeCheckNeedsUpgrade()) {
      db.runSync('PRAGMA foreign_keys = OFF');
      try {
        db.withTransactionSync(() => {
          db.runSync(`
            CREATE TABLE products_widen_tmp (
              id TEXT PRIMARY KEY, business_id TEXT NOT NULL, engine_type_id TEXT, name TEXT NOT NULL,
              type TEXT CHECK (type IN ('main','conrod','other','piston_ring','cylinder_liner')) DEFAULT 'other',
              price REAL DEFAULT 0, cost_price REAL DEFAULT 0, quantity INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1,
              created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
              FOREIGN KEY (business_id) REFERENCES businesses(id), FOREIGN KEY (engine_type_id) REFERENCES engine_types(id)
            )
          `);
          db.runSync(`
            INSERT INTO products_widen_tmp (
              id, business_id, engine_type_id, name, type, price, cost_price,
              quantity, is_active, created_at, updated_at
            )
            SELECT
              id, business_id, engine_type_id, name, type, price, cost_price,
              quantity, is_active, created_at, updated_at
            FROM products
          `);
          db.runSync('DROP TABLE products');
          db.runSync('ALTER TABLE products_widen_tmp RENAME TO products');
          assertNoForeignKeyViolations();
        });
      } finally {
        db.runSync('PRAGMA foreign_keys = ON');
      }
    }
    db.runSync('CREATE INDEX IF NOT EXISTS idx_products_business ON products(business_id)');
    db.runSync('CREATE INDEX IF NOT EXISTS idx_products_engine ON products(engine_type_id)');
  });

  // Migration 5: Repair product_variants / set_items / inventory_logs / sale_return_items /
  // inventory_batches on devices whose migration 4 run corrupted their FOREIGN KEY clause
  // (see the comment on migration 4 above for why). Each of these tables is a leaf with
  // respect to foreign keys (nothing else references them), so rebuilding them directly is safe.
  applyMigration(5, 'repair_products_fk_after_widen', () => {
    db.runSync('PRAGMA foreign_keys = OFF');
    try {
      db.withTransactionSync(() => {
        // A partial (failed mid-way) run of migration 4 can leave an orphaned copy of
        // the pre-widen `products` table behind — safe to drop, since a live `products`
        // table with the correct data is guaranteed to already exist by the time this
        // migration runs (migration 4 always runs first and is idempotent going forward).
        const legacyProductsTables = db.getAllSync<{ name: string }>(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'products_legacy%'`
        );
        for (const row of legacyProductsTables) {
          db.runSync(`DROP TABLE IF EXISTS "${row.name}"`);
        }

        repairChildTableForeignKeyToProducts(
          'product_variants',
          `CREATE TABLE product_variants (
            variant_id TEXT PRIMARY KEY, business_id TEXT NOT NULL, product_id TEXT NOT NULL, label TEXT NOT NULL,
            numeric_value REAL, price_override REAL, quantity INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (business_id) REFERENCES businesses(id), FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
            UNIQUE (product_id, label, business_id)
          )`,
          'variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at'
        );
        repairChildTableForeignKeyToProducts(
          'set_items',
          `CREATE TABLE set_items (
            id TEXT PRIMARY KEY, set_id TEXT NOT NULL, product_id TEXT NOT NULL, qty_required INTEGER DEFAULT 1,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (set_id) REFERENCES sets(id) ON DELETE CASCADE, FOREIGN KEY (product_id) REFERENCES products(id)
          )`,
          'id, set_id, product_id, qty_required, created_at'
        );
        repairChildTableForeignKeyToProducts(
          'inventory_logs',
          `CREATE TABLE inventory_logs (
            id TEXT PRIMARY KEY, product_id TEXT NOT NULL,
            action TEXT CHECK (action IN ('added','removed','sold','reset')) NOT NULL,
            quantity INTEGER NOT NULL, previous_quantity INTEGER NOT NULL, new_quantity INTEGER NOT NULL,
            performed_by TEXT NOT NULL, performed_by_name TEXT NOT NULL, note TEXT, variant_id TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (product_id) REFERENCES products(id)
          )`,
          'id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at'
        );
        repairChildTableForeignKeyToProducts(
          'sale_return_items',
          `CREATE TABLE sale_return_items (
            id TEXT PRIMARY KEY, return_id TEXT NOT NULL, sale_item_id TEXT, product_id TEXT, set_id TEXT, variant_id TEXT,
            quantity INTEGER NOT NULL, unit_price REAL NOT NULL, subtotal REAL NOT NULL, cost_total REAL DEFAULT 0,
            item_name TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (return_id) REFERENCES sale_returns(id) ON DELETE CASCADE,
            FOREIGN KEY (sale_item_id) REFERENCES sale_items(id),
            FOREIGN KEY (product_id) REFERENCES products(id),
            FOREIGN KEY (set_id) REFERENCES sets(id)
          )`,
          'id, return_id, sale_item_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, item_name, created_at'
        );
        repairChildTableForeignKeyToProducts(
          'inventory_batches',
          `CREATE TABLE inventory_batches (
            id TEXT PRIMARY KEY, business_id TEXT NOT NULL, product_id TEXT NOT NULL,
            qty_added INTEGER NOT NULL, qty_remaining INTEGER NOT NULL, unit_cost REAL NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (business_id) REFERENCES businesses(id), FOREIGN KEY (product_id) REFERENCES products(id)
          )`,
          'id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at'
        );
        assertNoForeignKeyViolations();
      });
    } finally {
      db.runSync('PRAGMA foreign_keys = ON');
    }

    db.runSync('CREATE INDEX IF NOT EXISTS idx_product_variants_product ON product_variants(product_id)');
    db.runSync('CREATE INDEX IF NOT EXISTS idx_product_variants_business ON product_variants(business_id)');
    db.runSync('CREATE INDEX IF NOT EXISTS idx_inventory_logs_product ON inventory_logs(product_id)');
    db.runSync('CREATE INDEX IF NOT EXISTS idx_inventory_logs_variant ON inventory_logs(variant_id)');
    db.runSync('CREATE INDEX IF NOT EXISTS idx_batches_product ON inventory_batches(product_id)');
    db.runSync('CREATE INDEX IF NOT EXISTS idx_sale_return_items_return ON sale_return_items(return_id)');
  });

  // Migration 6: products.type accepts any kind (thrust washers, and whatever comes next).
  // Rebuilds the table from its own stored definition minus the CHECK list, so every column
  // and index added over time comes across. Same safe order as migration 4.
  applyMigration(6, 'products_any_type', () => {
    const createSql = db.getAllSync<{ sql: string }>(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'products'`
    )[0]?.sql || '';
    if (!/CHECK\s*\(\s*type\s+IN/i.test(createSql)) return;
    const rebuiltSql = createSql
      .replace(/CHECK\s*\(\s*type\s+IN\s*\([^)]*\)\s*\)/i, '')
      .replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?["`]?products["`]?/i, 'CREATE TABLE products_types_tmp');
    const columns = db.getAllSync<{ name: string }>('PRAGMA table_info(products)')
      .map((row) => `"${row.name}"`).join(', ');
    const indexSql = db.getAllSync<{ sql: string }>(
      `SELECT sql FROM sqlite_master WHERE type IN ('index', 'trigger') AND tbl_name = 'products' AND sql IS NOT NULL`
    ).map((row) => row.sql);
    // Only fail on breakage this rebuild causes, not on any old orphan rows already there.
    const violationsBefore = db.getAllSync('PRAGMA foreign_key_check').length;
    db.runSync('PRAGMA foreign_keys = OFF');
    try {
      db.withTransactionSync(() => {
        db.runSync(rebuiltSql);
        db.runSync(`INSERT INTO products_types_tmp (${columns}) SELECT ${columns} FROM products`);
        db.runSync('DROP TABLE products');
        db.runSync('ALTER TABLE products_types_tmp RENAME TO products');
        for (const sql of indexSql) db.runSync(sql.replace(/^CREATE (UNIQUE )?INDEX /i, (m) => `${m}IF NOT EXISTS `));
        const violationsAfter = db.getAllSync('PRAGMA foreign_key_check').length;
        if (violationsAfter > violationsBefore) {
          throw new Error(`products rebuild broke ${violationsAfter - violationsBefore} references`);
        }
      });
    } finally {
      db.runSync('PRAGMA foreign_keys = ON');
    }
    db.runSync('CREATE INDEX IF NOT EXISTS idx_products_business ON products(business_id)');
    db.runSync('CREATE INDEX IF NOT EXISTS idx_products_engine ON products(engine_type_id)');
  });

  // Future migrations go here with incrementing version numbers
}

function applyMigration(version: number, name: string, migrationFn: () => void): void {
  const applied = db.getAllSync<{ version: number }>(
    'SELECT version FROM schema_migrations WHERE version = ?',
    [version]
  );

  if (applied.length > 0) {
    // Migration already applied
    return;
  }

  try {
    // Run the migration
    migrationFn();

    // Record successful migration
    db.runSync(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
      [version, name, new Date().toISOString()]
    );

    console.log(`[DB] Applied migration ${version}: ${name}`);
  } catch (error: any) {
    console.error(`[DB] Failed to apply migration ${version} (${name}):`, error?.message || error);
    throw error;
  }
}

function syncOutboxNeedsUpgrade(): boolean {
  const rows = db.getAllSync<{ sql: string }>(
    `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sync_outbox'`
  );
  const sql = rows[0]?.sql || '';
  return sql.includes("CHECK(status IN ('pending','sent','failed'))");
}

function productsTypeCheckNeedsUpgrade(): boolean {
  const rows = db.getAllSync<{ sql: string }>(
    `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'products'`
  );
  const sql = rows[0]?.sql || '';
  return sql.includes("CHECK (type IN ('main','conrod','other'))");
}

// Rebuilds `tableName` from `createSql` if (and only if) its current schema still
// references a dropped `*_legacy_v*`/`*_widen_tmp` table left behind by an earlier,
// buggy rebuild of `products` (see migration 4's comment). Safe to call unconditionally
// on every launch — it's a no-op once the table's schema is already correct.
function repairChildTableForeignKeyToProducts(tableName: string, createSql: string, columns: string): void {
  const rows = db.getAllSync<{ sql: string }>(
    `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`,
    [tableName]
  );
  const sql = rows[0]?.sql || '';
  if (!sql.includes('products_legacy') && !sql.includes('products_widen_tmp')) return;

  const tempName = `${tableName}_fk_repair_tmp`;
  db.runSync(`ALTER TABLE ${tableName} RENAME TO ${tempName}`);
  db.runSync(createSql);
  db.runSync(`INSERT INTO ${tableName} (${columns}) SELECT ${columns} FROM ${tempName}`);
  db.runSync(`DROP TABLE ${tempName}`);
}

// Per SQLite's documented recipe for schema changes under foreign_keys=ON: run this as
// the last statement before a rebuild transaction commits, and abort if it finds anything.
function assertNoForeignKeyViolations(): void {
  const violations = db.getAllSync<Record<string, unknown>>('PRAGMA foreign_key_check');
  if (violations.length > 0) {
    throw new Error(`Foreign key check failed after table rebuild: ${JSON.stringify(violations)}`);
  }
}

export function ensureDefaultVariantLabelsForBusiness(businessId: string): void {
  initDatabases();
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
  initDatabases();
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

/** The shop's running-low level: a size with this many or fewer (but more than zero) is running low. */
export function getLowStockThreshold(businessId: string | null | undefined): number {
  if (!businessId) return 2;
  const row = getOne<{ t: number | null }>('SELECT low_stock_threshold AS t FROM businesses WHERE id = ?', [businessId]);
  const n = Number(row?.t);
  return Number.isFinite(n) && n >= 1 ? Math.min(9999, Math.round(n)) : 2;
}

export function runningLowRange(threshold: number): string {
  if (threshold <= 1) return '1 left';
  if (threshold === 2) return '1 or 2 left';
  return `${threshold} or fewer left`;
}
