import { useState, useEffect } from 'react'
import { Button, Card, Input } from '@/components/ui'
import { run, query } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import { emitBusinessUpdated, emitSettingsUpdated } from '@/lib/sync-events'

export function BusinessSettingsPage() {
  const { business, refreshUser } = useAuthStore()
  const [hydratedBusinessId, setHydratedBusinessId] = useState<string | null>(null)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)
  const [formData, setFormData] = useState({
    name: '',
    address_street: '',
    address_city: '',
    address_state: '',
    phone: '',
    email: '',
  })
  const [initialData, setInitialData] = useState({
    name: '',
    address_street: '',
    address_city: '',
    address_state: '',
    phone: '',
    email: '',
  })
  const [saving, setSaving] = useState(false)
  const [allowOversell, setAllowOversell] = useState(false)
  const [oversellLoading, setOversellLoading] = useState(false)
  const isDirty = JSON.stringify(formData) !== JSON.stringify(initialData)

  useEffect(() => {
    if (!business) return
    if (hydratedBusinessId === business.id) return

    const next = {
      name: business.name || '',
      address_street: business.address_street || '',
      address_city: business.address_city || '',
      address_state: business.address_state || '',
      phone: business.phone || '',
      email: business.email || '',
    }
    setFormData(next)
    setInitialData(next)
    setHydratedBusinessId(business.id)

    // Load allow_oversell
    query<{ allow_oversell: number }>('SELECT allow_oversell FROM businesses WHERE id = ?', [business.id])
      .then((rows) => {
        setAllowOversell(rows[0]?.allow_oversell === 1)
      })
      .catch(() => {})
  }, [business, hydratedBusinessId])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!business) return

    setSaving(true)
    setSaveMessage(null)
    try {
      await run(
        `UPDATE businesses SET name = ?, address_street = ?, address_city = ?, address_state = ?, phone = ?, email = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [formData.name, formData.address_street, formData.address_city, formData.address_state, formData.phone, formData.email, business.id]
      )
      await emitBusinessUpdated({
        businessId: business.id,
        name: formData.name,
        addressStreet: formData.address_street,
        addressCity: formData.address_city,
        addressState: formData.address_state,
        phone: formData.phone,
        email: formData.email,
        updatedAt: new Date().toISOString(),
      })
      setInitialData(formData)
      setSaveMessage('Settings saved.')
      setTimeout(() => setSaveMessage(null), 2500)
      void refreshUser()
    } catch (error) {
      console.error('Failed to save:', error)
      setSaveMessage('Failed to save settings.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="display text-[28px] font-semibold leading-[1.1] text-ink-600">Business</h1>
        <p className="mt-1 text-[13px] text-paper-500">Name, address and contact details printed on receipts.</p>
      </div>

      <Card>
        <form onSubmit={handleSubmit} className="space-y-4 max-w-lg">
          <Input
            label="Business name"
            value={formData.name}
            onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
            required
          />
          <Input
            label="Street address"
            value={formData.address_street}
            onChange={(e) => setFormData((prev) => ({ ...prev, address_street: e.target.value }))}
          />
          <div className="grid grid-cols-2 gap-4">
            <Input
              label="City"
              value={formData.address_city}
              onChange={(e) => setFormData((prev) => ({ ...prev, address_city: e.target.value }))}
            />
            <Input
              label="State"
              value={formData.address_state}
              onChange={(e) => setFormData((prev) => ({ ...prev, address_state: e.target.value }))}
            />
          </div>
          <Input
            label="Phone number"
            value={formData.phone}
            onChange={(e) => setFormData((prev) => ({ ...prev, phone: e.target.value }))}
          />
          <Input
            label="Email"
            type="email"
            value={formData.email}
            onChange={(e) => setFormData((prev) => ({ ...prev, email: e.target.value }))}
          />
          <Button type="submit" loading={saving} disabled={!isDirty}>
            Save changes
          </Button>
          {saveMessage && (
            <p className="text-sm text-gray-600">{saveMessage}</p>
          )}
        </form>
      </Card>

      <Card>
        <div className="max-w-lg">
          <h2 className="text-[15px] font-semibold text-ink-600">Selling below zero</h2>
          <p className="text-sm text-gray-500 mt-1">Turn this on if your stock counts aren't accurate yet and staff must still be able to sell. Stock check will show what went below zero.</p>
          <label className="flex items-center gap-3 mt-3 cursor-pointer">
            <input
              type="checkbox"
              checked={allowOversell}
              disabled={oversellLoading}
              onChange={async (e) => {
                if (!business) return
                const nextVal = e.target.checked
                setOversellLoading(true)
                try {
                  await run('UPDATE businesses SET allow_oversell = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [nextVal ? 1 : 0, business.id])
                  await emitSettingsUpdated({ businessId: business.id, allowOversell: nextVal })
                  setAllowOversell(nextVal)
                } catch (err) {
                  console.error('Failed to update oversell setting:', err)
                } finally {
                  setOversellLoading(false)
                }
              }}
              className="w-5 h-5 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
            />
            <span className="text-sm text-gray-700">
              Let a sale go through when the size shows none in stock
            </span>
          </label>
        </div>
      </Card>

    </div>
  )
}
