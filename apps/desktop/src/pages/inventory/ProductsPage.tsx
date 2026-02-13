import { useEffect, useState } from 'react'
import { Button, Card, Input, Modal, Select } from '@/components/ui'
import { formatNaira, formatQuantity } from '@/lib/currency'
import { query, run } from '@/lib/db'
import { useAuthStore, useIsOwner } from '@/store/authStore'
import type { Product, EngineType } from '@/types'
import { v4 as uuid } from 'uuid'
import { emitProductCreated, emitProductUpdated, emitInventoryMovement } from '@/lib/sync-events'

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
           WHERE p.business_id = ? AND p.is_active = 1
           ORDER BY p.name`,
          [business.id]
        ),
        query<EngineType>(
          `SELECT * FROM engine_types WHERE business_id = ? AND is_active = 1 ORDER BY name`,
          [business.id]
        ),
      ])

      setProducts(productsData)
      setEngineTypes(enginesData)
    } catch (error) {
      console.error('Failed to load products:', error)
    } finally {
      setLoading(false)
    }
  }

  const filteredProducts = products.filter((p) =>
    p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    p.engine_name?.toLowerCase().includes(searchTerm.toLowerCase())
  )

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
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Products</h1>
          <p className="text-gray-500">Manage your auto parts inventory</p>
        </div>
        {isOwner && (
          <Button onClick={() => setShowAddModal(true)}>
            Add Product
          </Button>
        )}
      </div>

      <Card>
        <div className="mb-4">
          <Input
            placeholder="Search products..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            leftIcon={
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            }
          />
        </div>

        {filteredProducts.length === 0 ? (
          <p className="text-gray-500 text-center py-8">
            {searchTerm ? 'No products found' : 'No products yet. Add your first product!'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="text-left py-3 px-4 text-sm font-medium text-gray-500">Name</th>
                  <th className="text-left py-3 px-4 text-sm font-medium text-gray-500">Engine</th>
                  <th className="text-left py-3 px-4 text-sm font-medium text-gray-500">Type</th>
                  <th className="text-right py-3 px-4 text-sm font-medium text-gray-500">Price</th>
                  <th className="text-right py-3 px-4 text-sm font-medium text-gray-500">Stock</th>
                  {isOwner && (
                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-500">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {filteredProducts.map((product) => (
                  <tr key={product.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="py-3 px-4 font-medium">{product.name}</td>
                    <td className="py-3 px-4">{product.engine_name || '-'}</td>
                    <td className="py-3 px-4 capitalize">{product.type}</td>
                    <td className="py-3 px-4 text-right">{formatNaira(product.price)}</td>
                    <td className="py-3 px-4 text-right">
                      <span className={product.quantity < 5 ? 'text-danger-500 font-medium' : ''}>
                        {formatQuantity(product.quantity)}
                      </span>
                    </td>
                    {isOwner && (
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleEditClick(product)}
                          >
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => handleInventoryClick(product, 'add')}
                          >
                            +
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => handleInventoryClick(product, 'remove')}
                            disabled={product.quantity === 0}
                          >
                            -
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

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
          onSuccess={loadData}
        />
      )}
    </div>
  )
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
    type: 'other' as 'main' | 'conrod' | 'other',
    price: '',
    costPrice: '',
    quantity: '',
  })
  const [loading, setLoading] = useState(false)
  const [autoName, setAutoName] = useState(true)

  const selectedEngine = engineTypes.find((e) => e.id === formData.engineTypeId)

  useEffect(() => {
    if (autoName && selectedEngine && formData.type !== 'other') {
      setFormData((prev) => ({
        ...prev,
        name: `${selectedEngine.name} ${formData.type.charAt(0).toUpperCase() + formData.type.slice(1)}`,
      }))
    }
  }, [formData.engineTypeId, formData.type, autoName, selectedEngine])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    try {
      await ensureCostPriceColumn()
      const productId = uuid()
      const initialQty = parseInt(formData.quantity) || 0
      const unitCost = parseFloat(formData.costPrice) || 0

      await run(
        `INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          productId,
          businessId,
          formData.engineTypeId || null,
          formData.name,
          formData.type,
          parseFloat(formData.price) || 0,
          unitCost,
          initialQty,
        ]
      )

      if (initialQty > 0) {
        await run(
          `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [uuid(), businessId, productId, initialQty, initialQty, unitCost]
        )
      }

      // Emit sync events
      const now = new Date().toISOString()
      await emitProductCreated({
        productId, businessId, engineTypeId: formData.engineTypeId || null,
        name: formData.name, type: formData.type as 'main' | 'conrod' | 'other',
        price: parseFloat(formData.price) || 0, costPrice: unitCost,
        quantity: initialQty, isActive: true, createdAt: now,
      })

      onSuccess()
      onClose()
      setFormData({ engineTypeId: '', name: '', type: 'other', price: '', costPrice: '', quantity: '' })
    } catch (error) {
      console.error('Failed to create product:', error)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add Product" size="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Select
          label="Engine Type (Optional)"
          value={formData.engineTypeId}
          onChange={(e) => setFormData((prev) => ({ ...prev, engineTypeId: e.target.value }))}
          options={[
            { value: '', label: 'None (General Part)' },
            ...engineTypes.map((e) => ({ value: e.id, label: e.name })),
          ]}
        />

        {formData.engineTypeId && (
          <Select
            label="Product Type"
            value={formData.type}
            onChange={(e) => setFormData((prev) => ({ ...prev, type: e.target.value as any }))}
            options={[
              { value: 'main', label: 'Main Bearing' },
              { value: 'conrod', label: 'Conrod Bearing' },
              { value: 'other', label: 'Other Part' },
            ]}
          />
        )}

        <div>
          <Input
            label="Product Name"
            value={formData.name}
            onChange={(e) => {
              setAutoName(false)
              setFormData((prev) => ({ ...prev, name: e.target.value }))
            }}
            placeholder="Enter product name"
            required
          />
          {formData.engineTypeId && formData.type !== 'other' && (
            <p className="text-xs text-gray-500 mt-1">
              Auto-generated name. Edit to customize.
            </p>
          )}
        </div>

        <Input
          label="Price"
          type="number"
          step="0.01"
          min="0"
          value={formData.price}
          onChange={(e) => setFormData((prev) => ({ ...prev, price: e.target.value }))}
          placeholder="0.00"
          required
        />

        <Input
          label="Cost Price"
          type="number"
          step="0.01"
          min="0"
          value={formData.costPrice}
          onChange={(e) => setFormData((prev) => ({ ...prev, costPrice: e.target.value }))}
          placeholder="0.00"
        />

        <Input
          label="Initial Stock Quantity"
          type="number"
          min="0"
          value={formData.quantity}
          onChange={(e) => setFormData((prev) => ({ ...prev, quantity: e.target.value }))}
          placeholder="0"
        />

        <div className="flex justify-end gap-3 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={loading}>
            Add Product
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
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    const qty = parseInt(quantity)
    if (isNaN(qty) || qty <= 0) return

    if (action === 'remove' && qty > product.quantity) {
      alert('Cannot remove more than available stock')
      setLoading(false)
      return
    }

    try {
      await ensureCostPriceColumn()
      const newQuantity = action === 'add'
        ? product.quantity + qty
        : product.quantity - qty
      const nextCostPrice =
        action === 'add' && costPrice.trim() !== ''
          ? parseFloat(costPrice) || 0
          : (product.cost_price ?? 0)

      // Update product quantity
      await run(
        'UPDATE products SET quantity = ?, cost_price = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [newQuantity, nextCostPrice, product.id]
      )

      if (action === 'add') {
        const unitCost = costPrice.trim() !== '' ? (parseFloat(costPrice) || 0) : (product.cost_price ?? 0)
        await run(
          `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [uuid(), product.business_id, product.id, qty, qty, unitCost]
        )
      }

      // Log the inventory change
      const movementId = uuid()
      await run(
        `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          movementId,
          product.id,
          action === 'add' ? 'added' : 'removed',
          qty,
          product.quantity,
          newQuantity,
          userId,
          userName,
          note || null,
        ]
      )

      // Emit sync event
      await emitInventoryMovement({
        businessId: product.business_id,
        movementId,
        productId: product.id,
        qtyDelta: action === 'add' ? qty : -qty,
        reason: action === 'add' ? 'stock_in' : 'adjustment',
        note: note || null,
        performedByUserId: userId,
        createdAt: new Date().toISOString(),
      })

      onSuccess()
      onClose()
      setQuantity('')
      setNote('')
      setCostPrice('')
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
      title={`${action === 'add' ? 'Add' : 'Remove'} Inventory`}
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
          placeholder="Enter quantity"
          required
        />

        {action === 'add' && (
          <Input
            label="Cost Price (per unit)"
            type="number"
            min="0"
            step="0.01"
            value={costPrice}
            onChange={(e) => setCostPrice(e.target.value)}
            placeholder="0.00"
          />
        )}

        <Input
          label="Note (Optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Reason for adjustment"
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
            {action === 'add' ? 'Add Stock' : 'Remove Stock'}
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
  onSuccess,
}: {
  isOpen: boolean
  onClose: () => void
  product: Product
  onSuccess: () => void
}) {
  const [name, setName] = useState(product.name)
  const [price, setPrice] = useState((product.price ?? 0).toString())
  const [costPrice, setCostPrice] = useState((product.cost_price ?? 0).toString())
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setName(product.name)
    setPrice((product.price ?? 0).toString())
    setCostPrice((product.cost_price ?? 0).toString())
  }, [product])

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
        type: product.type as 'main' | 'conrod' | 'other',
        price: parseFloat(price) || 0, costPrice: parseFloat(costPrice) || 0,
        isActive: !!product.is_active,
      })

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
    <Modal isOpen={isOpen} onClose={onClose} title="Edit Product" size="sm">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="Product Name"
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
          label="Cost Price"
          type="number"
          min="0"
          step="0.01"
          value={costPrice}
          onChange={(e) => setCostPrice(e.target.value)}
        />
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
