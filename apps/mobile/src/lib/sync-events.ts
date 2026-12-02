import { emitSyncEvent } from './sync-engine';

export function emitSaleCreated(params: {
  saleId: string; businessId: string; customerId?: string | null; soldByUserId: string; soldByRole: string; soldByName: string;
  customerName: string | null; createdAt: string; paymentMethod: string;
  subtotal: number; discount: number; total: number;
  items: Array<{
    productId?: string;
    setId?: string;
    variantId?: string | null;
    variantLabel?: string | null;
    name: string;
    qty: number;
    unitPrice: number;
    lineTotal: number;
    costTotal?: number;
    profitTotal?: number;
    type: string;
  }>;
}): void {
  emitSyncEvent('SALE_CREATED', {
    sale_id: params.saleId, business_id: params.businessId,
    customer_id: params.customerId ?? null,
    sold_by_user_id: params.soldByUserId, sold_by_role: params.soldByRole,
    sold_by_name: params.soldByName,
    customer_name: params.customerName, created_at: params.createdAt,
    payment_method: params.paymentMethod,
    totals: { subtotal: params.subtotal, discount: params.discount, total: params.total },
    items: params.items.map((i) => ({
      product_id: i.productId, set_id: i.setId, name: i.name,
      variant_id: i.variantId ?? null,
      variant_label: i.variantLabel ?? null,
      qty: i.qty, unit_price: i.unitPrice, line_total: i.lineTotal,
      cost_total: i.costTotal, profit_total: i.profitTotal, type: i.type,
    })),
  });
}

export function emitSaleReturned(params: {
  returnId: string;
  businessId: string;
  saleId: string;
  customerId?: string | null;
  customerName?: string | null;
  returnType?: 'refund' | 'void';
  note?: string | null;
  createdByUserId: string;
  createdByName?: string | null;
  createdAt: string;
  totalRefund: number;
  items: Array<{
    saleItemId?: string | null;
    productId?: string | null;
    setId?: string | null;
    variantId?: string | null;
    variantLabel?: string | null;
    name: string;
    qty: number;
    unitPrice: number;
    lineTotal: number;
    costTotal?: number | null;
  }>;
}): void {
  emitSyncEvent('SALE_RETURNED', {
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
  });
}

export function emitSaleVoided(params: {
  voidId: string;
  businessId: string;
  saleId: string;
  customerId?: string | null;
  customerName?: string | null;
  reason?: string | null;
  createdByUserId: string;
  createdByName?: string | null;
  createdAt: string;
  items: Array<{
    saleItemId?: string | null;
    productId?: string | null;
    setId?: string | null;
    variantId?: string | null;
    variantLabel?: string | null;
    name: string;
    qty: number;
    unitPrice: number;
    lineTotal: number;
    costTotal?: number | null;
  }>;
}): void {
  emitSyncEvent('SALE_VOIDED', {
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
  });
}

export function emitCorrectionRecorded(params: {
  correctionId: string;
  businessId: string;
  entityType: string;
  entityId: string;
  correctionType: string;
  note?: string | null;
  dataJson?: Record<string, any> | null;
  createdByUserId: string;
  createdByName?: string | null;
  createdAt: string;
}): void {
  emitSyncEvent('CORRECTION_RECORDED', {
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
  });
}

export function emitDeviceRevoked(params: {
  businessId: string;
  deviceId: string;
  revokedByUserId: string;
  reason?: string | null;
  revokedAt: string;
}): void {
  emitSyncEvent('DEVICE_REVOKED', {
    business_id: params.businessId,
    device_id: params.deviceId,
    revoked_by_user_id: params.revokedByUserId,
    reason: params.reason ?? null,
    revoked_at: params.revokedAt,
  });
}

export function emitCustomerCreated(params: {
  customerId: string;
  businessId: string;
  name: string;
  phone?: string | null;
  businessName?: string | null;
  address?: string | null;
  creditLimit?: number | null;
  isActive?: boolean;
  isBlocked?: boolean;
  createdAt?: string;
  updatedAt?: string;
}): void {
  emitSyncEvent('CUSTOMER_CREATED', {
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
  });
}

export function emitCustomerUpdated(params: {
  customerId: string;
  businessId: string;
  name?: string;
  phone?: string | null;
  businessName?: string | null;
  address?: string | null;
  creditLimit?: number | null;
  creditBalance?: number | null;
  isActive?: boolean;
  isBlocked?: boolean;
  updatedAt?: string;
  clientLastSeenUpdatedAt?: string | null;
}): void {
  emitSyncEvent('CUSTOMER_UPDATED', {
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
  });
}

export function emitCustomerBlocked(params: {
  customerId: string;
  businessId: string;
  isBlocked: boolean;
  updatedAt?: string;
}): void {
  emitSyncEvent('CUSTOMER_BLOCKED', {
    customer_id: params.customerId,
    business_id: params.businessId,
    is_blocked: params.isBlocked,
    updated_at: params.updatedAt || new Date().toISOString(),
  });
}

