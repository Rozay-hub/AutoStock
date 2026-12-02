import { useEffect, useMemo, useState } from 'react'
import { isRunningLow, runningLowRange, useLowStockThreshold } from '@/lib/stock'
import { useSearchParams } from 'react-router-dom'
import { Button, Empty, Input, Modal, PageHeader, PageLoading, Segmented, Select } from '@/components/ui'
import { formatNaira, formatQuantity } from '@/lib/currency'
import { query, run } from '@/lib/db'
import { useAuthStore, useIsOwner } from '@/store/authStore'
import type { Product, EngineType } from '@/types'
import { v4 as uuid } from 'uuid'
import {
  emitProductCreated,
  emitEngineTypeCreated,
  emitProductUpdated,
  emitInventoryMovement,
  emitProductVariantCreated,
  emitProductVariantUpdated,
} from '@/lib/sync-events'
import { CatalogLookupModal, type CatalogSelection } from '@/components/CatalogLookupModal'
import { brandFromName, matchEngine, partName, type PartBrand } from '@/lib/partKinds'
import { VariantMatrix, type VariantMatrixRow } from '@/components/inventory/VariantMatrix'

async function ensureCostPriceColumn() {
  try {
    const columns = await query<{ name: string }>('PRAGMA table_info(products)')
    const hasCost = columns.some((col) => col.name === 'cost_price')
    if (!hasCost) {
      await run('ALTER TABLE products ADD COLUMN cost_price REAL DEFAULT 0')
    }
  } catch (error) {
    console.error('Failed to ensure cost_price column:', error)
  }
}

