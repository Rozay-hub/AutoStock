import { useEffect, useMemo, useRef, useState } from 'react'
import { v4 as uuid } from 'uuid'
import { Button, Card, Input, Modal } from '@/components/ui'
import { query, run } from '@/lib/db'
import { getCustomerBalance } from '@/lib/read-model'
import { useAuthStore } from '@/store/authStore'
import { emitCustomerBlocked, emitCustomerCreated, emitCustomerUpdated, emitPaymentRecorded } from '@/lib/sync-events'
import { useNavigate, useSearchParams } from 'react-router-dom'

type CustomerRow = {
  id: string
  business_id: string
  name: string
  phone: string | null
  business_name: string | null
  address: string | null
  is_active: number
  is_blocked: number
  credit_limit: number
  credit_balance: number
  created_at: string
  updated_at: string
  ledger_entries: number
}

type LedgerRow = {
  id: string
  entry_type: string
  amount: number
  balance_delta: number
  balance_after: number
  reference_type: string | null
  reference_id: string | null
  note: string | null
  created_at: string
}

type FormState = {
  id: string | null
  name: string
  phone: string
  businessName: string
  address: string
  creditLimit: string
}

const emptyForm: FormState = {
  id: null,
  name: '',
  phone: '',
  businessName: '',
  address: '',
  creditLimit: '0',
}

