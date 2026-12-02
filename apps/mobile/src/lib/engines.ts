import { run, generateUUID, ensureDefaultVariantLabelsForBusiness, ensureProductVariantsForProduct } from './db';
import { emitEngineTypeCreated, emitProductCreated, emitProductVariantCreated, emitSetCreated } from './sync-events';
import { DEFAULT_ENGINE_PICKS, partName, pickKey, type PartPick } from './part-kinds';

/** One part for an engine, in every active size, at zero price and stock, with its sync events. */
function createEnginePart(businessId: string, engineId: string, engineName: string, pick: PartPick, now: string): string {
  const productId = generateUUID();
  const name = partName(engineName, pick);
  run(
    `INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, 0, 0, 0, 1, ?)`,
    [productId, businessId, engineId, name, pick.type, now]
  );
  emitProductCreated({
    productId, businessId, engineTypeId: engineId,
    name, type: pick.type, price: 0, costPrice: 0, quantity: 0, isActive: true, createdAt: now,
  });
  const variants = ensureProductVariantsForProduct(businessId, productId, 0);
  for (const variant of variants.filter((v) => v.created)) {
    emitProductVariantCreated({
      variantId: variant.variant_id,
      businessId,
      productId,
      label: variant.label,
      numericValue: variant.numeric_value,
      priceOverride: variant.price_override,
      quantity: variant.quantity,
      isActive: true,
      createdAt: now,
    });
  }
  return productId;
}

/**
 * Add an engine the shop stocks, with the parts picked for it (main and conrod bearings
 * unless told otherwise). When both bearings are picked, the main + conrod set comes too.
 * Shared by the Engines screen and setup.
 */
export function addEngineWithParts(
  businessId: string,
  engineModel: string,
  picks: PartPick[] = DEFAULT_ENGINE_PICKS
): { engineId: string; engineName: string } {
  const engineId = generateUUID();
  const engineName = engineModel.trim().toUpperCase();
  const now = new Date().toISOString();
  ensureDefaultVariantLabelsForBusiness(businessId);

  run(
    `INSERT INTO engine_types (id, business_id, name, is_active, created_at) VALUES (?, ?, ?, 1, ?)`,
    [engineId, businessId, engineName, now]
  );
  emitEngineTypeCreated({ engineTypeId: engineId, businessId, name: engineName, createdAt: now });

  const created: Record<string, string> = {};
  for (const pick of picks) {
    created[pickKey(pick)] = createEnginePart(businessId, engineId, engineName, pick, now);
  }

  if (created.main && created.conrod) {
    const setId = generateUUID();
    run(
      `INSERT INTO sets (id, business_id, engine_type_id, name, price) VALUES (?, ?, ?, ?, 0)`,
      [setId, businessId, engineId, `${engineName} Set`]
    );
    run(`INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, 1)`, [generateUUID(), setId, created.main]);
    run(`INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, 1)`, [generateUUID(), setId, created.conrod]);
    emitSetCreated({
      setId, businessId, engineTypeId: engineId,
      name: `${engineName} Set`, price: 0,
      items: [{ productId: created.main, qtyRequired: 1 }, { productId: created.conrod, qtyRequired: 1 }],
      createdAt: now,
    });
  }
  return { engineId, engineName };
}

/** Adds more kinds of part to an engine that already exists, e.g. its thrust washer or NPR rings. */
export function addPartsToEngine(businessId: string, engineId: string, engineName: string, picks: PartPick[]): number {
  const now = new Date().toISOString();
  ensureDefaultVariantLabelsForBusiness(businessId);
  for (const pick of picks) createEnginePart(businessId, engineId, engineName, pick, now);
  return picks.length;
}
