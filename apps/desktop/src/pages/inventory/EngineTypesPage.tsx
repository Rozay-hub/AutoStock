import { useEffect, useState } from 'react'
import { Button, Card } from '@/components/ui'
import { query, run } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import type { EngineType } from '@/types'
import { v4 as uuid } from 'uuid'
import { emitEngineTypeCreated, emitEngineTypeDeactivated, emitProductCreated, emitProductVariantCreated, emitSetCreated } from '@/lib/sync-events'
import { EnginePickerModal } from '@/components/EnginePickerModal'

export function EngineTypesPage() {
  const { business } = useAuthStore()
  const [engineTypes, setEngineTypes] = useState<EngineType[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [_saving, setSaving] = useState(false)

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

  const handleAdd = async (engineModel: string, _manufacturer: string) => {
    if (!business || !engineModel.trim()) return

    setSaving(true)
    try {
      const engineId = uuid()
      const engineName = engineModel.trim().toUpperCase()
      const defaultLabels: Array<{ label: string; numeric: number | null }> = [
        { label: 'STD', numeric: null },
        { label: '0.25', numeric: 0.25 },
        { label: '0.50', numeric: 0.5 },
        { label: '0.75', numeric: 0.75 },
        { label: '1.00', numeric: 1.0 },
      ]
      for (const entry of defaultLabels) {
        await run(
          `INSERT OR IGNORE INTO business_variant_labels
            (id, business_id, label, numeric_value, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
          [uuid(), business.id, entry.label, entry.numeric]
        )
      }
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

      const labels = await query<{ label: string; numeric_value: number | null }>(
        `SELECT label, numeric_value
         FROM business_variant_labels
         WHERE business_id = ? AND is_active = 1`,
        [business.id]
      )
      const variantRows = labels.length
        ? labels
        : [{ label: 'STD', numeric_value: null }]
      const existingMain = await query<{ label: string }>(
        'SELECT label FROM product_variants WHERE business_id = ? AND product_id = ?',
        [business.id, mainProductId]
      )
      const existingConrod = await query<{ label: string }>(
        'SELECT label FROM product_variants WHERE business_id = ? AND product_id = ?',
        [business.id, conrodProductId]
      )
      const existingMainSet = new Set(existingMain.map((v) => v.label))
      const existingConrodSet = new Set(existingConrod.map((v) => v.label))
      for (const row of variantRows) {
        if (!existingMainSet.has(row.label)) {
          const mainVariantId = uuid()
          await run(
            `INSERT OR IGNORE INTO product_variants
              (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active)
             VALUES (?, ?, ?, ?, ?, NULL, 0, 1)`,
            [mainVariantId, business.id, mainProductId, row.label, row.numeric_value ?? null]
          )
          await emitProductVariantCreated({
            variantId: mainVariantId,
            businessId: business.id,
            productId: mainProductId,
            label: row.label,
            numericValue: row.numeric_value,
            quantity: 0,
            isActive: true,
            createdAt: now,
          })
        }
        if (!existingConrodSet.has(row.label)) {
          const conrodVariantId = uuid()
          await run(
            `INSERT OR IGNORE INTO product_variants
              (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active)
             VALUES (?, ?, ?, ?, ?, NULL, 0, 1)`,
            [conrodVariantId, business.id, conrodProductId, row.label, row.numeric_value ?? null]
          )
          await emitProductVariantCreated({
            variantId: conrodVariantId,
            businessId: business.id,
            productId: conrodProductId,
            label: row.label,
            numericValue: row.numeric_value,
            quantity: 0,
            isActive: true,
            createdAt: now,
          })
        }
      }

      // Auto-create Set since both Main and Conrod now exist
      const setId = uuid()
      await run(
        `INSERT INTO sets (id, business_id, engine_type_id, name, price) VALUES (?, ?, ?, ?, 0)`,
        [setId, business.id, engineId, `${engineName} Set`]
      )
      await run(
        `INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, 1)`,
        [uuid(), setId, mainProductId]
      )
      await run(
        `INSERT INTO set_items (id, set_id, product_id, qty_required) VALUES (?, ?, ?, 1)`,
        [uuid(), setId, conrodProductId]
      )

      // Emit sync events
      await emitEngineTypeCreated({ engineTypeId: engineId, businessId: business.id, name: engineName, createdAt: now })
      await emitProductCreated({ productId: mainProductId, businessId: business.id, engineTypeId: engineId, name: `${engineName} Main`, type: 'main', price: 0, costPrice: 0, quantity: 0, isActive: true, createdAt: now })
      await emitProductCreated({ productId: conrodProductId, businessId: business.id, engineTypeId: engineId, name: `${engineName} Conrod`, type: 'conrod', price: 0, costPrice: 0, quantity: 0, isActive: true, createdAt: now })
      await emitSetCreated({
        setId, businessId: business.id, engineTypeId: engineId,
        name: `${engineName} Set`, price: 0,
        items: [
          { productId: mainProductId, qtyRequired: 1 },
          { productId: conrodProductId, qtyRequired: 1 },
        ],
        createdAt: now,
      })

      await loadEngineTypes()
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

      <EnginePickerModal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        existingNames={engineTypes.map((e) => e.name)}
        onSelect={(engineModel, manufacturer) => {
          handleAdd(engineModel, manufacturer)
          setShowModal(false)
        }}
      />
    </div>
  )
}
