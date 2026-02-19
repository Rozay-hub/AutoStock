/**
 * Sync event helpers for creating outbox events from renderer mutations.
 * Each helper creates an outbox event via IPC to the main process.
 */

function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

async function emitEvent(eventType: string, payload: any): Promise<void> {
  const seqResult = await window.electronAPI.sync.nextSeq()
  if (!seqResult.success || seqResult.data === undefined) return

  const deviceIdResult = await window.electronAPI.sync.deviceId()
  if (!deviceIdResult.success || !deviceIdResult.data) return

  const eventId = generateUUID()
  let businessId = payload.business_id || payload.businessId || ''
  if (!businessId) {
    const cachedAuth = await window.electronAPI.db.get('SELECT business_id FROM cached_auth WHERE id = 1')
    if (cachedAuth.success && cachedAuth.data?.business_id) {
      businessId = cachedAuth.data.business_id
    }
  }
  if (!businessId) {
    throw new Error('Cannot sync: business not loaded. Please login online.')
  }

  await window.electronAPI.sync.createEvent({
    eventId,
    businessId,
    deviceId: deviceIdResult.data,
    seq: seqResult.data,
    eventType,
    payloadJson: JSON.stringify(payload),
    createdAt: new Date().toISOString(),
  })
}

// ============================================
// Sale Events
// ============================================

export async function emitSaleCreated(params: {
  saleId: string
  businessId: string
  soldByUserId: string
  soldByRole: 'owner' | 'employee'
  soldByName: string
  customerName: string | null
  createdAt: string
  paymentMethod: string
  subtotal: number
  discount: number
  total: number
  items: Array<{
    productId?: string
    setId?: string
    variantId?: string | null
    variantLabel?: string | null
    name: string
    qty: number
    unitPrice: number
    lineTotal: number
    costTotal?: number
    profitTotal?: number
    type: 'product' | 'set'
  }>
}): Promise<void> {
  await emitEvent('SALE_CREATED', {
    sale_id: params.saleId,
    business_id: params.businessId,
    sold_by_user_id: params.soldByUserId,
    sold_by_role: params.soldByRole,
    sold_by_name: params.soldByName,
    customer_name: params.customerName,
    created_at: params.createdAt,
    payment_method: params.paymentMethod,
    totals: {
      subtotal: params.subtotal,
      discount: params.discount,
      total: params.total,
    },
    items: params.items.map((i) => ({
      product_id: i.productId,
      set_id: i.setId,
      variant_id: i.variantId ?? null,
      variant_label: i.variantLabel ?? null,
      name: i.name,
      qty: i.qty,
      unit_price: i.unitPrice,
      line_total: i.lineTotal,
      cost_total: i.costTotal,
      profit_total: i.profitTotal,
      type: i.type,
    })),
  })
}

// ============================================
// Inventory Movement Events
// ============================================

export async function emitInventoryMovement(params: {
  businessId: string
  movementId: string
  productId: string
  variantId?: string | null
  variantLabel?: string | null
  qtyDelta: number
  reason: 'stock_in' | 'stock_out_sale' | 'adjustment' | 'stock_count'
  note: string | null
  performedByUserId: string
  createdAt: string
}): Promise<void> {
  await emitEvent('INVENTORY_MOVEMENT_CREATED', {
    business_id: params.businessId,
    movement_id: params.movementId,
    product_id: params.productId,
    variant_id: params.variantId ?? null,
    variant_label: params.variantLabel ?? null,
    qty_delta: params.qtyDelta,
    reason: params.reason,
    note: params.note,
    performed_by_user_id: params.performedByUserId,
    created_at: params.createdAt,
  })
}

// ============================================
// Product Events
// ============================================

export async function emitProductCreated(params: {
  productId: string
  businessId: string
  engineTypeId: string | null
  name: string
  type: 'main' | 'conrod' | 'other'
  price: number
  costPrice: number
  quantity: number
  isActive: boolean
  createdAt: string
}): Promise<void> {
  await emitEvent('PRODUCT_CREATED', {
    product_id: params.productId,
    business_id: params.businessId,
    engine_type_id: params.engineTypeId,
    name: params.name,
    type: params.type,
    price: params.price,
    cost_price: params.costPrice,
    quantity: params.quantity,
    is_active: params.isActive,
    created_at: params.createdAt,
  })
}

