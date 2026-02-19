import { useEffect, useState } from 'react'
import { Button, Card, Input } from '@/components/ui'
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
      window.alert('Cannot deactivate label with active stock.')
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
        <h1 className="text-2xl font-bold text-gray-900">Variant Labels</h1>
        <p className="text-gray-500">Manage bearing sizes used across products and sets.</p>
      </div>

      <Card>
        <div className="flex gap-3 items-end">
          <Input
            label="Add Size Label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="STD, 0.25, 0.50..."
          />
          <Button onClick={addLabel} loading={loading}>Add</Button>
        </div>
      </Card>

      <Card>
        <div className="space-y-2">
          {rows.map((row) => (
            <div key={row.id} className="flex items-center justify-between rounded-lg border border-gray-200 px-4 py-3">
              <div>
                <p className="font-semibold text-gray-900">{row.label}</p>
                <p className="text-xs text-gray-500">{row.is_active ? 'Active' : 'Inactive'}</p>
              </div>
              <Button
                size="sm"
                variant={row.is_active ? 'danger' : 'secondary'}
                onClick={() => deactivateLabel(row)}
                disabled={!row.is_active}
              >
                {row.is_active ? 'Deactivate' : 'Inactive'}
              </Button>
            </div>
          ))}
          {rows.length === 0 && <p className="text-sm text-gray-500">No variant labels yet.</p>}
        </div>
      </Card>
    </div>
  )
}
