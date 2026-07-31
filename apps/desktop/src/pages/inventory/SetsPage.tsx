import { useEffect, useMemo, useState } from 'react'
import { Button, Card, Input, Modal, Select } from '@/components/ui'
import { query, transaction } from '@/lib/db'
import { formatNaira } from '@/lib/currency'
import { useAuthStore, useIsOwner } from '@/store/authStore'
import type { EngineType, Product, ProductSet, SetItem } from '@/types'
import { v4 as uuid } from 'uuid'
import { emitSetCreated, emitSetUpdated } from '@/lib/sync-events'

type SelectedItem = {
  qty: number
  locked?: boolean
}

export function SetsPage() {
  const { business } = useAuthStore()
  const isOwner = useIsOwner()
  const [sets, setSets] = useState<ProductSet[]>([])
  const [engineTypes, setEngineTypes] = useState<EngineType[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [editingSet, setEditingSet] = useState<ProductSet | null>(null)
  const [editName, setEditName] = useState('')
  const [editPrice, setEditPrice] = useState('0')

  const [engineId, setEngineId] = useState('')
  const [setName, setSetName] = useState('')
  const [setPrice, setSetPrice] = useState('0')
  const [selectedItems, setSelectedItems] = useState<Record<string, SelectedItem>>({})

  useEffect(() => {
    loadData()
  }, [business])

  const loadData = async () => {
    if (!business) return
    try {
      const [setsData, engineData, productData] = await Promise.all([
        query<ProductSet>(
          `SELECT s.*, e.name as engine_name
           FROM sets s
           LEFT JOIN engine_types e ON s.engine_type_id = e.id
           WHERE s.business_id = ?
           ORDER BY s.created_at DESC`,
          [business.id]
        ),
        query<EngineType>(
          `SELECT * FROM engine_types WHERE business_id = ? AND is_active = 1 ORDER BY name`,
          [business.id]
        ),
        query<Product>(
          `SELECT * FROM products WHERE business_id = ? AND is_active = 1 ORDER BY name`,
          [business.id]
        ),
      ])

      const setIds = setsData.map((set) => set.id)
      let itemsData: SetItem[] = []
      if (setIds.length) {
        const placeholders = setIds.map(() => '?').join(',')
        itemsData = await query<SetItem>(
          `SELECT si.*, p.name as product_name, p.quantity as product_quantity
           FROM set_items si
           JOIN products p ON si.product_id = p.id
           WHERE si.set_id IN (${placeholders})
           ORDER BY p.name`,
          setIds
        )
      }

      const itemsBySet = itemsData.reduce<Record<string, SetItem[]>>((acc, item) => {
        if (!acc[item.set_id]) acc[item.set_id] = []
        acc[item.set_id].push(item)
        return acc
      }, {})

      setSets(
        setsData.map((set) => ({
          ...set,
          items: itemsBySet[set.id] || [],
        }))
      )
      setEngineTypes(engineData)
      setProducts(productData)
    } catch (error) {
      console.error('Failed to load sets:', error)
    } finally {
      setLoading(false)
    }
  }

  const engineProducts = useMemo(() => {
    return products.filter((product) => product.engine_type_id === engineId)
  }, [products, engineId])

  const mainProduct = engineProducts.find((p) => p.type === 'main')
  const conrodProduct = engineProducts.find((p) => p.type === 'conrod')

  const openCreateModal = () => {
    setEngineId('')
    setSetName('')
    setSetPrice('0')
    setSelectedItems({})
    setShowModal(true)
  }

  const handleEngineChange = (value: string) => {
    setEngineId(value)
    const engine = engineTypes.find((e) => e.id === value)
    if (engine) {
      setSetName(`${engine.name} Set`)
    }
    setSelectedItems({})
  }

  useEffect(() => {
    if (!engineId) return
    const nextSelected: Record<string, SelectedItem> = {}
    if (mainProduct) {
      nextSelected[mainProduct.id] = { qty: 1, locked: true }
    }
    if (conrodProduct) {
      nextSelected[conrodProduct.id] = { qty: 1, locked: true }
    }
    setSelectedItems(nextSelected)
  }, [engineId, mainProduct?.id, conrodProduct?.id])

  const toggleItem = (productId: string) => {
    setSelectedItems((prev) => {
      if (prev[productId]) {
        if (prev[productId].locked) return prev
        const copy = { ...prev }
        delete copy[productId]
        return copy
      }
      return {
        ...prev,
        [productId]: { qty: 1 },
      }
    })
  }

  const updateItemQty = (productId: string, qty: number) => {
    if (qty < 1) return
    setSelectedItems((prev) => ({
      ...prev,
      [productId]: { ...prev[productId], qty },
    }))
  }

  const handleCreateSet = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!business || !engineId || !setName.trim()) return

    if (!mainProduct || !conrodProduct) {
      alert('Main and Conrod products must exist for this engine type.')
      return
    }

    const selected = Object.entries(selectedItems)
    if (!selected.some(([id]) => id === mainProduct.id) || !selected.some(([id]) => id === conrodProduct.id)) {
      alert('Main and Conrod must be included in every set.')
      return
    }

    const setId = uuid()
    const queries: { sql: string; params?: any[] }[] = [
      {
        sql: `INSERT INTO sets (id, business_id, engine_type_id, name, price)
              VALUES (?, ?, ?, ?, ?)`,
        params: [
          setId,
          business.id,
          engineId,
          setName.trim(),
          parseFloat(setPrice) || 0,
        ],
      },
    ]

    for (const [productId, item] of selected) {
      queries.push({
        sql: `INSERT INTO set_items (id, set_id, product_id, qty_required)
              VALUES (?, ?, ?, ?)`,
        params: [uuid(), setId, productId, item.qty || 1],
      })
    }

    try {
      await transaction(queries)

      // Emit sync event
      const selected = Object.entries(selectedItems)
      await emitSetCreated({
        setId,
        businessId: business.id,
        engineTypeId: engineId,
        name: setName.trim(),
        price: parseFloat(setPrice) || 0,
        items: selected.map(([productId, item]) => ({
          productId,
          qtyRequired: item.qty || 1,
        })),
        createdAt: new Date().toISOString(),
      })

      setShowModal(false)
      await loadData()
    } catch (error) {
      console.error('Failed to create set:', error)
      alert('Failed to create set.')
    }
  }

  const openEditModal = (set: ProductSet) => {
    setEditingSet(set)
    setEditName(set.name)
    setEditPrice(String(set.price))
  }

  const handleUpdateSet = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!business || !editingSet || !editName.trim()) return

    const nextPrice = parseFloat(editPrice) || 0

    try {
      await transaction([
        {
          sql: `UPDATE sets SET name = ?, price = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          params: [editName.trim(), nextPrice, editingSet.id],
        },
      ])

      await emitSetUpdated({
        setId: editingSet.id,
        businessId: business.id,
        engineTypeId: editingSet.engine_type_id,
        name: editName.trim(),
        price: nextPrice,
        isActive: editingSet.is_active,
        items: (editingSet.items || []).map((item) => ({
          productId: item.product_id,
          qtyRequired: item.qty_required,
        })),
      })

      setEditingSet(null)
      await loadData()
    } catch (error) {
      console.error('Failed to update set:', error)
      alert('Failed to update set.')
    }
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
          <h1 className="text-2xl font-bold text-gray-900">Product Sets</h1>
          <p className="text-gray-500">Manage bearing sets and bundles</p>
        </div>
        {isOwner && (
          <Button onClick={openCreateModal}>Create Set</Button>
        )}
      </div>

      <Card>
        {sets.length === 0 ? (
          <p className="text-gray-500 text-center py-8">No sets created yet.</p>
        ) : (
          <div className="space-y-4">
            {sets.map((set) => (
              <div key={set.id} className="border border-gray-200 rounded-lg p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-semibold text-gray-900">{set.name}</p>
                    <p className="text-sm text-gray-500">{set.engine_name || 'General Set'}</p>
                    <p className="text-sm font-medium text-gray-700 mt-0.5">{formatNaira(set.price)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-xs px-2 py-1 rounded-full ${set.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                      {set.is_active ? 'Active' : 'Inactive'}
                    </span>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => openEditModal(set)}
                        className="text-xs font-medium text-primary-600 hover:text-primary-700"
                      >
                        Edit
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm text-gray-600">
                  {(set.items || []).map((item) => (
                    <div key={item.id} className="flex items-center justify-between">
                      <span>{item.product_name}</span>
                      <span className="text-gray-500">x{item.qty_required}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal isOpen={showModal} onClose={() => setShowModal(false)} title="Create Set" size="lg">
        <form onSubmit={handleCreateSet} className="space-y-4">
          <Select
            label="Engine Type"
            value={engineId}
            onChange={(e) => handleEngineChange(e.target.value)}
            options={[
              { value: '', label: 'Select engine type' },
              ...engineTypes.map((engine) => ({ value: engine.id, label: engine.name })),
            ]}
          />

          <Input
            label="Set Name"
            value={setName}
            onChange={(e) => setSetName(e.target.value)}
            placeholder="Set name"
            required
          />

          <Input
            label="Set Price"
            type="number"
            min="0"
            step="0.01"
            value={setPrice}
            onChange={(e) => setSetPrice(e.target.value)}
            placeholder="0.00"
          />

          <div className="border border-gray-200 rounded-lg p-4 space-y-3">
            <p className="text-sm font-medium text-gray-700">Set Components</p>
            {engineId === '' ? (
              <p className="text-sm text-gray-500">Select an engine type to view components.</p>
            ) : (
              <div className="space-y-2">
                {engineProducts.map((product) => {
                  const selected = !!selectedItems[product.id]
                  const locked = selectedItems[product.id]?.locked
                  return (
                    <div key={product.id} className="flex items-center justify-between gap-3">
                      <label className="flex items-center gap-2 text-sm text-gray-700">
                        <input
                          type="checkbox"
                          checked={selected}
                          disabled={locked}
                          onChange={() => toggleItem(product.id)}
                        />
                        <span>{product.name}</span>
                      </label>
                      {selected && (
                        <input
                          type="number"
                          min="1"
                          value={selectedItems[product.id]?.qty ?? 1}
                          onChange={(e) => updateItemQty(product.id, parseInt(e.target.value))}
                          className="w-24 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowModal(false)}>
              Cancel
            </Button>
            <Button type="submit">Create Set</Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={!!editingSet} onClose={() => setEditingSet(null)} title="Edit Set" size="md">
        <form onSubmit={handleUpdateSet} className="space-y-4">
          <Input
            label="Set Name"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            placeholder="Set name"
            required
          />

          <Input
            label="Set Price"
            type="number"
            min="0"
            step="0.01"
            value={editPrice}
            onChange={(e) => setEditPrice(e.target.value)}
            placeholder="0.00"
          />

          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="secondary" onClick={() => setEditingSet(null)}>
              Cancel
            </Button>
            <Button type="submit">Save Changes</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
