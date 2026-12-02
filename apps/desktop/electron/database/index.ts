// Use CommonJS require to avoid ES module interop issues
const initSqlJs = require('sql.js')
const path = require('path')
const { app } = require('electron')
const fs = require('fs')

let db: any = null
let dbPath: string = ''
let SQLModule: any = null
let userDataPath: string = ''

// --- Business Registry ---
interface BusinessRegistryEntry {
  id: string
  name: string
  dbFile: string
  lastUsedAt: string
}
interface BusinessRegistry {
  businesses: BusinessRegistryEntry[]
  lastBusinessId: string | null
}

function getRegistryPath(): string {
  return path.join(userDataPath || app.getPath('userData'), 'db-registry.json')
}

function loadRegistry(): BusinessRegistry {
  const registryPath = getRegistryPath()
  if (fs.existsSync(registryPath)) {
    try {
      return JSON.parse(fs.readFileSync(registryPath, 'utf-8'))
    } catch {
      return { businesses: [], lastBusinessId: null }
    }
  }
  return { businesses: [], lastBusinessId: null }
}

function saveRegistry(registry: BusinessRegistry): void {
  const registryPath = getRegistryPath()
  const tmpPath = registryPath + '.tmp'
  fs.writeFileSync(tmpPath, JSON.stringify(registry, null, 2), 'utf-8')
  fs.renameSync(tmpPath, registryPath)
}

function getDbPathForBusiness(businessId: string): string {
  const dbDir = path.join(userDataPath, 'databases')
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true })
  }
  return path.join(dbDir, `autostock_${businessId}.db`)
}

export function registerBusiness(businessId: string, businessName: string): void {
  const registry = loadRegistry()
  const existing = registry.businesses.find((b) => b.id === businessId)
  if (existing) {
    existing.name = businessName
    existing.lastUsedAt = new Date().toISOString()
  } else {
    registry.businesses.push({
      id: businessId,
      name: businessName,
      dbFile: `autostock_${businessId}.db`,
      lastUsedAt: new Date().toISOString(),
    })
  }
  registry.lastBusinessId = businessId
  saveRegistry(registry)
}

export function listRegisteredBusinesses(): BusinessRegistryEntry[] {
  return loadRegistry().businesses
}

export function getActiveBusinessId(): string | null {
  return loadRegistry().lastBusinessId
}

export function getDatabase(): any {
  if (!db) {
    throw new Error('Database not initialized. Call initDatabase() first.')
  }
  return db
}

async function ensureSqlModule(): Promise<any> {
  if (SQLModule) return SQLModule

  const wasmCandidates = [
    path.resolve(__dirname, '../../node_modules/sql.js/dist/sql-wasm.wasm'),
    path.resolve(__dirname, '../../../node_modules/sql.js/dist/sql-wasm.wasm'),
    path.resolve(__dirname, '../../../../node_modules/sql.js/dist/sql-wasm.wasm'),
    path.resolve(process.resourcesPath || '', 'app/node_modules/sql.js/dist/sql-wasm.wasm'),
    path.resolve(process.resourcesPath || '', 'node_modules/sql.js/dist/sql-wasm.wasm'),
  ]
  const wasmPath = wasmCandidates.find((candidate: string) => candidate && fs.existsSync(candidate))
  if (wasmPath) {
    console.log('sql.js wasm path:', wasmPath)
  } else {
    console.warn('sql.js wasm path not found in expected locations; using default resolver')
  }

  SQLModule = await initSqlJs(
    wasmPath
      ? { locateFile: (file: string) => (file === 'sql-wasm.wasm' ? wasmPath : file) }
      : undefined
  )
  return SQLModule
}

function openDbFile(targetPath: string): any {
  if (fs.existsSync(targetPath)) {
    const fileBuffer = fs.readFileSync(targetPath)
    return new SQLModule.Database(fileBuffer)
  }
  return new SQLModule.Database()
}

export async function initDatabase(businessId?: string): Promise<void> {
  userDataPath = app.getPath('userData')
  if (!fs.existsSync(userDataPath)) {
    fs.mkdirSync(userDataPath, { recursive: true })
  }

  await ensureSqlModule()

  // Migrate legacy single-file DB if it exists
  const legacyDbPath = path.join(userDataPath, 'autostock.db')
  if (fs.existsSync(legacyDbPath)) {
    await migrateLegacyDatabase(legacyDbPath)
  }

  const registry = loadRegistry()
  const targetBusinessId = businessId || registry.lastBusinessId

  if (targetBusinessId) {
    dbPath = getDbPathForBusiness(targetBusinessId)
    registry.lastBusinessId = targetBusinessId
    const entry = registry.businesses.find((b) => b.id === targetBusinessId)
    if (entry) entry.lastUsedAt = new Date().toISOString()
    saveRegistry(registry)
  } else {
    // No business yet — use a temporary DB until login/signup provides a business_id
    const dbDir = path.join(userDataPath, 'databases')
    if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true })
    dbPath = path.join(dbDir, 'autostock_default.db')
  }

  console.log('Database path:', dbPath)

  db = openDbFile(dbPath)
  runMigrations()
  saveDatabase()

  console.log('Database initialized successfully')
}

export async function switchDatabase(businessId: string, businessName?: string): Promise<void> {
  // Save and close current DB
  if (db) {
    saveDatabase()
    try { db.close() } catch {}
    db = null
  }

  if (!SQLModule) await ensureSqlModule()

  if (businessName) {
    registerBusiness(businessId, businessName)
  }

  dbPath = getDbPathForBusiness(businessId)
  const registry = loadRegistry()
  registry.lastBusinessId = businessId
  const entry = registry.businesses.find((b) => b.id === businessId)
  if (entry) entry.lastUsedAt = new Date().toISOString()
  saveRegistry(registry)

  console.log('Switching database to:', dbPath)
  db = openDbFile(dbPath)
  runMigrations()
  saveDatabase()
  console.log('Database switched successfully')
}

async function migrateLegacyDatabase(legacyPath: string): Promise<void> {
  console.log('Migrating legacy database from:', legacyPath)

  if (!SQLModule) await ensureSqlModule()

  // Open legacy DB to find the business ID
  const legacyBuffer = fs.readFileSync(legacyPath)
  const legacyDb = new SQLModule.Database(legacyBuffer)

  let businessId = 'legacy'
  let businessName = 'My Business'
  try {
    const result = legacyDb.exec('SELECT id, name FROM businesses LIMIT 1')
    if (result.length > 0 && result[0].values.length > 0) {
      businessId = String(result[0].values[0][0])
      businessName = String(result[0].values[0][1]) || 'My Business'
    }
  } catch {}
  legacyDb.close()

  // Move legacy DB to namespaced location
  const newPath = getDbPathForBusiness(businessId)
  if (!fs.existsSync(newPath)) {
    const dbDir = path.dirname(newPath)
    if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true })
    fs.copyFileSync(legacyPath, newPath)
  }

  // Register the business
  registerBusiness(businessId, businessName)

  // Rename legacy file so migration doesn't run again
  const backupPath = legacyPath + '.migrated'
  fs.renameSync(legacyPath, backupPath)
  console.log('Legacy database migrated to:', newPath)
}

export function saveDatabase(): void {
  if (db && dbPath) {
    const dir = path.dirname(dbPath)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    const data = db.export()
    const buffer = Buffer.from(data)
    fs.writeFileSync(dbPath, buffer)
  }
}

export function getDatabasePath(): string {
  return dbPath
}