export function emitPaymentRecorded(params: {
  paymentId: string;
  businessId: string;
  customerId: string;
  customerName?: string | null;
  amount: number;
  paymentMethod: string;
  note?: string | null;
  recordedByUserId: string;
  createdAt?: string;
}): void {
  emitSyncEvent('PAYMENT_RECORDED', {
    payment_id: params.paymentId,
    business_id: params.businessId,
    customer_id: params.customerId,
    customer_name: params.customerName ?? null,
    amount: params.amount,
    payment_method: params.paymentMethod,
    note: params.note ?? null,
    recorded_by_user_id: params.recordedByUserId,
    created_at: params.createdAt || new Date().toISOString(),
  });
}

export function emitInventoryMovement(params: {
  businessId: string;
  movementId: string; productId: string; qtyDelta: number;
  variantId?: string | null;
  variantLabel?: string | null;
  unitCost?: number | null;
  reason: string; note: string | null; performedByUserId: string; createdAt: string;
  clientLastSeenUpdatedAt?: string | null;
}): void {
  emitSyncEvent('INVENTORY_MOVEMENT_CREATED', {
    business_id: params.businessId,
    movement_id: params.movementId, product_id: params.productId,
    variant_id: params.variantId ?? null,
    variant_label: params.variantLabel ?? null,
    qty_delta: params.qtyDelta, reason: params.reason, note: params.note,
    unit_cost: params.unitCost ?? null,
    performed_by_user_id: params.performedByUserId, created_at: params.createdAt,
    client_last_seen_updated_at: params.clientLastSeenUpdatedAt || null,
  });
}

export function emitProductCreated(params: {
  productId: string; businessId: string; engineTypeId: string | null;
  name: string; type: string; price: number; costPrice: number; quantity: number; isActive: boolean; createdAt: string;
}): void {
  emitSyncEvent('PRODUCT_CREATED', {
    product_id: params.productId, business_id: params.businessId, engine_type_id: params.engineTypeId,
    name: params.name, type: params.type, price: params.price, cost_price: params.costPrice,
    quantity: params.quantity, is_active: params.isActive, created_at: params.createdAt,
  });
}

export function emitProductUpdated(params: {
  productId: string; businessId: string; engineTypeId?: string | null;
  name: string; type?: string; price: number; costPrice: number; isActive: boolean; updatedAt?: string;
  clientLastSeenUpdatedAt?: string | null;
}): void {
  emitSyncEvent('PRODUCT_UPDATED', {
    product_id: params.productId, business_id: params.businessId, engine_type_id: params.engineTypeId ?? null,
    name: params.name, type: params.type || 'other', price: params.price, cost_price: params.costPrice,
    is_active: params.isActive, updated_at: params.updatedAt || new Date().toISOString(),
    client_last_seen_updated_at: params.clientLastSeenUpdatedAt || null,
  });
}

export function emitEngineTypeCreated(params: {
  engineTypeId: string; businessId: string; name: string; createdAt: string;
}): void {
  emitSyncEvent('ENGINE_TYPE_CREATED', {
    engine_type_id: params.engineTypeId, business_id: params.businessId,
    name: params.name, created_at: params.createdAt,
  });
}

export function emitEngineTypeUpdated(params: {
  engineTypeId: string; businessId: string; name: string;
}): void {
  emitSyncEvent('ENGINE_TYPE_UPDATED', {
    engine_type_id: params.engineTypeId, business_id: params.businessId,
    name: params.name, updated_at: new Date().toISOString(),
  });
}

export function emitEngineTypeDeactivated(params: {
  engineTypeId: string; businessId: string;
}): void {
  emitSyncEvent('ENGINE_TYPE_DEACTIVATED', {
    engine_type_id: params.engineTypeId, business_id: params.businessId,
    updated_at: new Date().toISOString(),
  });
}

export function emitSetUpdated(params: {
  setId: string; businessId: string; engineTypeId: string | null;
  name: string; price: number; isActive: boolean; sizePrices?: Record<string, number>;
  items: Array<{ productId: string; qtyRequired: number }>;
}): void {
  emitSyncEvent('SET_UPDATED', {
    set_id: params.setId, business_id: params.businessId, engine_type_id: params.engineTypeId,
    name: params.name, price: params.price, is_active: params.isActive,
    ...(params.sizePrices ? { size_prices: params.sizePrices } : {}),
    items: params.items.map((i) => ({ product_id: i.productId, qty_required: i.qtyRequired })),
    updated_at: new Date().toISOString(),
  });
}

export function emitSetCreated(params: {
  setId: string; businessId: string; engineTypeId: string | null;
  name: string; price: number; sizePrices?: Record<string, number>;
  items: Array<{ productId: string; qtyRequired: number }>; createdAt: string;
}): void {
  emitSyncEvent('SET_CREATED', {
    set_id: params.setId, business_id: params.businessId, engine_type_id: params.engineTypeId,
    name: params.name, price: params.price,
    ...(params.sizePrices ? { size_prices: params.sizePrices } : {}),
    items: params.items.map((i) => ({ product_id: i.productId, qty_required: i.qtyRequired })),
    created_at: params.createdAt,
  });
}

