import { useState, useEffect } from 'react'
import { Button, Card, Input } from '@/components/ui'
import { run, getOne } from '@/lib/db'
import { emitPaymentDetailsUpdated } from '@/lib/sync-events'
import { useAuthStore } from '@/store/authStore'
import type { PaymentDetails } from '@/types'

export function PaymentSettingsPage() {
  const { business } = useAuthStore()
  const [hydratedBusinessId, setHydratedBusinessId] = useState<string | null>(null)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)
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
  const isDirty = JSON.stringify(formData) !== JSON.stringify(initialData)

  useEffect(() => {
    if (!business) return
    if (hydratedBusinessId === business.id) return
    loadPaymentDetails()
  }, [business, hydratedBusinessId])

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
        setHydratedBusinessId(business.id)
      }
    } catch (error) {
      console.error('Failed to load payment details:', error)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!business) return

    setSaving(true)
    setSaveMessage(null)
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
      await emitPaymentDetailsUpdated({
        businessId: business.id,
        bankName: formData.bank_name,
        accountName: formData.account_name,
        accountNumber: formData.account_number,
        notes: formData.notes,
      })
      setInitialData(formData)
      setSaveMessage('Payment details saved.')
      setTimeout(() => setSaveMessage(null), 2500)
    } catch (error) {
      console.error('Failed to save:', error)
      setSaveMessage('Failed to save payment details.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="display text-[28px] font-semibold leading-[1.1] text-ink-600">Payment details</h1>
        <p className="mt-1 text-[13px] text-paper-500">The bank account printed on receipts, for customers paying by transfer.</p>
      </div>

      <Card>
        <form onSubmit={handleSubmit} className="space-y-4 max-w-lg">
          <Input
            label="Bank name"
            value={formData.bank_name}
            onChange={(e) => setFormData((prev) => ({ ...prev, bank_name: e.target.value }))}
            placeholder="e.g., First Bank"
          />
          <Input
            label="Account name"
            value={formData.account_name}
            onChange={(e) => setFormData((prev) => ({ ...prev, account_name: e.target.value }))}
            placeholder="Account holder name"
          />
          <Input
            label="Account number"
            value={formData.account_number}
            onChange={(e) => setFormData((prev) => ({ ...prev, account_number: e.target.value }))}
            placeholder="10-digit account number"
          />
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Additional notes</label>
            <textarea
              value={formData.notes}
              onChange={(e) => setFormData((prev) => ({ ...prev, notes: e.target.value }))}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              rows={3}
              placeholder="Any additional payment instructions"
            />
          </div>
          <Button type="submit" loading={saving} disabled={!isDirty}>
            Save changes
          </Button>
          {saveMessage && (
            <p className="text-sm text-gray-600">{saveMessage}</p>
          )}
        </form>
      </Card>
    </div>
  )
}