export async function emitProductUpdated(params: {
  productId: string
  businessId: string
  engineTypeId: string | null
  name: string
  type: 'main' | 'conrod' | 'other'
  price: number
  costPrice: number
  isActive: boolean
}): Promise<void> {
  await emitEvent('PRODUCT_UPDATED', {
    product_id: params.productId,
    business_id: params.businessId,
    engine_type_id: params.engineTypeId,
    name: params.name,
    type: params.type,
    price: params.price,
    cost_price: params.costPrice,
    is_active: params.isActive,
    updated_at: new Date().toISOString(),
  })
}

// ============================================
// Engine Type Events
// ============================================

export async function emitEngineTypeCreated(params: {
  engineTypeId: string
  businessId: string
  name: string
  createdAt: string
}): Promise<void> {
  await emitEvent('ENGINE_TYPE_CREATED', {
    engine_type_id: params.engineTypeId,
    business_id: params.businessId,
    name: params.name,
    created_at: params.createdAt,
  })
}

export async function emitEngineTypeUpdated(params: {
  engineTypeId: string
  businessId: string
  name: string
}): Promise<void> {
  await emitEvent('ENGINE_TYPE_UPDATED', {
    engine_type_id: params.engineTypeId,
    business_id: params.businessId,
    name: params.name,
    updated_at: new Date().toISOString(),
  })
}

export async function emitEngineTypeDeactivated(params: {
  engineTypeId: string
  businessId: string
}): Promise<void> {
  await emitEvent('ENGINE_TYPE_DEACTIVATED', {
    engine_type_id: params.engineTypeId,
    business_id: params.businessId,
    updated_at: new Date().toISOString(),
  })
}

// ============================================
// Set Events
// ============================================

export async function emitSetCreated(params: {
  setId: string
  businessId: string
  engineTypeId: string | null
  name: string
  price: number
  items: Array<{ productId: string; qtyRequired: number }>
  createdAt: string
}): Promise<void> {
  await emitEvent('SET_CREATED', {
    set_id: params.setId,
    business_id: params.businessId,
    engine_type_id: params.engineTypeId,
    name: params.name,
    price: params.price,
    items: params.items.map((i) => ({
      product_id: i.productId,
      qty_required: i.qtyRequired,
    })),
    created_at: params.createdAt,
  })
}

export async function emitSetUpdated(params: {
  setId: string
  businessId: string
  engineTypeId: string | null
  name: string
  price: number
  isActive: boolean
  items: Array<{ productId: string; qtyRequired: number }>
}): Promise<void> {
  await emitEvent('SET_UPDATED', {
    set_id: params.setId,
    business_id: params.businessId,
    engine_type_id: params.engineTypeId,
    name: params.name,
    price: params.price,
    is_active: params.isActive,
    items: params.items.map((i) => ({
      product_id: i.productId,
      qty_required: i.qtyRequired,
    })),
    updated_at: new Date().toISOString(),
  })
}

export async function emitBusinessUpdated(params: {
  businessId: string
  name?: string
  addressStreet?: string
  addressCity?: string
  addressState?: string
  phone?: string
  email?: string
  updatedAt: string
}): Promise<void> {
  await emitEvent('BUSINESS_UPDATED', {
    business_id: params.businessId,
    name: params.name,
    address_street: params.addressStreet,
    address_city: params.addressCity,
    address_state: params.addressState,
    phone: params.phone,
    email: params.email,
    updated_at: params.updatedAt,
  })
}

export async function emitEmployeeDeactivated(params: {
  businessId: string
  userId: string
  updatedAt?: string
}): Promise<void> {
  await emitEvent('EMPLOYEE_DEACTIVATED', {
    business_id: params.businessId,
    user_id: params.userId,
    updated_at: params.updatedAt || new Date().toISOString(),
  })
}

export async function emitEmployeeReactivated(params: {
  businessId: string
  userId: string
  updatedAt?: string
}): Promise<void> {
  await emitEvent('EMPLOYEE_REACTIVATED', {
    business_id: params.businessId,
    user_id: params.userId,
    updated_at: params.updatedAt || new Date().toISOString(),
  })
}

