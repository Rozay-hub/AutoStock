import { useState, useEffect } from 'react'
import { Button, Card, Input, Modal, Select } from '@/components/ui'
import { formatNaira } from '@/lib/currency'
import { query, transaction } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import type { Product, CartItem, Customer, ProductSet, SetItem } from '@/types'
import { v4 as uuid } from 'uuid'
import { useNavigate } from 'react-router-dom'
import { emitSaleCreated, emitInventoryMovement } from '@/lib/sync-events'

type SetWithStock = ProductSet & { available_stock: number }
type BatchRow = { id: string; qty_remaining: number; unit_cost: number }

export function NewSalePage() {
  const { business, user } = useAuthStore()
  const navigate = useNavigate()
  const [products, setProducts] = useState<Product[]>([])
  const [sets, setSets] = useState<SetWithStock[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [cart, setCart] = useState<CartItem[]>([])
  const [customerName, setCustomerName] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('Cash')
  const [loading, setLoading] = useState(true)
  const [completing, setCompleting] = useState(false)
  const [showSuccessModal, setShowSuccessModal] = useState(false)
  const [completedSaleId, setCompletedSaleId] = useState<string | null>(null)

  useEffect(() => {
    loadData()
  }, [business])

  const loadData = async () => {
    if (!business) return
    try {
      const [productsData, customersData, setsData] = await Promise.all([
        query<Product>(
          `SELECT * FROM products WHERE business_id = ? AND is_active = 1 AND quantity > 0 ORDER BY name`,
          [business.id]
        ),
        query<Customer>(
          `SELECT * FROM customers WHERE business_id = ? ORDER BY name`,
          [business.id]
        ),
        query<ProductSet>(
          `SELECT s.*, e.name as engine_name
           FROM sets s
           LEFT JOIN engine_types e ON s.engine_type_id = e.id
           WHERE s.business_id = ? AND s.is_active = 1
           ORDER BY s.name`,
          [business.id]
        ),
      ])
      setProducts(productsData)
      setCustomers(customersData)
      await hydrateSetItems(setsData)
    } catch (error) {
      console.error('Failed to load data:', error)
    } finally {
      setLoading(false)
    }
  }

  const hydrateSetItems = async (setsData: ProductSet[]) => {
    if (!setsData.length) {
      setSets([])
      return
    }

    const setIds = setsData.map((set) => set.id)
    const placeholders = setIds.map(() => '?').join(',')

    const items = await query<SetItem>(
      `SELECT si.*, p.name as product_name, p.quantity as product_quantity
       FROM set_items si
       JOIN products p ON si.product_id = p.id
       WHERE si.set_id IN (${placeholders})`,
      setIds
    )

    const itemsBySet = items.reduce<Record<string, SetItem[]>>((acc, item) => {
      if (!acc[item.set_id]) acc[item.set_id] = []
      acc[item.set_id].push(item)
      return acc
    }, {})

    const enrichedSets: SetWithStock[] = setsData.map((set) => {
      const setItems = itemsBySet[set.id] || []
      const availableStock = setItems.length
        ? Math.min(
            ...setItems.map((item) =>
              Math.floor((item.product_quantity || 0) / (item.qty_required || 1))
            )
          )
        : 0

      return {
        ...set,
        items: setItems,
        available_stock: availableStock,
      }
    })

    setSets(enrichedSets)
  }

  const addToCart = (product: Product) => {
    const existing = cart.find((item) => item.product_id === product.id)
    if (existing) {
      if (existing.quantity >= product.quantity) {
        alert('Not enough stock')
        return
      }
      setCart(
        cart.map((item) =>
          item.product_id === product.id
            ? { ...item, quantity: item.quantity + 1, subtotal: (item.quantity + 1) * item.unit_price }
            : item
        )
      )
    } else {
      setCart([
        ...cart,
        {
          id: uuid(),
          type: 'product',
          product_id: product.id,
          name: product.name,
          quantity: 1,
          unit_price: product.price,
          subtotal: product.price,
          available_stock: product.quantity,
        },
      ])
    }
  }

  const addSetToCart = (set: SetWithStock) => {
    const existing = cart.find((item) => item.set_id === set.id)
    const available = set.available_stock ?? 0

    if (existing) {
      if (existing.quantity >= available) {
        alert('Not enough stock for this set')
        return
      }
      setCart(
        cart.map((item) =>
          item.set_id === set.id
            ? { ...item, quantity: item.quantity + 1, subtotal: (item.quantity + 1) * item.unit_price }
            : item
        )
      )
      return
    }

    setCart([
      ...cart,
      {
        id: uuid(),
        type: 'set',
        set_id: set.id,
        name: set.name,
        quantity: 1,
        unit_price: set.price,
        subtotal: set.price,
        available_stock: available,
        set_items: (set.items || []).map((item) => ({
          product_id: item.product_id,
          qty_required: item.qty_required || 1,
        })),
      },
    ])
  }

  const updateQuantity = (cartId: string, quantity: number) => {
    if (quantity < 1) {
      removeFromCart(cartId)
      return
    }
    setCart(
      cart.map((item) => {
        if (item.id !== cartId) return item
        if (item.available_stock !== undefined && quantity > item.available_stock) {
          alert('Not enough stock')
          return item
        }
        return { ...item, quantity, subtotal: quantity * item.unit_price }
      })
    )
  }

  const updateUnitPrice = (cartId: string, unitPrice: number) => {
    if (unitPrice < 0) return
    setCart(
      cart.map((item) =>
        item.id === cartId
          ? { ...item, unit_price: unitPrice, subtotal: unitPrice * item.quantity }
          : item
      )
    )
  }

  const removeFromCart = (cartId: string) => {
    setCart(cart.filter((item) => item.id !== cartId))
  }

  const total = cart.reduce((sum, item) => sum + item.subtotal, 0)

  const completeSale = async () => {
    if (cart.length === 0) return
    if (!business || !user) return

    setCompleting(true)
    try {
      const saleId = uuid()
      const saleSubtotal = total
      const saleTotal = total

      // Create customer if new
      let customerId = null
      if (customerName.trim()) {
        const existing = customers.find(
          (c) => c.name.toLowerCase() === customerName.trim().toLowerCase()
        )
        if (existing) {
          customerId = existing.id
        } else {
          customerId = uuid()
        }
      }

      // Build required product quantities (including set components)
      const requiredProducts = new Map<string, number>()
      for (const item of cart) {
        if (item.type === 'product' && item.product_id) {
          requiredProducts.set(
            item.product_id,
            (requiredProducts.get(item.product_id) || 0) + item.quantity
          )
        }
        if (item.type === 'set' && item.set_items?.length) {
          for (const setItem of item.set_items) {
            const requiredQty = item.quantity * (setItem.qty_required || 1)
            requiredProducts.set(
              setItem.product_id,
              (requiredProducts.get(setItem.product_id) || 0) + requiredQty
            )
          }
        }
      }

      const productIds = Array.from(requiredProducts.keys())
      const productsById: Record<string, Product> = {}
      if (productIds.length) {
        const placeholders = productIds.map(() => '?').join(',')
        const productRows = await query<Product>(
          `SELECT id, name, quantity, cost_price FROM products WHERE id IN (${placeholders})`,
          productIds
        )
        for (const product of productRows) {
          productsById[product.id] = product
        }
      }

      const insufficient = productIds.filter((id) => {
        const product = productsById[id]
        if (!product) return true
        return (requiredProducts.get(id) || 0) > product.quantity
      })

      if (insufficient.length) {
        const names = insufficient
          .map((id) => productsById[id]?.name || 'Unknown product')
          .join(', ')
        alert(`Insufficient stock for: ${names}`)
        return
      }

      const queries: { sql: string; params?: any[] }[] = []

      // Build per-cart-item cost allocations using FIFO batch costing
      const costByCartItem = new Map<string, number>()
      const batchUpdates = new Map<string, number>()

      const consumptionRequests: Record<string, { cartId: string; qty: number }[]> = {}
      for (const item of cart) {
        if (item.type === 'product' && item.product_id) {
          if (!consumptionRequests[item.product_id]) {
            consumptionRequests[item.product_id] = []
          }
          consumptionRequests[item.product_id].push({ cartId: item.id, qty: item.quantity })
        }
        if (item.type === 'set' && item.set_items?.length) {
          for (const setItem of item.set_items) {
            if (!consumptionRequests[setItem.product_id]) {
              consumptionRequests[setItem.product_id] = []
            }
            consumptionRequests[setItem.product_id].push({
              cartId: item.id,
              qty: item.quantity * (setItem.qty_required || 1),
            })
          }
        }
      }

      for (const [productId, requests] of Object.entries(consumptionRequests)) {
        const batches = await query<BatchRow>(
          `SELECT id, qty_remaining, unit_cost
           FROM inventory_batches
           WHERE product_id = ? AND qty_remaining > 0
           ORDER BY created_at ASC`,
          [productId]
        )
        let batchIndex = 0

        for (const request of requests) {
          let remaining = request.qty
          let cost = 0

          while (remaining > 0 && batchIndex < batches.length) {
            const batch = batches[batchIndex]
            const take = Math.min(remaining, batch.qty_remaining)
            cost += take * batch.unit_cost
            batch.qty_remaining -= take
            remaining -= take

            if (batch.qty_remaining === 0) {
              batchUpdates.set(batch.id, 0)
              batchIndex += 1
            } else {
              batchUpdates.set(batch.id, batch.qty_remaining)
              break
            }
          }

          if (remaining > 0) {
            const fallbackCost = productsById[productId]?.cost_price ?? 0
            cost += remaining * fallbackCost
          }

          costByCartItem.set(request.cartId, (costByCartItem.get(request.cartId) || 0) + cost)
        }
      }

      if (customerId && !customers.find((c) => c.id === customerId)) {
        queries.push({
          sql: 'INSERT INTO customers (id, business_id, name) VALUES (?, ?, ?)',
          params: [customerId, business.id, customerName.trim()],
        })
      }

      queries.push({
        sql: `INSERT INTO sales (id, business_id, customer_id, customer_name, subtotal, total, payment_method, created_by, created_by_name, created_by_role)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          saleId,
          business.id,
          customerId,
          customerName.trim() || null,
          saleSubtotal,
          saleTotal,
          paymentMethod || null,
          user.id,
          user.full_name,
          user.role,
        ],
      })

      for (const item of cart) {
        const itemCost = costByCartItem.get(item.id) || 0
        const itemProfit = item.subtotal - itemCost
        queries.push({
          sql: `INSERT INTO sale_items (id, sale_id, product_id, set_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            uuid(),
            saleId,
            item.type === 'product' ? item.product_id : null,
            item.type === 'set' ? item.set_id : null,
            item.quantity,
            item.unit_price,
            item.subtotal,
            itemCost,
            itemProfit,
            item.name,
          ],
        })
      }

      for (const [productId, qty] of requiredProducts.entries()) {
        const product = productsById[productId]
        queries.push({
          sql: 'UPDATE products SET quantity = quantity - ? WHERE id = ?',
          params: [qty, productId],
        })
        queries.push({
          sql: `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note)
                VALUES (?, ?, 'sold', ?, ?, ?, ?, ?, ?)`,
          params: [
            uuid(),
            productId,
            qty,
            product.quantity,
            product.quantity - qty,
            user.id,
            user.full_name,
            `Sale #${saleId.slice(0, 8)}`,
          ],
        })
      }

      for (const [id, remaining] of batchUpdates.entries()) {
        queries.push({
          sql: 'UPDATE inventory_batches SET qty_remaining = ? WHERE id = ?',
          params: [remaining, id],
        })
      }

      // Create invoice record with sequential number
      queries.push({
        sql: `INSERT INTO invoices (id, business_id, sale_id, invoice_number)
              SELECT ?, ?, ?, COALESCE(MAX(invoice_number), 0) + 1 FROM invoices WHERE business_id = ?`,
        params: [uuid(), business.id, saleId, business.id],
      })

      await transaction(queries)

      // Emit sync events
      const now = new Date().toISOString()
      await emitSaleCreated({
        saleId,
        businessId: business.id,
        soldByUserId: user.id,
        soldByRole: user.role as 'owner' | 'employee',
        soldByName: user.full_name,
        customerName: customerName.trim() || null,
        createdAt: now,
        paymentMethod: paymentMethod || 'Cash',
        subtotal: saleSubtotal,
        discount: 0,
        total: saleTotal,
        items: cart.map((item) => ({
          productId: item.type === 'product' ? item.product_id : undefined,
          setId: item.type === 'set' ? item.set_id : undefined,
          name: item.name,
          qty: item.quantity,
          unitPrice: item.unit_price,
          lineTotal: item.subtotal,
          costTotal: costByCartItem.get(item.id) || 0,
          profitTotal: item.subtotal - (costByCartItem.get(item.id) || 0),
          type: item.type,
        })),
      })

      // Emit inventory movements for each product consumed
      for (const [productId, qty] of requiredProducts.entries()) {
        await emitInventoryMovement({
          businessId: business.id,
          movementId: uuid(),
          productId,
          qtyDelta: -qty,
          reason: 'stock_out_sale',
          note: `Sale #${saleId.slice(0, 8)}`,
          performedByUserId: user.id,
          createdAt: now,
        })
      }

      // Reset cart
      setCart([])
      setCustomerName('')
      setPaymentMethod('Cash')
      await loadData()
      setCompletedSaleId(saleId)
      setShowSuccessModal(true)
    } catch (error) {
      console.error('Failed to complete sale:', error)
      alert('Failed to complete sale. Please try again.')
    } finally {
      setCompleting(false)
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center h-64">
      <div className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
    </div>
  }

  const isEmployee = user?.role === 'employee'

  return (
    <div className="space-y-6">
      {isEmployee ? (
        <Card className="border border-primary-100 bg-gradient-to-r from-sky-50 to-blue-50">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-xs uppercase tracking-widest text-primary-600">Employee Sale Desk</p>
              <h1 className="text-2xl font-bold text-gray-900 mt-1">Quick Sale</h1>
              <p className="text-sm text-gray-600 mt-1">Fast checkout mode for shop floor operations.</p>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-white/90 px-3 py-2 border border-white/70">
                <p className="text-xs text-gray-500">Products</p>
                <p className="text-lg font-semibold text-gray-900">{products.length}</p>
              </div>
              <div className="rounded-xl bg-white/90 px-3 py-2 border border-white/70">
                <p className="text-xs text-gray-500">Sets</p>
                <p className="text-lg font-semibold text-gray-900">{sets.length}</p>
              </div>
              <div className="rounded-xl bg-white/90 px-3 py-2 border border-white/70">
                <p className="text-xs text-gray-500">Cart</p>
                <p className="text-lg font-semibold text-gray-900">{cart.length}</p>
              </div>
            </div>
          </div>
        </Card>
      ) : (
        <div>
          <h1 className="text-2xl font-bold text-gray-900">New Sale</h1>
          <p className="text-gray-500">Create a new sales transaction</p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Products */}
        <div className="lg:col-span-2">
          <Card>
            <h2 className="text-lg font-semibold mb-4">{isEmployee ? 'Tap Product to Add' : 'Products'}</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {products.map((product) => (
                <button
                  key={product.id}
                  onClick={() => addToCart(product)}
                  className="p-4 border border-gray-200 rounded-lg hover:border-primary-500 hover:bg-primary-50 transition-colors text-left"
                >
                  <p className="font-medium truncate">{product.name}</p>
                  <p className="text-sm text-gray-500">Stock: {product.quantity}</p>
                  <p className="text-primary-600 font-medium mt-1">{formatNaira(product.price)}</p>
                </button>
              ))}
            </div>
          </Card>

          <Card className="mt-6">
            <h2 className="text-lg font-semibold mb-4">{isEmployee ? 'Tap Set to Add' : 'Product Sets'}</h2>
            {sets.length === 0 ? (
              <p className="text-gray-500 text-center py-6">No sets available</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {sets.map((set) => (
                  <button
                    key={set.id}
                    onClick={() => addSetToCart(set)}
                    disabled={(set.available_stock ?? 0) === 0}
                    className="p-4 border border-gray-200 rounded-lg hover:border-primary-500 hover:bg-primary-50 transition-colors text-left disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <p className="font-medium truncate">{set.name}</p>
                    <p className="text-sm text-gray-500">
                      Available: {set.available_stock ?? 0}
                    </p>
                    <p className="text-primary-600 font-medium mt-1">{formatNaira(set.price)}</p>
                  </button>
                ))}
              </div>
            )}
          </Card>
        </div>

        {/* Cart */}
        <div>
          <Card>
            <h2 className="text-lg font-semibold mb-4">{isEmployee ? 'Current Checkout' : 'Cart'}</h2>

            <Input
              label="Customer Name"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Enter customer name (optional)"
              list="customers"
            />
            <datalist id="customers">
              {customers.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>

            <Select
              label="Payment Method"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              options={[
                { value: 'Cash', label: 'Cash' },
                { value: 'Transfer', label: 'Transfer' },
                { value: 'POS', label: 'POS' },
                { value: 'Other', label: 'Other' },
              ]}
            />

            <div className="mt-4 space-y-3">
              {cart.length === 0 ? (
                <p className="text-gray-500 text-center py-4">Cart is empty</p>
              ) : (
                cart.map((item) => (
                  <div key={item.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                    <div className="flex-1 min-w-0">
                      <p className="font-medium truncate">{item.name}</p>
                      {item.type === 'set' && (
                        <p className="text-xs text-gray-500">Set item</p>
                      )}
                      <div className="mt-1 flex items-center gap-2">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={item.unit_price}
                          onChange={(e) => updateUnitPrice(item.id, parseFloat(e.target.value) || 0)}
                          className="w-24 rounded-lg border border-gray-200 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                        />
                        <span className="text-xs text-gray-500">per unit</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => updateQuantity(item.id, item.quantity - 1)}
                        className="w-8 h-8 flex items-center justify-center bg-gray-200 rounded"
                      >
                        -
                      </button>
                      <span className="w-8 text-center">{item.quantity}</span>
                      <button
                        onClick={() => updateQuantity(item.id, item.quantity + 1)}
                        className="w-8 h-8 flex items-center justify-center bg-gray-200 rounded"
                        disabled={item.quantity >= (item.available_stock || 0)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="mt-4 pt-4 border-t border-gray-200">
              <div className="flex justify-between text-lg font-bold">
                <span>Total</span>
                <span>{formatNaira(total)}</span>
              </div>
              <Button
                fullWidth
                className="mt-4"
                onClick={completeSale}
                loading={completing}
                disabled={cart.length === 0}
              >
                Complete Sale
              </Button>
            </div>
          </Card>
        </div>
      </div>

      <Modal
        isOpen={showSuccessModal}
        onClose={() => setShowSuccessModal(false)}
        title="Sale Completed"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-gray-600">Sale completed successfully. Would you like to print the invoice now?</p>
          <div className="flex flex-col gap-2">
            <Button
              onClick={() => {
                setShowSuccessModal(false)
                if (completedSaleId) {
                  navigate(`/sales/${completedSaleId}?print=1`)
                }
              }}
            >
              Print Invoice
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setShowSuccessModal(false)
                if (completedSaleId) {
                  navigate(`/sales/${completedSaleId}`)
                }
              }}
            >
              View Sale Details
            </Button>
            <Button variant="ghost" onClick={() => setShowSuccessModal(false)}>
              Continue Selling
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