export function exportDatabaseSnapshot(targetPath: string): void {
  if (!db) {
    throw new Error('Database not initialized')
  }
  const data = db.export()
  fs.writeFileSync(targetPath, Buffer.from(data))
}

export function importDatabaseSnapshot(sourcePath: string): void {
  if (!SQLModule) {
    throw new Error('Database engine not initialized')
  }
  if (!fs.existsSync(sourcePath)) {
    throw new Error('Backup file not found')
  }
  const fileBuffer = fs.readFileSync(sourcePath)
  if (db) {
    try { db.close() } catch {}
  }
  db = new SQLModule.Database(fileBuffer)
  runMigrations()
  saveDatabase()
}

function runMigrations(): void {
  if (!db) return

  // Create migrations table if not exists
  db.run(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `)

  // Check if initial schema has been applied
  const result = db.exec("SELECT * FROM _migrations WHERE name = '001_initial_schema'")

  if (result.length === 0 || result[0].values.length === 0) {
    console.log('Applying initial schema migration...')
    applyInitialSchema()
    db.run("INSERT INTO _migrations (name) VALUES ('001_initial_schema')")
    saveDatabase()
    console.log('Initial schema migration applied')
  }

  // Apply subsequent migrations
  applyMigrationIfNeeded('002_invoices_sets_sales_updates', applyMigration002)
  applyMigrationIfNeeded('003_batch_costing_profit', applyMigration003)
  applyMigrationIfNeeded('004_sync_tables', applyMigration004)
  applyMigrationIfNeeded('005_repair_sale_item_cost_profit', applyMigration005)
  applyMigrationIfNeeded('006_repair_sales_created_by_name', applyMigration006)
  applyMigrationIfNeeded('007_backfill_missing_invoices', applyMigration007)
  applyMigrationIfNeeded('008_backfill_users_from_sales', applyMigration008)
  applyMigrationIfNeeded('009_repair_missing_invoices_again', applyMigration007)
  applyMigrationIfNeeded('010_variant_system_v2', applyMigration010)
  applyMigrationIfNeeded('011_backfill_missing_variant_labels_on_products', applyMigration011)
  applyMigrationIfNeeded('012_backfill_missing_variant_labels_on_products_v2', applyMigration011)
  applyMigrationIfNeeded('013_backfill_missing_business_rows_for_variants', applyMigration011)
  applyMigrationIfNeeded('014_allow_oversell', applyMigration014)
  applyMigrationIfNeeded('015_customer_system_v3_phase1', applyMigration015)
  applyMigrationIfNeeded('016_payments_system_v3_phase2', applyMigration016)
  applyMigrationIfNeeded('017_recompute_customer_balances_phase2', applyMigration017)
  applyMigrationIfNeeded('018_dedupe_customers_and_lock_name_uniqueness_phase2', applyMigration018)
  applyMigrationIfNeeded('019_returns_audit_backup_devices_phase4to7', applyMigration019)
  applyMigrationIfNeeded('020_sales_status_for_voids', applyMigration020)
  applyMigrationIfNeeded('021_report_snapshots_v5', applyMigration021)
  applyMigrationIfNeeded('022_sync_v5_smarter_sync', applyMigration022)
  applyMigrationIfNeeded('023_applied_events_source_column', applyMigration023)
  applyMigrationIfNeeded('024_snapshot_convergent_sync_v6', applyMigration024)
  applyMigrationIfNeeded('025_snapshot_stock_on_hand_projection', applyMigration025)
  applyMigrationIfNeeded('026_onboarding_settings', applyMigration026)
  applyMigrationIfNeeded('027_sync_outbox_reversals', applyMigration027)
  applyMigrationIfNeeded('028_widen_products_type_check', applyMigration028)
  applyMigrationIfNeeded('029_low_stock_threshold', applyMigration029)
  applyMigrationIfNeeded('030_set_size_prices', applyMigration030)
  applyMigrationIfNeeded('031_products_any_type', applyMigration031)

  // Self-heal legacy products that were created with only STD variants.
  ensureAllProductsHaveBusinessVariants()
}

function applyInitialSchema(): void {
  if (!db) return

  // Execute schema statements one by one
  const statements = [
    `CREATE TABLE IF NOT EXISTS businesses (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      address_street TEXT,
      address_city TEXT,
      address_state TEXT,
      phone TEXT,
      email TEXT,
      logo_path TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      password_hash TEXT NOT NULL,
      role TEXT CHECK (role IN ('owner', 'employee')) NOT NULL,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id)
    )`,

    `CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )`,

    `CREATE TABLE IF NOT EXISTS invite_codes (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      used_by TEXT,
      expires_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (used_by) REFERENCES users(id)
    )`,

    `CREATE TABLE IF NOT EXISTS engine_types (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      name TEXT NOT NULL,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      UNIQUE(business_id, name)
    )`,

    `CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      engine_type_id TEXT,
      name TEXT NOT NULL,
      type TEXT DEFAULT 'other',
      price REAL DEFAULT 0,
      cost_price REAL DEFAULT 0,
      quantity INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (engine_type_id) REFERENCES engine_types(id)
    )`,

    `CREATE TABLE IF NOT EXISTS sets (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      engine_type_id TEXT,
      name TEXT NOT NULL,
      price REAL DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (engine_type_id) REFERENCES engine_types(id)
    )`,

    `CREATE TABLE IF NOT EXISTS set_items (
      id TEXT PRIMARY KEY,
      set_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      qty_required INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (set_id) REFERENCES sets(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id),
      UNIQUE(set_id, product_id)
    )`,

    `CREATE TABLE IF NOT EXISTS inventory_logs (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      action TEXT CHECK (action IN ('added', 'removed', 'sold', 'reset')) NOT NULL,
      quantity INTEGER NOT NULL,
      previous_quantity INTEGER NOT NULL,
      new_quantity INTEGER NOT NULL,
      performed_by TEXT NOT NULL,
      performed_by_name TEXT NOT NULL,
      note TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (performed_by) REFERENCES users(id)
    )`,

    `CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT,
      business_name TEXT,
      address TEXT,
      is_active INTEGER DEFAULT 1,
      is_blocked INTEGER DEFAULT 0,
      credit_limit REAL DEFAULT 0,
      credit_balance REAL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      UNIQUE(business_id, name)
    )`,

    `CREATE TABLE IF NOT EXISTS customer_ledger (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      entry_type TEXT NOT NULL CHECK(entry_type IN ('purchase','payment','return','adjustment')),
      amount REAL DEFAULT 0,
      balance_delta REAL DEFAULT 0,
      balance_after REAL DEFAULT 0,
      reference_type TEXT,
      reference_id TEXT,
      note TEXT,
      created_by TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (customer_id) REFERENCES customers(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    )`,

    `CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      note TEXT,
      recorded_by TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (customer_id) REFERENCES customers(id),
      FOREIGN KEY (recorded_by) REFERENCES users(id)
    )`,

    `CREATE TABLE IF NOT EXISTS sales (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      customer_id TEXT,
      customer_name TEXT,
      subtotal REAL DEFAULT 0,
      total REAL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK(status IN ('COMPLETED', 'VOID')),
      payment_method TEXT,
      created_by TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      created_by_role TEXT NOT NULL,
      notes TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (customer_id) REFERENCES customers(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    )`,

    `CREATE TABLE IF NOT EXISTS sale_items (
      id TEXT PRIMARY KEY,
      sale_id TEXT NOT NULL,
      product_id TEXT,
      set_id TEXT,
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      subtotal REAL NOT NULL,
      cost_total REAL DEFAULT 0,
      profit_total REAL DEFAULT 0,
      item_name TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (set_id) REFERENCES sets(id)
    )`,

    `CREATE TABLE IF NOT EXISTS sale_returns (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      sale_id TEXT NOT NULL,
      customer_id TEXT,
      return_type TEXT NOT NULL CHECK(return_type IN ('refund', 'void')) DEFAULT 'refund',
      total_refund REAL DEFAULT 0,
      note TEXT,
      created_by TEXT,
      created_by_name TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (sale_id) REFERENCES sales(id),
      FOREIGN KEY (customer_id) REFERENCES customers(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    )`,

    `CREATE TABLE IF NOT EXISTS sale_return_items (
      id TEXT PRIMARY KEY,
      return_id TEXT NOT NULL,
      sale_item_id TEXT,
      product_id TEXT,
      set_id TEXT,
      variant_id TEXT,
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      subtotal REAL NOT NULL,
      cost_total REAL DEFAULT 0,
      item_name TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (return_id) REFERENCES sale_returns(id) ON DELETE CASCADE,
      FOREIGN KEY (sale_item_id) REFERENCES sale_items(id),
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (set_id) REFERENCES sets(id)
    )`,

    `CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      payload_json TEXT,
      created_by TEXT,
      created_by_name TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    )`,

    `CREATE TABLE IF NOT EXISTS device_registry_local (
      device_id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      user_id TEXT,
      device_name TEXT,
      last_seen_at TEXT,
      is_revoked INTEGER DEFAULT 0,
      revoked_at TEXT,
      revoked_by TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id)
    )`,

    `CREATE TABLE IF NOT EXISTS inventory_batches (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      qty_added INTEGER NOT NULL,
      qty_remaining INTEGER NOT NULL,
      unit_cost REAL NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (product_id) REFERENCES products(id)
    )`,

    `CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      sale_id TEXT NOT NULL UNIQUE,
      invoice_number INTEGER NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
      UNIQUE(business_id, invoice_number)
    )`,

    `CREATE TABLE IF NOT EXISTS payment_details (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL UNIQUE,
      bank_name TEXT,
      account_name TEXT,
      account_number TEXT,
      notes TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id)
    )`,

    // Indexes
    'CREATE INDEX IF NOT EXISTS idx_users_business ON users(business_id)',
    'CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)',
    'CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone)',
    'CREATE INDEX IF NOT EXISTS idx_products_business ON products(business_id)',
    'CREATE INDEX IF NOT EXISTS idx_products_engine ON products(engine_type_id)',
    'CREATE INDEX IF NOT EXISTS idx_sales_business ON sales(business_id)',
    'CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at)',
    'CREATE INDEX IF NOT EXISTS idx_sales_created_by ON sales(created_by)',
    'CREATE INDEX IF NOT EXISTS idx_inventory_logs_product ON inventory_logs(product_id)',
    'CREATE INDEX IF NOT EXISTS idx_customers_business ON customers(business_id)',
    'CREATE INDEX IF NOT EXISTS idx_customer_ledger_business ON customer_ledger(business_id)',
    'CREATE INDEX IF NOT EXISTS idx_customer_ledger_customer ON customer_ledger(customer_id)',
    'CREATE INDEX IF NOT EXISTS idx_customer_ledger_ref ON customer_ledger(reference_type, reference_id)',
    'CREATE INDEX IF NOT EXISTS idx_payments_business ON payments(business_id)',
    'CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id)',
    'CREATE INDEX IF NOT EXISTS idx_invoices_business ON invoices(business_id)',
    'CREATE INDEX IF NOT EXISTS idx_invoices_sale ON invoices(sale_id)',
    'CREATE INDEX IF NOT EXISTS idx_batches_product ON inventory_batches(product_id)',
    'CREATE INDEX IF NOT EXISTS idx_batches_business ON inventory_batches(business_id)',
    'CREATE INDEX IF NOT EXISTS idx_sale_returns_business ON sale_returns(business_id)',
    'CREATE INDEX IF NOT EXISTS idx_sale_returns_sale ON sale_returns(sale_id)',
    'CREATE INDEX IF NOT EXISTS idx_sale_return_items_return ON sale_return_items(return_id)',
    'CREATE INDEX IF NOT EXISTS idx_audit_logs_business_created ON audit_logs(business_id, created_at)',
    'CREATE INDEX IF NOT EXISTS idx_device_registry_local_business ON device_registry_local(business_id)',
  ]

  for (const stmt of statements) {
    db.run(stmt)
  }
}

function applyMigrationIfNeeded(name: string, fn: () => void): void {
  if (!db) return
  const result = db.exec(`SELECT * FROM _migrations WHERE name = '${name}'`)
  if (result.length === 0 || result[0].values.length === 0) {
    try {
      console.log(`Applying migration: ${name}...`)
      fn()
      db.run('INSERT INTO _migrations (name) VALUES (?)', [name])
      saveDatabase()
      console.log(`Migration applied: ${name}`)
    } catch (err: any) {
      console.error(`Migration ${name} failed:`, err?.message || err)
    }
  }
}

function columnExists(table: string, column: string): boolean {
  if (!db) return false
  const result = db.exec(`PRAGMA table_info(${table})`)
  if (!result || result.length === 0) return false
  const columns = result[0].values.map((row: any[]) => row[1])
  return columns.includes(column)
}

function applyMigration002(): void {
  if (!db) return

  // Add qty_required to set_items
  if (!columnExists('set_items', 'qty_required')) {
    db.run('ALTER TABLE set_items ADD COLUMN qty_required INTEGER DEFAULT 1')
  }

  // Add payment_method to sales
  if (!columnExists('sales', 'payment_method')) {
    db.run('ALTER TABLE sales ADD COLUMN payment_method TEXT')
  }

  // Add cost_price to products
  if (!columnExists('products', 'cost_price')) {
    db.run('ALTER TABLE products ADD COLUMN cost_price REAL DEFAULT 0')
  }

  // Create invoices table
  db.run(`
    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      sale_id TEXT NOT NULL UNIQUE,
      invoice_number INTEGER NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
      UNIQUE(business_id, invoice_number)
    )
  `)

  // Backfill main/conrod products for existing engine types
  db.run(`
    INSERT INTO products (id, business_id, engine_type_id, name, type, price, quantity)
    SELECT hex(randomblob(16)), e.business_id, e.id, e.name || ' Main', 'main', 0, 0
    FROM engine_types e
    WHERE NOT EXISTS (
      SELECT 1 FROM products p WHERE p.engine_type_id = e.id AND p.type = 'main'
    )
  `)

  db.run(`
    INSERT INTO products (id, business_id, engine_type_id, name, type, price, quantity)
    SELECT hex(randomblob(16)), e.business_id, e.id, e.name || ' Conrod', 'conrod', 0, 0
    FROM engine_types e
    WHERE NOT EXISTS (
      SELECT 1 FROM products p WHERE p.engine_type_id = e.id AND p.type = 'conrod'
    )
  `)

  // Indexes
  db.run('CREATE INDEX IF NOT EXISTS idx_invoices_business ON invoices(business_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_invoices_sale ON invoices(sale_id)')
}

function applyMigration003(): void {
  if (!db) return

  if (!columnExists('sale_items', 'cost_total')) {
    db.run('ALTER TABLE sale_items ADD COLUMN cost_total REAL DEFAULT 0')
  }
  if (!columnExists('sale_items', 'profit_total')) {
    db.run('ALTER TABLE sale_items ADD COLUMN profit_total REAL DEFAULT 0')
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS inventory_batches (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      qty_added INTEGER NOT NULL,
      qty_remaining INTEGER NOT NULL,
      unit_cost REAL NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (product_id) REFERENCES products(id)
    )
  `)

  db.run('CREATE INDEX IF NOT EXISTS idx_batches_product ON inventory_batches(product_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_batches_business ON inventory_batches(business_id)')

  // Seed batches for existing stock without batches
  db.run(`
    INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost)
    SELECT hex(randomblob(16)), p.business_id, p.id, p.quantity, p.quantity, COALESCE(p.cost_price, 0)
    FROM products p
    WHERE p.quantity > 0
      AND NOT EXISTS (
        SELECT 1 FROM inventory_batches b WHERE b.product_id = p.id
      )
  `)

  // Backfill cost_total for product sale items using current product cost_price
  db.run(`
    UPDATE sale_items
    SET cost_total = (
      SELECT COALESCE(p.cost_price, 0) * sale_items.quantity
      FROM products p
      WHERE p.id = sale_items.product_id
    )
    WHERE product_id IS NOT NULL
  `)

  // Backfill cost_total for set sale items using current component cost_price
  db.run(`
    UPDATE sale_items
    SET cost_total = (
      SELECT COALESCE(SUM(si.qty_required * sale_items.quantity * p.cost_price), 0)
      FROM set_items si
      JOIN products p ON p.id = si.product_id
      WHERE si.set_id = sale_items.set_id
    )
    WHERE set_id IS NOT NULL
  `)

  // Backfill profit_total
  db.run(`
    UPDATE sale_items
    SET profit_total = subtotal - COALESCE(cost_total, 0)
  `)
}

