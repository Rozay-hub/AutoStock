import { v4 as uuid } from 'uuid'
import { query, run } from '@/lib/db'
import { emitEngineTypeCreated, emitProductCreated, emitProductVariantCreated, emitSetCreated } from '@/lib/sync-events'

/**
 * Add an engine the shop stocks. Creates the engine type plus its Main and
 * Conrod parts in every active size (STD, 0.25 ... 1.00) and the Main + Conrod
 * set, then queues the matching sync events. Prices and stock start at zero.
 * Returns the engine's id and stored (upper-case) name.
 */
export async function addEngineWithParts(businessId: string, engineModel: string): Promise<{ engineId: string; engineName: string }> {
  const engineId = uuid()
  const engineName = engineModel.trim().toUpperCase()
  const defaultLabels: Array<{ label: string; numeric: number | null }> = [
    { label: 'STD', numeric: null },
    { label: '0.25', numeric: 0.25 },
    { label: '0.50', numeric: 0.5 },
    { label: '0.75', numeric: 0.75 },
    { label: '1.00', numeric: 1.0 },
  ]
  for (const entry of defaultLabels) {
    await run(
      `INSERT OR IGNORE INTO business_variant_labels
        (id, business_id, label, numeric_value, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [uuid(), businessId, entry.label, entry.numeric]
    )
  }
  await run(
    'INSERT INTO engine_types (id, business_id, name) VALUES (?, ?, ?)',
    [engineId, businessId, engineName]
  )

  // Auto-create Main and Conrod products for this engine type
  const mainProductId = uuid()
  const conrodProductId = uuid()
  const now = new Date().toISOString()

  await run(
    `INSERT INTO products (id, business_id, engine_type_id, name, type, price, quantity)
     VALUES (?, ?, ?, ?, 'main', 0, 0)`,
    [mainProductId, businessId, engineId, `${engineName} Main`]
  )
  await run(
    `INSERT INTO products (id, business_id, engine_type_id, name, type, price, quantity)
     VALUES (?, ?, ?, ?, 'conrod', 0, 0)`,
    [conrodProductId, businessId, engineId, `${engineName} Conrod`]
  )

  const labels = await query<{ label: string; numeric_value: number | null }>(
    `SELECT label, numeric_value
     FROM business_variant_labels
     WHERE business_id = ? AND is_active = 1`,
    [businessId]
  )
  const variantRows = labels.length
    ? labels
    : [{ label: 'STD', numeric_value: null }]
  const existingMain = await query<{ label: string }>(
    'SELECT label FROM product_variants WHERE business_id = ? AND product_id = ?',
    [businessId, mainProductId]
  )
  const existingConrod = await query<{ label: string }>(
    'SELECT label FROM product_variants WHERE business_id = ? AND product_id = ?',
    [businessId, conrodProductId]
  )
  const existingMainSet = new Set(existingMain.map((v) => v.label))
  const existingConrodSet = new Set(existingConrod.map((v) => v.label))
  for (const row of variantRows) {
    if (!existingMainSet.has(row.label)) {
      const mainVariantId = uuid()
      await run(
        `INSERT OR IGNORE INTO product_variants
          (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active)
         VALUES (?, ?, ?, ?, ?, NULL, 0, 1)`,
        [mainVariantId, businessId, mainProductId, row.label, row.numeric_value ?? null]
      )
      await emitProductVariantCreated({
        variantId: mainVariantId,
        businessId: businessId,
        productId: mainProductId,
        label: row.label,
        numericValue: row.numeric_value,
        quantity: 0,
        isActive: true,
        createdAt: now,
      })
    }
    if (!existingConrodSet.has(row.label)) {
      const conrodVariantId = uuid()
      await run(
        `INSERT OR IGNORE INTO product_variants
          (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active)
         VALUES (?, ?, ?, ?, ?, NULL, 0, 1)`,
        [conrodVariantId, businessId, conrodProductId, row.label, row.numeric_value ?? null]
      )
      await emitProductVariantCreated({
        variantId: conrodVariantId,
        businessId: businessId,
        productId: conrodProductId,
        label: row.label,
        numericValue: row.numeric_value,
        quantity: 0,
        isActive: true,
        createdAt: now,
      })
    }
  }

  // Auto-create Set since both Main and Conrod now exist
  const setId = uuid()
  await run(
    `INSERT INTO sets (id, business_id, engine_type_id, name, price) VALUES (?, ?, ?, ?, 0)`,
    [setId, businessId, engineId, `${engineName} Set`]
  )
  await run(
    `INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, 1)`,
    [uuid(), setId, mainProductId]
  )
  await run(
    `INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, 1)`,
    [uuid(), setId, conrodProductId]
  )

  // Emit sync events
  await emitEngineTypeCreated({ engineTypeId: engineId, businessId: businessId, name: engineName, createdAt: now })
  await emitProductCreated({ productId: mainProductId, businessId: businessId, engineTypeId: engineId, name: `${engineName} Main`, type: 'main', price: 0, costPrice: 0, quantity: 0, isActive: true, createdAt: now })
  await emitProductCreated({ productId: conrodProductId, businessId: businessId, engineTypeId: engineId, name: `${engineName} Conrod`, type: 'conrod', price: 0, costPrice: 0, quantity: 0, isActive: true, createdAt: now })
  await emitSetCreated({
    setId, businessId: businessId, engineTypeId: engineId,
    name: `${engineName} Set`, price: 0,
    items: [
      { productId: mainProductId, qtyRequired: 1 },
      { productId: conrodProductId, qtyRequired: 1 },
    ],
    createdAt: now,
  })
  return { engineId, engineName }
}
