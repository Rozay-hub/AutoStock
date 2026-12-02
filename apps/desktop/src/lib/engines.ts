import { v4 as uuid } from 'uuid'
import { query, run } from '@/lib/db'
import { emitEngineTypeCreated, emitProductCreated, emitProductVariantCreated, emitSetCreated } from '@/lib/sync-events'
import { DEFAULT_ENGINE_PICKS, partName, type PartPick } from '@/lib/partKinds'

const DEFAULT_LABELS: Array<{ label: string; numeric: number | null }> = [
  { label: 'STD', numeric: null },
  { label: '0.25', numeric: 0.25 },
  { label: '0.50', numeric: 0.5 },
  { label: '0.75', numeric: 0.75 },
  { label: '1.00', numeric: 1.0 },
]

async function ensureDefaultLabels(businessId: string) {
  for (const entry of DEFAULT_LABELS) {
    await run(
      `INSERT OR IGNORE INTO business_variant_labels
        (id, business_id, label, numeric_value, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [uuid(), businessId, entry.label, entry.numeric]
    )
  }
}

/**
 * Creates one part for an engine in every active size, at zero price and stock, and queues
 * its sync events. Returns the new part's id.
 */
async function createEnginePart(businessId: string, engineId: string, engineName: string, pick: PartPick, now: string): Promise<string> {
  const productId = uuid()
  const name = partName(engineName, pick)
  await run(
    `INSERT INTO products (id, business_id, engine_type_id, name, type, price, quantity)
     VALUES (?, ?, ?, ?, ?, 0, 0)`,
    [productId, businessId, engineId, name, pick.type]
  )
  await emitProductCreated({
    productId, businessId, engineTypeId: engineId, name, type: pick.type,
    price: 0, costPrice: 0, quantity: 0, isActive: true, createdAt: now,
  })

  const labels = await query<{ label: string; numeric_value: number | null }>(
    'SELECT label, numeric_value FROM business_variant_labels WHERE business_id = ? AND is_active = 1',
    [businessId]
  )
  for (const row of labels.length ? labels : [{ label: 'STD', numeric_value: null }]) {
    const variantId = uuid()
    await run(
      `INSERT OR IGNORE INTO product_variants
        (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active)
       VALUES (?, ?, ?, ?, ?, NULL, 0, 1)`,
      [variantId, businessId, productId, row.label, row.numeric_value ?? null]
    )
    await emitProductVariantCreated({
      variantId, businessId, productId,
      label: row.label, numericValue: row.numeric_value,
      quantity: 0, isActive: true, createdAt: now,
    })
  }
  return productId
}

/**
 * Add an engine the shop stocks, with the parts picked for it (main and conrod bearings
 * unless told otherwise). When both bearings are picked, the main + conrod set comes too.
 * Returns the engine's id and stored (upper-case) name.
 */
export async function addEngineWithParts(
  businessId: string,
  engineModel: string,
  picks: PartPick[] = DEFAULT_ENGINE_PICKS
): Promise<{ engineId: string; engineName: string }> {
  const engineId = uuid()
  const engineName = engineModel.trim().toUpperCase()
  const now = new Date().toISOString()
  await ensureDefaultLabels(businessId)
  await run('INSERT INTO engine_types (id, business_id, name) VALUES (?, ?, ?)', [engineId, businessId, engineName])
  await emitEngineTypeCreated({ engineTypeId: engineId, businessId, name: engineName, createdAt: now })

  const created: Record<string, string> = {}
  for (const pick of picks) {
    created[pick.brand ? `${pick.type}:${pick.brand}` : pick.type] = await createEnginePart(businessId, engineId, engineName, pick, now)
  }

  if (created.main && created.conrod) {
    const setId = uuid()
    await run(
      `INSERT INTO sets (id, business_id, engine_type_id, name, price) VALUES (?, ?, ?, ?, 0)`,
      [setId, businessId, engineId, `${engineName} Set`]
    )
    for (const productId of [created.main, created.conrod]) {
      await run(`INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, 1)`, [uuid(), setId, productId])
    }
    await emitSetCreated({
      setId, businessId, engineTypeId: engineId,
      name: `${engineName} Set`, price: 0,
      items: [
        { productId: created.main, qtyRequired: 1 },
        { productId: created.conrod, qtyRequired: 1 },
      ],
      createdAt: now,
    })
  }
  return { engineId, engineName }
}

/** Adds more kinds of part to an engine that already exists, e.g. its thrust washer or NPR rings. */
export async function addPartsToEngine(businessId: string, engineId: string, engineName: string, picks: PartPick[]): Promise<number> {
  const now = new Date().toISOString()
  await ensureDefaultLabels(businessId)
  for (const pick of picks) {
    await createEnginePart(businessId, engineId, engineName, pick, now)
  }
  return picks.length
}