function applyMigration004(): void {
  if (!db) return

  // Sync outbox: stores events pending upload (repo mapping: sync_outbox == outbox_events logical role)
  db.run(`
    CREATE TABLE IF NOT EXISTS sync_outbox (
      event_id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
      retry_count INTEGER DEFAULT 0,
      last_error TEXT
    )
  `)

  db.run('CREATE INDEX IF NOT EXISTS idx_sync_outbox_status ON sync_outbox(status)')
  db.run('CREATE INDEX IF NOT EXISTS idx_sync_outbox_seq ON sync_outbox(seq)')

  // Sync state: tracks cursor and device identity
  db.run(`
    CREATE TABLE IF NOT EXISTS sync_state (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      device_id TEXT NOT NULL,
      cursor TEXT DEFAULT '',
      last_sync_at TEXT,
      last_seq_sent INTEGER DEFAULT 0
    )
  `)

  // Applied events: tracks remote events already applied locally
  db.run(`
    CREATE TABLE IF NOT EXISTS applied_events (
      event_id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'pull_apply'
    )
  `)

  // Cached auth: stores session for offline login
  db.run(`
    CREATE TABLE IF NOT EXISTS cached_auth (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      user_id TEXT NOT NULL,
      business_id TEXT NOT NULL,
      user_profile_json TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      last_online_login TEXT NOT NULL,
      refresh_token_encrypted TEXT,
      access_token_encrypted TEXT,
      token_expires_at TEXT
    )
  `)

  // Initialize device_id in sync_state
  const crypto = require('crypto')
  const deviceId = crypto.randomUUID()
  db.run(
    'INSERT OR IGNORE INTO sync_state (id, device_id, cursor, last_seq_sent) VALUES (1, ?, \'\', 0)',
    [deviceId]
  )
}

