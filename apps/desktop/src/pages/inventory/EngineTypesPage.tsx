import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Empty, PageHeader, PageLoading } from '@/components/ui'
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
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    loadEngineTypes()
  }, [business])

  const loadEngineTypes = async () => {
    if (!business) return
    try {
      const data = await query<EngineType & { part_count: number; piece_count: number }>(
        `SELECT e.*,
                (SELECT COUNT(*) FROM products p WHERE p.engine_type_id = e.id AND p.is_active = 1) AS part_count,
                (SELECT COALESCE(SUM(p.quantity), 0) FROM products p WHERE p.engine_type_id = e.id AND p.is_active = 1) AS piece_count
         FROM engine_types e
         WHERE e.business_id = ?
         ORDER BY e.is_active DESC, e.name`,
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
    return <PageLoading />
  }

  return (
    <div className="mx-auto max-w-[980px]">
      <PageHeader
        title="Engines"
        meta="The engine codes your parts are grouped under, e.g. 1KZ-TE, 4JB1."
        actions={<Button onClick={() => setShowModal(true)} loading={saving}>Add engine</Button>}
      />

      <div className="rounded-lg border border-border bg-surface-panel px-4">
        {engineTypes.length === 0 ? (
          <Empty action={<Button onClick={() => setShowModal(true)}>Add your first engine</Button>}>No engines yet.</Empty>
        ) : (
          <table className="ledger">
            <thead>
              <tr>
                <th className="!pl-0">Engine</th>
                <th className="!text-right">Parts</th>
                <th className="!text-right">Pieces</th>
                <th className="!pr-0" />
              </tr>
            </thead>
            <tbody>
              {(engineTypes as Array<EngineType & { part_count?: number; piece_count?: number }>).map((engine) => (
                <tr key={engine.id} className={`group ${engine.is_active ? '' : 'opacity-55'}`}>
                  <td className="!pl-0">
                    <span className="font-medium text-ink-600">{engine.name}</span>
                    {!engine.is_active && <span className="tag ml-2">Hidden</span>}
                  </td>
                  <td className="fig text-paper-600">{engine.part_count ?? 0}</td>
                  <td className="fig text-ink-600">{engine.piece_count ?? 0}</td>
                  <td className="!pr-0 text-right text-[13px]">
                    {engine.is_active && (
                      <Link to={`/inventory/products?engine=${encodeURIComponent(engine.name)}`} className="rounded px-2 py-1 text-paper-600 hover:bg-paper-100 hover:text-ink-600">
                        Parts
                      </Link>
                    )}
                    <button
                      onClick={() => toggleActive(engine)}
                      className={`rounded px-2 py-1 ${engine.is_active ? 'invisible text-paper-500 hover:bg-paper-100 hover:text-ink-600 group-hover:visible' : 'font-medium text-ink-600 hover:bg-paper-100'}`}
                      title={engine.is_active ? 'Hide this engine from lists. Its parts stay.' : undefined}
                    >
                      {engine.is_active ? 'Hide' : 'Show again'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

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
