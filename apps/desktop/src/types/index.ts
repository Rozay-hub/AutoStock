// ============================================
// User & Auth Types
// ============================================
export type UserRole = 'owner' | 'employee'

export interface User {
  id: string
  business_id: string
  full_name: string
  email: string | null
  phone: string | null
  role: UserRole
  is_active: boolean
  created_at: string
}

export interface Business {
  id: string
  name: string
  address_street: string | null
  address_city: string | null
  address_state: string | null
  phone: string | null
  email: string | null
  logo_path: string | null
  /** Sizes with this many or fewer (but more than zero) count as running low. Default 2. */
  low_stock_threshold?: number | null
  created_at: string
}

export interface Session {
  id: string
  user_id: string
  expires_at: string
  created_at: string
}

export interface InviteCode {
  id: string
  business_id: string
  code: string
  used_by: string | null
  expires_at: string | null
  created_at: string
}

// ============================================
// Inventory Types
// ============================================
export interface EngineType {
  id: string
  business_id: string
  name: string
  is_active: boolean
  created_at: string
}

export type ProductType = 'main' | 'conrod' | 'other' | 'piston_ring' | 'cylinder_liner' | 'thrust_washer'

export interface Product {
  id: string
  business_id: string
  engine_type_id: string | null
  name: string
  type: ProductType
  price: number
  cost_price: number
  quantity: number
  is_active: boolean
  created_at: string
  // Joined fields
  engine_name?: string
}

export interface ProductSet {
  id: string
  business_id: string
  engine_type_id: string | null
  name: string
  price: number
  /** JSON of price per size, e.g. {"0.25": 95000}; sizes not listed use price */
  size_prices?: string | null
  is_active: boolean
  created_at: string
  // Joined fields
  engine_name?: string
  items?: SetItem[]
}

export interface SetItem {
  id: string
  set_id: string
  product_id: string
  qty_required: number
  // Joined fields
  product_name?: string
  product_quantity?: number
}

export type InventoryAction = 'added' | 'removed' | 'sold' | 'reset'

export interface InventoryLog {
  id: string
  product_id: string
  action: InventoryAction
  quantity: number
  previous_quantity: number
  new_quantity: number
  performed_by: string
  performed_by_name: string
  note: string | null
  created_at: string
  // Joined fields
  product_name?: string
}

// ============================================
// Customer Types
// ============================================
export interface Customer {
  id: string
  business_id: string
  name: string
  phone: string | null
  business_name?: string | null
  address?: string | null
  is_active?: boolean
  is_blocked?: boolean
  credit_limit?: number
  credit_balance?: number
  created_at: string
  updated_at?: string
}

// ============================================
// Sales Types
// ============================================
export interface Sale {
  id: string
  business_id: string
  customer_id: string | null
  customer_name: string | null
  subtotal: number
  total: number
  status?: 'COMPLETED' | 'VOID'
  payment_method: string | null
  created_by: string
  created_by_name: string
  created_by_role: UserRole
  notes: string | null
  created_at: string
  // Joined fields
  items?: SaleItem[]
}

export interface SaleItem {
  id: string
  sale_id: string
  product_id: string | null
  set_id: string | null
  variant_id: string | null
  quantity: number
  unit_price: number
  subtotal: number
  cost_total: number
  profit_total: number
  item_name: string
  created_at: string
}

// ============================================
// Payment Types
// ============================================
export interface PaymentDetails {
  id: string
  business_id: string
  bank_name: string | null
  account_name: string | null
  account_number: string | null
  notes: string | null
  created_at: string
}

// ============================================
// Invoice Types
// ============================================
export interface Invoice {
  id: string
  business_id: string
  sale_id: string
  invoice_number: number
  created_at: string
}

// ============================================
// Cart Types (for sales session)
// ============================================
export interface CartItem {
  id: string // Unique ID for cart
  type: 'product' | 'set'
  product_id?: string
  set_id?: string
  variant_id?: string | null
  variant_label?: string | null
  name: string
  quantity: number
  unit_price: number
  subtotal: number
  // For stock validation
  available_stock?: number
  set_items?: { product_id: string; qty_required: number }[]
}

// ============================================
// API Response Types
// ============================================
export interface DbResponse<T = any> {
  success: boolean
  data?: T
  error?: string
}

// ============================================
// Form Types
// ============================================
export interface LoginFormData {
  emailOrPhone: string
  password: string
  rememberMe: boolean
}

export interface OwnerSignupFormData {
  businessName: string
  fullName: string
  email: string
  phone: string
  password: string
  confirmPassword: string
}

export interface EmployeeSignupFormData {
  fullName: string
  email: string
  phone: string
  password: string
  confirmPassword: string
  inviteCode: string
}