function applyMigration005(): void {
  if (!db) return

  db.run(`
    UPDATE sale_items
    SET cost_total = (
      SELECT COALESCE(p.cost_price, 0) * sale_items.quantity
      FROM products p
      WHERE p.id = sale_items.product_id
    )
    WHERE product_id IS NOT NULL
      AND subtotal > 0
      AND (cost_total IS NULL OR cost_total = 0)
  `)

  db.run(`
    UPDATE sale_items
    SET cost_total = (
      SELECT COALESCE(SUM(si.qty_required * sale_items.quantity * p.cost_price), 0)
      FROM set_items si
      JOIN products p ON p.id = si.product_id
      WHERE si.set_id = sale_items.set_id
    )
    WHERE set_id IS NOT NULL
      AND subtotal > 0
      AND (cost_total IS NULL OR cost_total = 0)
  `)

  db.run(`
    UPDATE sale_items
    SET profit_total = subtotal - COALESCE(cost_total, 0)
    WHERE subtotal > 0
      AND (
        profit_total IS NULL
        OR profit_total = 0
        OR ABS(profit_total - subtotal) < 0.0001
      )
  `)
}

function applyMigration006(): void {
  if (!db) return

  db.run(`
    UPDATE sales
    SET created_by_name = COALESCE(
      (SELECT u.full_name FROM users u WHERE u.id = sales.created_by),
      sales.created_by_name,
      'Unknown user'
    )
    WHERE created_by IS NOT NULL
      AND (created_by_name IS NULL OR TRIM(created_by_name) = '')
  `)

  db.run(`
    UPDATE sales
    SET created_by_name = 'Unknown user'
    WHERE created_by_name IS NULL OR TRIM(created_by_name) = ''
  `)
}

function applyMigration007(): void {
  if (!db) return

  const missing = db.exec(`
    SELECT s.id as sale_id, s.business_id as business_id, s.created_at as created_at
    FROM sales s
    LEFT JOIN invoices i ON i.sale_id = s.id
    WHERE i.id IS NULL
    ORDER BY s.business_id ASC, datetime(s.created_at) ASC
  `)

  if (!missing || missing.length === 0 || missing[0].values.length === 0) return

  const nextInvoiceByBusiness = new Map<string, number>()
  const rows = missing[0].values
  for (const row of rows) {
    const saleId = row[0] as string
    const businessId = row[1] as string
    const createdAt = (row[2] as string) || new Date().toISOString()

    if (!nextInvoiceByBusiness.has(businessId)) {
      const maxResult = db.exec('SELECT COALESCE(MAX(invoice_number), 0) FROM invoices WHERE business_id = ?', [businessId])
      const currentMax = maxResult.length > 0 && maxResult[0].values.length > 0
        ? Number(maxResult[0].values[0][0]) || 0
        : 0
      nextInvoiceByBusiness.set(businessId, currentMax + 1)
    }

    const invoiceNo = nextInvoiceByBusiness.get(businessId) || 1
    db.run(
      'INSERT OR IGNORE INTO invoices (id, business_id, sale_id, invoice_number, created_at) VALUES (hex(randomblob(16)), ?, ?, ?, ?)',
      [businessId, saleId, invoiceNo, createdAt]
    )
    nextInvoiceByBusiness.set(businessId, invoiceNo + 1)
  }
}

function applyMigration008(): void {
  if (!db) return

  db.run(`
    INSERT OR IGNORE INTO users (
      id, business_id, full_name, email, phone, password_hash, role, is_active, created_at, updated_at
    )
    SELECT
      s.created_by,
      s.business_id,
      COALESCE(NULLIF(TRIM(s.created_by_name), ''), 'Synced User'),
      NULL,
      NULL,
      'synced-placeholder',
      CASE WHEN LOWER(COALESCE(s.created_by_role, 'employee')) = 'owner' THEN 'owner' ELSE 'employee' END,
      1,
      COALESCE(s.created_at, CURRENT_TIMESTAMP),
      CURRENT_TIMESTAMP
    FROM sales s
    WHERE s.created_by IS NOT NULL AND TRIM(s.created_by) <> ''
  `)

  db.run(`
    INSERT OR IGNORE INTO users (
      id, business_id, full_name, email, phone, password_hash, role, is_active, created_at, updated_at
    )
    SELECT
      il.performed_by,
      p.business_id,
      COALESCE(NULLIF(TRIM(il.performed_by_name), ''), 'Synced User'),
      NULL,
      NULL,
      'synced-placeholder',
      'employee',
      1,
      COALESCE(il.created_at, CURRENT_TIMESTAMP),
      CURRENT_TIMESTAMP
    FROM inventory_logs il
    JOIN products p ON p.id = il.product_id
    WHERE il.performed_by IS NOT NULL AND TRIM(il.performed_by) <> ''
  `)
}

