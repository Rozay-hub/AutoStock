import { useState, useEffect } from 'react'
import { Button, Card, Input } from '@/components/ui'
import { run } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'

export function BusinessSettingsPage() {
  const { business, refreshUser } = useAuthStore()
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

  useEffect(() => {
    if (business) {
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
    }
  }, [business])

  const isDirty = JSON.stringify(formData) !== JSON.stringify(initialData)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!business) return

    setSaving(true)
    try {
      await run(
        `UPDATE businesses SET name = ?, address_street = ?, address_city = ?, address_state = ?, phone = ?, email = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [formData.name, formData.address_street, formData.address_city, formData.address_state, formData.phone, formData.email, business.id]
      )
      setInitialData(formData)
      await refreshUser()
      alert('Settings saved!')
    } catch (error) {
      console.error('Failed to save:', error)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Business Settings</h1>
        <p className="text-gray-500">Update your business information</p>
      </div>

      <Card>
        <form onSubmit={handleSubmit} className="space-y-4 max-w-lg">
          <Input
            label="Business Name"
            value={formData.name}
            onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
            required
          />
          <Input
            label="Street Address"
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
            label="Phone Number"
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
            Save Changes
          </Button>
        </form>
      </Card>
    </div>
  )
}
