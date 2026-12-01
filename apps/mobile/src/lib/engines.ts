import { run, generateUUID, ensureDefaultVariantLabelsForBusiness, ensureProductVariantsForProduct } from './db';
import { emitEngineTypeCreated, emitProductCreated, emitProductVariantCreated, emitSetCreated } from './sync-events';

/**
 * Add an engine the shop stocks: the engine type, its Main and Conrod bearings in
 * every active size, and the Main + Conrod set, with the matching sync events.
 * Prices and stock start at zero. Shared by the Engines screen and setup.
 */
export function addEngineWithParts(businessId: string, engineModel: string): { engineId: string; engineName: string } {
  const trimmed = engineModel.trim();
  const engineId = generateUUID();
  const mainId = generateUUID();
  const conrodId = generateUUID();
  const now = new Date().toISOString();
  const normalizedName = trimmed.toUpperCase();
  ensureDefaultVariantLabelsForBusiness(businessId);

  // Insert engine type
  run(
    `INSERT INTO engine_types (id, business_id, name, is_active, created_at) VALUES (?, ?, ?, 1, ?)`,
    [engineId, businessId, normalizedName, now]
  );

  // Auto-create Main Bearing product
  run(
    `INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity, is_active, created_at)
     VALUES (?, ?, ?, ?, 'main', 0, 0, 0, 1, ?)`,
    [mainId, businessId, engineId, `${normalizedName} Main Bearing`, now]
  );

  // Auto-create Conrod Bearing product
  run(
    `INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity, is_active, created_at)
     VALUES (?, ?, ?, ?, 'conrod', 0, 0, 0, 1, ?)`,
    [conrodId, businessId, engineId, `${normalizedName} Conrod Bearing`, now]
  );

  const mainVariants = ensureProductVariantsForProduct(businessId, mainId, 0);
  const conrodVariants = ensureProductVariantsForProduct(businessId, conrodId, 0);

  // Emit sync events
  emitEngineTypeCreated({ engineTypeId: engineId, businessId, name: normalizedName, createdAt: now });
  emitProductCreated({
    productId: mainId, businessId, engineTypeId: engineId,
    name: `${normalizedName} Main Bearing`, type: 'main', price: 0, costPrice: 0, quantity: 0, isActive: true, createdAt: now,
  });
  emitProductCreated({
    productId: conrodId, businessId, engineTypeId: engineId,
    name: `${normalizedName} Conrod Bearing`, type: 'conrod', price: 0, costPrice: 0, quantity: 0, isActive: true, createdAt: now,
  });
  for (const variant of mainVariants.filter((v) => v.created)) {
    emitProductVariantCreated({
      variantId: variant.variant_id,
      businessId,
      productId: mainId,
      label: variant.label,
      numericValue: variant.numeric_value,
      priceOverride: variant.price_override,
      quantity: variant.quantity,
      isActive: true,
      createdAt: now,
    });
  }
  for (const variant of conrodVariants.filter((v) => v.created)) {
    emitProductVariantCreated({
      variantId: variant.variant_id,
      businessId,
      productId: conrodId,
      label: variant.label,
      numericValue: variant.numeric_value,
      priceOverride: variant.price_override,
      quantity: variant.quantity,
      isActive: true,
      createdAt: now,
    });
  }

  // Auto-create Set since both Main and Conrod now exist
  const setId = generateUUID();
  run(
    `INSERT INTO sets (id, business_id, engine_type_id, name, price) VALUES (?, ?, ?, ?, 0)`,
    [setId, businessId, engineId, `${normalizedName} Set`]
  );
  run(`INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, 1)`, [generateUUID(), setId, mainId]);
  run(`INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, 1)`, [generateUUID(), setId, conrodId]);
  emitSetCreated({
    setId, businessId, engineTypeId: engineId,
    name: `${normalizedName} Set`, price: 0,
    items: [{ productId: mainId, qtyRequired: 1 }, { productId: conrodId, qtyRequired: 1 }],
    createdAt: now,
  });
  return { engineId, engineName: normalizedName };
}