function applyMigration010(): void {
  if (!db) return

  db.run(`
    CREATE TABLE IF NOT EXISTS business_variant_labels (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      label TEXT NOT NULL,
      numeric_value REAL,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      UNIQUE (business_id, label)
    )
  `)

  db.run(`
    CREATE TABLE IF NOT EXISTS product_variants (
      variant_id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      label TEXT NOT NULL,
      numeric_value REAL,
      price_override REAL,
      quantity INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      UNIQUE (product_id, label, business_id)
    )
  `)

  if (!columnExists('sale_items', 'variant_id')) {
    db.run('ALTER TABLE sale_items ADD COLUMN variant_id TEXT')
  }
  if (!columnExists('inventory_logs', 'variant_id')) {
    db.run('ALTER TABLE inventory_logs ADD COLUMN variant_id TEXT')
  }

  // Backfill NULL is_active values for legacy rows
  db.run('UPDATE business_variant_labels SET is_active = 1 WHERE is_active IS NULL')
  db.run('UPDATE product_variants SET is_active = 1 WHERE is_active IS NULL')

  db.run('CREATE INDEX IF NOT EXISTS idx_variant_labels_business ON business_variant_labels(business_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_product_variants_product ON product_variants(product_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_product_variants_business ON product_variants(business_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_sale_items_variant ON sale_items(variant_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_inventory_logs_variant ON inventory_logs(variant_id)')

  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), src.business_id, 'STD', NULL, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM (
      SELECT id AS business_id FROM businesses
      UNION
      SELECT business_id FROM products
    ) src
  `)
  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), src.business_id, '0.25', 0.25, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM (
      SELECT id AS business_id FROM businesses
      UNION
      SELECT business_id FROM products
    ) src
  `)
  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), src.business_id, '0.50', 0.50, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM (
      SELECT id AS business_id FROM businesses
      UNION
      SELECT business_id FROM products
    ) src
  `)
  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), src.business_id, '0.75', 0.75, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM (
      SELECT id AS business_id FROM businesses
      UNION
      SELECT business_id FROM products
    ) src
  `)
  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), src.business_id, '1.00', 1.00, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM (
      SELECT id AS business_id FROM businesses
      UNION
      SELECT business_id FROM products
    ) src
  `)

  db.run(`
    INSERT OR IGNORE INTO product_variants (
      variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at
    )
    SELECT
      hex(randomblob(16)),
      p.business_id,
      p.id,
      'STD',
      NULL,
      NULL,
      COALESCE(p.quantity, 0),
      1,
      CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP
    FROM products p
  `)

  db.run(`
    UPDATE sale_items
    SET variant_id = (
      SELECT pv.variant_id
      FROM product_variants pv
      WHERE pv.product_id = sale_items.product_id
        AND pv.business_id = (SELECT s.business_id FROM sales s WHERE s.id = sale_items.sale_id)
        AND pv.label = 'STD'
      LIMIT 1
    )
    WHERE product_id IS NOT NULL
      AND (variant_id IS NULL OR TRIM(variant_id) = '')
  `)

  db.run(`
    UPDATE inventory_logs
    SET variant_id = (
      SELECT pv.variant_id
      FROM product_variants pv
      WHERE pv.product_id = inventory_logs.product_id
        AND pv.label = 'STD'
      LIMIT 1
    )
    WHERE variant_id IS NULL OR TRIM(variant_id) = ''
  `)

  db.run(`
    UPDATE products
    SET quantity = COALESCE((
      SELECT SUM(COALESCE(pv.quantity, 0))
      FROM product_variants pv
      WHERE pv.product_id = products.id
        AND pv.is_active = 1
    ), 0),
    updated_at = CURRENT_TIMESTAMP
  `)
}

function applyMigration011(): void {
  if (!db) return

  db.run(`
    INSERT OR IGNORE INTO businesses (id, name, created_at, updated_at)
    SELECT p.business_id, 'Recovered Business', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM products p
    WHERE NOT EXISTS (
      SELECT 1 FROM businesses b WHERE b.id = p.business_id
    )
  `)

  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), b.id, 'STD', NULL, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM businesses b
  `)
  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), b.id, '0.25', 0.25, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM businesses b
  `)
  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), b.id, '0.50', 0.50, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM businesses b
  `)
  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), b.id, '0.75', 0.75, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM businesses b
  `)
  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), b.id, '1.00', 1.00, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM businesses b
  `)

  db.run(`
    INSERT OR IGNORE INTO product_variants (
      variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at
    )
    SELECT
      hex(randomblob(16)),
      p.business_id,
      p.id,
      v.label,
      v.numeric_value,
      NULL,
      CASE WHEN v.label = 'STD' THEN COALESCE(p.quantity, 0) ELSE 0 END,
      1,
      CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP
    FROM products p
    JOIN business_variant_labels v ON v.business_id = p.business_id
    WHERE v.is_active = 1
  `)
}

function applyMigration014(): void {
  if (!db) return
  if (!columnExists('businesses', 'allow_oversell')) {
    db.run('ALTER TABLE businesses ADD COLUMN allow_oversell INTEGER DEFAULT 0')
  }
}

function applyMigration015(): void {
  if (!db) return

  if (!columnExists('customers', 'business_name')) {
    db.run('ALTER TABLE customers ADD COLUMN business_name TEXT')
  }
  if (!columnExists('customers', 'address')) {
    db.run('ALTER TABLE customers ADD COLUMN address TEXT')
  }
  if (!columnExists('customers', 'is_active')) {
    db.run('ALTER TABLE customers ADD COLUMN is_active INTEGER DEFAULT 1')
  }
  if (!columnExists('customers', 'is_blocked')) {
    db.run('ALTER TABLE customers ADD COLUMN is_blocked INTEGER DEFAULT 0')
  }
  if (!columnExists('customers', 'credit_limit')) {
    db.run('ALTER TABLE customers ADD COLUMN credit_limit REAL DEFAULT 0')
  }
  if (!columnExists('customers', 'credit_balance')) {
    db.run('ALTER TABLE customers ADD COLUMN credit_balance REAL DEFAULT 0')
  }
  if (!columnExists('customers', 'updated_at')) {
    db.run('ALTER TABLE customers ADD COLUMN updated_at TEXT DEFAULT CURRENT_TIMESTAMP')
  }

  db.run('UPDATE customers SET is_active = 1 WHERE is_active IS NULL')
  db.run('UPDATE customers SET is_blocked = 0 WHERE is_blocked IS NULL')
  db.run('UPDATE customers SET credit_limit = 0 WHERE credit_limit IS NULL')
  db.run('UPDATE customers SET credit_balance = 0 WHERE credit_balance IS NULL')
  db.run('UPDATE customers SET updated_at = COALESCE(updated_at, created_at, CURRENT_TIMESTAMP) WHERE updated_at IS NULL OR TRIM(updated_at) = \'\'')

  db.run(`
    CREATE TABLE IF NOT EXISTS customer_ledger (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      entry_type TEXT NOT NULL CHECK(entry_type IN ('purchase','payment','return','adjustment')),
      amount REAL DEFAULT 0,
      balance_delta REAL DEFAULT 0,
      balance_after REAL DEFAULT 0,
      reference_type TEXT,
      reference_id TEXT,
      note TEXT,
      created_by TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (customer_id) REFERENCES customers(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    )
  `)

  db.run('CREATE INDEX IF NOT EXISTS idx_customer_ledger_business ON customer_ledger(business_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_customer_ledger_customer ON customer_ledger(customer_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_customer_ledger_ref ON customer_ledger(reference_type, reference_id)')

  // Backfill missing customer records from legacy sales that had only customer_name.
  db.run(`
    INSERT OR IGNORE INTO customers
      (id, business_id, name, phone, business_name, address, is_active, is_blocked, credit_limit, credit_balance, created_at, updated_at)
    SELECT
      hex(randomblob(16)),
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
      AND TRIM(s.customer_name) <> ''
  `)

  db.run(`
    UPDATE sales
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
  `)
}