export function CustomersPage() {
  const { business, user } = useAuthStore()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const [rows, setRows] = useState<CustomerRow[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState<FormState>(emptyForm)
  const [editOpen, setEditOpen] = useState(false)
  const [ledgerOpen, setLedgerOpen] = useState(false)
  const [ledgerRows, setLedgerRows] = useState<LedgerRow[]>([])
  const [ledgerCustomerName, setLedgerCustomerName] = useState('')
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [paymentCustomer, setPaymentCustomer] = useState<CustomerRow | null>(null)
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('Cash')
  const [paymentNote, setPaymentNote] = useState('')
  const [paymentError, setPaymentError] = useState('')
  const paymentAmountInputRef = useRef<HTMLInputElement>(null)
  const outstandingFilterActive = searchParams.get('filter') === 'outstanding-credit'
  const outstandingRows = useMemo(
    () => rows.filter((r) => Number(r.credit_balance || 0) > 0),
    [rows]
  )
  const paymentOutstanding = useMemo(() => {
    if (!paymentCustomer) return 0
    const latest = rows.find((r) => r.id === paymentCustomer.id) || paymentCustomer
    return Number(latest.credit_balance || 0)
  }, [paymentCustomer, rows])

  useEffect(() => {
    void loadCustomers()
  }, [business?.id])

  const loadCustomers = async () => {
    if (!business?.id) return
    const data = await query<CustomerRow>(
      `SELECT c.*,
              COALESCE((SELECT COUNT(*) FROM customer_ledger cl WHERE cl.business_id = c.business_id AND cl.customer_id = c.id), 0) AS ledger_entries
       FROM customers c
       WHERE c.business_id = ?
       ORDER BY c.updated_at DESC, c.created_at DESC`,
      [business.id]
    )
    setRows(data)
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const baseRows = outstandingFilterActive
      ? (outstandingRows.length > 0 ? outstandingRows : rows)
      : rows
    if (!q) return baseRows
    return baseRows.filter((r) =>
      [r.name, r.phone || '', r.business_name || ''].some((v) => v.toLowerCase().includes(q))
    )
  }, [rows, search, outstandingFilterActive, outstandingRows])

  const openNew = () => {
    setEditing(emptyForm)
    setEditOpen(true)
  }

  const openEdit = (row: CustomerRow) => {
    setEditing({
      id: row.id,
      name: row.name,
      phone: row.phone || '',
      businessName: row.business_name || '',
      address: row.address || '',
      creditLimit: String(row.credit_limit ?? 0),
    })
    setEditOpen(true)
  }

  const saveCustomer = async () => {
    if (!business?.id) return
    const name = editing.name.trim()
    if (!name) {
      window.alert('Customer name is required.')
      return
    }
    const creditLimit = Number(editing.creditLimit || '0')
    const normalizedLimit = Number.isFinite(creditLimit) && creditLimit >= 0 ? creditLimit : 0
    const now = new Date().toISOString()
    setPaymentError('')
    setLoading(true)
    try {
      if (!editing.id) {
        const duplicate = await query<{ id: string }>(
          `SELECT id FROM customers
           WHERE business_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))
           LIMIT 1`,
          [business.id, name]
        )
        if (duplicate.length) {
          window.alert('Customer already exists for this business.')
          return
        }
        const id = uuid()
        await run(
          `INSERT INTO customers
            (id, business_id, name, phone, business_name, address, is_active, is_blocked, credit_limit, credit_balance, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, 0, ?, ?)`,
          [
            id,
            business.id,
            name,
            editing.phone.trim() || null,
            editing.businessName.trim() || null,
            editing.address.trim() || null,
            normalizedLimit,
            now,
            now,
          ]
        )
        await emitCustomerCreated({
          customerId: id,
          businessId: business.id,
          name,
          phone: editing.phone.trim() || null,
          businessName: editing.businessName.trim() || null,
          address: editing.address.trim() || null,
          creditLimit: normalizedLimit,
          isActive: true,
          isBlocked: false,
          createdAt: now,
          updatedAt: now,
        })
      } else {
        await run(
          `UPDATE customers
           SET name = ?, phone = ?, business_name = ?, address = ?, credit_limit = ?, updated_at = ?
           WHERE id = ? AND business_id = ?`,
          [
            name,
            editing.phone.trim() || null,
            editing.businessName.trim() || null,
            editing.address.trim() || null,
            normalizedLimit,
            now,
            editing.id,
            business.id,
          ]
        )
        const existing = rows.find((r) => r.id === editing.id)
        await emitCustomerUpdated({
          customerId: editing.id,
          businessId: business.id,
          name,
          phone: editing.phone.trim() || null,
          businessName: editing.businessName.trim() || null,
          address: editing.address.trim() || null,
          creditLimit: normalizedLimit,
          isActive: existing?.is_active !== 0,
          isBlocked: existing?.is_blocked === 1,
          updatedAt: now,
          clientLastSeenUpdatedAt: existing?.updated_at || null,
        })
      }
      setEditOpen(false)
      await loadCustomers()
    } finally {
      setLoading(false)
    }
  }

  const toggleBlocked = async (row: CustomerRow) => {
    if (!business?.id) return
    const nextBlocked = row.is_blocked === 1 ? 0 : 1
    const now = new Date().toISOString()
    await run(
      'UPDATE customers SET is_blocked = ?, updated_at = ? WHERE id = ? AND business_id = ?',
      [nextBlocked, now, row.id, business.id]
    )
    await emitCustomerBlocked({
      customerId: row.id,
      businessId: business.id,
      isBlocked: nextBlocked === 1,
      updatedAt: now,
    })
    await loadCustomers()
  }

  const viewLedger = async (row: CustomerRow) => {
    if (!business?.id) return
    const data = await query<LedgerRow>(
      `SELECT id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_at
       FROM customer_ledger
       WHERE business_id = ? AND customer_id = ?
       ORDER BY created_at DESC
       LIMIT 200`,
      [business.id, row.id]
    )
    setLedgerCustomerName(row.name)
    setLedgerRows(data)
    setLedgerOpen(true)
  }

  const openPayment = (row: CustomerRow) => {
    setPaymentCustomer(row)
    setPaymentAmount('')
    setPaymentMethod('Cash')
    setPaymentNote('')
    setPaymentError('')
    setPaymentOpen(true)
  }

  const handlePaymentAmountChange = (value: string) => {
    const normalized = value.replace(/[^0-9.]/g, '')
    const firstDot = normalized.indexOf('.')
    const sanitized = firstDot === -1
      ? normalized
      : `${normalized.slice(0, firstDot + 1)}${normalized.slice(firstDot + 1).replace(/\./g, '')}`

    if (!sanitized) {
      setPaymentAmount('')
      setPaymentError('')
      return
    }

    const numeric = Number(sanitized)
    if (Number.isFinite(numeric) && paymentOutstanding > 0 && numeric > paymentOutstanding) {
      setPaymentAmount(String(paymentOutstanding))
      setPaymentError(`Payment cannot exceed NGN ${paymentOutstanding.toLocaleString()}.`)
      return
    }

    setPaymentAmount(sanitized)
    setPaymentError('')
  }

  const recordPayment = async () => {
    if (!business?.id || !paymentCustomer || !user?.id) return
    const requested = Number(paymentAmount || '0')
    if (!Number.isFinite(requested) || requested <= 0) {
      setPaymentError('Enter a valid payment amount.')
      requestAnimationFrame(() => paymentAmountInputRef.current?.focus())
      return
    }

    const latest = rows.find((r) => r.id === paymentCustomer.id) || paymentCustomer
    const currentBalance = await getCustomerBalance(latest.id)
    if (currentBalance <= 0) {
      setPaymentError('Customer has no outstanding balance.')
      return
    }
    if (requested > currentBalance) {
      setPaymentError('Payment cannot exceed NGN ' + currentBalance.toLocaleString() + '.')
      requestAnimationFrame(() => paymentAmountInputRef.current?.focus())
      return
    }

    const appliedAmount = requested
    const nextBalance = Math.max(0, currentBalance - appliedAmount)
    const now = new Date().toISOString()
    const paymentId = uuid()
    setPaymentError('')
    setLoading(true)
    try {
      await run(
        `INSERT INTO payments (id, business_id, customer_id, amount, payment_method, note, recorded_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [paymentId, business.id, latest.id, appliedAmount, paymentMethod, paymentNote.trim() || null, user.id, now]
      )
      await run(
        'UPDATE customers SET credit_balance = ?, updated_at = ? WHERE id = ? AND business_id = ?',
        [nextBalance, now, latest.id, business.id]
      )
      await run(
        `INSERT INTO customer_ledger
          (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
         VALUES (?, ?, ?, 'payment', ?, ?, ?, 'payment', ?, ?, ?, ?)`,
        [uuid(), business.id, latest.id, appliedAmount, -appliedAmount, nextBalance, paymentId, paymentNote.trim() || 'Payment received', user.id, now]
      )
      await emitPaymentRecorded({
        paymentId,
        businessId: business.id,
        customerId: latest.id,
        customerName: latest.name,
        amount: appliedAmount,
        paymentMethod,
        note: paymentNote.trim() || null,
        recordedByUserId: user.id,
        createdAt: now,
      })
      await emitCustomerUpdated({
        customerId: latest.id,
        businessId: business.id,
        name: latest.name,
        phone: latest.phone,
        businessName: latest.business_name,
        address: latest.address,
        creditLimit: Number(latest.credit_limit || 0),
        creditBalance: nextBalance,
        isActive: latest.is_active !== 0,
        isBlocked: latest.is_blocked === 1,
        updatedAt: now,
        clientLastSeenUpdatedAt: latest.updated_at || null,
      })
      if (outstandingFilterActive && nextBalance <= 0 && outstandingRows.length <= 1) {
        setSearchParams({}, { replace: true })
      }
      setPaymentOpen(false)
      await loadCustomers()
    } catch (error: any) {
      console.error('Failed to record payment:', error)
      setPaymentError(`Failed to record payment. ${error?.message || 'Please try again.'}`)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Customers</h1>
        <p className="text-gray-500">Business-scoped customer profiles, status, and ledger balances.</p>
      </div>

      <Card>
        <div className="flex flex-col gap-3 md:flex-row md:items-end">
          <Input
            label="Search Customers"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, phone, business name"
          />
          {outstandingFilterActive && (
            <>
              {outstandingRows.length === 0 && (
                <p className="text-xs text-amber-700 md:mr-2">No outstanding credit left. Showing all customers.</p>
              )}
              <Button variant="secondary" onClick={() => setSearchParams({})}>
                Clear Outstanding Filter
              </Button>
            </>
          )}
          <Button onClick={openNew}>Add Customer</Button>
        </div>
      </Card>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="text-left py-3 px-2 text-sm font-medium text-gray-500">Name</th>
                <th className="text-left py-3 px-2 text-sm font-medium text-gray-500">Phone</th>
                <th className="text-left py-3 px-2 text-sm font-medium text-gray-500">Business</th>
                <th className="text-right py-3 px-2 text-sm font-medium text-gray-500">Credit Limit</th>
                <th className="text-right py-3 px-2 text-sm font-medium text-gray-500">Balance</th>
                <th className="text-center py-3 px-2 text-sm font-medium text-gray-500">Status</th>
                <th className="text-center py-3 px-2 text-sm font-medium text-gray-500">Ledger</th>
                <th className="text-right py-3 px-2 text-sm font-medium text-gray-500">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.id} className="border-b border-gray-100">
                  <td className="py-3 px-2 font-medium text-gray-900">{row.name}</td>
                  <td className="py-3 px-2 text-gray-700">{row.phone || '-'}</td>
                  <td className="py-3 px-2 text-gray-700">{row.business_name || '-'}</td>
                  <td className="py-3 px-2 text-right text-gray-700">₦{Number(row.credit_limit || 0).toLocaleString()}</td>
                  <td className={`py-3 px-2 text-right font-semibold ${Number(row.credit_balance || 0) > 0 ? 'text-red-600' : 'text-gray-700'}`}>
                    ₦{Number(row.credit_balance || 0).toLocaleString()}
                  </td>
                  <td className="py-3 px-2 text-center">
                    <span className={`rounded-full px-2 py-1 text-xs font-semibold ${row.is_blocked ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
                      {row.is_blocked ? 'Blocked' : 'Active'}
                    </span>
                  </td>
                  <td className="py-3 px-2 text-center text-sm text-gray-700">{row.ledger_entries}</td>
                  <td className="py-3 px-2 text-right">
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="secondary" onClick={() => viewLedger(row)}>Ledger</Button>
                      <Button size="sm" variant="secondary" onClick={() => openPayment(row)}>Record Payment</Button>
                      <Button size="sm" variant="secondary" onClick={() => openEdit(row)}>Edit</Button>
                      <Button size="sm" variant={row.is_blocked ? 'primary' : 'danger'} onClick={() => toggleBlocked(row)}>
                        {row.is_blocked ? 'Unblock' : 'Block'}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filtered.length === 0 && <p className="mt-4 text-sm text-gray-500">No customers found.</p>}
      </Card>

      <Modal
        isOpen={editOpen}
        onClose={() => setEditOpen(false)}
        title={editing.id ? 'Edit Customer' : 'Add Customer'}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditOpen(false)} disabled={loading}>
              Cancel
            </Button>
            <Button onClick={saveCustomer} loading={loading}>
              Save
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input label="Name" value={editing.name} onChange={(e) => setEditing((p) => ({ ...p, name: e.target.value }))} />
          <Input label="Phone" value={editing.phone} onChange={(e) => setEditing((p) => ({ ...p, phone: e.target.value }))} />
          <Input
            label="Business Name"
            value={editing.businessName}
            onChange={(e) => setEditing((p) => ({ ...p, businessName: e.target.value }))}
          />
          <Input
            label="Credit Limit"
            type="number"
            min={0}
            value={editing.creditLimit}
            onChange={(e) => setEditing((p) => ({ ...p, creditLimit: e.target.value }))}
          />
          <div className="md:col-span-2">
            <Input label="Address" value={editing.address} onChange={(e) => setEditing((p) => ({ ...p, address: e.target.value }))} />
          </div>
        </div>
      </Modal>

      <Modal isOpen={ledgerOpen} onClose={() => setLedgerOpen(false)} title={`Customer Ledger - ${ledgerCustomerName}`} size="xl">
        <div className="space-y-2">
          {ledgerRows.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`w-full text-left rounded-lg border border-gray-200 p-3 ${
                entry.reference_type === 'sale' && entry.reference_id ? 'hover:border-primary-200 hover:bg-primary-50/40' : ''
              }`}
              onClick={() => {
                if (entry.reference_type === 'sale' && entry.reference_id) {
                  setLedgerOpen(false)
                  navigate(`/sales/${entry.reference_id}`)
                }
              }}
            >
              <div className="flex items-center justify-between">
                <p className="font-semibold text-gray-900">{entry.entry_type}</p>
                <p className="text-xs text-gray-500">{new Date(entry.created_at).toLocaleString()}</p>
              </div>
              <p className="text-sm text-gray-700">
                Amount: ₦{Number(entry.amount || 0).toLocaleString()} | Delta: ₦{Number(entry.balance_delta || 0).toLocaleString()} | Balance: ₦{Number(entry.balance_after || 0).toLocaleString()}
              </p>
              {entry.reference_type === 'sale' && entry.reference_id && (
                <p className="text-xs text-primary-600 mt-1">Open sale transaction</p>
              )}
              {entry.note && <p className="text-xs text-gray-500 mt-1">{entry.note}</p>}
            </button>
          ))}
          {ledgerRows.length === 0 && <p className="text-sm text-gray-500">No ledger entries yet.</p>}
        </div>
      </Modal>

      <Modal
        isOpen={paymentOpen}
        onClose={() => setPaymentOpen(false)}
        title={`Record Payment${paymentCustomer ? ` - ${paymentCustomer.name}` : ''}`}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPaymentOpen(false)} disabled={loading}>
              Cancel
            </Button>
            <Button
              onClick={recordPayment}
              loading={loading}
              disabled={
                loading ||
                !Number.isFinite(Number(paymentAmount || '0')) ||
                Number(paymentAmount || '0') <= 0 ||
                (paymentOutstanding > 0 && Number(paymentAmount || '0') > paymentOutstanding)
              }
            >
              Save Payment
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            Outstanding balance: ₦{paymentOutstanding.toLocaleString()}
          </p>
          <Input
            ref={paymentAmountInputRef}
            label="Amount"
            type="number"
            min={0}
            max={paymentOutstanding > 0 ? paymentOutstanding : undefined}
            value={paymentAmount}
            onChange={(e) => handlePaymentAmountChange(e.target.value)}
            placeholder="Enter amount paid"
            error={paymentError || undefined}
            hint={paymentOutstanding > 0 ? `Maximum allowed: ₦${paymentOutstanding.toLocaleString()}` : undefined}
          />
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Method</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
            >
              <option value="Cash">Cash</option>
              <option value="Transfer">Transfer</option>
              <option value="POS">POS</option>
              <option value="Other">Other</option>
            </select>
          </div>
          <Input
            label="Note"
            value={paymentNote}
            onChange={(e) => setPaymentNote(e.target.value)}
            placeholder="Optional note"
          />
        </div>
      </Modal>
    </div>
  )
}

