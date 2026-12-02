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
  customerId?: string | null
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
    customer_id: params.customerId ?? null,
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

export async function emitSaleReturned(params: {
  returnId: string
  businessId: string
  saleId: string
  customerId?: string | null
  customerName?: string | null
  returnType?: 'refund' | 'void'
  note?: string | null
  createdByUserId: string
  createdByName?: string | null
  createdAt: string
  totalRefund: number
  items: Array<{
    saleItemId?: string | null
    productId?: string | null
    setId?: string | null
    variantId?: string | null
    variantLabel?: string | null
    name: string
    qty: number
    unitPrice: number
    lineTotal: number
    costTotal?: number | null
  }>
}): Promise<void> {
  await emitEvent('SALE_RETURNED', {
    return_id: params.returnId,
    business_id: params.businessId,
    sale_id: params.saleId,
    customer_id: params.customerId ?? null,
    customer_name: params.customerName ?? null,
    return_type: params.returnType || 'refund',
    note: params.note ?? null,
    created_by_user_id: params.createdByUserId,
    created_by_name: params.createdByName ?? null,
    created_at: params.createdAt,
    total_refund: params.totalRefund,
    items: params.items.map((i) => ({
      sale_item_id: i.saleItemId ?? null,
      product_id: i.productId ?? null,
      set_id: i.setId ?? null,
      variant_id: i.variantId ?? null,
      variant_label: i.variantLabel ?? null,
      name: i.name,
      qty: i.qty,
      unit_price: i.unitPrice,
      line_total: i.lineTotal,
      cost_total: i.costTotal ?? null,
    })),
  })
}

export async function emitSaleVoided(params: {
  voidId: string
  businessId: string
  saleId: string
  customerId?: string | null
  customerName?: string | null
  reason?: string | null
  createdByUserId: string
  createdByName?: string | null
  createdAt: string
  items: Array<{
    saleItemId?: string | null
    productId?: string | null
    setId?: string | null
    variantId?: string | null
    variantLabel?: string | null
    name: string
    qty: number
    unitPrice: number
    lineTotal: number
    costTotal?: number | null
  }>
}): Promise<void> {
  await emitEvent('SALE_VOIDED', {
    void_id: params.voidId,
    business_id: params.businessId,
    sale_id: params.saleId,
    customer_id: params.customerId ?? null,
    customer_name: params.customerName ?? null,
    reason: params.reason ?? null,
    created_by_user_id: params.createdByUserId,
    created_by_name: params.createdByName ?? null,
    created_at: params.createdAt,
    items: params.items.map((i) => ({
      sale_item_id: i.saleItemId ?? null,
      product_id: i.productId ?? null,
      set_id: i.setId ?? null,
      variant_id: i.variantId ?? null,
      variant_label: i.variantLabel ?? null,
      name: i.name,
      qty: i.qty,
      unit_price: i.unitPrice,
      line_total: i.lineTotal,
      cost_total: i.costTotal ?? null,
    })),
  })
}

export async function emitCorrectionRecorded(params: {
  correctionId: string
  businessId: string
  entityType: string
  entityId: string
  correctionType: string
  note?: string | null
  dataJson?: Record<string, any> | null
  createdByUserId: string
  createdByName?: string | null
  createdAt: string
}): Promise<void> {
  await emitEvent('CORRECTION_RECORDED', {
    correction_id: params.correctionId,
    business_id: params.businessId,
    entity_type: params.entityType,
    entity_id: params.entityId,
    correction_type: params.correctionType,
    note: params.note ?? null,
    data_json: params.dataJson ?? null,
    created_by_user_id: params.createdByUserId,
    created_by_name: params.createdByName ?? null,
    created_at: params.createdAt,
  })
}

export async function emitDeviceRevoked(params: {
  businessId: string
  deviceId: string
  revokedByUserId: string
  reason?: string | null
  revokedAt: string
}): Promise<void> {
  await emitEvent('DEVICE_REVOKED', {
    business_id: params.businessId,
    device_id: params.deviceId,
    revoked_by_user_id: params.revokedByUserId,
    reason: params.reason ?? null,
    revoked_at: params.revokedAt,
  })
}

export async function emitCustomerCreated(params: {
  customerId: string
  businessId: string
  name: string
  phone?: string | null
  businessName?: string | null
  address?: string | null
  creditLimit?: number | null
  isActive?: boolean
  isBlocked?: boolean
  createdAt?: string
  updatedAt?: string
}): Promise<void> {
  await emitEvent('CUSTOMER_CREATED', {
    customer_id: params.customerId,
    business_id: params.businessId,
    name: params.name,
    phone: params.phone ?? null,
    business_name: params.businessName ?? null,
    address: params.address ?? null,
    credit_limit: params.creditLimit ?? 0,
    is_active: params.isActive ?? true,
    is_blocked: params.isBlocked ?? false,
    created_at: params.createdAt || new Date().toISOString(),
    updated_at: params.updatedAt || params.createdAt || new Date().toISOString(),
  })
}