function applyMigration016(): void {
  if (!db) return

  db.run(`
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      note TEXT,
      recorded_by TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (customer_id) REFERENCES customers(id),
      FOREIGN KEY (recorded_by) REFERENCES users(id)
    )
  `)

  db.run('CREATE INDEX IF NOT EXISTS idx_payments_business ON payments(business_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id)')
}

function applyMigration017(): void {
  if (!db) return
  db.run(`
    UPDATE customers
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
    updated_at = COALESCE(updated_at, CURRENT_TIMESTAMP)
  `)
}

function applyMigration018(): void {
  if (!db) return

  const duplicateGroups = db.exec(`
    SELECT business_id, LOWER(TRIM(name)) AS normalized_name, COUNT(*) AS cnt
    FROM customers
    WHERE name IS NOT NULL AND TRIM(name) <> ''
    GROUP BY business_id, LOWER(TRIM(name))
    HAVING COUNT(*) > 1
  `)

  const groups = duplicateGroups.length > 0 ? duplicateGroups[0].values : []
  for (const group of groups) {
    const businessId = String(group[0] || '')
    const normalizedName = String(group[1] || '')
    if (!businessId || !normalizedName) continue

    const rows = db.exec(
      `SELECT id
       FROM customers
       WHERE business_id = ? AND LOWER(TRIM(name)) = ?
       ORDER BY
         CASE WHEN COALESCE(is_blocked, 0) = 0 THEN 0 ELSE 1 END,
         COALESCE(credit_balance, 0) DESC,
         datetime(COALESCE(created_at, CURRENT_TIMESTAMP)) ASC,
         id ASC`,
      [businessId, normalizedName]
    )
    const ids = rows.length > 0 ? rows[0].values.map((row: any[]) => String(row[0])) : []
    const canonicalId = ids[0]
    if (!canonicalId) continue

    for (const duplicateId of ids.slice(1)) {
      db.run('UPDATE sales SET customer_id = ? WHERE customer_id = ?', [canonicalId, duplicateId])
      db.run('UPDATE customer_ledger SET customer_id = ? WHERE customer_id = ?', [canonicalId, duplicateId])
      db.run('UPDATE payments SET customer_id = ? WHERE customer_id = ?', [canonicalId, duplicateId])
      db.run('DELETE FROM customers WHERE id = ?', [duplicateId])
    }
  }

  db.run(`
    UPDATE customers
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
    updated_at = COALESCE(updated_at, CURRENT_TIMESTAMP)
  `)

  db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_business_name_norm ON customers(business_id, LOWER(TRIM(name)))')
}

function applyMigration019(): void {
  if (!db) return

  db.run(`
    CREATE TABLE IF NOT EXISTS sale_returns (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      sale_id TEXT NOT NULL,
      customer_id TEXT,
      return_type TEXT NOT NULL CHECK(return_type IN ('refund', 'void')) DEFAULT 'refund',
      total_refund REAL DEFAULT 0,
      note TEXT,
      created_by TEXT,
      created_by_name TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (sale_id) REFERENCES sales(id),
      FOREIGN KEY (customer_id) REFERENCES customers(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    )
  `)

  db.run(`
    CREATE TABLE IF NOT EXISTS sale_return_items (
      id TEXT PRIMARY KEY,
      return_id TEXT NOT NULL,
      sale_item_id TEXT,
      product_id TEXT,
      set_id TEXT,
      variant_id TEXT,
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      subtotal REAL NOT NULL,
      cost_total REAL DEFAULT 0,
      item_name TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (return_id) REFERENCES sale_returns(id) ON DELETE CASCADE,
      FOREIGN KEY (sale_item_id) REFERENCES sale_items(id),
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (set_id) REFERENCES sets(id)
    )
  `)

  db.run(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      payload_json TEXT,
      created_by TEXT,
      created_by_name TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    )
  `)

  db.run(`
    CREATE TABLE IF NOT EXISTS device_registry_local (
      device_id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      user_id TEXT,
      device_name TEXT,
      last_seen_at TEXT,
      is_revoked INTEGER DEFAULT 0,
      revoked_at TEXT,
      revoked_by TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id)
    )
  `)

  db.run('CREATE INDEX IF NOT EXISTS idx_sale_returns_business ON sale_returns(business_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_sale_returns_sale ON sale_returns(sale_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_sale_return_items_return ON sale_return_items(return_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_audit_logs_business_created ON audit_logs(business_id, created_at)')
  db.run('CREATE INDEX IF NOT EXISTS idx_device_registry_local_business ON device_registry_local(business_id)')
}

function applyMigration020(): void {
  if (!db) return

  if (!columnExists('sales', 'status')) {
    db.run(`ALTER TABLE sales ADD COLUMN status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK(status IN ('COMPLETED', 'VOID'))`)
  }

  db.run(`UPDATE sales SET status = 'COMPLETED' WHERE status IS NULL OR TRIM(status) = ''`)
  db.run(`
    UPDATE sales
    SET status = 'VOID'
    WHERE id IN (
      SELECT DISTINCT sale_id
      FROM sale_returns
      WHERE return_type = 'void'
    )
  `)
}

function applyMigration021(): void {
  if (!db) return

  db.run(`
    CREATE TABLE IF NOT EXISTS report_snapshots (
      id TEXT PRIMARY KEY,
      report_type TEXT NOT NULL,
      filter_hash TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `)
  db.run('CREATE INDEX IF NOT EXISTS idx_report_snapshots_lookup ON report_snapshots(report_type, filter_hash, generated_at DESC)')
  db.run('CREATE INDEX IF NOT EXISTS idx_report_snapshots_type_created ON report_snapshots(report_type, created_at DESC)')

  db.run(`
    CREATE TABLE IF NOT EXISTS report_filter_state (
      report_type TEXT PRIMARY KEY,
      filters_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)
}