export function emitBusinessUpdated(params: {
  businessId: string;
  name?: string;
  addressStreet?: string;
  addressCity?: string;
  addressState?: string;
  phone?: string;
  email?: string;
  updatedAt: string;
}): void {
  emitSyncEvent('BUSINESS_UPDATED', {
    business_id: params.businessId,
    name: params.name,
    address_street: params.addressStreet,
    address_city: params.addressCity,
    address_state: params.addressState,
    phone: params.phone,
    email: params.email,
    updated_at: params.updatedAt,
  });
}

export function emitUserUpdated(params: {
  userId: string;
  businessId: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  updatedAt: string;
}): void {
  emitSyncEvent('USER_UPDATED', {
    user_id: params.userId,
    business_id: params.businessId,
    full_name: params.fullName,
    email: params.email,
    phone: params.phone,
    updated_at: params.updatedAt,
  });
}

export function emitEmployeeDeactivated(params: {
  businessId: string;
  userId: string;
  updatedAt?: string;
}): void {
  emitSyncEvent('EMPLOYEE_DEACTIVATED', {
    business_id: params.businessId,
    user_id: params.userId,
    updated_at: params.updatedAt || new Date().toISOString(),
  });
}

export function emitEmployeeReactivated(params: {
  businessId: string;
  userId: string;
  updatedAt?: string;
}): void {
  emitSyncEvent('EMPLOYEE_REACTIVATED', {
    business_id: params.businessId,
    user_id: params.userId,
    updated_at: params.updatedAt || new Date().toISOString(),
  });
}

export function emitPaymentDetailsUpdated(params: {
  businessId: string;
  bankName?: string;
  accountName?: string;
  accountNumber?: string;
  notes?: string;
  updatedAt?: string;
}): void {
  emitSyncEvent('PAYMENT_DETAILS_UPDATED', {
    business_id: params.businessId,
    bank_name: params.bankName,
    account_name: params.accountName,
    account_number: params.accountNumber,
    notes: params.notes,
    updated_at: params.updatedAt || new Date().toISOString(),
  });
}

export function emitSettingsUpdated(params: {
  businessId: string;
  allowOversell?: boolean;
  lowStockThreshold?: number;
  updatedAt?: string;
}): void {
  emitSyncEvent('SETTINGS_UPDATED', {
    business_id: params.businessId,
    allow_oversell: params.allowOversell,
    low_stock_threshold: params.lowStockThreshold,
    updated_at: params.updatedAt || new Date().toISOString(),
  });
}

export function emitInventoryResetAll(params: {
  businessId: string;
  performedByUserId: string;
  resetAt: string;
}): void {
  emitSyncEvent('INVENTORY_RESET_ALL', {
    business_id: params.businessId,
    performed_by_user_id: params.performedByUserId,
    reset_at: params.resetAt,
  });
}

export function emitInventoryResetApplied(params: {
  businessId: string;
  performedByUserId: string;
  resetAt: string;
  movements: Array<{
    movementId: string;
    productId: string;
    variantId: string;
    variantLabel: string;
    qtyDelta: number;
  }>;
}): void {
  emitSyncEvent('INVENTORY_RESET_APPLIED', {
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
  });
}

export function emitVariantLabelCreated(params: {
  id: string;
  businessId: string;
  label: string;
  numericValue?: number | null;
  isActive?: boolean;
  createdAt?: string;
}): void {
  emitSyncEvent('VARIANT_LABEL_CREATED', {
    id: params.id,
    business_id: params.businessId,
    label: params.label,
    numeric_value: params.numericValue ?? null,
    is_active: params.isActive ?? true,
    created_at: params.createdAt || new Date().toISOString(),
  });
}

export function emitVariantLabelDeactivated(params: {
  businessId: string;
  label: string;
  updatedAt?: string;
}): void {
  emitSyncEvent('VARIANT_LABEL_DEACTIVATED', {
    business_id: params.businessId,
    label: params.label,
    updated_at: params.updatedAt || new Date().toISOString(),
  });
}

export function emitProductVariantCreated(params: {
  variantId: string;
  businessId: string;
  productId: string;
  label: string;
  numericValue?: number | null;
  priceOverride?: number | null;
  quantity: number;
  isActive?: boolean;
  createdAt?: string;
}): void {
  emitSyncEvent('PRODUCT_VARIANT_CREATED', {
    variant_id: params.variantId,
    business_id: params.businessId,
    product_id: params.productId,
    label: params.label,
    numeric_value: params.numericValue ?? null,
    price_override: params.priceOverride ?? null,
    quantity: params.quantity,
    is_active: params.isActive ?? true,
    created_at: params.createdAt || new Date().toISOString(),
  });
}

export function emitProductVariantUpdated(params: {
  variantId: string;
  businessId: string;
  productId: string;
  label: string;
  numericValue?: number | null;
  priceOverride?: number | null;
  quantity?: number | null;
  isActive?: boolean;
  updatedAt?: string;
  clientLastSeenUpdatedAt?: string | null;
}): void {
  emitSyncEvent('PRODUCT_VARIANT_UPDATED', {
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
  });
}
