import { useState, useEffect } from 'react'
import { Button, Card, Input } from '@/components/ui'
import { run, getOne } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import type { PaymentDetails } from '@/types'

export function PaymentSettingsPage() {
  const { business } = useAuthStore()
  const [formData, setFormData] = useState({
    bank_name: '',
    account_name: '',
    account_number: '',
    notes: '',
  })
  const [initialData, setInitialData] = useState({
    bank_name: '',
    account_name: '',
    account_number: '',
    notes: '',
  })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    loadPaymentDetails()
  }, [business])

  const loadPaymentDetails = async () => {
    if (!business) return
    try {
      const data = await getOne<PaymentDetails>(
        'SELECT * FROM payment_details WHERE business_id = ?',
        [business.id]
      )
      if (data) {
        const next = {
          bank_name: data.bank_name || '',
          account_name: data.account_name || '',
          account_number: data.account_number || '',
          notes: data.notes || '',
        }
        setFormData(next)
        setInitialData(next)
      }
    } catch (error) {
      console.error('Failed to load payment details:', error)
    }
  }

  const isDirty = JSON.stringify(formData) !== JSON.stringify(initialData)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!business) return

    setSaving(true)
    try {
      await run(
        `INSERT INTO payment_details (id, business_id, bank_name, account_name, account_number, notes, updated_at)
         VALUES (hex(randomblob(16)), ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(business_id) DO UPDATE SET
           bank_name = excluded.bank_name,
           account_name = excluded.account_name,
           account_number = excluded.account_number,
           notes = excluded.notes,
           updated_at = CURRENT_TIMESTAMP`,
        [business.id, formData.bank_name, formData.account_name, formData.account_number, formData.notes]
      )
      setInitialData(formData)
      alert('Payment details saved!')
    } catch (error) {
      console.error('Failed to save:', error)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Payment Details</h1>
        <p className="text-gray-500">Bank details shown on invoices</p>
      </div>

      <Card>
        <form onSubmit={handleSubmit} className="space-y-4 max-w-lg">
          <Input
            label="Bank Name"
            value={formData.bank_name}
            onChange={(e) => setFormData((prev) => ({ ...prev, bank_name: e.target.value }))}
            placeholder="e.g., First Bank"
          />
          <Input
            label="Account Name"
            value={formData.account_name}
            onChange={(e) => setFormData((prev) => ({ ...prev, account_name: e.target.value }))}
            placeholder="Account holder name"
          />
          <Input
            label="Account Number"
            value={formData.account_number}
            onChange={(e) => setFormData((prev) => ({ ...prev, account_number: e.target.value }))}
            placeholder="10-digit account number"
          />
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Additional Notes</label>
            <textarea
              value={formData.notes}
              onChange={(e) => setFormData((prev) => ({ ...prev, notes: e.target.value }))}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              rows={3}
              placeholder="Any additional payment instructions"
            />
          </div>
          <Button type="submit" loading={saving} disabled={!isDirty}>
            Save Changes
          </Button>
        </form>
      </Card>
    </div>
  )
}