function applyMigration022(): void {
  if (!db) return

  const outboxStatusCheck = db.exec(`
    SELECT sql
    FROM sqlite_master
    WHERE type = 'table' AND name = 'sync_outbox'
  `)
  const outboxSql = outboxStatusCheck.length > 0 && outboxStatusCheck[0].values.length > 0
    ? String(outboxStatusCheck[0].values[0][0] || '')
    : ''

  if (outboxSql.includes("CHECK(status IN ('pending','sent','failed'))")) {
    db.run('ALTER TABLE sync_outbox RENAME TO sync_outbox_legacy_v5')
    db.run(`
      CREATE TABLE sync_outbox (
        event_id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','blocked')),
        retry_count INTEGER DEFAULT 0,
        last_error TEXT,
        next_retry_at TEXT,
        last_attempt_at TEXT,
        last_error_code TEXT,
        last_error_message TEXT,
        server_ack_at TEXT,
        correlation_id TEXT
      )
    `)
    db.run(`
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
    `)
    db.run('DROP TABLE sync_outbox_legacy_v5')
  } else {
    if (!columnExists('sync_outbox', 'next_retry_at')) {
      db.run('ALTER TABLE sync_outbox ADD COLUMN next_retry_at TEXT')
    }
    if (!columnExists('sync_outbox', 'last_attempt_at')) {
      db.run('ALTER TABLE sync_outbox ADD COLUMN last_attempt_at TEXT')
    }
    if (!columnExists('sync_outbox', 'last_error_code')) {
      db.run('ALTER TABLE sync_outbox ADD COLUMN last_error_code TEXT')
    }
    if (!columnExists('sync_outbox', 'last_error_message')) {
      db.run('ALTER TABLE sync_outbox ADD COLUMN last_error_message TEXT')
    }
    if (!columnExists('sync_outbox', 'server_ack_at')) {
      db.run('ALTER TABLE sync_outbox ADD COLUMN server_ack_at TEXT')
    }
    if (!columnExists('sync_outbox', 'correlation_id')) {
      db.run('ALTER TABLE sync_outbox ADD COLUMN correlation_id TEXT')
    }
  }

  db.run('CREATE INDEX IF NOT EXISTS idx_sync_outbox_status ON sync_outbox(status)')
  db.run('CREATE INDEX IF NOT EXISTS idx_sync_outbox_seq ON sync_outbox(seq)')
  db.run('CREATE INDEX IF NOT EXISTS idx_sync_outbox_next_retry ON sync_outbox(next_retry_at)')
  db.run('CREATE INDEX IF NOT EXISTS idx_sync_outbox_correlation ON sync_outbox(correlation_id)')

  if (!columnExists('sync_state', 'last_attempted_sync_at')) {
    db.run('ALTER TABLE sync_state ADD COLUMN last_attempted_sync_at TEXT')
  }
  if (!columnExists('sync_state', 'last_successful_sync_at')) {
    db.run('ALTER TABLE sync_state ADD COLUMN last_successful_sync_at TEXT')
  }
  if (!columnExists('sync_state', 'last_cursor')) {
    db.run('ALTER TABLE sync_state ADD COLUMN last_cursor TEXT')
  }
  if (!columnExists('sync_state', 'low_bandwidth_mode')) {
    db.run('ALTER TABLE sync_state ADD COLUMN low_bandwidth_mode INTEGER DEFAULT 0')
  }
  if (!columnExists('sync_state', 'sync_lock_token')) {
    db.run('ALTER TABLE sync_state ADD COLUMN sync_lock_token TEXT')
  }
  if (!columnExists('sync_state', 'sync_lock_acquired_at')) {
    db.run('ALTER TABLE sync_state ADD COLUMN sync_lock_acquired_at TEXT')
  }
  if (!columnExists('sync_state', 'last_sync_error')) {
    db.run('ALTER TABLE sync_state ADD COLUMN last_sync_error TEXT')
  }

  db.run('UPDATE sync_state SET last_cursor = COALESCE(last_cursor, cursor) WHERE id = 1')

  db.run(`
    CREATE TABLE IF NOT EXISTS conflict_cases (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      local_payload_json TEXT NOT NULL,
      server_payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      resolution_choice TEXT
    )
  `)
  db.run('CREATE INDEX IF NOT EXISTS idx_conflict_cases_event ON conflict_cases(event_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_conflict_cases_resolved ON conflict_cases(resolved_at)')

  db.run(`
    CREATE TABLE IF NOT EXISTS sync_activity_log (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL CHECK(source IN ('push','pull')),
      event_id TEXT,
      entity_type TEXT,
      entity_id TEXT,
      summary_text TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `)
  db.run('CREATE INDEX IF NOT EXISTS idx_sync_activity_created ON sync_activity_log(created_at DESC)')

  if (!columnExists('applied_events', 'source')) {
    db.run("ALTER TABLE applied_events ADD COLUMN source TEXT NOT NULL DEFAULT 'pull_apply'")
  }
}

function applyMigration023(): void {
  if (!db) return
  if (!columnExists('applied_events', 'source')) {
    db.run("ALTER TABLE applied_events ADD COLUMN source TEXT NOT NULL DEFAULT 'pull_apply'")
  }
}

