import { useState, useEffect } from 'react'
import { Button, Card, Input, Modal, Select } from '@/components/ui'
import { formatNaira } from '@/lib/currency'
import { query, transaction, run } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import type { Product, CartItem, Customer, ProductSet, SetItem } from '@/types'
import { v4 as uuid } from 'uuid'
import { useNavigate } from 'react-router-dom'
import { emitSaleCreated, emitInventoryMovement, emitCustomerCreated } from '@/lib/sync-events'

type SetWithStock = ProductSet & { available_stock: number }
type BatchRow = { id: string; qty_remaining: number; unit_cost: number }
type VariantRow = {
  variant_id: string
  product_id: string
  label: string
  numeric_value: number | null
  price_override: number | null
  quantity: number
}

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
  const [productVariantMap, setProductVariantMap] = useState<Record<string, VariantRow[]>>({})
  const [setVariantLabelsMap, setSetVariantLabelsMap] = useState<Record<string, string[]>>({})
  const [showProductVariantPicker, setShowProductVariantPicker] = useState(false)
  const [variantPickerProduct, setVariantPickerProduct] = useState<Product | null>(null)
  const [variantPickerOptions, setVariantPickerOptions] = useState<VariantRow[]>([])
  const [variantPickerVariantId, setVariantPickerVariantId] = useState<string | null>(null)
  const [lastSelectedVariantByProductId, setLastSelectedVariantByProductId] = useState<Record<string, string>>({})

  useEffect(() => {
    loadData()
  }, [business])

  const loadData = async () => {
    if (!business) return
    try {
      const [productsData, customersData, setsData] = await Promise.all([
        query<Product>(
          `SELECT * FROM products WHERE business_id = ? AND is_active = 1 ORDER BY name`,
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
      await hydrateSetItems(setsData, productsData)
      await hydrateVariants(productsData, setsData)
    } catch (error) {
      console.error('Failed to load data:', error)
    } finally {
      setLoading(false)
    }
  }

  const hydrateSetItems = async (setsData: ProductSet[], productsData: Product[]) => {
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

  const hydrateVariants = async (productsData: Product[], setsData: ProductSet[]) => {
    if (!business) return
    // Ensure default variant labels exist for this business.
    await run(
      `INSERT OR IGNORE INTO business_variant_labels
        (id, business_id, label, numeric_value, is_active, created_at, updated_at)
       VALUES (hex(randomblob(16)), ?, 'STD', NULL, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [business.id]
    )
    await run(
      `INSERT OR IGNORE INTO business_variant_labels
        (id, business_id, label, numeric_value, is_active, created_at, updated_at)
       VALUES (hex(randomblob(16)), ?, '0.25', 0.25, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [business.id]
    )
    await run(
      `INSERT OR IGNORE INTO business_variant_labels
        (id, business_id, label, numeric_value, is_active, created_at, updated_at)
       VALUES (hex(randomblob(16)), ?, '0.50', 0.50, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [business.id]
    )
    await run(
      `INSERT OR IGNORE INTO business_variant_labels
        (id, business_id, label, numeric_value, is_active, created_at, updated_at)
       VALUES (hex(randomblob(16)), ?, '0.75', 0.75, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [business.id]
    )
    await run(
      `INSERT OR IGNORE INTO business_variant_labels
        (id, business_id, label, numeric_value, is_active, created_at, updated_at)
       VALUES (hex(randomblob(16)), ?, '1.00', 1.00, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [business.id]
    )

    // Backfill missing product variants so each product has rows for active labels.
    await run(
      `INSERT OR IGNORE INTO product_variants
        (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
       SELECT
         hex(randomblob(16)),
         p.business_id,
         p.id,
         v.label,
         v.numeric_value,
         NULL,
         CASE
           WHEN v.label = 'STD' THEN COALESCE((
             SELECT pv.quantity
             FROM product_variants pv
             WHERE pv.product_id = p.id
               AND pv.business_id = p.business_id
               AND pv.label = 'STD'
             LIMIT 1
           ), COALESCE(p.quantity, 0))
           ELSE 0
         END,
         1,
         CURRENT_TIMESTAMP,
         CURRENT_TIMESTAMP
       FROM products p
       JOIN business_variant_labels v
         ON v.business_id = p.business_id
        AND v.is_active = 1
       WHERE p.business_id = ?
         AND p.is_active = 1`,
      [business.id]
    )

    const variants = await query<VariantRow>(
      `SELECT variant_id, product_id, label, numeric_value, price_override, quantity
       FROM product_variants
       WHERE business_id = ? AND is_active = 1
       ORDER BY CASE label
         WHEN 'STD' THEN 0
         WHEN '0.25' THEN 1
         WHEN '0.50' THEN 2
         WHEN '0.75' THEN 3
         WHEN '1.00' THEN 4
         ELSE 10
       END, label`,
      [business.id]
    )

    const byProduct: Record<string, VariantRow[]> = {}
    for (const product of productsData) {
      byProduct[product.id] = variants.filter((v) => v.product_id === product.id)
      if (!byProduct[product.id].length) {
        const existingAnyState = await query<VariantRow>(
          `SELECT variant_id, product_id, label, numeric_value, price_override, quantity
           FROM product_variants
           WHERE business_id = ? AND product_id = ?
           ORDER BY CASE label
             WHEN 'STD' THEN 0
             WHEN '0.25' THEN 1
             WHEN '0.50' THEN 2
             WHEN '0.75' THEN 3
             WHEN '1.00' THEN 4
             ELSE 10
           END, label`,
          [business.id, product.id]
        )

        if (existingAnyState.length) {
          byProduct[product.id] = existingAnyState
          continue
        }

        const seededVariantId = uuid()
        await run(
          `INSERT OR IGNORE INTO product_variants
            (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
           VALUES (?, ?, ?, 'STD', NULL, NULL, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
          [seededVariantId, business.id, product.id, product.quantity || 0]
        )

        const seededRows = await query<VariantRow>(
          `SELECT variant_id, product_id, label, numeric_value, price_override, quantity
           FROM product_variants
           WHERE business_id = ? AND product_id = ?
           ORDER BY CASE label
             WHEN 'STD' THEN 0
             WHEN '0.25' THEN 1
             WHEN '0.50' THEN 2
             WHEN '0.75' THEN 3
             WHEN '1.00' THEN 4
             ELSE 10
           END, label`,
          [business.id, product.id]
        )
        byProduct[product.id] = seededRows
      }
    }
    setProductVariantMap(byProduct)

    const setLabels: Record<string, string[]> = {}
    for (const setRow of setsData) {
      const setItems = await query<SetItem>(
        `SELECT si.product_id, si.qty_required
         FROM set_items si
         WHERE si.set_id = ?`,
        [setRow.id]
      )
      if (!setItems.length) {
        setLabels[setRow.id] = ['STD']
        continue
      }
      const labelsByProduct = setItems.map((item) => new Set((byProduct[item.product_id] || []).map((v) => v.label)))
      const intersection = [...labelsByProduct[0]].filter((label) => labelsByProduct.every((s) => s.has(label)))
      setLabels[setRow.id] = intersection.length ? intersection : ['STD']
    }
    setSetVariantLabelsMap(setLabels)
  }

  const ensureVariantsForProduct = async (product: Product): Promise<VariantRow[]> => {
    if (!business) return []
    await run(
      `INSERT OR IGNORE INTO product_variants
        (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
       SELECT
         hex(randomblob(16)),
         p.business_id,
         p.id,
         v.label,
         v.numeric_value,
         NULL,
         CASE
           WHEN v.label = 'STD' THEN COALESCE((
             SELECT pv.quantity
             FROM product_variants pv
             WHERE pv.product_id = p.id
               AND pv.business_id = p.business_id
               AND pv.label = 'STD'
             LIMIT 1
           ), COALESCE(p.quantity, 0))
           ELSE 0
         END,
         1,
         CURRENT_TIMESTAMP,
         CURRENT_TIMESTAMP
       FROM products p
       JOIN business_variant_labels v
         ON v.business_id = p.business_id
        AND v.is_active = 1
       WHERE p.id = ?
         AND p.business_id = ?`,
      [product.id, business.id]
    )

    const rows = await query<VariantRow>(
      `SELECT variant_id, product_id, label, numeric_value, price_override, quantity
       FROM product_variants
       WHERE business_id = ? AND product_id = ? AND is_active = 1
       ORDER BY CASE label
         WHEN 'STD' THEN 0
         WHEN '0.25' THEN 1
         WHEN '0.50' THEN 2
         WHEN '0.75' THEN 3
         WHEN '1.00' THEN 4
         ELSE 10
       END, label`,
      [business.id, product.id]
    )

    if (rows.length > 0) {
      setProductVariantMap((prev) => ({ ...prev, [product.id]: rows }))
      return rows
    }

    const existingAnyState = await query<VariantRow>(
      `SELECT variant_id, product_id, label, numeric_value, price_override, quantity
       FROM product_variants
       WHERE business_id = ? AND product_id = ?
       ORDER BY CASE label
         WHEN 'STD' THEN 0
         WHEN '0.25' THEN 1
         WHEN '0.50' THEN 2
         WHEN '0.75' THEN 3
         WHEN '1.00' THEN 4
         ELSE 10
       END, label`,
      [business.id, product.id]
    )
    if (existingAnyState.length > 0) {
      setProductVariantMap((prev) => ({ ...prev, [product.id]: existingAnyState }))
      return existingAnyState
    }

    const seededVariantId = uuid()
    await run(
      `INSERT OR IGNORE INTO product_variants
        (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
       VALUES (?, ?, ?, 'STD', NULL, NULL, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [seededVariantId, business.id, product.id, product.quantity || 0]
    )
    const seededRows = await query<VariantRow>(
      `SELECT variant_id, product_id, label, numeric_value, price_override, quantity
       FROM product_variants
       WHERE business_id = ? AND product_id = ?
       ORDER BY CASE label
         WHEN 'STD' THEN 0
         WHEN '0.25' THEN 1
         WHEN '0.50' THEN 2
         WHEN '0.75' THEN 3
         WHEN '1.00' THEN 4
         ELSE 10
       END, label`,
      [business.id, product.id]
    )
    setProductVariantMap((prev) => ({ ...prev, [product.id]: seededRows }))
    return seededRows
  }

  const closeProductVariantPicker = () => {
    setShowProductVariantPicker(false)
    setVariantPickerProduct(null)
    setVariantPickerOptions([])
    setVariantPickerVariantId(null)
  }

  const addProductVariantToCart = (product: Product, variant: VariantRow | null) => {
    const variantId = variant?.variant_id || null
    const variantLabel = variant?.label || 'STD'
    const unitPrice = variant?.price_override ?? product.price

    setCart((prev) => {
      const existing = prev.find((item) => item.product_id === product.id && item.variant_id === variantId)
      if (existing) {
        return prev.map((item) =>
          item.product_id === product.id && item.variant_id === variantId
            ? { ...item, quantity: item.quantity + 1, subtotal: (item.quantity + 1) * item.unit_price }
            : item
        )
      }

      return [
        ...prev,
        {
          id: uuid(),
          type: 'product',
          product_id: product.id,
          variant_id: variantId,
          variant_label: variantLabel,
          name: `${product.name} (${variantLabel})`,
          quantity: 1,
          unit_price: unitPrice,
          subtotal: unitPrice,
          available_stock: variant?.quantity ?? product.quantity,
        },
      ]
    })
  }

  const confirmProductVariantSelection = () => {
    if (!variantPickerProduct) return
    const selectedVariant =
      variantPickerOptions.find((variant) => variant.variant_id === variantPickerVariantId)
      || variantPickerOptions[0]
      || null

    if (!selectedVariant) {
      closeProductVariantPicker()
      return
    }

    addProductVariantToCart(variantPickerProduct, selectedVariant)
    setLastSelectedVariantByProductId((prev) => ({
      ...prev,
      [variantPickerProduct.id]: selectedVariant.variant_id,
    }))
    closeProductVariantPicker()
  }

  const addToCart = async (product: Product) => {
    const variants = await ensureVariantsForProduct(product)

    if (variants.length > 1) {
      const preferredVariantId = lastSelectedVariantByProductId[product.id]
      const preferredVariant =
        variants.find((variant) => variant.variant_id === preferredVariantId)
        || variants[0]
        || null

      setVariantPickerProduct(product)
      setVariantPickerOptions(variants)
      setVariantPickerVariantId(preferredVariant?.variant_id || null)
      setShowProductVariantPicker(true)
      return
    }

    const onlyVariant = variants[0] || null
    addProductVariantToCart(product, onlyVariant)
    if (onlyVariant?.variant_id) {
      setLastSelectedVariantByProductId((prev) => ({
        ...prev,
        [product.id]: onlyVariant.variant_id,
      }))
    }
  }

  const addSetToCart = (set: SetWithStock) => {
    const variantLabel = setVariantLabelsMap[set.id]?.[0] || 'STD'
    const existing = cart.find((item) => item.set_id === set.id && item.variant_label === variantLabel)

    if (existing) {
      setCart(
        cart.map((item) =>
          item.set_id === set.id && item.variant_label === variantLabel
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
        variant_id: null,
        variant_label: variantLabel,
        name: `${set.name} (${variantLabel})`,
        quantity: 1,
        unit_price: set.price,
        subtotal: set.price,
        available_stock: set.available_stock ?? 0,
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

  const updateVariantForCartItem = (cartId: string, label: string) => {
    const cartItem = cart.find((item) => item.id === cartId)
    const cartProductId = cartItem?.type === 'product' ? cartItem.product_id : undefined
    if (cartProductId) {
      const selectedVariant = (productVariantMap[cartProductId] || []).find((variant) => variant.label === label)
      if (selectedVariant?.variant_id) {
        setLastSelectedVariantByProductId((prev) => ({
          ...prev,
          [cartProductId]: selectedVariant.variant_id,
        }))
      }
    }

    setCart((prev) =>
      prev.map((item) => {
        if (item.id !== cartId) return item
        if (item.type === 'product' && item.product_id) {
          const variant = (productVariantMap[item.product_id] || []).find((v) => v.label === label)
          const product = products.find((p) => p.id === item.product_id)
          const price = variant?.price_override ?? product?.price ?? item.unit_price
          const baseName = product?.name || item.name.split(' (')[0]
          return {
            ...item,
            variant_id: variant?.variant_id || null,
            variant_label: label,
            name: `${baseName} (${label})`,
            unit_price: price,
            subtotal: price * item.quantity,
            available_stock: variant?.quantity ?? item.available_stock,
          }
        }
        if (item.type === 'set') {
          const baseName = item.name.split(' (')[0]
          return {
            ...item,
            variant_label: label,
            name: `${baseName} (${label})`,
          }
        }
        return item
      })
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

      // Resolve customer directly from DB (not just stale page state)
      let customerId = null
      let resolvedCustomer: Customer | null = null
      let createdCustomer: { id: string; name: string } | null = null
      if (customerName.trim()) {
        const [existingFromDb] = await query<Customer>(
          `SELECT * FROM customers
           WHERE business_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))
           ORDER BY created_at ASC
           LIMIT 1`,
          [business.id, customerName.trim()]
        )
        const existing = existingFromDb || customers.find(
          (c) => c.name.toLowerCase() === customerName.trim().toLowerCase()
        )
        if (existing) {
          resolvedCustomer = existing
          if ((existing.is_blocked as unknown as number) === 1 || existing.is_blocked === true) {
            alert('This customer is blocked and cannot be used for new sales.')
            setCompleting(false)
            return
          }
          if (
            (paymentMethod || '').toLowerCase() === 'credit' &&
            (existing.credit_limit ?? 0) > 0 &&
            ((existing.credit_balance ?? 0) + saleTotal) > (existing.credit_limit ?? 0)
          ) {
            alert(`Credit limit exceeded for ${existing.name}.`)
            setCompleting(false)
            return
          }
          customerId = existing.id
        } else {
          customerId = uuid()
          createdCustomer = { id: customerId, name: customerName.trim() }
        }
      }

      // Build required product quantities by variant (including set components)
      const requiredProducts = new Map<string, { productId: string; variantId: string | null; variantLabel: string | null; qty: number }>()
      for (const item of cart) {
        if (item.type === 'product' && item.product_id) {
          const key = `${item.product_id}::${item.variant_id || ''}`
          const current = requiredProducts.get(key)
          requiredProducts.set(key, {
            productId: item.product_id,
            variantId: item.variant_id || null,
            variantLabel: item.variant_label || 'STD',
            qty: (current?.qty || 0) + item.quantity,
          })
        }
        if (item.type === 'set' && item.set_items?.length) {
          for (const setItem of item.set_items) {
            const requiredQty = item.quantity * (setItem.qty_required || 1)
            const matchingVariant = (productVariantMap[setItem.product_id] || []).find(
              (v) => v.label === (item.variant_label || 'STD')
            )
            const key = `${setItem.product_id}::${matchingVariant?.variant_id || ''}`
            const current = requiredProducts.get(key)
            requiredProducts.set(key, {
              productId: setItem.product_id,
              variantId: matchingVariant?.variant_id || null,
              variantLabel: item.variant_label || matchingVariant?.label || 'STD',
              qty: (current?.qty || 0) + requiredQty,
            })
          }
        }
      }

      const productIds = Array.from(new Set(Array.from(requiredProducts.values()).map((entry) => entry.productId)))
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

      // Check oversell policy
      const bizRow = await query<{ allow_oversell: number }>(
        'SELECT allow_oversell FROM businesses WHERE id = ?',
        [business.id]
      )
      const allowOversell = bizRow[0]?.allow_oversell === 1

      if (!allowOversell) {
        // Check variant-level stock for each required product
        for (const [, required] of requiredProducts.entries()) {
          if (required.variantId) {
            const variantRows = await query<{ quantity: number }>(
              'SELECT quantity FROM product_variants WHERE variant_id = ?',
              [required.variantId]
            )
            const available = variantRows[0]?.quantity ?? 0
            if (available < required.qty) {
              const pName = productsById[required.productId]?.name ?? 'Unknown'
              alert(`Insufficient stock for "${pName}" (${required.variantLabel ?? 'STD'}): need ${required.qty}, have ${available}. Enable oversell in settings to allow negative stock.`)
              setCompleting(false)
              return
            }
          } else {
            const product = productsById[required.productId]
            if (product && product.quantity < required.qty) {
              alert(`Insufficient stock for "${product.name}": need ${required.qty}, have ${product.quantity}. Enable oversell in settings to allow negative stock.`)
              setCompleting(false)
              return
            }
          }
        }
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
          sql: `INSERT INTO customers
                (id, business_id, name, phone, business_name, address, is_active, is_blocked, credit_limit, credit_balance, created_at, updated_at)
                VALUES (?, ?, ?, NULL, NULL, NULL, 1, 0, 0, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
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

      if (customerId) {
        const existingCustomer = resolvedCustomer || customers.find((c) => c.id === customerId) || null
        const currentBalance = existingCustomer?.credit_balance ?? 0
        const creditDelta = (paymentMethod || '').toLowerCase() === 'credit' ? saleTotal : 0
        const nextBalance = currentBalance + creditDelta
        queries.push({
          sql: `UPDATE customers
                SET credit_balance = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?`,
          params: [nextBalance, customerId],
        })
        queries.push({
          sql: `INSERT OR IGNORE INTO customer_ledger
                (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
                VALUES (?, ?, ?, 'purchase', ?, ?, ?, 'sale', ?, ?, ?, ?)`,
          params: [
            uuid(),
            business.id,
            customerId,
            saleTotal,
            creditDelta,
            nextBalance,
            saleId,
            creditDelta > 0 ? 'Credit sale' : 'Sale',
            user.id,
            new Date().toISOString(),
          ],
        })
      }

      for (const item of cart) {
        const itemCost = costByCartItem.get(item.id) || 0
        const itemProfit = item.subtotal - itemCost
        queries.push({
          sql: `INSERT INTO sale_items (id, sale_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            uuid(),
            saleId,
            item.type === 'product' ? item.product_id : null,
            item.type === 'set' ? item.set_id : null,
            item.variant_id || null,
            item.quantity,
            item.unit_price,
            item.subtotal,
            itemCost,
            itemProfit,
            item.name,
          ],
        })
      }

      for (const [, required] of requiredProducts.entries()) {
        const product = productsById[required.productId]
        if (!product) continue
        if (required.variantId) {
          queries.push({
            sql: 'UPDATE product_variants SET quantity = quantity - ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
            params: [required.qty, required.variantId],
          })
        }
        queries.push({
          sql: `UPDATE products
                SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?`,
          params: [required.productId, required.productId],
        })
        queries.push({
          sql: `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id)
                VALUES (?, ?, 'sold', ?, ?, COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), ? - ?), ?, ?, ?, ?)`,
          params: [
            uuid(),
            required.productId,
            required.qty,
            product.quantity,
            required.productId,
            product.quantity,
            required.qty,
            user.id,
            user.full_name,
            `Sale #${saleId.slice(0, 8)}`,
            required.variantId,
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

      let syncEmitError: string | null = null
      try {
        // Emit sync events
        const now = new Date().toISOString()
        if (createdCustomer) {
          await emitCustomerCreated({
            customerId: createdCustomer.id,
            businessId: business.id,
            name: createdCustomer.name,
            createdAt: now,
          })
        }
        await emitSaleCreated({
          saleId,
          businessId: business.id,
          customerId,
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
            variantId: item.variant_id || null,
            variantLabel: item.variant_label || null,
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
        for (const [, required] of requiredProducts.entries()) {
          await emitInventoryMovement({
            businessId: business.id,
            movementId: uuid(),
            productId: required.productId,
            variantId: required.variantId,
            variantLabel: required.variantLabel,
            qtyDelta: -required.qty,
            reason: 'stock_out_sale',
            note: `Sale #${saleId.slice(0, 8)}`,
            performedByUserId: user.id,
            createdAt: now,
          })
        }
      } catch (emitErr: any) {
        console.warn('Sale saved locally but sync event emission failed:', emitErr)
        syncEmitError = emitErr?.message || 'Sync event emission failed'
      }

      // Reset cart
      setCart([])
      setCustomerName('')
      setPaymentMethod('Cash')
      await loadData()
      setCompletedSaleId(saleId)
      setShowSuccessModal(true)
      if (syncEmitError) {
        alert(`Sale saved locally. Sync will retry automatically. (${syncEmitError})`)
      }
    } catch (error: any) {
      console.error('Failed to complete sale:', error)
      alert(`Failed to complete sale. ${error?.message || 'Please try again.'}`)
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
    <div className="space-y-6 lg:flex lg:h-[calc(100dvh-3rem)] lg:min-h-0 lg:flex-col lg:gap-6 lg:space-y-0 lg:overflow-hidden">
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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:flex-1 lg:min-h-0 lg:overflow-hidden">
        {/* Products */}
        <div className="lg:col-span-2 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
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
        <div className="lg:min-h-0 lg:overflow-y-auto lg:pr-1">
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
                { value: 'Credit', label: 'Credit' },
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
                      <div className="mt-1">
                        <select
                          value={item.variant_label || 'STD'}
                          onChange={(e) => updateVariantForCartItem(item.id, e.target.value)}
                          className="w-32 rounded-lg border border-gray-200 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                        >
                          {item.type === 'product' && item.product_id
                            ? (productVariantMap[item.product_id] || []).map((variant) => (
                                <option key={variant.variant_id} value={variant.label}>
                                  {variant.label} ({variant.quantity})
                                </option>
                              ))
                            : (setVariantLabelsMap[item.set_id || ''] || ['STD']).map((label) => (
                                <option key={label} value={label}>
                                  {label}
                                </option>
                              ))}
                        </select>
                      </div>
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
                      <input
                        type="number"
                        min="1"
                        inputMode="numeric"
                        defaultValue={item.quantity}
                        key={`qty-${item.id}-${item.quantity}`}
                        onBlur={(e) => {
                          const val = parseInt(e.target.value, 10)
                          updateQuantity(item.id, isNaN(val) || val < 1 ? 1 : Math.round(val))
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                        }}
                        className="w-12 text-center bg-transparent border border-gray-300 rounded px-1 py-0.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                      <button
                        onClick={() => updateQuantity(item.id, item.quantity + 1)}
                        className="w-8 h-8 flex items-center justify-center bg-gray-200 rounded"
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
        isOpen={showProductVariantPicker}
        onClose={closeProductVariantPicker}
        title={variantPickerProduct ? `Select Variant - ${variantPickerProduct.name}` : 'Select Variant'}
        size="sm"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            {variantPickerOptions.map((variant) => {
              const isActive = variant.variant_id === variantPickerVariantId
              return (
                <button
                  key={variant.variant_id}
                  type="button"
                  onClick={() => setVariantPickerVariantId(variant.variant_id)}
                  className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? 'border-primary-600 bg-primary-50 text-primary-700'
                      : 'border-gray-200 bg-white text-gray-700 hover:border-primary-500'
                  }`}
                >
                  {variant.label} ({variant.quantity})
                </button>
              )
            })}
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" onClick={closeProductVariantPicker}>
              Cancel
            </Button>
            <Button onClick={confirmProductVariantSelection} disabled={!variantPickerOptions.length}>
              Add
            </Button>
          </div>
        </div>
      </Modal>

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
