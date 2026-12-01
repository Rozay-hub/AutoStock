import { useEffect, useState } from 'react'
import { Button, Input } from '@/components/ui'
import { query, run } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import { v4 as uuid } from 'uuid'
import { emitVariantLabelCreated, emitVariantLabelDeactivated } from '@/lib/sync-events'

type VariantLabelRow = {
  id: string
  business_id: string
  label: string
  numeric_value: number | null
  is_active: number
  created_at: string
}

export function VariantLabelsPage() {
  const { business } = useAuthStore()
  const [rows, setRows] = useState<VariantLabelRow[]>([])
  const [label, setLabel] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    void loadRows()
  }, [business?.id])

  const loadRows = async () => {
    if (!business?.id) return
    const data = await query<VariantLabelRow>(
      `SELECT id, business_id, label, numeric_value, is_active, created_at
       FROM business_variant_labels
       WHERE business_id = ?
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
    setRows(data)
  }

  const addLabel = async () => {
    if (!business?.id) return
    const normalized = label.trim().toUpperCase()
    if (!normalized) return
    const numeric = normalized === 'STD' ? null : Number(normalized)
    const id = uuid()
    setLoading(true)
    try {
      await run(
        `INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active)
         VALUES (?, ?, ?, ?, 1)`,
        [id, business.id, normalized, Number.isFinite(numeric) ? numeric : null]
      )
      await emitVariantLabelCreated({
        id,
        businessId: business.id,
        label: normalized,
        numericValue: Number.isFinite(numeric) ? numeric : null,
      })
      setLabel('')
      await loadRows()
    } finally {
      setLoading(false)
    }
  }

  const deactivateLabel = async (row: VariantLabelRow) => {
    if (!business?.id || row.is_active === 0) return
    const used = await query<{ c: number }>(
      `SELECT COUNT(*) as c
       FROM product_variants
       WHERE business_id = ? AND label = ? AND quantity > 0`,
      [business.id, row.label]
    )
    if ((used[0]?.c || 0) > 0) {
      window.alert(`Some parts still have ${row.label} in stock. Sell or move that stock first, then hide the size.`)
      return
    }
    await run(
      'UPDATE business_variant_labels SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [row.id]
    )
    await emitVariantLabelDeactivated({
      businessId: business.id,
      label: row.label,
    })
    await loadRows()
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="display text-[28px] font-semibold leading-[1.1] text-ink-600">Sizes</h1>
        <p className="mt-1 text-[13px] text-paper-500">The undersizes your parts come in, e.g. STD, 0.25, 0.50.</p>
      </div>

      <div className="max-w-xl">
        <div className="mb-4 flex items-end gap-2">
          <Input
            label="Add a size"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void addLabel()
            }}
            placeholder="e.g. 1.25"
          />
          <Button onClick={addLabel} loading={loading}>Add</Button>
        </div>

        <div className="rounded-lg border border-border bg-surface-panel px-4">
          {rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-paper-500">No sizes yet.</p>
          ) : (
            <table className="ledger">
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className={`group ${row.is_active ? '' : 'opacity-55'}`}>
                    <td className="num !pl-0 font-semibold text-ink-600">{row.label}</td>
                    <td className="text-[13px] text-paper-500">{row.is_active ? 'Offered' : 'Hidden'}</td>
                    <td className="!pr-0 text-right">
                      {row.is_active && (
                        <button
                          onClick={() => deactivateLabel(row)}
                          className="invisible rounded px-2 py-1 text-[13px] text-paper-500 hover:bg-paper-100 hover:text-ink-600 group-hover:visible"
                          title="Stop offering this size on new parts. Only possible when none is in stock."
                        >
                          Hide
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}