function applyMigration024(): void {
  if (!db) return

  if (!columnExists('sync_state', 'last_snapshot_manifest_json')) {
    db.run('ALTER TABLE sync_state ADD COLUMN last_snapshot_manifest_json TEXT')
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS domain_versions (
      domain TEXT PRIMARY KEY,
      version TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      checksum TEXT NOT NULL
    )
  `)

  db.run(`
    CREATE TABLE IF NOT EXISTS snapshot_cache (
      domain TEXT NOT NULL,
      version TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      checksum TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (domain, version)
    )
  `)

  db.run(`
    CREATE TABLE IF NOT EXISTS tombstones_local (
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      deleted_at TEXT NOT NULL,
      PRIMARY KEY (entity_type, entity_id)
    )
  `)

  db.run(`
    CREATE TABLE IF NOT EXISTS sync_diagnostic_reports (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      report_json TEXT NOT NULL
    )
  `)

  db.run(`
    CREATE TABLE IF NOT EXISTS dashboard_stats (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      computed_at TEXT NOT NULL
    )
  `)

  db.run('CREATE INDEX IF NOT EXISTS idx_domain_versions_version ON domain_versions(version)')
  db.run('CREATE INDEX IF NOT EXISTS idx_snapshot_cache_domain_generated ON snapshot_cache(domain, generated_at DESC)')
  db.run('CREATE INDEX IF NOT EXISTS idx_tombstones_local_deleted ON tombstones_local(deleted_at DESC)')
  db.run('CREATE INDEX IF NOT EXISTS idx_sync_diagnostic_reports_created ON sync_diagnostic_reports(created_at DESC)')
}

function applyMigration025(): void {
  if (!db) return

  db.run(`
    CREATE TABLE IF NOT EXISTS stock_on_hand (
      business_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      variant_id TEXT NOT NULL DEFAULT '',
      qty_on_hand REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (business_id, product_id, variant_id)
    )
  `)
  db.run('CREATE INDEX IF NOT EXISTS idx_stock_on_hand_business ON stock_on_hand(business_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_stock_on_hand_product ON stock_on_hand(product_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_stock_on_hand_variant ON stock_on_hand(variant_id)')
}

function applyMigration026(): void {
  if (!db) return

  // Add onboarding_complete and device_name columns
  if (!columnExists('businesses', 'onboarding_complete')) {
    db.run('ALTER TABLE businesses ADD COLUMN onboarding_complete INTEGER DEFAULT 0')
    // Backfill: mark existing businesses with data as onboarded
    db.run(`UPDATE businesses SET onboarding_complete = 1
            WHERE id IN (SELECT DISTINCT business_id FROM products)`)
  }
  if (!columnExists('businesses', 'backup_nag_snooze_until')) {
    db.run('ALTER TABLE businesses ADD COLUMN backup_nag_snooze_until TEXT')
  }

  // Create local_settings table for app-level settings not tied to business
  db.run(`
    CREATE TABLE IF NOT EXISTS local_settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `)
}

function applyMigration027(): void {
  if (!db) return

  // Idempotency guard for reversing a terminally-rejected INVENTORY_MOVEMENT_CREATED
  // event exactly once (see reverseRejectedInventoryMovement in sync-engine.ts).
  db.run(`
    CREATE TABLE IF NOT EXISTS sync_outbox_reversals (
      event_id TEXT PRIMARY KEY,
      reversed_at TEXT NOT NULL
    )
  `)
}

// IMPORTANT: this rebuilds `products` by creating the replacement under a temporary name
// and renaming it into place afterward — it must NEVER rename the live `products` table
// directly. SQLite's ALTER TABLE ... RENAME automatically rewrites the stored FOREIGN KEY
// clause of any other table that references the renamed table by name, so renaming
// `products` (which product_variants/set_items/inventory_logs/sale_items/
// sale_return_items/inventory_batches all reference) would silently repoint those tables'
// schemas at the soon-to-be-dropped legacy copy, permanently orphaning them once it's
// dropped. sql.js doesn't enforce `PRAGMA foreign_keys` today so this wouldn't surface as
// a hard error here the way it did on mobile, but it's still real schema corruption —
// hence the same safe ordering as the mobile fix, plus a foreign_key_check as a cheap
// safety net that costs nothing even with enforcement off.
// Thrust washers (and any part kind added later) need products.type to accept new values.
// The old CHECK list is dropped by rebuilding the table from its own stored definition, so
// every column added over time and every index comes across unchanged. Same safe order as
// migration 028: build under a temporary name, drop the old table, rename the new one in.
function applyMigration031(): void {
  if (!db) return
  const found = db.exec(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'products'`)
  const createSql = found.length > 0 && found[0].values.length > 0 ? String(found[0].values[0][0] || '') : ''
  if (!/CHECK\s*\(\s*type\s+IN/i.test(createSql)) return

  const rebuiltSql = createSql
    .replace(/CHECK\s*\(\s*type\s+IN\s*\([^)]*\)\s*\)/i, '')
    .replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?["`]?products["`]?/i, 'CREATE TABLE products_types_tmp')
  const columnInfo = db.exec('PRAGMA table_info(products)')
  const columns = (columnInfo[0]?.values || []).map((row: any[]) => `"${String(row[1])}"`).join(', ')
  const indexInfo = db.exec(`SELECT sql FROM sqlite_master WHERE type IN ('index', 'trigger') AND tbl_name = 'products' AND sql IS NOT NULL`)
  const indexSql = (indexInfo[0]?.values || []).map((row: any[]) => String(row[0]))

  db.run('BEGIN')
  try {
    db.run(rebuiltSql)
    db.run(`INSERT INTO products_types_tmp (${columns}) SELECT ${columns} FROM products`)
    db.run('DROP TABLE products')
    db.run('ALTER TABLE products_types_tmp RENAME TO products')
    for (const sql of indexSql) db.run(sql.replace(/^CREATE (UNIQUE )?INDEX /i, (m: string) => `${m}IF NOT EXISTS `))
    db.run('COMMIT')
  } catch (error) {
    db.run('ROLLBACK')
    throw error
  }
  db.run('CREATE INDEX IF NOT EXISTS idx_products_business ON products(business_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_products_engine ON products(engine_type_id)')
  const violations = db.exec('PRAGMA foreign_key_check')
  if (violations.length > 0 && violations[0].values.length > 0) {
    console.error('Migration 031: foreign_key_check found violations after products rebuild', violations[0].values)
  }
}

// A set can carry its own price per size (JSON {"0.25": 95000}); empty means the main price.
function applyMigration030(): void {
  if (!db) return
  if (!columnExists('sets', 'size_prices')) {
    db.run('ALTER TABLE sets ADD COLUMN size_prices TEXT')
  }
}

function applyMigration029(): void {
  if (!db) return
  if (!columnExists('businesses', 'low_stock_threshold')) {
    db.run('ALTER TABLE businesses ADD COLUMN low_stock_threshold INTEGER DEFAULT 2')
  }
}

function applyMigration028(): void {
  if (!db) return

  const productsCheck = db.exec(`
    SELECT sql
    FROM sqlite_master
    WHERE type = 'table' AND name = 'products'
  `)
  const productsSql = productsCheck.length > 0 && productsCheck[0].values.length > 0
    ? String(productsCheck[0].values[0][0] || '')
    : ''

  if (productsSql.includes("CHECK (type IN ('main', 'conrod', 'other'))")) {
    db.run(`
      CREATE TABLE products_widen_tmp (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        engine_type_id TEXT,
        name TEXT NOT NULL,
        type TEXT CHECK (type IN ('main', 'conrod', 'other', 'piston_ring', 'cylinder_liner')) DEFAULT 'other',
        price REAL DEFAULT 0,
        cost_price REAL DEFAULT 0,
        quantity INTEGER DEFAULT 0,
        is_active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (engine_type_id) REFERENCES engine_types(id)
      )
    `)
    db.run(`
      INSERT INTO products_widen_tmp (
        id, business_id, engine_type_id, name, type, price, cost_price,
        quantity, is_active, created_at, updated_at
      )
      SELECT
        id, business_id, engine_type_id, name, type, price, cost_price,
        quantity, is_active, created_at, updated_at
      FROM products
    `)
    db.run('DROP TABLE products')
    db.run('ALTER TABLE products_widen_tmp RENAME TO products')

    const violations = db.exec('PRAGMA foreign_key_check')
    if (violations.length > 0 && violations[0].values.length > 0) {
      console.error('Migration 028: foreign_key_check found violations after products rebuild', violations[0].values)
    }
  }

  db.run('CREATE INDEX IF NOT EXISTS idx_products_business ON products(business_id)')
  db.run('CREATE INDEX IF NOT EXISTS idx_products_engine ON products(engine_type_id)')
}

function ensureAllProductsHaveBusinessVariants(): void {
  if (!db) return

  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), src.business_id, 'STD', NULL, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM (
      SELECT id AS business_id FROM businesses
      UNION
      SELECT business_id FROM products
    ) src
  `)
  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), src.business_id, '0.25', 0.25, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM (
      SELECT id AS business_id FROM businesses
      UNION
      SELECT business_id FROM products
    ) src
  `)
  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), src.business_id, '0.50', 0.50, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM (
      SELECT id AS business_id FROM businesses
      UNION
      SELECT business_id FROM products
    ) src
  `)
  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), src.business_id, '0.75', 0.75, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM (
      SELECT id AS business_id FROM businesses
      UNION
      SELECT business_id FROM products
    ) src
  `)
  db.run(`
    INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active, created_at, updated_at)
    SELECT hex(randomblob(16)), src.business_id, '1.00', 1.00, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM (
      SELECT id AS business_id FROM businesses
      UNION
      SELECT business_id FROM products
    ) src
  `)

  db.run(`
    INSERT OR IGNORE INTO product_variants (
      variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at
    )
    SELECT
      hex(randomblob(16)),
      p.business_id,
      p.id,
      v.label,
      v.numeric_value,
      NULL,
      CASE
        WHEN v.label = 'STD' THEN COALESCE((
          SELECT pv.quantity
          FROM product_variants pv
          WHERE pv.product_id = p.id
            AND pv.business_id = p.business_id
            AND pv.label = 'STD'
          LIMIT 1
        ), COALESCE(p.quantity, 0))
        ELSE 0
      END,
      1,
      CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP
    FROM products p
    JOIN business_variant_labels v ON v.business_id = p.business_id
    WHERE v.is_active = 1
      AND p.is_active = 1
  `)
}

export function closeDatabase(): void {
  if (db) {
    saveDatabase()
    db.close()
    db = null
  }
}