export async function emitPaymentDetailsUpdated(params: {
  businessId: string
  bankName?: string
  accountName?: string
  accountNumber?: string
  notes?: string
  updatedAt?: string
}): Promise<void> {
  await emitEvent('PAYMENT_DETAILS_UPDATED', {
    business_id: params.businessId,
    bank_name: params.bankName,
    account_name: params.accountName,
    account_number: params.accountNumber,
    notes: params.notes,
    updated_at: params.updatedAt || new Date().toISOString(),
  })
}

export async function emitSettingsUpdated(params: {
  businessId: string
  allowOversell?: boolean
  updatedAt?: string
}): Promise<void> {
  await emitEvent('SETTINGS_UPDATED', {
    business_id: params.businessId,
    allow_oversell: params.allowOversell,
    updated_at: params.updatedAt || new Date().toISOString(),
  })
}

export async function emitInventoryResetAll(params: {
  businessId: string
  performedByUserId: string
  resetAt: string
}): Promise<void> {
  await emitEvent('INVENTORY_RESET_ALL', {
    business_id: params.businessId,
    performed_by_user_id: params.performedByUserId,
    reset_at: params.resetAt,
  })
}

export async function emitInventoryResetApplied(params: {
  businessId: string
  performedByUserId: string
  resetAt: string
  movements: Array<{
    movementId: string
    productId: string
    variantId: string
    variantLabel: string
    qtyDelta: number
  }>
}): Promise<void> {
  await emitEvent('INVENTORY_RESET_APPLIED', {
    business_id: params.businessId,
    performed_by_user_id: params.performedByUserId,
    reset_at: params.resetAt,
    movements: params.movements.map((m) => ({
      movement_id: m.movementId,
      product_id: m.productId,
      variant_id: m.variantId,
      variant_label: m.variantLabel,
      qty_delta: m.qtyDelta,
    })),
  })
}

export async function emitVariantLabelCreated(params: {
  id: string
  businessId: string
  label: string
  numericValue?: number | null
  isActive?: boolean
  createdAt?: string
}): Promise<void> {
  await emitEvent('VARIANT_LABEL_CREATED', {
    id: params.id,
    business_id: params.businessId,
    label: params.label,
    numeric_value: params.numericValue ?? null,
    is_active: params.isActive ?? true,
    created_at: params.createdAt || new Date().toISOString(),
  })
}

export async function emitVariantLabelDeactivated(params: {
  businessId: string
  label: string
  updatedAt?: string
}): Promise<void> {
  await emitEvent('VARIANT_LABEL_DEACTIVATED', {
    business_id: params.businessId,
    label: params.label,
    updated_at: params.updatedAt || new Date().toISOString(),
  })
}

export async function emitProductVariantCreated(params: {
  variantId: string
  businessId: string
  productId: string
  label: string
  numericValue?: number | null
  priceOverride?: number | null
  quantity: number
  isActive?: boolean
  createdAt?: string
}): Promise<void> {
  await emitEvent('PRODUCT_VARIANT_CREATED', {
    variant_id: params.variantId,
    business_id: params.businessId,
    product_id: params.productId,
    label: params.label,
    numeric_value: params.numericValue ?? null,
    price_override: params.priceOverride ?? null,
    quantity: params.quantity,
    is_active: params.isActive ?? true,
    created_at: params.createdAt || new Date().toISOString(),
  })
}

export async function emitProductVariantUpdated(params: {
  variantId: string
  businessId: string
  productId: string
  label: string
  numericValue?: number | null
  priceOverride?: number | null
  quantity?: number | null
  isActive?: boolean
  updatedAt?: string
}): Promise<void> {
  await emitEvent('PRODUCT_VARIANT_UPDATED', {
    variant_id: params.variantId,
    business_id: params.businessId,
    product_id: params.productId,
    label: params.label,
    numeric_value: params.numericValue ?? null,
    price_override: params.priceOverride ?? null,
    quantity: params.quantity ?? null,
    is_active: params.isActive ?? true,
    updated_at: params.updatedAt || new Date().toISOString(),
  })
}
