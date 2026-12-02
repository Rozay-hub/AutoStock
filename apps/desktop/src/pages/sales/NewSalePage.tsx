import { useState, useEffect, useMemo, useRef } from 'react'
import { isRunningLow, useLowStockThreshold } from '@/lib/stock'
import { Button, Input, Modal, PageLoading, Segmented } from '@/components/ui'
import { setPriceFor } from '@/lib/setPrices'
import { formatNaira } from '@/lib/currency'
import { query, transaction, run } from '@/lib/db'
import { getCustomerBalance, getStockOnHand } from '@/lib/read-model'
import { useAuthStore } from '@/store/authStore'
import type { Product, CartItem, Customer, ProductSet, SetItem } from '@/types'
import { v4 as uuid } from 'uuid'
import { useNavigate } from 'react-router-dom'
import { emitSaleCreated, emitInventoryMovement, emitCustomerCreated } from '@/lib/sync-events'

type SetWithStock = ProductSet & { available_stock: number }
type CatalogTab = 'bearings' | 'rings' | 'liners' | 'other' | 'sets'
type PartGroup = Exclude<CatalogTab, 'sets'>

/** Bearings and thrust washers sell together off one shelf; rings and liners are their own. */
function partGroup(type: string | null | undefined): PartGroup {
  if (type === 'main' || type === 'conrod' || type === 'thrust_washer') return 'bearings'
  if (type === 'piston_ring') return 'rings'
  if (type === 'cylinder_liner') return 'liners'
  return 'other'
}

