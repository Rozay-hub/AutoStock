import { emitSyncEvent } from './sync-engine';

export function emitSaleCreated(params: {
  saleId: string; businessId: string; soldByUserId: string; soldByRole: string; soldByName: string;
  customerName: string | null; createdAt: string; paymentMethod: string;
  subtotal: number; discount: number; total: number;
  items: Array<{
    productId?: string;
    setId?: string;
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
    sold_by_user_id: params.soldByUserId, sold_by_role: params.soldByRole,
    sold_by_name: params.soldByName,
    customer_name: params.customerName, created_at: params.createdAt,
    payment_method: params.paymentMethod,
    totals: { subtotal: params.subtotal, discount: params.discount, total: params.total },
    items: params.items.map((i) => ({
      product_id: i.productId, set_id: i.setId, name: i.name,
      qty: i.qty, unit_price: i.unitPrice, line_total: i.lineTotal,
      cost_total: i.costTotal, profit_total: i.profitTotal, type: i.type,
    })),
  });
}

export function emitInventoryMovement(params: {
  businessId: string;
  movementId: string; productId: string; qtyDelta: number;
  reason: string; note: string | null; performedByUserId: string; createdAt: string;
}): void {
  emitSyncEvent('INVENTORY_MOVEMENT_CREATED', {
    business_id: params.businessId,
    movement_id: params.movementId, product_id: params.productId,
    qty_delta: params.qtyDelta, reason: params.reason, note: params.note,
    performed_by_user_id: params.performedByUserId, created_at: params.createdAt,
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
}): void {
  emitSyncEvent('PRODUCT_UPDATED', {
    product_id: params.productId, business_id: params.businessId, engine_type_id: params.engineTypeId ?? null,
    name: params.name, type: params.type || 'other', price: params.price, cost_price: params.costPrice,
    is_active: params.isActive, updated_at: params.updatedAt || new Date().toISOString(),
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

export function emitEngineTypeDeactivated(params: {
  engineTypeId: string; businessId: string;
}): void {
  emitSyncEvent('ENGINE_TYPE_DEACTIVATED', {
    engine_type_id: params.engineTypeId, business_id: params.businessId,
    updated_at: new Date().toISOString(),
  });
}

export function emitSetCreated(params: {
  setId: string; businessId: string; engineTypeId: string | null;
  name: string; price: number; items: Array<{ productId: string; qtyRequired: number }>; createdAt: string;
}): void {
  emitSyncEvent('SET_CREATED', {
    set_id: params.setId, business_id: params.businessId, engine_type_id: params.engineTypeId,
    name: params.name, price: params.price,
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
