// ============================================
// Sync Event Types
// ============================================

export type SyncEventType =
  | 'CUSTOMER_CREATED'
  | 'CUSTOMER_UPDATED'
  | 'CUSTOMER_BLOCKED'
  | 'PAYMENT_RECORDED'
  | 'SALE_CREATED'
  | 'SALE_RETURNED'
  | 'SALE_VOIDED'
  | 'CORRECTION_RECORDED'
  | 'INVENTORY_MOVEMENT_CREATED'
  | 'PRODUCT_CREATED'
  | 'PRODUCT_UPDATED'
  | 'PRODUCT_VARIANT_CREATED'
  | 'PRODUCT_VARIANT_UPDATED'
  | 'ENGINE_TYPE_CREATED'
  | 'ENGINE_TYPE_UPDATED'
  | 'ENGINE_TYPE_DEACTIVATED'
  | 'SET_CREATED'
  | 'SET_UPDATED'
  | 'BUSINESS_UPDATED'
  | 'PAYMENT_DETAILS_UPDATED'
  | 'USER_CREATED'
  | 'EMPLOYEE_DEACTIVATED'
  | 'EMPLOYEE_REACTIVATED'
  | 'VARIANT_LABEL_CREATED'
  | 'VARIANT_LABEL_DEACTIVATED'
  | 'INVENTORY_RESET_ALL'
  | 'INVENTORY_RESET_APPLIED'
  | 'DEVICE_REVOKED'
  | 'SETTINGS_UPDATED';

// ============================================
// Event Payloads
// ============================================

export interface SaleCreatedPayload {
  sale_id: string;
  business_id: string;
  customer_id?: string | null;
  sold_by_user_id: string;
  sold_by_role: 'owner' | 'employee';
  customer_name: string | null;
  created_at: string;
  payment_method: string;
  totals: {
    subtotal: number;
    discount: number;
    total: number;
  };
  items: SaleCreatedItem[];
}

export interface SaleCreatedItem {
  product_id?: string;
  set_id?: string;
  variant_id?: string | null;
  variant_label?: string | null;
  name: string;
  qty: number;
  unit_price: number;
  line_total: number;
  type: 'product' | 'set';
}

export interface SaleReturnItem {
  sale_item_id?: string | null;
  product_id?: string | null;
  set_id?: string | null;
  variant_id?: string | null;
  variant_label?: string | null;
  name: string;
  qty: number;
  unit_price: number;
  line_total: number;
  cost_total?: number | null;
}

export interface SaleReturnedPayload {
  return_id: string;
  business_id: string;
  sale_id: string;
  customer_id?: string | null;
  customer_name?: string | null;
  return_type: 'refund' | 'void';
  note?: string | null;
  created_by_user_id: string;
  created_by_name?: string | null;
  created_at: string;
  total_refund: number;
  items: SaleReturnItem[];
}

export interface SaleVoidedPayload {
  void_id: string;
  business_id: string;
  sale_id: string;
  customer_id?: string | null;
  customer_name?: string | null;
  reason?: string | null;
  created_by_user_id: string;
  created_by_name?: string | null;
  created_at: string;
  items: SaleReturnItem[];
}

export interface CorrectionRecordedPayload {
  correction_id: string;
  business_id: string;
  entity_type: string;
  entity_id: string;
  correction_type: string;
  note?: string | null;
  data_json?: Record<string, any> | null;
  created_by_user_id: string;
  created_by_name?: string | null;
  created_at: string;
}

export type InventoryMovementReason =
  | 'stock_in'
  | 'stock_out_sale'
  | 'adjustment'
  | 'stock_count';

export interface InventoryMovementCreatedPayload {
  movement_id: string;
  product_id: string;
  variant_id?: string | null;
  variant_label?: string | null;
  qty_delta: number;
  unit_cost?: number | null;
  reason: InventoryMovementReason;
  note: string | null;
  performed_by_user_id: string;
  created_at: string;
}

export interface ProductCreatedPayload {
  product_id: string;
  business_id: string;
  engine_type_id: string | null;
  name: string;
  type: 'main' | 'conrod' | 'other';
  price: number;
  cost_price: number;
  quantity: number;
  is_active: boolean;
  created_at: string;
}

export interface ProductUpdatedPayload {
  product_id: string;
  business_id: string;
  engine_type_id: string | null;
  name: string;
  type: 'main' | 'conrod' | 'other';
  price: number;
  cost_price: number;
  is_active: boolean;
  updated_at: string;
}

export interface ProductVariantCreatedPayload {
  variant_id: string;
  business_id: string;
  product_id: string;
  label: string;
  numeric_value: number | null;
  price_override: number | null;
  quantity: number;
  is_active: boolean;
  created_at: string;
}