const GROUP_LABEL: Record<PartGroup, { tab: string; column: string; none: string }> = {
  bearings: { tab: 'Bearings', column: 'Bearing', none: 'bearings' },
  rings: { tab: 'Rings', column: 'Ring set', none: 'rings' },
  liners: { tab: 'Liners', column: 'Liner', none: 'liners' },
  other: { tab: 'Other', column: 'Part', none: 'other parts' },
}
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
  const lowStockThreshold = useLowStockThreshold()
  const { business, user, isOffline } = useAuthStore()
  const navigate = useNavigate()
  const [products, setProducts] = useState<Product[]>([])
  const [sets, setSets] = useState<SetWithStock[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [cart, setCart] = useState<CartItem[]>([])
  // Esc clears the ticket; what it cleared is kept for a few seconds so it can be put back.
  const [clearedTicket, setClearedTicket] = useState<CartItem[] | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('Cash')
  const [loading, setLoading] = useState(true)
  const [completing, setCompleting] = useState(false)
  const [showSuccessModal, setShowSuccessModal] = useState(false)
  const [completedSaleId, setCompletedSaleId] = useState<string | null>(null)
  const [productVariantMap, setProductVariantMap] = useState<Record<string, VariantRow[]>>({})
  const [setVariantLabelsMap, setSetVariantLabelsMap] = useState<Record<string, string[]>>({})
  const [setSoldCount, setSetSoldCount] = useState<Record<string, number>>({})
  const [showShortSets, setShowShortSets] = useState(false)
  const [showProductVariantPicker, setShowProductVariantPicker] = useState(false)
  const [variantPickerProduct, setVariantPickerProduct] = useState<Product | null>(null)
  const [variantPickerOptions, setVariantPickerOptions] = useState<VariantRow[]>([])
  const [variantPickerVariantId, setVariantPickerVariantId] = useState<string | null>(null)
  const [lastSelectedVariantByProductId, setLastSelectedVariantByProductId] = useState<Record<string, string>>({})
  const [searchQuery, setSearchQuery] = useState('')
  const [showCreditPinModal, setShowCreditPinModal] = useState(false)
  const [creditOverridePin, setCreditOverridePin] = useState('')
  const [creditOverrideGrantedFor, setCreditOverrideGrantedFor] = useState<string | null>(null)
  const productSearchRef = useRef<HTMLInputElement>(null)
  const [catalogTab, setCatalogTab] = useState<CatalogTab>('bearings')
  const [engineFilter, setEngineFilter] = useState('')
  const [lastSaleTotal, setLastSaleTotal] = useState(0)

  useEffect(() => {
    loadData()
  }, [business])

  useEffect(() => {
    if (!business) return
    const storageKey = `autostock:new-sale-ui:${business.id}`
    try {
      const raw = localStorage.getItem(storageKey)
      if (!raw) return
      const parsed = JSON.parse(raw) as {
        cart?: CartItem[]
        customerName?: string
        paymentMethod?: string
        searchQuery?: string
      }
      if (Array.isArray(parsed.cart)) {
        setCart(parsed.cart.filter((item) => typeof item?.id === 'string' && (item?.type === 'product' || item?.type === 'set')))
      }
      if (typeof parsed.customerName === 'string') setCustomerName(parsed.customerName)
      if (typeof parsed.paymentMethod === 'string') setPaymentMethod(parsed.paymentMethod)
      if (typeof parsed.searchQuery === 'string') setSearchQuery(parsed.searchQuery)
    } catch {}
  }, [business?.id])

  useEffect(() => {
    if (!business) return
    const storageKey = `autostock:new-sale-ui:${business.id}`
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          cart,
          customerName,
          paymentMethod,
          searchQuery,
        })
      )
    } catch {}
  }, [business?.id, cart, customerName, paymentMethod, searchQuery])

  const loadData = async () => {
    if (!business) return
    try {
      const [productsData, customersData, setsData] = await Promise.all([
        query<Product>(
          `SELECT p.*, e.name AS engine_name
           FROM products p
           LEFT JOIN engine_types e ON e.id = p.engine_type_id
           WHERE p.business_id = ? AND p.is_active = 1
           ORDER BY COALESCE(e.name, ''), p.name`,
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
      await hydrateVariants(productsData, setsData)
      // Sets sold in the last 60 days, so the ones the counter sells most sit at the top.
      const soldRows = await query<{ set_id: string; sold: number }>(
        `SELECT si.set_id, SUM(si.quantity) AS sold
         FROM sale_items si
         JOIN sales s ON s.id = si.sale_id
         WHERE si.set_id IS NOT NULL
           AND s.business_id = ?
           AND COALESCE(s.status, 'COMPLETED') <> 'VOID'
           AND julianday(s.created_at) >= julianday('now', '-60 days')
         GROUP BY si.set_id`,
        [business.id]
      )
      setSetSoldCount(Object.fromEntries(soldRows.map((row) => [row.set_id, Number(row.sold || 0)])))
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

  const addVariantFromChip = (product: Product, variant: VariantRow) => {
    if ((variant.quantity || 0) <= 0) return
    addProductVariantToCart(product, variant)
    setLastSelectedVariantByProductId((prev) => ({
      ...prev,
      [product.id]: variant.variant_id,
    }))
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
    if ((selectedVariant.quantity || 0) <= 0) {
      alert('Selected variant is out of stock.')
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

  /** How many of this set one size can make: the scarcest part of that size decides. */
  const setSizeStock = (set: SetWithStock, label: string): number => {
    const items = set.items || []
    if (!items.length) return 0
    return Math.min(
      ...items.map((item) => {
        const variant = (productVariantMap[item.product_id] || []).find((v) => v.label === label)
        return Math.floor(Number(variant?.quantity || 0) / (item.qty_required || 1))
      })
    )
  }

  const setSizes = (set: SetWithStock) =>
    (setVariantLabelsMap[set.id] || ['STD']).map((label) => ({
      label,
      canMake: setSizeStock(set, label),
      price: setPriceFor(set.price, (set as any).size_prices, label),
    }))

  const renderSetChips = (set: SetWithStock, sizes: { label: string; canMake: number; price: number }[]) => (
    <div className="flex flex-wrap gap-1.5">
      {sizes.map(({ label, canMake, price }) => {
        const out = canMake <= 0
        const low = isRunningLow(canMake, lowStockThreshold)
        const inTicket = cart.some((item) => item.set_id === set.id && item.variant_label === label)
        return (
          <button
            type="button"
            key={label}
            disabled={out}
            onClick={() => addSetToCart(set, label)}
            title={out ? `${label}: a part is short` : `Add ${label} set at ${formatNaira(price)} (can make ${canMake})`}
            className={`flex h-11 min-w-[58px] flex-col whitespace-nowrap px-1.5 items-center justify-center rounded-md border text-center transition-[background-color,border-color,transform] duration-100 ease-out active:scale-[0.96] ${
              out
                ? 'cursor-not-allowed border-dashed border-border-strong text-paper-400'
                : inTicket
                  ? 'border-ink-600 bg-ink-600 text-paper-50'
                  : 'border-border-strong bg-surface-panel text-ink-600 hover:border-ink-600'
            }`}
          >
            <span className="num text-[12.5px] font-semibold leading-tight">{label}</span>
            <span className={`num text-[10.5px] leading-tight ${out ? '' : inTicket ? 'text-paper-300' : low ? 'font-semibold text-amber-600' : 'text-paper-500'}`}>
              {out ? 'short' : `${canMake} left`}
            </span>
          </button>
        )
      })}
    </div>
  )

  const addSetToCart = (set: SetWithStock, label?: string) => {
    const variantLabel = label || setVariantLabelsMap[set.id]?.[0] || 'STD'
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
        unit_price: setPriceFor(set.price, (set as any).size_prices, variantLabel),
        subtotal: setPriceFor(set.price, (set as any).size_prices, variantLabel),
        available_stock: setSizeStock(set, variantLabel),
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
          const set = sets.find((s) => s.id === item.set_id)
          const price = set ? setPriceFor(set.price, (set as any).size_prices, label) : item.unit_price
          return {
            ...item,
            variant_label: label,
            name: `${baseName} (${label})`,
            unit_price: price,
            subtotal: price * item.quantity,
            available_stock: set ? setSizeStock(set, label) : item.available_stock,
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
  // Every word typed must appear somewhere in the part or engine name: "1kz main" finds "Toyota 1KZ-TE main bearing".
  const normalise = (text: string) => text.toLowerCase().replace(/[-_/]/g, '')
  // Each typed word must start a word in the part or engine name, so "ring" finds piston rings
  // but not bea-ring-s. Engine-code fragments with a digit ("kz1") may sit anywhere in a word.
  const matchesTokens = (text: string, tokens: string[]) => {
    const words = text.toLowerCase().split(/[\s/,()]+/).map((word) => word.replace(/[-_.]/g, '')).filter(Boolean)
    return tokens.every((token) => words.some((word) => word.startsWith(token) || (/\d/.test(token) && word.includes(token))))
  }
  const searchTokens = useMemo(() => normalise(searchQuery).split(/\s+/).filter(Boolean), [searchQuery])
  const engineOptions = useMemo(
    () => Array.from(new Set(products.map((p) => p.engine_name).filter(Boolean) as string[])).sort(),
    [products]
  )
  const filteredProducts = useMemo(() => {
    return products.filter((product) => {
      if (engineFilter && product.engine_name !== engineFilter) return false
      if (searchTokens.length === 0) return true
      return matchesTokens(`${product.name} ${product.engine_name || ''}`, searchTokens)
    })
  }, [products, searchTokens, engineFilter])
  const filteredSets = useMemo(() => {
    return sets.filter((setRow: any) => {
      if (engineFilter && setRow.engine_name !== engineFilter) return false
      if (searchTokens.length === 0) return true
      return matchesTokens(`${setRow.name} ${setRow.engine_name || ''}`, searchTokens)
    })
  }, [sets, searchTokens, engineFilter])
  const groupCounts = useMemo(() => {
    const counts: Record<PartGroup, number> = { bearings: 0, rings: 0, liners: 0, other: 0 }
    for (const product of filteredProducts) counts[partGroup((product as any).type)] += 1
    return counts
  }, [filteredProducts])
  const hasOtherParts = useMemo(() => products.some((product) => partGroup((product as any).type) === 'other'), [products])
  const tabProducts = useMemo(
    () => (catalogTab === 'sets' ? [] : filteredProducts.filter((product) => partGroup((product as any).type) === catalogTab)),
    [filteredProducts, catalogTab]
  )
  // Typing "4jb1 ring" while on Bearings jumps to Rings: when the open tab has nothing for the
  // search but another one does, open the first one that does.
  useEffect(() => {
    if (searchTokens.length === 0 && !engineFilter) return
    const current = catalogTab === 'sets' ? filteredSets.length : groupCounts[catalogTab]
    if (current > 0) return
    const order: CatalogTab[] = ['bearings', 'rings', 'liners', 'other', 'sets']
    const next = order.find((tab) => (tab === 'sets' ? filteredSets.length : groupCounts[tab]) > 0)
    if (next && next !== catalogTab) setCatalogTab(next)
  }, [searchTokens, engineFilter, groupCounts, filteredSets.length])
  // The engine the counter is looking at: the one picked in the engine filter, or the only
  // engine left once the search narrows to it ("1kz" -> 1KZ-TE). Drives the engine sheet.
  const focusEngine = useMemo(() => {
    if (engineFilter) return engineFilter
    if (searchTokens.length === 0 || filteredProducts.length === 0) return ''
    const names = new Set(filteredProducts.map((p) => p.engine_name || ''))
    return names.size === 1 ? Array.from(names)[0] : ''
  }, [engineFilter, searchTokens, filteredProducts])
  const engineSheet = useMemo(() => {
    if (!focusEngine) return null
    const parts = products.filter((p) => p.engine_name === focusEngine)
    let onShelf = 0
    let soldOut = 0
    for (const part of parts) {
      for (const v of productVariantMap[part.id] || []) {
        if (Number(v.quantity || 0) > 0) onShelf += 1
        else soldOut += 1
      }
    }
    const engineSets = (sets as SetWithStock[]).filter((setRow: any) => setRow.engine_name === focusEngine)
    return { parts: parts.length, onShelf, soldOut, sets: engineSets }
  }, [focusEngine, products, productVariantMap, sets])
  const selectedCustomer = customerName.trim()
    ? customers.find((c) => c.name.toLowerCase() === customerName.trim().toLowerCase()) || null
    : null
  const isCreditPayment = (paymentMethod || '').toLowerCase() === 'credit'
  const customerDebt = Number(selectedCustomer?.credit_balance ?? 0)
  const customerLimit = Number(selectedCustomer?.credit_limit ?? 0)
  const projectedDebt = customerDebt + total
  const exceedsCreditThreshold = isCreditPayment && !!selectedCustomer && customerLimit > 0 && projectedDebt > customerLimit
  const creditGuardKey = `${selectedCustomer?.id || 'none'}:${total.toFixed(2)}:${(paymentMethod || '').toLowerCase()}`
  const creditOverrideGranted = creditOverrideGrantedFor === creditGuardKey
  const requiresCreditOverride = exceedsCreditThreshold && !creditOverrideGranted

  useEffect(() => {
    setCreditOverrideGrantedFor(null)
  }, [customerName, paymentMethod, total])

  const resolveAdminPin = async (): Promise<string> => {
    if (!business) return '0000'
    const rows = await query<{ phone: string | null }>(
      `SELECT phone
       FROM users
       WHERE business_id = ? AND role = 'owner'
       ORDER BY created_at ASC
       LIMIT 1`,
      [business.id]
    )
    const digits = String(rows[0]?.phone || '').replace(/\D/g, '')
    return digits.length >= 4 ? digits.slice(-4) : '0000'
  }

  const confirmCreditOverride = async () => {
    const expectedPin = await resolveAdminPin()
    if (creditOverridePin !== expectedPin) {
      alert('Invalid admin PIN.')
      return
    }
    setCreditOverrideGrantedFor(creditGuardKey)
    setCreditOverridePin('')
    setShowCreditPinModal(false)
  }

  // A credit sale with no customer is money nobody owes: never allow it.
  const creditNeedsCustomer = isCreditPayment && !customerName.trim()

  const completeSale = async () => {
    if (cart.length === 0) return
    if (!business || !user) return
    if (creditNeedsCustomer) {
      alert("Add the customer's name before selling on credit, so the debt is recorded against them.")
      return
    }

    setCompleting(true)
    try {
      const saleId = uuid()
      const saleSubtotal = total
      const saleTotal = total

      // Resolve customer directly from DB (not just stale page state)
      let customerId = null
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
            const existingGuardKey = `${existing.id}:${saleTotal.toFixed(2)}:credit`
            if (creditOverrideGrantedFor !== existingGuardKey) {
              alert(`Credit limit exceeded for ${existing.name}. Admin PIN override is required.`)
              setShowCreditPinModal(true)
              setCompleting(false)
              return
            }
            setCreditOverrideGrantedFor(existingGuardKey)
          }
          customerId = existing.id
        } else {
          customerId = uuid()
          createdCustomer = { id: customerId, name: customerName.trim() }
        }
      }

      if (requiresCreditOverride) {
        alert('Admin PIN override is required before completing this credit sale.')
        setShowCreditPinModal(true)
        setCompleting(false)
        return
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
            const available = await getStockOnHand(required.variantId)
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
           ORDER BY created_at ASC, id ASC`,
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
        const currentBalance = await getCustomerBalance(customerId)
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
      setLastSaleTotal(total)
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

  useEffect(() => {
    if (!clearedTicket) return
    const id = setTimeout(() => setClearedTicket(null), 8000)
    return () => clearTimeout(id)
  }, [clearedTicket])
  useEffect(() => {
    if (cart.length > 0) setClearedTicket(null)
  }, [cart.length])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase() || ''
      const isTypingContext = !!target && (tag === 'input' || tag === 'textarea' || target.isContentEditable)

      if (event.key === 'F1') {
        event.preventDefault()
        productSearchRef.current?.focus()
        productSearchRef.current?.select()
        return
      }

      if (event.key === 'F12') {
        event.preventDefault()
        if (cart.length > 0 && !requiresCreditOverride && !creditNeedsCustomer && !completing) {
          // Works from inside a text box too (e.g. right after typing the customer's name).
          if (isTypingContext) target?.blur()
          void completeSale()
        }
        return
      }

      // Ctrl/Cmd+Z right after Esc puts the cleared ticket back.
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && clearedTicket && !isTypingContext) {
        event.preventDefault()
        setCart(clearedTicket)
        setClearedTicket(null)
        return
      }

      if (event.key === 'Escape') {
        if (showProductVariantPicker) {
          event.preventDefault()
          closeProductVariantPicker()
          return
        }
        if (showCreditPinModal) {
          event.preventDefault()
          setShowCreditPinModal(false)
          setCreditOverridePin('')
          return
        }
        // Any other pop-up handles its own Esc; it must not take the ticket with it.
        if (document.querySelector('[role="dialog"]')) return
        if (cart.length > 0) {
          event.preventDefault()
          setClearedTicket(cart)
          setCart([])
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [cart, clearedTicket, completing, requiresCreditOverride, creditNeedsCustomer, showProductVariantPicker, showCreditPinModal])

  if (loading) {
    return (
      <div className="px-8 py-7">
        <PageLoading rows={10} />
      </div>
    )
  }

  const isEmployee = user?.role === 'employee'
  const itemCount = cart.reduce((sum, item) => sum + item.quantity, 0)

  return (
    <div className="flex h-full min-h-0">
      {/* Catalogue */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-border px-8 pb-4 pt-6">
          <div className="flex items-end justify-between gap-6">
            <div>
              <h1 className="display text-[28px] font-semibold leading-none text-ink-600">New sale</h1>
              <p className="mt-2 text-[13px] text-paper-500">
                {isEmployee ? `Selling as ${user?.full_name}` : 'Click a size to add it to the ticket.'}
              </p>
            </div>
            <p className="hidden items-center gap-3 text-[12px] text-paper-500 xl:flex">
              <span><span className="kbd">F1</span> search</span>
              <span><span className="kbd">F12</span> complete</span>
              <span><span className="kbd">Esc</span> clear ticket</span>
            </p>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <div className="relative min-w-[280px] flex-1">
              <svg className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-paper-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <circle cx="11" cy="11" r="6.5" strokeWidth={1.8} />
                <path strokeLinecap="square" strokeWidth={1.8} d="M16 16l4.5 4.5" />
              </svg>
              <input
                ref={productSearchRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search engine or part, e.g. 1KZ main"
                className="h-11 w-full rounded-md border border-border-strong bg-surface-panel pl-10 pr-16 text-[15px] text-ink-600"
                autoFocus
              />
              {searchQuery ? (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-[12px] text-paper-500 hover:bg-paper-100 hover:text-ink-600"
                >
                  Clear
                </button>
              ) : (
                <span className="kbd absolute right-3 top-1/2 -translate-y-1/2">F1</span>
              )}
            </div>
            <select
              value={engineFilter}
              onChange={(e) => setEngineFilter(e.target.value)}
              className="h-11 rounded-md border border-border-strong bg-surface-panel px-3 text-[14px] text-ink-600"
              aria-label="Filter by engine"
            >
              <option value="">All engines</option>
              {engineOptions.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
            <Segmented
              size="lg"
              value={catalogTab}
              onChange={setCatalogTab}
              options={[
                ...(['bearings', 'rings', 'liners', ...(hasOtherParts ? ['other'] : [])] as PartGroup[]).map((group) => ({
                  value: group as CatalogTab,
                  label: <>{GROUP_LABEL[group].tab} <span className="num ml-1 opacity-60">{groupCounts[group]}</span></>,
                })),
                { value: 'sets' as CatalogTab, label: <>Sets <span className="num ml-1 opacity-60">{filteredSets.length}</span></> },
              ]}
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-8 pb-8">
          {catalogTab !== 'sets' && engineSheet && (
            <section aria-label={`${focusEngine} at a glance`} className="mb-2 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 border-b-2 border-ink-600 pb-4 pt-1">
              <div>
                <p className="font-mono text-[26px] font-semibold leading-none tracking-tight text-ink-600">{focusEngine}</p>
                <p className="mt-2 text-[13px] text-paper-600">
                  <span className="num font-semibold text-ink-600">{engineSheet.parts}</span> {engineSheet.parts === 1 ? 'part' : 'parts'}
                  <span className="mx-2 text-paper-300">/</span>
                  <span className="num font-semibold text-ink-600">{engineSheet.onShelf}</span> {engineSheet.onShelf === 1 ? 'size' : 'sizes'} on the shelf
                  {engineSheet.soldOut > 0 && (
                    <>
                      <span className="mx-2 text-paper-300">/</span>
                      <span className="num font-semibold text-amber-700">{engineSheet.soldOut}</span> sold out
                    </>
                  )}
                </p>
              </div>
              {engineSheet.sets.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {engineSheet.sets.map((setRow: any) => (
                    <div key={setRow.id} className="rounded-md border border-border-strong bg-surface-panel px-3 py-2">
                      <p className="mb-1.5 text-[13px] font-medium text-ink-600">{setRow.name}</p>
                      {renderSetChips(setRow, setSizes(setRow))}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
          {catalogTab !== 'sets' ? (
            tabProducts.length === 0 ? (
              <p className="py-16 text-center text-sm text-paper-500">
                {searchTokens.length > 0 || engineFilter
                  ? <>No {GROUP_LABEL[catalogTab].none} match “{searchQuery}”{engineFilter ? ` on ${engineFilter}` : ''}. Try fewer words.</>
                  : <>No {GROUP_LABEL[catalogTab].none} yet. Owners add them from Engines → Add parts.</>}
              </p>
            ) : (
              <table className="ledger">
                <thead>
                  <tr>
                    <th className="!pl-0">{GROUP_LABEL[catalogTab].column}</th>
                    <th>Sizes in stock</th>
                    <th className="!pr-0 !text-right">Price</th>
                  </tr>
                </thead>
                <tbody>
                  {tabProducts.map((product) => {
                    const sizes = productVariantMap[product.id] || []
                    const isOutOfStock = product.quantity <= 0
                    return (
                      <tr key={product.id} className={isOutOfStock ? 'opacity-50' : ''}>
                        <td className="!pl-0 align-top">
                          <p className="font-medium text-ink-600">{product.name}</p>
                          {product.engine_name && !focusEngine && <p className="mt-0.5 text-[12px] text-paper-500">{product.engine_name}</p>}
                        </td>
                        <td className="py-2">
                          {sizes.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {sizes.map((variant) => {
                                const qty = Number(variant.quantity || 0)
                                const empty = qty <= 0
                                const low = isRunningLow(qty, lowStockThreshold)
                                const inTicket = cart.some((item) => item.variant_id === variant.variant_id)
                                return (
                                  <button
                                    type="button"
                                    key={variant.variant_id}
                                    disabled={empty}
                                    onClick={() => addVariantFromChip(product, variant)}
                                    title={empty ? `${variant.label} sold out` : `Add ${variant.label} (${qty} in stock)`}
                                    className={`flex h-11 min-w-[58px] flex-col whitespace-nowrap px-1.5 items-center justify-center rounded-md border text-center transition-[background-color,border-color,transform] duration-100 ease-out active:scale-[0.96] ${
                                      empty
                                        ? 'cursor-not-allowed border-dashed border-border-strong text-paper-400'
                                        : inTicket
                                          ? 'border-ink-600 bg-ink-600 text-paper-50'
                                          : 'border-border-strong bg-surface-panel text-ink-600 hover:border-ink-600'
                                    }`}
                                  >
                                    <span className="num text-[12.5px] font-semibold leading-tight">{variant.label}</span>
                                    <span className={`num text-[10.5px] leading-tight ${empty ? '' : inTicket ? 'text-paper-300' : low ? 'font-semibold text-amber-600' : 'text-paper-500'}`}>
                                      {empty ? 'out' : `${qty} left`}
                                    </span>
                                  </button>
                                )
                              })}
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isOutOfStock}
                              onClick={() => void addToCart(product)}
                              className="h-9 rounded-md border border-border-strong bg-surface-panel px-3 text-[13px] font-medium text-ink-600 hover:border-ink-600 disabled:cursor-not-allowed"
                            >
                              Add <span className="num ml-1 text-paper-500">{product.quantity} left</span>
                            </button>
                          )}
                        </td>
                        <td className="fig !pr-0 align-top font-medium text-ink-600">{formatNaira(product.price)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )
          ) : filteredSets.length === 0 ? (
            <p className="py-16 text-center text-sm text-paper-500">
              {sets.length === 0 ? 'No sets yet. Owners can build them under Stock → Sets.' : 'No set matches that search.'}
            </p>
          ) : (
            <table className="ledger">
              <thead>
                <tr>
                  <th className="!pl-0">Set <span className="ml-1 font-normal normal-case tracking-normal text-paper-400">most sold first</span></th>
                  <th>Sizes you can make</th>
                  <th className="!pr-0 !text-right">Price</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const rows = filteredSets.map((set: any) => {
                    const sizes = setSizes(set)
                    return { set, sizes, short: sizes.every((size) => size.canMake <= 0), sold: setSoldCount[set.id] || 0 }
                  })
                  const bySales = (a: typeof rows[number], b: typeof rows[number]) =>
                    b.sold - a.sold || String(a.set.name).localeCompare(String(b.set.name))
                  const ready = rows.filter((row) => !row.short).sort(bySales)
                  const short = rows.filter((row) => row.short).sort(bySales)
                  // With a search or engine picked the list is already small, so nothing is folded away.
                  const narrowed = searchTokens.length > 0 || Boolean(engineFilter)
                  const showShort = narrowed || showShortSets
                  const renderRow = ({ set, sizes, short: empty }: typeof rows[number]) => {
                    const prices = sizes.map((size) => size.price)
                    const low = Math.min(...prices)
                    const high = Math.max(...prices)
                    return (
                      <tr key={set.id} className={empty ? 'opacity-50' : ''}>
                        <td className="!pl-0 align-top">
                          <p className="font-medium text-ink-600">{set.name}</p>
                          {set.engine_name && <p className="mt-0.5 text-[12px] text-paper-500">{set.engine_name}</p>}
                          {empty && <p className="mt-0.5 text-[12px] text-amber-700">A part in this set is short</p>}
                        </td>
                        <td className="py-2">{renderSetChips(set, sizes)}</td>
                        <td className="fig !pr-0 align-top font-medium text-ink-600">
                          {low === high ? (
                            formatNaira(low)
                          ) : (
                            <>
                              {formatNaira(low)}
                              <span className="block text-[12px] font-normal text-paper-500">to {formatNaira(high)}</span>
                            </>
                          )}
                        </td>
                      </tr>
                    )
                  }
                  return (
                    <>
                      {ready.map(renderRow)}
                      {short.length > 0 && !narrowed && (
                        <tr>
                          <td colSpan={3} className="!px-0 !py-0">
                            <button
                              type="button"
                              onClick={() => setShowShortSets((open) => !open)}
                              className="flex w-full items-center justify-between py-3 text-left text-[13px] text-paper-600 hover:text-ink-600"
                            >
                              <span>
                                <span className="num font-semibold text-amber-700">{short.length}</span>{' '}
                                {short.length === 1 ? 'set is' : 'sets are'} short of a part
                              </span>
                              <span className="font-medium">{showShortSets ? 'Hide' : 'Show'}</span>
                            </button>
                          </td>
                        </tr>
                      )}
                      {showShort && short.map(renderRow)}
                    </>
                  )
                })()}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Ticket */}
      <aside className="flex w-[400px] shrink-0 flex-col border-l border-border-strong bg-surface-panel">
        <div className="shrink-0 border-b border-border px-5 pb-4 pt-6">
          <div className="flex items-baseline justify-between">
            <h2 className="display text-[19px] font-semibold text-ink-600">Ticket</h2>
            <span className="text-[12.5px] text-paper-500">
              {itemCount > 0 ? `${itemCount} ${itemCount === 1 ? 'piece' : 'pieces'}` : 'Empty'}
            </span>
          </div>
          <div className="mt-3">
            <Input
              label="Customer"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Walk-in, or type a name"
              list="customers"
            />
            <datalist id="customers">
              {customers.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>
            {selectedCustomer && customerDebt > 0 && (
              <p className="mt-1.5 text-[12px] text-paper-600">
                Owes <span className="num font-semibold text-ink-600">{formatNaira(customerDebt)}</span>
                {customerLimit > 0 && <> of a <span className="num">{formatNaira(customerLimit)}</span> limit</>}
              </p>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {cart.length === 0 ? (
            <div className="px-5 py-12 text-center">
              {clearedTicket && (
                <div role="status" className="mx-auto mb-6 flex max-w-xs items-center justify-between gap-3 rounded-md border border-border-strong bg-surface-panel px-3 py-2 text-left">
                  <span className="text-[13px] text-paper-700">
                    Ticket cleared ({clearedTicket.length} {clearedTicket.length === 1 ? 'line' : 'lines'})
                  </span>
                  <Button size="xs" variant="secondary" onClick={() => { setCart(clearedTicket); setClearedTicket(null) }}>
                    Undo
                  </Button>
                </div>
              )}
              <p className="text-sm text-paper-500">Nothing on the ticket yet.</p>
              <p className="mt-1 text-[12px] text-paper-400">Search for a part, then click the size the customer wants.</p>
            </div>
          ) : (
            <ul>
              {cart.map((item) => {
                const available = Number(item.available_stock ?? 0)
                const isOversell = available >= 0 && item.quantity > available
                return (
                  <li key={item.id} className={`border-b border-border px-5 py-3 ${isOversell ? 'bg-amber-50' : ''}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-medium leading-snug text-ink-600">{item.name.split(' (')[0]}</p>
                        <div className="mt-1 flex items-center gap-2">
                          <select
                            value={item.variant_label || 'STD'}
                            onChange={(e) => updateVariantForCartItem(item.id, e.target.value)}
                            className="num h-6 rounded-sm border border-border-strong bg-surface-panel pl-1.5 pr-1 text-[11.5px] text-ink-600"
                            aria-label="Size"
                          >
                            {item.type === 'product' && item.product_id
                              ? (productVariantMap[item.product_id] || []).map((variant) => (
                                  <option key={variant.variant_id} value={variant.label} disabled={variant.quantity <= 0}>
                                    {variant.label} ({variant.quantity})
                                  </option>
                                ))
                              : (setVariantLabelsMap[item.set_id || ''] || ['STD']).map((label) => (
                                  <option key={label} value={label}>
                                    {label}
                                  </option>
                                ))}
                          </select>
                          {item.type === 'set' && <span className="tag">Set</span>}
                          {isOversell && <span className="tag tag-signal">Only {Math.max(0, available)} in stock</span>}
                        </div>
                      </div>
                      <button
                        onClick={() => removeFromCart(item.id)}
                        className="-mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-paper-400 hover:bg-paper-100 hover:text-red-600"
                        aria-label={`Remove ${item.name}`}
                        title="Remove"
                      >
                        <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="square" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                      </button>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <div className="flex h-8 items-center rounded-md border border-border-strong">
                        <button
                          onClick={() => updateQuantity(item.id, item.quantity - 1)}
                          className="flex h-full w-8 items-center justify-center text-paper-600 hover:bg-paper-100 hover:text-ink-600"
                          aria-label="One less"
                        >
                          −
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
                          className="num h-full w-10 border-x border-border-strong bg-surface-panel text-center text-[13px] !shadow-none"
                          aria-label="Quantity"
                        />
                        <button
                          onClick={() => updateQuantity(item.id, item.quantity + 1)}
                          className="flex h-full w-8 items-center justify-center text-paper-600 hover:bg-paper-100 hover:text-ink-600"
                          aria-label="One more"
                        >
                          +
                        </button>
                      </div>
                      <span className="text-[12px] text-paper-400">×</span>
                      <div className="relative">
                        <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[12px] text-paper-400">₦</span>
                        <input
                          type="number"
                          min="0"
                          step="50"
                          value={item.unit_price}
                          onChange={(e) => updateUnitPrice(item.id, parseFloat(e.target.value) || 0)}
                          className="num h-8 w-[104px] rounded-md border border-border-strong bg-surface-panel pl-6 pr-2 text-[13px]"
                          aria-label="Unit price"
                        />
                      </div>
                      <span className="num ml-auto text-[14px] font-semibold text-ink-600">{formatNaira(item.subtotal)}</span>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <div className="shrink-0 border-t border-border-strong bg-paper-50 px-5 pb-5 pt-4">
          <p className="mb-1.5 text-[13px] font-medium text-paper-700">Paid by</p>
          <Segmented
            className="w-full"
            value={paymentMethod}
            onChange={setPaymentMethod}
            options={[
              { value: 'Cash', label: 'Cash' },
              { value: 'Transfer', label: 'Transfer' },
              { value: 'POS', label: 'POS' },
              { value: 'Credit', label: 'Credit' },
              { value: 'Other', label: 'Other' },
            ]}
          />

          {creditNeedsCustomer && cart.length > 0 && (
            <p className="mt-2 text-[12px] text-red-600">Add the customer's name above. A credit sale can't go through without one.</p>
          )}

          {exceedsCreditThreshold && (
            <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-[12.5px] text-red-700">
              <p className="font-semibold">This goes over {selectedCustomer?.name}'s credit limit.</p>
              <p className="num mt-1">
                Owes {formatNaira(customerDebt)} · after this {formatNaira(projectedDebt)} · limit {formatNaira(customerLimit)}
              </p>
              {!creditOverrideGranted && (
                <Button type="button" size="sm" variant="danger" className="mt-2" onClick={() => setShowCreditPinModal(true)}>
                  Owner PIN to allow
                </Button>
              )}
            </div>
          )}

          <div className="mt-4 flex items-baseline justify-between">
            <span className="text-[13px] font-medium text-paper-700">Total</span>
            <span className={`display num text-[34px] font-semibold leading-none ${requiresCreditOverride ? 'text-red-500' : 'text-ink-600'}`}>
              {formatNaira(total)}
            </span>
          </div>
          <Button
            fullWidth
            size="lg"
            className="mt-4"
            shortcut="F12"
            onClick={completeSale}
            loading={completing}
            disabled={cart.length === 0 || requiresCreditOverride || creditNeedsCustomer}
          >
            {creditNeedsCustomer ? "Add the customer's name" : requiresCreditOverride ? 'Owner PIN needed' : isOffline ? 'Save sale on this computer' : 'Complete sale'}
          </Button>
        </div>
      </aside>

      <Modal
        isOpen={showProductVariantPicker}
        onClose={closeProductVariantPicker}
        title={variantPickerProduct ? `Which size? ${variantPickerProduct.name}` : 'Which size?'}
        size="sm"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            {variantPickerOptions.map((variant) => {
              const isActive = variant.variant_id === variantPickerVariantId
              const isOutOfStock = (variant.quantity || 0) <= 0
              return (
                <button
                  key={variant.variant_id}
                  type="button"
                  disabled={isOutOfStock}
                  onClick={() => setVariantPickerVariantId(variant.variant_id)}
                  onDoubleClick={() => {
                    setVariantPickerVariantId(variant.variant_id)
                    confirmProductVariantSelection()
                  }}
                  className={`flex h-14 flex-col items-center justify-center rounded-md border ${
                    isActive ? 'border-ink-600 bg-ink-600 text-paper-50' : 'border-border-strong bg-surface-panel text-ink-600 hover:border-ink-600'
                  } ${isOutOfStock ? 'cursor-not-allowed border-dashed opacity-50' : ''}`}
                >
                  <span className="num text-sm font-semibold">{variant.label}</span>
                  <span className="num text-[11px] opacity-70">{isOutOfStock ? 'out' : `${variant.quantity} left`}</span>
                </button>
              )
            })}
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" onClick={closeProductVariantPicker}>
              Cancel
            </Button>
            <Button onClick={confirmProductVariantSelection} disabled={!variantPickerOptions.length}>
              Add to ticket
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={showCreditPinModal}
        onClose={() => {
          setShowCreditPinModal(false)
          setCreditOverridePin('')
        }}
        title="Allow credit over the limit"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-paper-700">
            Only the owner can let a customer owe more than their limit. Enter the owner PIN to continue.
          </p>
          <Input
            label="Owner PIN"
            type="password"
            value={creditOverridePin}
            onChange={(e) => setCreditOverridePin(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
            inputMode="numeric"
            placeholder="4 digits"
            autoFocus
          />
          <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" onClick={() => setShowCreditPinModal(false)}>
              Cancel
            </Button>
            <Button onClick={() => void confirmCreditOverride()} disabled={creditOverridePin.length < 4}>
              Allow this sale
            </Button>
          </div>
        </div>
      </Modal>

      <Modal isOpen={showSuccessModal} onClose={() => setShowSuccessModal(false)} size="sm">
        <div className="pb-1 pt-2 text-center">
          <p className="label">Sale saved</p>
          <p className="display num mt-2 text-[40px] font-semibold leading-none text-ink-600">{formatNaira(lastSaleTotal)}</p>
          <p className="mt-2 text-[13px] text-paper-500">{isOffline ? 'Stored on this computer. It will sync when you are back online.' : 'Stock and sales are updated.'}</p>
        </div>
        <div className="mt-5 grid gap-2">
          <Button
            size="lg"
            onClick={() => {
              setShowSuccessModal(false)
              if (completedSaleId) navigate(`/sales/${completedSaleId}?print=1`)
            }}
          >
            Print receipt
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setShowSuccessModal(false)
                if (completedSaleId) navigate(`/sales/${completedSaleId}`)
              }}
            >
              Open sale
            </Button>
            <Button
              variant="secondary"
              autoFocus
              onClick={() => {
                setShowSuccessModal(false)
                setTimeout(() => productSearchRef.current?.focus(), 0)
              }}
            >
              Next customer
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
