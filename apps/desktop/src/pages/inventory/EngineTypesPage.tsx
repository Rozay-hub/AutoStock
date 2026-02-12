import { useEffect, useState } from 'react'
import { Button, Card, Input, Modal } from '@/components/ui'
import { query, run } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import type { EngineType } from '@/types'
import { v4 as uuid } from 'uuid'
import { emitEngineTypeCreated, emitEngineTypeDeactivated, emitProductCreated } from '@/lib/sync-events'

export function EngineTypesPage() {
  const { business } = useAuthStore()
  const [engineTypes, setEngineTypes] = useState<EngineType[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [newName, setNewName] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    loadEngineTypes()
  }, [business])

  const loadEngineTypes = async () => {
    if (!business) return
    try {
      const data = await query<EngineType>(
        'SELECT * FROM engine_types WHERE business_id = ? ORDER BY name',
        [business.id]
      )
      setEngineTypes(data)
    } catch (error) {
      console.error('Failed to load engine types:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!business || !newName.trim()) return

    setSaving(true)
    try {
      const engineId = uuid()
      const engineName = newName.trim().toUpperCase()
      await run(
        'INSERT INTO engine_types (id, business_id, name) VALUES (?, ?, ?)',
        [engineId, business.id, engineName]
      )

      // Auto-create Main and Conrod products for this engine type
      const mainProductId = uuid()
      const conrodProductId = uuid()
      const now = new Date().toISOString()

      await run(
        `INSERT INTO products (id, business_id, engine_type_id, name, type, price, quantity)
         VALUES (?, ?, ?, ?, 'main', 0, 0)`,
        [mainProductId, business.id, engineId, `${engineName} Main`]
      )
      await run(
        `INSERT INTO products (id, business_id, engine_type_id, name, type, price, quantity)
         VALUES (?, ?, ?, ?, 'conrod', 0, 0)`,
        [conrodProductId, business.id, engineId, `${engineName} Conrod`]
      )

      // Emit sync events
      await emitEngineTypeCreated({ engineTypeId: engineId, businessId: business.id, name: engineName, createdAt: now })
      await emitProductCreated({ productId: mainProductId, businessId: business.id, engineTypeId: engineId, name: `${engineName} Main`, type: 'main', price: 0, costPrice: 0, quantity: 0, isActive: true, createdAt: now })
      await emitProductCreated({ productId: conrodProductId, businessId: business.id, engineTypeId: engineId, name: `${engineName} Conrod`, type: 'conrod', price: 0, costPrice: 0, quantity: 0, isActive: true, createdAt: now })

      await loadEngineTypes()
      setShowModal(false)
      setNewName('')
    } catch (error) {
      console.error('Failed to add engine type:', error)
    } finally {
      setSaving(false)
    }
  }

  const toggleActive = async (engine: EngineType) => {
    try {
      const newActive = engine.is_active ? 0 : 1
      await run(
        'UPDATE engine_types SET is_active = ? WHERE id = ?',
        [newActive, engine.id]
      )

      if (newActive === 0) {
        await emitEngineTypeDeactivated({ engineTypeId: engine.id, businessId: business!.id })
      }

      await loadEngineTypes()
    } catch (error) {
      console.error('Failed to toggle engine type:', error)
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center h-64">
      <div className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
    </div>
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Engine Types</h1>
          <p className="text-gray-500">Manage engine bearing types (e.g., 1AZ, 2GR, 4G63)</p>
        </div>
        <Button onClick={() => setShowModal(true)}>Add Engine Type</Button>
      </div>

      <Card>
        {engineTypes.length === 0 ? (
          <p className="text-gray-500 text-center py-8">No engine types yet. Add your first one!</p>
        ) : (
          <div className="space-y-2">
            {engineTypes.map((engine) => (
              <div
                key={engine.id}
                className={`flex items-center justify-between p-4 rounded-lg border ${
                  engine.is_active ? 'bg-white border-gray-200' : 'bg-gray-50 border-gray-200'
                }`}
              >
                <div>
                  <span className={`font-medium ${!engine.is_active && 'text-gray-400'}`}>
                    {engine.name}
                  </span>
                  {!engine.is_active && (
                    <span className="ml-2 text-xs text-gray-400">(Inactive)</span>
                  )}
                </div>
                <Button
                  size="sm"
                  variant={engine.is_active ? 'secondary' : 'primary'}
                  onClick={() => toggleActive(engine)}
                >
                  {engine.is_active ? 'Deactivate' : 'Activate'}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal isOpen={showModal} onClose={() => setShowModal(false)} title="Add Engine Type" size="sm">
        <form onSubmit={handleAdd} className="space-y-4">
          <Input
            label="Engine Type Name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="e.g., 1AZ, 2GR, K24"
            required
          />
          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setShowModal(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>Add</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
