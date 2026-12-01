import { useEffect, useMemo, useRef, useState } from 'react'
import { v4 as uuid } from 'uuid'
import { Button, Empty, Input, Menu, Modal, PageHeader, Segmented } from '@/components/ui'
import { formatNaira } from '@/lib/currency'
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
      setPaymentError(`Payment cannot exceed NGN ${paymentOutstanding.toLocaleString('en-NG')}.`)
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
      setPaymentError('Payment cannot exceed NGN ' + currentBalance.toLocaleString('en-NG') + '.')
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
        clientLastSeenUpdatedAt: now,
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

  const owingRows = rows.filter((r) => Number(r.credit_balance || 0) > 0)
  const owedTotal = owingRows.reduce((sum, r) => sum + Number(r.credit_balance || 0), 0)

  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader
        title="Customers & credit"
        meta={
          <>
            <span className="num text-ink-600">{rows.length}</span> customers
            {owingRows.length > 0 && (
              <>
                {' · '}
                <span className="num font-semibold text-ink-600">{formatNaira(owedTotal)}</span> owed by {owingRows.length}
              </>
            )}
          </>
        }
        actions={<Button onClick={openNew}>Add customer</Button>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Name, phone or business"
          className="h-9 w-full max-w-sm rounded-md border border-border-strong bg-surface-panel px-3 text-sm"
        />
        <Segmented
          value={outstandingFilterActive ? 'owing' : 'all'}
          onChange={(v) => setSearchParams(v === 'owing' ? { filter: 'outstanding-credit' } : {})}
          options={[
            { value: 'all', label: 'Everyone' },
            { value: 'owing', label: <>Owing <span className="num ml-1 opacity-60">{owingRows.length}</span></> },
          ]}
        />
        {outstandingFilterActive && outstandingRows.length === 0 && (
          <span className="text-[12.5px] text-paper-500">Nobody owes anything right now.</span>
        )}
      </div>

      <div className="rounded-lg border border-border bg-surface-panel px-4">
        {filtered.length === 0 ? (
          <Empty action={rows.length === 0 ? <Button onClick={openNew}>Add your first customer</Button> : undefined}>
            {rows.length === 0 ? 'No customers yet. They are added automatically when you name one on a sale.' : 'No customer matches that search.'}
          </Empty>
        ) : (
          <table className="ledger">
            <thead>
              <tr>
                <th className="!pl-0">Customer</th>
                <th>Phone</th>
                <th className="!text-right">Owes</th>
                <th className="!text-right">Limit</th>
                <th className="!pr-0" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const balance = Number(row.credit_balance || 0)
                const limit = Number(row.credit_limit || 0)
                const nearLimit = limit > 0 && balance / limit >= 0.8
                return (
                  <tr key={row.id} className="is-link group" onClick={() => viewLedger(row)}>
                    <td className="!pl-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-ink-600">{row.name}</span>
                        {row.is_blocked ? <span className="tag tag-bad">Blocked</span> : null}
                      </div>
                      {row.business_name && <p className="mt-0.5 text-[12px] text-paper-500">{row.business_name}</p>}
                    </td>
                    <td className="num text-[13px] text-paper-600">{row.phone || '—'}</td>
                    <td className={`fig font-semibold ${balance > 0 ? (nearLimit ? 'text-red-500' : 'text-ink-600') : 'text-paper-400'}`}>
                      {balance > 0 ? formatNaira(balance) : '—'}
                    </td>
                    <td className="fig text-[13px] text-paper-500">{limit > 0 ? formatNaira(limit) : 'No limit'}</td>
                    <td className="!pr-0 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {balance > 0 && (
                          <button
                            className="rounded px-2 py-1 text-[13px] font-medium text-ink-600 hover:bg-paper-100"
                            onClick={() => openPayment(row)}
                          >
                            Record payment
                          </button>
                        )}
                        <div className="invisible group-hover:visible">
                          <Menu
                            compact
                            label="···"
                            items={[
                              { label: 'Statement', onClick: () => viewLedger(row) },
                              balance <= 0 && { label: 'Record payment', onClick: () => openPayment(row) },
                              { label: 'Edit details', onClick: () => openEdit(row) },
                              { label: row.is_blocked ? 'Allow credit again' : 'Block from credit', onClick: () => toggleBlocked(row), tone: row.is_blocked ? 'default' : 'bad' },
                            ]}
                          />
                        </div>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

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
            label="Business name"
            value={editing.businessName}
            onChange={(e) => setEditing((p) => ({ ...p, businessName: e.target.value }))}
          />
          <Input
            label="Credit limit"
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

      <Modal isOpen={ledgerOpen} onClose={() => setLedgerOpen(false)} title={`Statement · ${ledgerCustomerName}`} size="xl">
        {ledgerRows.length === 0 ? (
          <p className="py-8 text-center text-sm text-paper-500">No credit activity for this customer yet.</p>
        ) : (
          <table className="ledger">
            <thead>
              <tr>
                <th className="!pl-0">Date</th>
                <th>What</th>
                <th className="!text-right">Added</th>
                <th className="!text-right">Paid</th>
                <th className="!pr-0 !text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              {ledgerRows.map((entry) => {
                const delta = Number(entry.balance_delta || 0)
                const isSale = entry.reference_type === 'sale' && !!entry.reference_id
                const what =
                  entry.entry_type === 'purchase' ? 'Credit sale' : entry.entry_type === 'payment' ? 'Payment' : entry.entry_type === 'return' ? 'Return' : 'Adjustment'
                return (
                  <tr
                    key={entry.id}
                    className={isSale ? 'is-link' : ''}
                    onClick={() => {
                      if (isSale) {
                        setLedgerOpen(false)
                        navigate(`/sales/${entry.reference_id}`)
                      }
                    }}
                  >
                    <td className="num !pl-0 text-[12.5px] text-paper-500">
                      {new Date(entry.created_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: '2-digit' })}
                    </td>
                    <td className="text-[13px] text-ink-600">
                      {what}
                      {isSale && <span className="ml-1.5 text-paper-400">→</span>}
                      {entry.note && <span className="block text-[12px] text-paper-500">{entry.note}</span>}
                    </td>
                    <td className="fig text-ink-600">{delta > 0 ? formatNaira(delta) : ''}</td>
                    <td className="fig text-green-600">{delta < 0 ? formatNaira(Math.abs(delta)) : ''}</td>
                    <td className="fig !pr-0 font-semibold text-ink-600">{formatNaira(entry.balance_after)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </Modal>

      <Modal
        isOpen={paymentOpen}
        onClose={() => setPaymentOpen(false)}
        title={`Payment from ${paymentCustomer?.name || 'customer'}`}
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
              Save payment
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            Outstanding balance: ₦{paymentOutstanding.toLocaleString('en-NG')}
          </p>
          <Input
            ref={paymentAmountInputRef}
            label="Amount"
            type="number"
            min={0}
            max={paymentOutstanding > 0 ? paymentOutstanding : undefined}
            value={paymentAmount}
            onChange={(e) => handlePaymentAmountChange(e.target.value)}
            placeholder="e.g. 25,000…" inputMode="decimal"
            error={paymentError || undefined}
            hint={paymentOutstanding > 0 ? `Maximum allowed: ₦${paymentOutstanding.toLocaleString('en-NG')}` : undefined}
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