export function ProductsPage() {
  const lowStockThreshold = useLowStockThreshold()
  const { business, user } = useAuthStore()
  const isOwner = useIsOwner()
  const [products, setProducts] = useState<Product[]>([])
  const [engineTypes, setEngineTypes] = useState<EngineType[]>([])
  const [loading, setLoading] = useState(true)
  const [showAddModal, setShowAddModal] = useState(false)
  const [showInventoryModal, setShowInventoryModal] = useState(false)
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null)
  const [editingProduct, setEditingProduct] = useState<Product | null>(null)
  const [showEditModal, setShowEditModal] = useState(false)
  const [inventoryAction, setInventoryAction] = useState<'add' | 'remove'>('add')
  const [searchTerm, setSearchTerm] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const [searchParams] = useSearchParams()
  const [engineFilter, setEngineFilter] = useState(searchParams.get('engine') || '')
  const [typeFilter, setTypeFilter] = useState<'all' | 'main' | 'conrod' | 'piston_ring' | 'cylinder_liner' | 'thrust_washer' | 'other'>('all')
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'out'>(searchParams.get('filter') === 'out' ? 'out' : searchParams.get('filter') === 'low' ? 'low' : 'all')
  const [sizesByProduct, setSizesByProduct] = useState<Record<string, Array<{ label: string; qty: number; numeric: number | null }>>>({})

  useEffect(() => {
    loadData()
  }, [business])

  const loadData = async () => {
    if (!business) return

    try {
      const [productsData, enginesData] = await Promise.all([
        query<Product>(
          `SELECT p.*, e.name as engine_name
           FROM products p
           LEFT JOIN engine_types e ON p.engine_type_id = e.id
           WHERE p.business_id = ?
           ORDER BY p.is_active DESC, p.name`,
          [business.id]
        ),
        query<EngineType>(
          `SELECT * FROM engine_types WHERE business_id = ? AND is_active = 1 ORDER BY name`,
          [business.id]
        ),
      ])

      setProducts(productsData)
      setEngineTypes(enginesData)
      try {
        const sizeRows = await query<{ product_id: string; label: string; numeric_value: number | null; qty: number }>(
          `SELECT v.product_id, v.label, v.numeric_value,
                  COALESCE((SELECT s.qty_on_hand FROM stock_on_hand s WHERE s.variant_id = v.variant_id LIMIT 1), v.quantity, 0) AS qty
           FROM product_variants v
           WHERE v.business_id = ? AND COALESCE(v.is_active, 1) = 1
           ORDER BY COALESCE(v.numeric_value, 0), v.label`,
          [business.id]
        )
        const map: Record<string, Array<{ label: string; qty: number; numeric: number | null }>> = {}
        for (const row of sizeRows) {
          ;(map[row.product_id] ||= []).push({ label: row.label, qty: Number(row.qty || 0), numeric: row.numeric_value })
        }
        setSizesByProduct(map)
      } catch {
        setSizesByProduct({})
      }
    } catch (error) {
      console.error('Failed to load products:', error)
    } finally {
      setLoading(false)
    }
  }

  const normalise = (text: string) => text.toLowerCase().replace(/[-_/]/g, '')
  const tokens = normalise(searchTerm).split(/\s+/).filter(Boolean)
  const sizesOf = (p: Product) => sizesByProduct[p.id] || []
  const isOut = (p: Product) => {
    const sizes = sizesOf(p)
    return sizes.length > 0 ? sizes.some((s) => s.qty <= 0) : p.quantity <= 0
  }
  const isLow = (p: Product) => {
    const sizes = sizesOf(p)
    return sizes.length > 0 ? sizes.some((s) => isRunningLow(s.qty, lowStockThreshold)) : isRunningLow(p.quantity, lowStockThreshold)
  }
  const filteredProducts = products.filter((p) => {
    if (!showInactive && !p.is_active) return false
    if (engineFilter && p.engine_name !== engineFilter) return false
    if (typeFilter !== 'all' && p.type !== typeFilter) return false
    if (stockFilter === 'out' && !isOut(p)) return false
    if (stockFilter === 'low' && !isLow(p)) return false
    if (tokens.length === 0) return true
    const hay = normalise(`${p.name} ${p.engine_name || ''}`)
    return tokens.every((t) => hay.includes(t))
  })
  const activeProducts = useMemo(() => products.filter((p) => p.is_active), [products])
  const totalPieces = activeProducts.reduce((sum, p) => sum + Number(p.quantity || 0), 0)
  const soldOutSizes = activeProducts.reduce((sum, p) => sum + sizesOf(p).filter((s) => s.qty <= 0).length, 0)
  const inactiveCount = products.length - activeProducts.length

  const handleToggleActive = async (product: Product) => {
    const newActive = product.is_active ? 0 : 1
    await run('UPDATE products SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [newActive, product.id])
    await emitProductUpdated({
      productId: product.id,
      businessId: business!.id,
      engineTypeId: product.engine_type_id || null,
      name: product.name,
      type: product.type as 'main' | 'conrod' | 'other' | 'piston_ring' | 'cylinder_liner' | 'thrust_washer',
      price: product.price,
      costPrice: product.cost_price || 0,
      isActive: newActive === 1,
    })
    await loadData()
  }

  const handleInventoryClick = (product: Product, action: 'add' | 'remove') => {
    setSelectedProduct(product)
    setInventoryAction(action)
    setShowInventoryModal(true)
  }

  const handleEditClick = (product: Product) => {
    setEditingProduct(product)
    setShowEditModal(true)
  }

  if (loading) {
    return <PageLoading rows={12} />
  }

  return (
    <div className="mx-auto max-w-[1280px]">
      <PageHeader
        title={isOwner ? 'Parts' : 'Check stock'}
        meta={
          <>
            <span className="num">{activeProducts.length}</span> parts · <span className="num">{formatQuantity(totalPieces)}</span> pieces on hand
            {soldOutSizes > 0 && (
              <>
                {' · '}
                <button className="text-amber-700 underline-offset-2 hover:underline" onClick={() => setStockFilter('out')}>
                  {soldOutSizes} sizes sold out
                </button>
              </>
            )}
          </>
        }
        actions={isOwner && <Button onClick={() => setShowAddModal(true)}>Add part</Button>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[260px] flex-1">
          <svg className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-paper-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <circle cx="11" cy="11" r="6.5" strokeWidth={1.8} />
            <path strokeLinecap="square" strokeWidth={1.8} d="M16 16l4.5 4.5" />
          </svg>
          <input
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search engine or part"
            className="h-9 w-full rounded-md border border-border-strong bg-surface-panel pl-9 pr-3 text-sm"
          />
        </div>
        <select
          value={engineFilter}
          onChange={(e) => setEngineFilter(e.target.value)}
          className="h-9 rounded-md border border-border-strong bg-surface-panel px-3 text-sm"
          aria-label="Engine"
        >
          <option value="">All engines</option>
          {engineTypes.map((e) => (
            <option key={e.id} value={e.name}>{e.name}</option>
          ))}
        </select>
        <Segmented
          value={typeFilter}
          onChange={setTypeFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'main', label: 'Mains' },
            { value: 'conrod', label: 'Conrods' },
            { value: 'thrust_washer', label: 'Thrust' },
            { value: 'piston_ring', label: 'Rings' },
            { value: 'cylinder_liner', label: 'Liners' },
          ]}
        />
        <Segmented
          value={stockFilter}
          onChange={setStockFilter}
          options={[
            { value: 'all', label: 'Any stock' },
            { value: 'low', label: `Low (${runningLowRange(lowStockThreshold)})` },
            { value: 'out', label: 'Sold out' },
          ]}
        />
      </div>

      {filteredProducts.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface-panel">
          {products.length === 0 ? (
            <Empty action={isOwner ? <Button onClick={() => setShowAddModal(true)}>Add your first part</Button> : undefined}>
              No parts yet.
            </Empty>
          ) : (
            <Empty
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSearchTerm('')
                    setEngineFilter('')
                    setTypeFilter('all')
                    setStockFilter('all')
                  }}
                >
                  Clear filters
                </Button>
              }
            >
              No part matches these filters.
            </Empty>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-border bg-surface-panel px-4">
          <table className="ledger">
            <thead>
              <tr>
                <th className="!pl-0">Part</th>
                <th>Stock by size</th>
                <th className="!text-right">Total</th>
                <th className="!text-right">Price</th>
                {isOwner && <th className="!pr-0" />}
              </tr>
            </thead>
            <tbody>
              {filteredProducts.map((product) => {
                const sizes = sizesOf(product)
                return (
                  <tr key={product.id} className={`group ${!product.is_active ? 'opacity-55' : ''}`}>
                    <td className="!pl-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-ink-600">{product.name}</span>
                        {!product.is_active && <span className="tag">Disabled</span>}
                      </div>
                      <p className="mt-0.5 text-[12px] text-paper-500">
                        {product.engine_name || 'No engine'} · {TYPE_LABELS[product.type] || 'Other'}
                      </p>
                    </td>
                    <td>
                      {sizes.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {sizes.map((size) => (
                            <span
                              key={size.label}
                              className={`num inline-flex h-6 items-center gap-1.5 rounded-sm border px-1.5 text-[11.5px] ${
                                size.qty <= 0
                                  ? 'border-dashed border-border-strong text-paper-400'
                                  : size.qty <= lowStockThreshold
                                    ? 'border-amber-300 bg-amber-50 text-amber-800'
                                    : 'border-border text-paper-600'
                              }`}
                              title={`${size.label}: ${size.qty} in stock`}
                            >
                              <span>{size.label}</span>
                              <span className={`font-semibold ${size.qty <= 0 ? '' : 'text-ink-600'}`}>{size.qty <= 0 ? '–' : size.qty}</span>
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[12px] text-paper-400">No sizes</span>
                      )}
                    </td>
                    <td className={`fig font-semibold ${product.quantity <= 0 ? 'text-red-500' : 'text-ink-600'}`}>{formatQuantity(product.quantity)}</td>
                    <td className="fig text-ink-600">{formatNaira(product.price)}</td>
                    {isOwner && (
                      <td className="!pr-0 text-right">
                        {product.is_active ? (
                          <div className="flex items-center justify-end gap-0.5 text-[13px]">
                            <button className="rounded px-2 py-1 font-medium text-ink-600 hover:bg-paper-100" onClick={() => handleInventoryClick(product, 'add')}>
                              Receive
                            </button>
                            <button
                              className="rounded px-2 py-1 text-paper-600 hover:bg-paper-100 hover:text-ink-600 disabled:opacity-40"
                              onClick={() => handleInventoryClick(product, 'remove')}
                              disabled={product.quantity === 0}
                            >
                              Take out
                            </button>
                            <button className="rounded px-2 py-1 text-paper-600 hover:bg-paper-100 hover:text-ink-600" onClick={() => handleEditClick(product)}>
                              Edit
                            </button>
                            <button
                              className="invisible rounded px-2 py-1 text-paper-500 hover:bg-red-50 hover:text-red-600 group-hover:visible"
                              onClick={() => handleToggleActive(product)}
                              title="Hide this part from sales. Its history stays."
                            >
                              Disable
                            </button>
                          </div>
                        ) : (
                          <button className="rounded px-2 py-1 text-[13px] font-medium text-ink-600 hover:bg-paper-100" onClick={() => handleToggleActive(product)}>
                            Enable
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {inactiveCount > 0 && (
        <label className="mt-4 inline-flex cursor-pointer select-none items-center gap-2 text-[13px] text-paper-500">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          Show {inactiveCount} disabled {inactiveCount === 1 ? 'part' : 'parts'}
        </label>
      )}

      {/* Add Product Modal */}
      <AddProductModal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        engineTypes={engineTypes}
        businessId={business?.id || ''}
        onSuccess={loadData}
      />

      {/* Inventory Adjustment Modal */}
      {selectedProduct && (
        <InventoryModal
          isOpen={showInventoryModal}
          onClose={() => {
            setShowInventoryModal(false)
            setSelectedProduct(null)
          }}
          product={selectedProduct}
          action={inventoryAction}
          userId={user?.id || ''}
          userName={user?.full_name || ''}
          onSuccess={loadData}
        />
      )}

      {editingProduct && (
        <EditProductModal
          isOpen={showEditModal}
          onClose={() => {
            setShowEditModal(false)
            setEditingProduct(null)
          }}
          product={editingProduct}
          userId={user?.id || ''}
          userName={user?.full_name || ''}
          onSuccess={loadData}
        />
      )}
    </div>
  )
}

const TYPE_LABELS: Record<string, string> = {
  main: 'Main bearing',
  conrod: 'Conrod bearing',
  thrust_washer: 'Thrust washer',
  piston_ring: 'Piston rings',
  cylinder_liner: 'Cylinder liner',
  other: 'Other',
}

// Add Product Modal Component
function AddProductModal({
  isOpen,
  onClose,
  engineTypes,
  businessId,
  onSuccess,
}: {
  isOpen: boolean
  onClose: () => void
  engineTypes: EngineType[]
  businessId: string
  onSuccess: () => void
}) {
  const [formData, setFormData] = useState({
    engineTypeId: '',
    name: '',
    type: 'other' as 'main' | 'conrod' | 'other' | 'piston_ring' | 'cylinder_liner' | 'thrust_washer',
    brand: '' as '' | PartBrand,
    price: '',
    costPrice: '',
  })
  const [variantRows, setVariantRows] = useState<VariantMatrixRow[]>([])
  const [loading, setLoading] = useState(false)
  const [autoName, setAutoName] = useState(true)
  const [showCatalog, setShowCatalog] = useState(false)
  // A catalogue part for an engine the shop hasn't added yet: that engine is offered in the
  // Engine list and created when the part is saved.
  const [pendingEngineName, setPendingEngineName] = useState('')
  useEffect(() => {
    if (isOpen) setPendingEngineName('')
  }, [isOpen])

  const selectedEngine = engineTypes.find((e) => e.id === formData.engineTypeId)

  useEffect(() => {
    if (autoName && selectedEngine && formData.type !== 'other') {
      const branded = formData.type === 'piston_ring' || formData.type === 'cylinder_liner'
      setFormData((prev) => ({
        ...prev,
        name: partName(selectedEngine.name, { type: formData.type, brand: branded && formData.brand ? formData.brand : undefined }),
      }))
    }
  }, [formData.engineTypeId, formData.type, formData.brand, autoName, selectedEngine])

  // Ensure the default variant labels exist and load them so the matrix can be
  // filled in before submit, rather than only seeding the STD variant's quantity.
  useEffect(() => {
    if (!isOpen || !businessId) return
    ;(async () => {
      const defaults: Array<{ label: string; numeric: number | null }> = [
        { label: 'STD', numeric: null },
        { label: '0.25', numeric: 0.25 },
        { label: '0.50', numeric: 0.5 },
        { label: '0.75', numeric: 0.75 },
        { label: '1.00', numeric: 1.0 },
      ]
      for (const entry of defaults) {
        await run(
          `INSERT OR IGNORE INTO business_variant_labels
            (id, business_id, label, numeric_value, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
          [uuid(), businessId, entry.label, entry.numeric]
        )
      }

      const labels = await query<{ label: string; numeric_value: number | null }>(
        `SELECT label, numeric_value
         FROM business_variant_labels
         WHERE business_id = ? AND is_active = 1
         ORDER BY CASE label
           WHEN 'STD' THEN 0
           WHEN '0.25' THEN 1
           WHEN '0.50' THEN 2
           WHEN '0.75' THEN 3
           WHEN '1.00' THEN 4
           ELSE 10
         END, label`,
        [businessId]
      )
      const rows = labels.length ? labels : [{ label: 'STD', numeric_value: null }]
      setVariantRows(
        rows.map((row) => ({
          variantId: null,
          label: row.label,
          numericValue: row.numeric_value,
          currentQuantity: 0,
          currentPriceOverride: null,
          isActive: true,
          priceOverrideDraft: '',
          stockDeltaDraft: '',
        }))
      )
    })()
  }, [isOpen, businessId])

  const handleVariantRowChange = (index: number, patch: Partial<VariantMatrixRow>) => {
    setVariantRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    try {
      await ensureCostPriceColumn()
      let engineTypeId = formData.engineTypeId
      if (engineTypeId === '__new_engine__') {
        const engineName = pendingEngineName.trim().toUpperCase()
        const existing = await query<{ id: string }>(
          'SELECT id FROM engine_types WHERE business_id = ? AND UPPER(TRIM(name)) = ? LIMIT 1',
          [businessId, engineName]
        )
        if (existing.length) {
          engineTypeId = existing[0].id
        } else {
          engineTypeId = uuid()
          await run('INSERT INTO engine_types (id, business_id, name) VALUES (?, ?, ?)', [engineTypeId, businessId, engineName])
          await emitEngineTypeCreated({ engineTypeId, businessId, name: engineName, createdAt: new Date().toISOString() })
        }
      }
      const duplicate = await query<{ id: string }>(
        `SELECT id
         FROM products
         WHERE business_id = ?
           AND COALESCE(is_active, 1) = 1
           AND LOWER(TRIM(name)) = LOWER(TRIM(?))
           AND COALESCE(engine_type_id, '') = COALESCE(?, '')
           AND LOWER(COALESCE(type, 'other')) = LOWER(?)
         LIMIT 1`,
        [businessId, formData.name, engineTypeId || '', formData.type]
      )
      if (duplicate.length > 0) {
        alert('A product with this name/type already exists for this engine. Open the existing product and adjust stock instead.')
        setLoading(false)
        return
      }

      const productId = uuid()
      const unitCost = parseFloat(formData.costPrice) || 0
      const basePrice = parseFloat(formData.price) || 0
      const totalInitialQty = variantRows.reduce((sum, row) => sum + (parseInt(row.stockDeltaDraft, 10) || 0), 0)

      await run(
        `INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          productId,
          businessId,
          engineTypeId || null,
          formData.name,
          formData.type,
          basePrice,
          unitCost,
          totalInitialQty,
        ]
      )

      const createdVariantEvents: Array<{ variantId: string; label: string; numeric: number | null; qty: number; priceOverride: number | null }> = []
      for (const row of variantRows) {
        const variantId = uuid()
        const qty = parseInt(row.stockDeltaDraft, 10) || 0
        const priceOverride = row.priceOverrideDraft.trim() === '' ? null : parseFloat(row.priceOverrideDraft)
        await run(
          `INSERT OR IGNORE INTO product_variants
            (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
          [variantId, businessId, productId, row.label, row.numericValue ?? null, priceOverride, qty]
        )
        createdVariantEvents.push({ variantId, label: row.label, numeric: row.numericValue ?? null, qty, priceOverride })
      }

      if (totalInitialQty > 0) {
        await run(
          `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [uuid(), businessId, productId, totalInitialQty, totalInitialQty, unitCost]
        )
      }

      // Emit sync events
      const now = new Date().toISOString()
      await emitProductCreated({
        productId, businessId, engineTypeId: engineTypeId || null,
        name: formData.name, type: formData.type as 'main' | 'conrod' | 'other' | 'piston_ring' | 'cylinder_liner' | 'thrust_washer',
        price: basePrice, costPrice: unitCost,
        quantity: totalInitialQty, isActive: true, createdAt: now,
      })
      for (const variant of createdVariantEvents) {
        await emitProductVariantCreated({
          variantId: variant.variantId,
          businessId,
          productId,
          label: variant.label,
          numericValue: variant.numeric,
          quantity: variant.qty,
          priceOverride: variant.priceOverride,
          isActive: true,
          createdAt: now,
        })
      }

      onSuccess()
      onClose()
      setFormData({ engineTypeId: '', name: '', type: 'other', brand: '', price: '', costPrice: '' })
      setPendingEngineName('')
      setVariantRows([])
    } catch (error) {
      console.error('Failed to create product:', error)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="New part" size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Select
          label="Engine"
          value={formData.engineTypeId}
          onChange={(e) => setFormData((prev) => ({ ...prev, engineTypeId: e.target.value }))}
          options={[
            { value: '', label: 'None (general part)' },
            ...(pendingEngineName ? [{ value: '__new_engine__', label: `${pendingEngineName} (new engine)` }] : []),
            ...engineTypes.map((e) => ({ value: e.id, label: e.name })),
          ]}
        />
        {formData.engineTypeId === '__new_engine__' && (
          <p className="-mt-2 text-[12.5px] text-paper-500">
            {pendingEngineName} isn’t in your engines yet. It’s added when you save this part, and you can add its other parts from Engines.
          </p>
        )}

        {formData.engineTypeId && (
          <Select
            label="Part type"
            value={formData.type}
            onChange={(e) => setFormData((prev) => ({ ...prev, type: e.target.value as any }))}
            options={[
              { value: 'main', label: 'Main bearing' },
              { value: 'conrod', label: 'Conrod bearing' },
              { value: 'thrust_washer', label: 'Thrust washer' },
              { value: 'piston_ring', label: 'Piston rings' },
              { value: 'cylinder_liner', label: 'Cylinder liner' },
              { value: 'other', label: 'Other part' },
            ]}
          />
        )}

        {formData.engineTypeId && (formData.type === 'piston_ring' || formData.type === 'cylinder_liner') && (
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-ink-600">Brand</p>
            <Segmented
              value={formData.brand || 'none'}
              onChange={(value) => setFormData((prev) => ({ ...prev, brand: value === 'none' ? '' : (value as PartBrand) }))}
              options={[
                { value: 'NPR', label: 'NPR' },
                { value: 'TP', label: 'TP' },
                { value: 'none', label: 'Other' },
              ]}
            />
          </div>
        )}

        <div>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Input
                label="Part name or number"
                value={formData.name}
                onChange={(e) => {
                  setAutoName(false)
                  setFormData((prev) => ({ ...prev, name: e.target.value }))
                }}
                placeholder="e.g. Toyota 1KZ-TE main bearing"
                required
              />
            </div>
            <button
              type="button"
              onClick={() => setShowCatalog(true)}
              className="shrink-0 mb-0.5 rounded-lg border border-primary-300 bg-primary-50 px-3 py-2 text-xs font-semibold text-primary-700 hover:bg-primary-100 transition-colors whitespace-nowrap"
              title="Look up a bearing, piston ring, or cylinder liner part number"
            >
              Find in catalogue
            </button>
          </div>
          {formData.engineTypeId && formData.type !== 'other' && (
            <p className="text-xs text-gray-500 mt-1">
              Filled in from the engine and type. Change it, or find the part number in the catalogue.
            </p>
          )}
        </div>

        <CatalogLookupModal
          isOpen={showCatalog}
          onClose={() => setShowCatalog(false)}
          initialCategory={
            formData.type === 'piston_ring' ? 'piston_ring'
              : formData.type === 'cylinder_liner' ? 'cylinder_liner'
              : 'bearing'
          }
          onSelect={(selection: CatalogSelection) => {
            setAutoName(false)
            // The part's engine: one the shop has (codes in combined names count), or a new one
            const matchingEngine = matchEngine(engineTypes, selection.engineModel)
            if (!matchingEngine && selection.engineModel.trim()) setPendingEngineName(selection.engineModel.trim().toUpperCase())
            const productType =
              selection.kind === 'bearing'
                ? (selection.bearingType === 'main' ? 'main'
                  : selection.bearingType === 'conrod' ? 'conrod'
                  : selection.bearingType === 'thrust' ? 'thrust_washer'
                  : 'other')
                : selection.kind
            setFormData((prev) => ({
              ...prev,
              name: selection.productName,
              type: productType,
              brand: selection.kind === 'bearing' ? '' : (brandFromName(selection.productName) || ''),
              engineTypeId: matchingEngine?.id || (selection.engineModel.trim() ? '__new_engine__' : prev.engineTypeId),
            }))
          }}
        />

        <Input
          label="Price"
          type="number"
          step="0.01"
          min="0"
          value={formData.price}
          onChange={(e) => setFormData((prev) => ({ ...prev, price: e.target.value }))}
          placeholder="0"
          required
        />

        <Input
          label="Cost price"
          type="number"
          step="0.01"
          min="0"
          value={formData.costPrice}
          onChange={(e) => setFormData((prev) => ({ ...prev, costPrice: e.target.value }))}
          placeholder="0"
        />

        {variantRows.length > 0 && (
          <VariantMatrix rows={variantRows} mode="create" onChangeRow={handleVariantRowChange} />
        )}

        <div className="flex justify-end gap-3 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={loading}>
            Add product
          </Button>
        </div>
      </form>
    </Modal>
  )
}

// Inventory Adjustment Modal
function InventoryModal({
  isOpen,
  onClose,
  product,
  action,
  userId,
  userName,
  onSuccess,
}: {
  isOpen: boolean
  onClose: () => void
  product: Product
  action: 'add' | 'remove'
  userId: string
  userName: string
  onSuccess: () => void
}) {
  const [quantity, setQuantity] = useState('')
  const [note, setNote] = useState('')
  const [costPrice, setCostPrice] = useState('')
  const [variantLabel, setVariantLabel] = useState('STD')
  const [variantOptions, setVariantOptions] = useState<Array<{
    label: string
    quantity: number
    numeric_value: number | null
  }>>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (isOpen) {
      query<{ label: string; quantity: number; numeric_value: number | null }>(
        `SELECT bvl.label,
                COALESCE(pv.quantity, 0) as quantity,
                bvl.numeric_value
         FROM business_variant_labels bvl
         LEFT JOIN product_variants pv
           ON pv.business_id = bvl.business_id
          AND pv.product_id = ?
          AND pv.label = bvl.label
          AND pv.is_active = 1
         WHERE bvl.business_id = ? AND bvl.is_active = 1
         ORDER BY CASE bvl.label
           WHEN 'STD' THEN 0
           WHEN '0.25' THEN 1
           WHEN '0.50' THEN 2
           WHEN '0.75' THEN 3
           WHEN '1.00' THEN 4
           ELSE 10
         END, bvl.label`,
        [product.id, product.business_id]
      ).then((rows) => {
        const options = rows.length ? rows : [{ label: 'STD', quantity: product.quantity, numeric_value: null }]
        setVariantOptions(options)
        setVariantLabel(options[0]?.label || 'STD')
      })
    }
  }, [isOpen, product.id, product.business_id, product.quantity])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    const qty = parseInt(quantity)
    if (isNaN(qty) || qty <= 0) return

    const selectedVariant = variantOptions.find((v) => v.label === variantLabel)
    const selectedVariantQty = selectedVariant?.quantity ?? product.quantity
    if (action === 'remove' && qty > selectedVariantQty) {
      alert(`Cannot remove more than available stock for ${variantLabel}`)
      setLoading(false)
      return
    }

    try {
      await ensureCostPriceColumn()
      const nextCostPrice =
        action === 'add' && costPrice.trim() !== ''
          ? parseFloat(costPrice) || 0
          : (product.cost_price ?? 0)

      let variant = await query<{ variant_id: string; quantity: number; numeric_value: number | null }>(
        `SELECT variant_id, quantity, numeric_value
         FROM product_variants
         WHERE product_id = ? AND label = ?
         LIMIT 1`,
        [product.id, variantLabel]
      )
      let activeVariant = variant[0]
      if (!activeVariant) {
        const newVariantId = uuid()
        const numericValue = selectedVariant?.numeric_value ?? (variantLabel === 'STD' ? null : Number(variantLabel))
        await run(
          `INSERT INTO product_variants
            (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active)
           VALUES (?, ?, ?, ?, ?, NULL, 0, 1)`,
          [newVariantId, product.business_id, product.id, variantLabel, Number.isFinite(numericValue) ? numericValue : null]
        )
        await emitProductVariantCreated({
          variantId: newVariantId,
          businessId: product.business_id,
          productId: product.id,
          label: variantLabel,
          numericValue: Number.isFinite(numericValue) ? numericValue : null,
          quantity: 0,
          isActive: true,
          createdAt: new Date().toISOString(),
        })
        activeVariant = { variant_id: newVariantId, quantity: 0, numeric_value: Number.isFinite(numericValue) ? numericValue : null }
      }
      const variantQtyDelta = action === 'add' ? qty : -qty
      await run(
        'UPDATE product_variants SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
        [variantQtyDelta, activeVariant.variant_id]
      )

      // Update product quantity as aggregate of variants
      await run(
        `UPDATE products
         SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
             cost_price = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [product.id, nextCostPrice, product.id]
      )
      const updatedQty = (await query<{ quantity: number }>('SELECT quantity FROM products WHERE id = ?', [product.id]))[0]?.quantity ?? product.quantity

      let movementUnitCost: number | null = null
      if (action === 'add') {
        const unitCost = costPrice.trim() !== '' ? (parseFloat(costPrice) || 0) : (product.cost_price ?? 0)
        movementUnitCost = unitCost
        await run(
          `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [uuid(), product.business_id, product.id, qty, qty, unitCost]
        )
      }

      // Log the inventory change
      const movementId = uuid()
      await run(
        `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          movementId,
          product.id,
          action === 'add' ? 'added' : 'removed',
          qty,
          product.quantity,
          updatedQty,
          userId,
          userName,
          note || null,
          activeVariant.variant_id,
        ]
      )

      // Emit sync event
      await emitInventoryMovement({
        businessId: product.business_id,
        movementId,
        productId: product.id,
        variantId: activeVariant.variant_id,
        variantLabel,
        qtyDelta: action === 'add' ? qty : -qty,
        unitCost: movementUnitCost,
        reason: action === 'add' ? 'stock_in' : 'adjustment',
        note: note || null,
        performedByUserId: userId,
        createdAt: new Date().toISOString(),
        clientLastSeenUpdatedAt: (product as any).updated_at || null,
      })

      onSuccess()
      onClose()
      setQuantity('')
      setNote('')
      setCostPrice('')
      setVariantOptions([])
    } catch (error) {
      console.error('Failed to update inventory:', error)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={action === 'add' ? `Receive stock · ${product.name}` : `Take out stock · ${product.name}`}
      size="sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="p-3 bg-gray-50 rounded-lg">
          <p className="text-sm text-gray-500">Product</p>
          <p className="font-medium">{product.name}</p>
          <p className="text-sm text-gray-500 mt-1">
            Current stock: <span className="font-medium">{formatQuantity(product.quantity)}</span>
          </p>
        </div>

        <Input
          label="Quantity"
          type="number"
          min="1"
          max={action === 'remove' ? product.quantity : undefined}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          placeholder="How many pieces"
          required
        />

        {action === 'add' && (
          <Input
            label="Cost per piece"
            type="number"
            min="0"
            step="0.01"
            value={costPrice}
            onChange={(e) => setCostPrice(e.target.value)}
            placeholder="0"
          />
        )}

        <Select
          label="Size"
          value={variantLabel}
          onChange={(e) => setVariantLabel(e.target.value)}
          options={variantOptions.map((variant) => ({
            value: variant.label,
            label: `${variant.label} (${formatQuantity(variant.quantity)} in stock)`,
          }))}
        />

        <Input
          label="Note (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={action === 'add' ? 'e.g. supplier invoice number' : 'e.g. damaged, returned to supplier'}
        />

        <div className="flex justify-end gap-3 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant={action === 'remove' ? 'danger' : 'primary'}
            loading={loading}
          >
            {action === 'add' ? 'Receive stock' : 'Take out stock'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function EditProductModal({
  isOpen,
  onClose,
  product,
  userId,
  userName,
  onSuccess,
}: {
  isOpen: boolean
  onClose: () => void
  product: Product
  userId: string
  userName: string
  onSuccess: () => void
}) {
  const [name, setName] = useState(product.name)
  const [price, setPrice] = useState((product.price ?? 0).toString())
  const [costPrice, setCostPrice] = useState((product.cost_price ?? 0).toString())
  const [variantRows, setVariantRows] = useState<VariantMatrixRow[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setName(product.name)
    setPrice((product.price ?? 0).toString())
    setCostPrice((product.cost_price ?? 0).toString())
    query<{
      variant_id: string
      label: string
      quantity: number
      price_override: number | null
      numeric_value: number | null
      updated_at: string | null
    }>(
      `SELECT variant_id, label, quantity, price_override, numeric_value, updated_at
       FROM product_variants
       WHERE product_id = ? AND is_active = 1
       ORDER BY CASE label
         WHEN 'STD' THEN 0
         WHEN '0.25' THEN 1
         WHEN '0.50' THEN 2
         WHEN '0.75' THEN 3
         WHEN '1.00' THEN 4
         ELSE 10
       END, label`,
      [product.id]
    ).then((rows) =>
      setVariantRows(
        rows.map((row) => ({
          variantId: row.variant_id,
          label: row.label,
          numericValue: row.numeric_value,
          currentQuantity: row.quantity,
          currentPriceOverride: row.price_override,
          isActive: true,
          updatedAt: row.updated_at,
          priceOverrideDraft: row.price_override != null ? String(row.price_override) : '',
          stockDeltaDraft: '',
        }))
      )
    )
  }, [product])

  const handleVariantRowChange = (index: number, patch: Partial<VariantMatrixRow>) => {
    setVariantRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      await ensureCostPriceColumn()
      await run(
        'UPDATE products SET name = ?, price = ?, cost_price = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [name.trim(), parseFloat(price) || 0, parseFloat(costPrice) || 0, product.id]
      )

      // Emit sync event
      await emitProductUpdated({
        productId: product.id, businessId: product.business_id,
        engineTypeId: product.engine_type_id || null, name: name.trim(),
        type: product.type as 'main' | 'conrod' | 'other' | 'piston_ring' | 'cylinder_liner' | 'thrust_washer',
        price: parseFloat(price) || 0, costPrice: parseFloat(costPrice) || 0,
        isActive: !!product.is_active,
        clientLastSeenUpdatedAt: (product as any).updated_at || null,
      })

      for (const variant of variantRows) {
        const override = variant.priceOverrideDraft.trim() === '' ? null : Number(variant.priceOverrideDraft)
        await run(
          `UPDATE product_variants
           SET price_override = ?, updated_at = CURRENT_TIMESTAMP
           WHERE variant_id = ?`,
          [Number.isNaN(override as number) ? null : override, variant.variantId]
        )
        await emitProductVariantUpdated({
          variantId: variant.variantId as string,
          businessId: product.business_id,
          productId: product.id,
          label: variant.label,
          numericValue: variant.numericValue,
          priceOverride: Number.isNaN(override as number) ? null : override,
          isActive: true,
          updatedAt: new Date().toISOString(),
          clientLastSeenUpdatedAt: variant.updatedAt || null,
        })

        const delta = parseInt(variant.stockDeltaDraft, 10) || 0
        if (delta !== 0) {
          const movementId = uuid()
          const newQuantity = variant.currentQuantity + delta
          await run(
            'UPDATE product_variants SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
            [newQuantity, variant.variantId]
          )
          await run(
            `UPDATE products
             SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [product.id, product.id]
          )
          await run(
            `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              uuid(), product.id, delta >= 0 ? 'added' : 'removed', Math.abs(delta),
              variant.currentQuantity, newQuantity, userId, userName, 'Variant matrix stock adjustment', variant.variantId,
            ]
          )
          await emitInventoryMovement({
            businessId: product.business_id,
            movementId,
            productId: product.id,
            variantId: variant.variantId,
            variantLabel: variant.label,
            qtyDelta: delta,
            reason: 'adjustment',
            note: 'Variant matrix stock adjustment',
            performedByUserId: userId,
            createdAt: new Date().toISOString(),
          })
        }
      }

      onSuccess()
      onClose()
    } catch (error) {
      console.error('Failed to update product:', error)
      alert('Failed to update product.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Edit part" size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="Part name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <Input
          label="Price"
          type="number"
          min="0"
          step="0.01"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          required
        />
        <Input
          label="Cost price"
          type="number"
          min="0"
          step="0.01"
          value={costPrice}
          onChange={(e) => setCostPrice(e.target.value)}
        />
        {variantRows.length > 0 && (
          <VariantMatrix rows={variantRows} mode="edit" onChangeRow={handleVariantRowChange} />
        )}
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={loading}>Save</Button>
        </div>
      </form>
    </Modal>
  )
}