export interface ProductVariantUpdatedPayload {
  variant_id: string;
  business_id: string;
  product_id: string;
  label: string;
  numeric_value: number | null;
  price_override: number | null;
  quantity: number | null;
  is_active: boolean;
  updated_at: string;
}

export interface VariantLabelCreatedPayload {
  id: string;
  business_id: string;
  label: string;
  numeric_value: number | null;
  is_active: boolean;
  created_at: string;
}

export interface VariantLabelDeactivatedPayload {
  business_id: string;
  label: string;
  updated_at: string;
}

export interface EngineTypeCreatedPayload {
  engine_type_id: string;
  business_id: string;
  name: string;
  created_at: string;
}

export interface EngineTypeUpdatedPayload {
  engine_type_id: string;
  business_id: string;
  name: string;
  updated_at: string;
}

export interface EngineTypeDeactivatedPayload {
  engine_type_id: string;
  business_id: string;
  updated_at: string;
}

export interface SetCreatedPayload {
  set_id: string;
  business_id: string;
  engine_type_id: string | null;
  name: string;
  price: number;
  items: SetEventItem[];
  created_at: string;
}

export interface SetUpdatedPayload {
  set_id: string;
  business_id: string;
  engine_type_id: string | null;
  name: string;
  price: number;
  is_active: boolean;
  items: SetEventItem[];
  updated_at: string;
}

export interface SetEventItem {
  product_id: string;
  qty_required: number;
}

export interface InventoryResetAllPayload {
  business_id: string;
  performed_by_user_id: string;
  reset_at: string;
}

export interface InventoryResetAppliedMovement {
  movement_id: string;
  product_id: string;
  variant_id: string;
  variant_label: string;
  qty_delta: number;
}

export interface InventoryResetAppliedPayload {
  business_id: string;
  performed_by_user_id: string;
  reset_at: string;
  movements: InventoryResetAppliedMovement[];
}

export interface SettingsUpdatedPayload {
  business_id: string;
  allow_oversell?: boolean;
  updated_at: string;
}

export interface CustomerCreatedPayload {
  customer_id: string;
  business_id: string;
  name: string;
  phone?: string | null;
  business_name?: string | null;
  address?: string | null;
  credit_limit?: number | null;
  is_active?: boolean;
  is_blocked?: boolean;
  created_at: string;
}

export interface CustomerUpdatedPayload {
  customer_id: string;
  business_id: string;
  name?: string;
  phone?: string | null;
  business_name?: string | null;
  address?: string | null;
  credit_limit?: number | null;
  credit_balance?: number | null;
  is_active?: boolean;
  is_blocked?: boolean;
  updated_at: string;
}

export interface CustomerBlockedPayload {
  customer_id: string;
  business_id: string;
  is_blocked: boolean;
  updated_at: string;
}

export interface PaymentRecordedPayload {
  payment_id: string;
  business_id: string;
  customer_id: string;
  customer_name?: string | null;
  amount: number;
  payment_method: string;
  note?: string | null;
  recorded_by_user_id: string;
  created_at: string;
}

export interface DeviceRevokedPayload {
  business_id: string;
  device_id: string;
  revoked_by_user_id: string;
  reason?: string | null;
  revoked_at: string;
}

// ============================================
// Sync Event Wrapper
// ============================================

export interface SyncEvent {
  event_id: string;
  business_id: string;
  device_id: string;
  seq: number;
  event_type: SyncEventType;
  payload_json: string;
  created_at: string;
}

// ============================================
// Outbox Entry (client-side)
// ============================================

export type OutboxStatus = 'pending' | 'sent' | 'failed';

export interface OutboxEntry extends SyncEvent {
  status: OutboxStatus;
  retry_count: number;
  last_error: string | null;
}

// ============================================
// Sync Request/Response
// ============================================

export interface SyncRequest {
  business_id: string;
  device_id: string;
  cursor: string;
  events: SyncEvent[];
}

export interface SyncResponse {
  ack: {
    last_seq_accepted: number;
  };
  cursor: string;
  events: SyncEvent[];
}

// ============================================
// Auth Types (shared between client & server)
// ============================================

export interface LoginRequest {
  email_or_phone: string;
  password: string;
  device_id: string;
}

export interface LoginResponse {
  access_token: string;
  refresh_token: string;
  user_profile: {
    id: string;
    business_id: string;
    full_name: string;
    email: string | null;
    phone: string | null;
    role: 'owner' | 'employee';
  };
  server_time: string;
  token_expires_at: string;
}

export interface RefreshRequest {
  refresh_token: string;
  device_id: string;
}

export interface RefreshResponse {
  access_token: string;
  token_expires_at: string;
}