export async function emitCustomerUpdated(params: {
  customerId: string
  businessId: string
  name?: string
  phone?: string | null
  businessName?: string | null
  address?: string | null
  creditLimit?: number | null
  creditBalance?: number | null
  isActive?: boolean
  isBlocked?: boolean
  updatedAt?: string
  clientLastSeenUpdatedAt?: string | null
}): Promise<void> {
  await emitEvent('CUSTOMER_UPDATED', {
    customer_id: params.customerId,
    business_id: params.businessId,
    name: params.name,
    phone: params.phone ?? null,
    business_name: params.businessName ?? null,
    address: params.address ?? null,
    credit_limit: params.creditLimit ?? null,
    credit_balance: params.creditBalance ?? null,
    is_active: params.isActive,
    is_blocked: params.isBlocked,
    updated_at: params.updatedAt || new Date().toISOString(),
    client_last_seen_updated_at: params.clientLastSeenUpdatedAt || null,
  })
}

export async function emitCustomerBlocked(params: {
  customerId: string
  businessId: string
  isBlocked: boolean
  updatedAt?: string
}): Promise<void> {
  await emitEvent('CUSTOMER_BLOCKED', {
    customer_id: params.customerId,
    business_id: params.businessId,
    is_blocked: params.isBlocked,
    updated_at: params.updatedAt || new Date().toISOString(),
  })
}

export async function emitPaymentRecorded(params: {
  paymentId: string
  businessId: string
  customerId: string
  customerName?: string | null
  amount: number
  paymentMethod: string
  note?: string | null
  recordedByUserId: string
  createdAt?: string
}): Promise<void> {
  await emitEvent('PAYMENT_RECORDED', {
    payment_id: params.paymentId,
    business_id: params.businessId,
    customer_id: params.customerId,
    customer_name: params.customerName ?? null,
    amount: params.amount,
    payment_method: params.paymentMethod,
    note: params.note ?? null,
    recorded_by_user_id: params.recordedByUserId,
    created_at: params.createdAt || new Date().toISOString(),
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
  unitCost?: number | null
  reason: 'stock_in' | 'stock_out_sale' | 'adjustment' | 'stock_count'
  note: string | null
  performedByUserId: string
  createdAt: string
  clientLastSeenUpdatedAt?: string | null
}): Promise<void> {
  await emitEvent('INVENTORY_MOVEMENT_CREATED', {
    business_id: params.businessId,
    movement_id: params.movementId,
    product_id: params.productId,
    variant_id: params.variantId ?? null,
    variant_label: params.variantLabel ?? null,
    qty_delta: params.qtyDelta,
    unit_cost: params.unitCost ?? null,
    reason: params.reason,
    note: params.note,
    performed_by_user_id: params.performedByUserId,
    created_at: params.createdAt,
    client_last_seen_updated_at: params.clientLastSeenUpdatedAt || null,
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
  type: 'main' | 'conrod' | 'other' | 'piston_ring' | 'cylinder_liner' | 'thrust_washer'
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
  type: 'main' | 'conrod' | 'other' | 'piston_ring' | 'cylinder_liner' | 'thrust_washer'
  price: number
  costPrice: number
  isActive: boolean
  clientLastSeenUpdatedAt?: string | null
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
    client_last_seen_updated_at: params.clientLastSeenUpdatedAt || null,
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
  sizePrices?: Record<string, number>
  items: Array<{ productId: string; qtyRequired: number }>
  createdAt: string
}): Promise<void> {
  await emitEvent('SET_CREATED', {
    set_id: params.setId,
    business_id: params.businessId,
    engine_type_id: params.engineTypeId,
    name: params.name,
    price: params.price,
    ...(params.sizePrices ? { size_prices: params.sizePrices } : {}),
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
  sizePrices?: Record<string, number>
  isActive: boolean
  items: Array<{ productId: string; qtyRequired: number }>
}): Promise<void> {
  await emitEvent('SET_UPDATED', {
    set_id: params.setId,
    business_id: params.businessId,
    engine_type_id: params.engineTypeId,
    name: params.name,
    price: params.price,
    ...(params.sizePrices ? { size_prices: params.sizePrices } : {}),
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
  lowStockThreshold?: number
  updatedAt?: string
}): Promise<void> {
  await emitEvent('SETTINGS_UPDATED', {
    business_id: params.businessId,
    allow_oversell: params.allowOversell,
    low_stock_threshold: params.lowStockThreshold,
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
  clientLastSeenUpdatedAt?: string | null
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
    client_last_seen_updated_at: params.clientLastSeenUpdatedAt || null,
  })
}
