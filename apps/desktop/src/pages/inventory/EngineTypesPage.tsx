import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Empty, PageHeader, PageLoading } from '@/components/ui'
import { query, run } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import type { EngineType } from '@/types'
import { emitEngineTypeDeactivated } from '@/lib/sync-events'
import { addEngineWithParts } from '@/lib/engines'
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
      await addEngineWithParts(business.id, engineModel)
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
