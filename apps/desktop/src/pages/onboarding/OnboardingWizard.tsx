import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, Input, Select } from '@/components/ui'
import { useAuthStore } from '@/store/authStore'
import { run, query, getOne } from '@/lib/db'
import {
  emitProductCreated,
  emitProductVariantCreated,
  emitInventoryMovement,
  emitSaleCreated,
  emitCustomerCreated,
  emitBusinessUpdated,
  emitSettingsUpdated,
} from '@/lib/sync-events'
import { formatNaira } from '@/lib/currency'
import { v4 as uuid } from 'uuid'

type WizardStep = 0 | 1 | 2 | 3 | 4 | 5 | 6

const STEP_TITLES = [
  'Welcome',
  'Business Basics',
  'Add First Product',
  'Add First Customer',
  'Record First Sale',
  'Sync & Offline',
  'Backup',
]

export function OnboardingWizard() {
  const { business, user, refreshUser } = useAuthStore()
  const navigate = useNavigate()
  const [step, setStep] = useState<WizardStep>(0)
  const [saving, setSaving] = useState(false)

  // Step 1: Business
  const [bizForm, setBizForm] = useState({
    name: '',
    allowOversell: false,
  })

  // Step 2: Product
  const [prodForm, setProdForm] = useState({
    name: '',
    type: 'main' as 'main' | 'conrod' | 'other',
    engineType: '',
    price: '',
    costPrice: '',
    initialStock: '',
  })
  const [createdProductId, setCreatedProductId] = useState<string | null>(null)
  const [createdProductName, setCreatedProductName] = useState('')
  const [createdVariants, setCreatedVariants] = useState<Array<{ variantId: string; label: string }>>([])

  // Step 3: Customer
  const [custForm, setCustForm] = useState({ name: '', phone: '' })
  const [createdCustomerId, setCreatedCustomerId] = useState<string | null>(null)

  // Step 4: Sale
  const [saleForm, setSaleForm] = useState({
    qty: '1',
    price: '',
    paidNow: '',
  })
  const [saleComplete, setSaleComplete] = useState(false)

  // Step 6: Backup
  const [backupDone, setBackupDone] = useState(false)

  // Sync status
  const [syncStatus, setSyncStatus] = useState<{ pendingCount: number; isOnline: boolean }>({
    pendingCount: 0,
    isOnline: false,
  })

  // Engine types for autocomplete
  const [engineTypes, setEngineTypes] = useState<Array<{ id: string; name: string }>>([])

  useEffect(() => {
    if (business) {
      setBizForm({ name: business.name || '', allowOversell: false })
      query<{ allow_oversell: number }>('SELECT allow_oversell FROM businesses WHERE id = ?', [business.id])
        .then((rows) => setBizForm((prev) => ({ ...prev, allowOversell: rows[0]?.allow_oversell === 1 })))
        .catch(() => {})
      query<{ id: string; name: string }>('SELECT id, name FROM engine_types WHERE business_id = ? AND is_active = 1', [business.id])
        .then(setEngineTypes)
        .catch(() => {})
    }
  }, [business])

  useEffect(() => {
    const loadStatus = async () => {
      try {
        const result = await window.electronAPI.sync.status()
        if (result.success && result.data) {
          setSyncStatus({ pendingCount: result.data.pendingCount, isOnline: result.data.isOnline })
        }
      } catch {}
    }
    loadStatus()
    const interval = setInterval(loadStatus, 3000)
    return () => clearInterval(interval)
  }, [])

  const businessId = business?.id || ''
  const userId = user?.id || ''

  const next = () => setStep((s) => Math.min(s + 1, 6) as WizardStep)
  const prev = () => setStep((s) => Math.max(s - 1, 0) as WizardStep)

  const handleSaveBusiness = async () => {
    if (!businessId) return
    setSaving(true)
    try {
      await run(
        'UPDATE businesses SET name = ?, allow_oversell = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [bizForm.name, bizForm.allowOversell ? 1 : 0, businessId]
      )
      const now = new Date().toISOString()
      await emitBusinessUpdated({
        businessId,
        name: bizForm.name,
        updatedAt: now,
      })
      await emitSettingsUpdated({
        businessId,
        allowOversell: bizForm.allowOversell,
        updatedAt: now,
      })
      await refreshUser()
      next()
    } catch (err: any) {
      alert(err.message || 'Failed to save business settings')
    } finally {
      setSaving(false)
    }
  }

  const handleCreateProduct = async () => {
    if (!prodForm.name.trim()) { alert('Product name is required'); return }
    const initialQty = parseInt(prodForm.initialStock) || 0
    if (initialQty <= 0) { alert('Initial stock must be at least 1'); return }

    setSaving(true)
    try {
      const productId = uuid()
      const price = parseFloat(prodForm.price) || 0
      const costPrice = parseFloat(prodForm.costPrice) || 0
      const now = new Date().toISOString()

      // Create engine type if new
      let engineTypeId: string | null = null
      if (prodForm.engineType.trim()) {
        const existing = await getOne<{ id: string }>(
          'SELECT id FROM engine_types WHERE business_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?)) AND is_active = 1',
          [businessId, prodForm.engineType]
        )
        if (existing) {
          engineTypeId = existing.id
        } else {
          engineTypeId = uuid()
          await run(
            'INSERT INTO engine_types (id, business_id, name, is_active, created_at) VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)',
            [engineTypeId, businessId, prodForm.engineType.trim()]
          )
        }
      }

      await run(
        'INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [productId, businessId, engineTypeId, prodForm.name.trim(), prodForm.type, price, costPrice, initialQty]
      )

      // Create variant rows
      const labels = await query<{ label: string; numeric_value: number | null }>(
        `SELECT label, numeric_value FROM business_variant_labels WHERE business_id = ? AND is_active = 1
         ORDER BY CASE label WHEN 'STD' THEN 0 WHEN '0.25' THEN 1 WHEN '0.50' THEN 2 WHEN '0.75' THEN 3 WHEN '1.00' THEN 4 ELSE 10 END, label`,
        [businessId]
      )
      const variantRows = labels.length ? labels : [{ label: 'STD', numeric_value: null }]
      const variants: Array<{ variantId: string; label: string }> = []

      for (const row of variantRows) {
        const variantId = uuid()
        const qty = row.label === 'STD' ? initialQty : 0
        await run(
          'INSERT OR IGNORE INTO product_variants (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active) VALUES (?, ?, ?, ?, ?, NULL, ?, 1)',
          [variantId, businessId, productId, row.label, row.numeric_value ?? null, qty]
        )
        variants.push({ variantId, label: row.label })
      }

      // Create opening stock batch
      if (initialQty > 0) {
        await run(
          'INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost) VALUES (?, ?, ?, ?, ?, ?)',
          [uuid(), businessId, productId, initialQty, initialQty, costPrice]
        )
      }

      // Emit sync events
      await emitProductCreated({
        productId, businessId, engineTypeId,
        name: prodForm.name.trim(), type: prodForm.type,
        price, costPrice, quantity: initialQty,
        isActive: true, createdAt: now,
      })
      for (const v of variants) {
        await emitProductVariantCreated({
          variantId: v.variantId, businessId, productId,
          label: v.label, numericValue: null,
          priceOverride: null, quantity: v.label === 'STD' ? initialQty : 0,
          isActive: true, createdAt: now,
        })
      }
      if (initialQty > 0) {
        const stdVariant = variants.find((v) => v.label === 'STD')
        await emitInventoryMovement({
          businessId, movementId: uuid(), productId,
          variantId: stdVariant?.variantId || null,
          variantLabel: 'STD',
          qtyDelta: initialQty, unitCost: costPrice,
          reason: 'stock_in', note: 'Opening stock from onboarding',
          performedByUserId: userId, createdAt: now,
        })
      }

      setCreatedProductId(productId)
      setCreatedProductName(prodForm.name.trim())
      setCreatedVariants(variants)
      setSaleForm((prev) => ({ ...prev, price: prodForm.price }))
      next()
    } catch (err: any) {
      alert(err.message || 'Failed to create product')
    } finally {
      setSaving(false)
    }
  }

  const handleCreateCustomer = async () => {
    if (!custForm.name.trim()) {
      // Skip customer creation, go to sale step
      next()
      return
    }
    setSaving(true)
    try {
      const customerId = uuid()
      const now = new Date().toISOString()
      await run(
        'INSERT INTO customers (id, business_id, name, phone, is_active, is_blocked, credit_limit, credit_balance, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 0, 0, 0, ?, ?)',
        [customerId, businessId, custForm.name.trim(), custForm.phone.trim() || null, now, now]
      )
      await emitCustomerCreated({
        customerId, businessId,
        name: custForm.name.trim(),
        phone: custForm.phone.trim() || null,
        creditLimit: 0, createdAt: now,
      })
      setCreatedCustomerId(customerId)
      next()
    } catch (err: any) {
      alert(err.message || 'Failed to create customer')
    } finally {
      setSaving(false)
    }
  }

  const handleRecordSale = async () => {
    if (!createdProductId) { alert('Create a product first'); return }
    const qty = parseInt(saleForm.qty) || 1
    const unitPrice = parseFloat(saleForm.price) || 0
    if (unitPrice <= 0) { alert('Price is required'); return }

    setSaving(true)
    try {
      const saleId = uuid()
      const saleItemId = uuid()
      const now = new Date().toISOString()
      const lineTotal = qty * unitPrice
      const paidNow = parseFloat(saleForm.paidNow) || lineTotal

      // Get STD variant
      const stdVariant = createdVariants.find((v) => v.label === 'STD')

      // Get cost info
      const costRow = await getOne<{ cost_price: number }>('SELECT cost_price FROM products WHERE id = ?', [createdProductId])
      const unitCost = costRow?.cost_price || 0
      const costTotal = unitCost * qty
      const profitTotal = lineTotal - costTotal

      // Create sale
      await run(
        `INSERT INTO sales (id, business_id, customer_id, customer_name, subtotal, total, status, payment_method, created_by, created_by_name, created_by_role, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'COMPLETED', 'Cash', ?, ?, ?, NULL, ?)`,
        [saleId, businessId, createdCustomerId, custForm.name.trim() || null, lineTotal, lineTotal, userId, user?.full_name || '', user?.role || 'owner', now]
      )

      // Create sale item
      await run(
        `INSERT INTO sale_items (id, sale_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name, created_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [saleItemId, saleId, createdProductId, stdVariant?.variantId || null, qty, unitPrice, lineTotal, costTotal, profitTotal, createdProductName, now]
      )

      // Update stock
      await run('UPDATE products SET quantity = quantity - ? WHERE id = ?', [qty, createdProductId])
      if (stdVariant) {
        await run('UPDATE product_variants SET quantity = quantity - ? WHERE variant_id = ?', [qty, stdVariant.variantId])
      }

      // Create invoice
      const maxInvoice = await getOne<{ max_num: number }>('SELECT COALESCE(MAX(invoice_number), 0) AS max_num FROM invoices WHERE business_id = ?', [businessId])
      const nextInvoiceNum = (maxInvoice?.max_num || 0) + 1
      await run(
        'INSERT INTO invoices (id, business_id, sale_id, invoice_number, created_at) VALUES (?, ?, ?, ?, ?)',
        [uuid(), businessId, saleId, nextInvoiceNum, now]
      )

      // Emit sync events
      await emitSaleCreated({
        saleId, businessId,
        customerId: createdCustomerId,
        soldByUserId: userId,
        soldByRole: (user?.role || 'owner') as 'owner' | 'employee',
        soldByName: user?.full_name || '',
        customerName: custForm.name.trim() || null,
        createdAt: now, paymentMethod: 'Cash',
        subtotal: lineTotal, discount: 0, total: lineTotal,
        items: [{
          productId: createdProductId,
          variantId: stdVariant?.variantId || null,
          variantLabel: 'STD',
          name: createdProductName,
          qty, unitPrice, lineTotal,
          costTotal, profitTotal, type: 'product',
        }],
      })

      await emitInventoryMovement({
        businessId, movementId: uuid(), productId: createdProductId,
        variantId: stdVariant?.variantId || null, variantLabel: 'STD',
        qtyDelta: -qty, reason: 'stock_out_sale',
        note: `Sale #${nextInvoiceNum}`,
        performedByUserId: userId, createdAt: now,
      })

      // Handle credit balance if partial payment
      if (paidNow < lineTotal && createdCustomerId) {
        const balance = lineTotal - paidNow
        await run('UPDATE customers SET credit_balance = credit_balance + ? WHERE id = ?', [balance, createdCustomerId])
      }

      setSaleComplete(true)
      next()
    } catch (err: any) {
      alert(err.message || 'Failed to record sale')
    } finally {
      setSaving(false)
    }
  }

  const handleSyncNow = async () => {
    try {
      await window.electronAPI.sync.now()
    } catch {}
  }

  const handleExportBackup = async () => {
    try {
      const result = await window.electronAPI.backup.export()
      if (result.success && !result.canceled) {
        setBackupDone(true)
      }
    } catch {}
  }

  const handleSnoozeBackup = async () => {
    const snoozeUntil = new Date()
    snoozeUntil.setDate(snoozeUntil.getDate() + 7)
    await run('UPDATE businesses SET backup_nag_snooze_until = ? WHERE id = ?', [snoozeUntil.toISOString(), businessId])
  }

  const handleComplete = async () => {
    await run('UPDATE businesses SET onboarding_complete = 1 WHERE id = ?', [businessId])
    await refreshUser()
    navigate(user?.role === 'owner' ? '/dashboard' : '/sales/new', { replace: true })
  }

  const handleRestoreBackup = async () => {
    try {
      const result = await window.electronAPI.backup.restore()
      if (result.success && !result.canceled) {
        await window.electronAPI.restartApp()
      }
    } catch {}
  }

  const renderProgressBar = () => (
    <div className="flex items-center gap-1 mb-6">
      {STEP_TITLES.map((title, i) => (
        <div key={i} className="flex-1 flex flex-col items-center">
          <div
            className={`h-2 w-full rounded-full transition-colors ${
              i <= step ? 'bg-primary-500' : 'bg-gray-200'
            }`}
          />
          <span className={`text-xs mt-1 ${i === step ? 'text-primary-600 font-medium' : 'text-gray-400'}`}>
            {title}
          </span>
        </div>
      ))}
    </div>
  )

  const renderStep0 = () => (
    <div className="text-center space-y-6">
      <div className="w-16 h-16 bg-primary-100 rounded-full flex items-center justify-center mx-auto">
        <svg className="w-8 h-8 text-primary-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
        </svg>
      </div>
      <h2 className="text-2xl font-bold text-gray-900">Welcome to AutoStock</h2>
      <p className="text-gray-600 max-w-md mx-auto">
        AutoStock works offline. Your data is saved locally and syncs automatically when internet returns.
        Let's get your business set up in a few minutes.
      </p>
      <div className="flex flex-col gap-3 max-w-xs mx-auto pt-4">
        <Button onClick={next} fullWidth>
          Start Setup
        </Button>
        <Button variant="secondary" onClick={handleRestoreBackup} fullWidth>
          Restore from Backup
        </Button>
        <p className="text-center text-sm text-gray-500 pt-1">
          Already have an account?{' '}
          <a
            href="#"
            className="text-primary-600 hover:text-primary-700 font-medium"
            onClick={(e) => { e.preventDefault(); navigate('/login') }}
          >
            Sign In
          </a>
        </p>
      </div>
    </div>
  )

  const renderStep1 = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Business Basics</h2>
        <p className="text-gray-500 text-sm">Confirm your business details.</p>
      </div>
      <div className="space-y-4">
        <Input
          label="Business Name"
          value={bizForm.name}
          onChange={(e) => setBizForm({ ...bizForm, name: e.target.value })}
          placeholder="Enter business name"
        />
        <div className="flex items-center gap-3">
          <input
            type="checkbox"
            id="allowOversell"
            checked={bizForm.allowOversell}
            onChange={(e) => setBizForm({ ...bizForm, allowOversell: e.target.checked })}
            className="h-4 w-4 text-primary-600 border-gray-300 rounded"
          />
          <label htmlFor="allowOversell" className="text-sm text-gray-700">
            Allow selling when stock is zero (oversell)
          </label>
        </div>
        <div className="bg-gray-50 rounded-lg p-3">
          <p className="text-sm text-gray-500">
            Currency: <span className="font-medium text-gray-900">NGN (Nigerian Naira)</span>
          </p>
        </div>
      </div>
      <div className="flex justify-between pt-4">
        <Button variant="secondary" onClick={prev}>Back</Button>
        <Button onClick={handleSaveBusiness} loading={saving}>Save & Continue</Button>
      </div>
    </div>
  )

  const renderStep2 = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Add Your First Product</h2>
        <p className="text-gray-500 text-sm">Add one product with initial stock to get started.</p>
      </div>
      {createdProductId ? (
        <div className="bg-green-50 border border-green-200 rounded-lg p-4 text-center">
          <p className="text-green-700 font-medium">Product created: {createdProductName}</p>
          <p className="text-green-600 text-sm mt-1">Stock added: {prodForm.initialStock} units</p>
        </div>
      ) : (
        <div className="space-y-4">
          <Input
            label="Product Name"
            value={prodForm.name}
            onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
            placeholder="e.g. 4HF1 Piston"
          />
          <Select
            label="Product Type"
            value={prodForm.type}
            onChange={(e) => setProdForm({ ...prodForm, type: e.target.value as any })}
            options={[
              { value: 'main', label: 'Main Bearing' },
              { value: 'conrod', label: 'Con-rod Bearing' },
              { value: 'other', label: 'Other' },
            ]}
          />
          <Input
            label="Engine Type"
            value={prodForm.engineType}
            onChange={(e) => setProdForm({ ...prodForm, engineType: e.target.value })}
            placeholder="e.g. 4HF1"
            hint={engineTypes.length > 0 ? `Existing: ${engineTypes.map((e) => e.name).join(', ')}` : undefined}
          />
          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Selling Price"
              type="number"
              value={prodForm.price}
              onChange={(e) => setProdForm({ ...prodForm, price: e.target.value })}
              placeholder="0.00"
            />
            <Input
              label="Cost Price"
              type="number"
              value={prodForm.costPrice}
              onChange={(e) => setProdForm({ ...prodForm, costPrice: e.target.value })}
              placeholder="0.00"
            />
          </div>
          <Input
            label="Initial Stock (STD variant)"
            type="number"
            value={prodForm.initialStock}
            onChange={(e) => setProdForm({ ...prodForm, initialStock: e.target.value })}
            placeholder="e.g. 10"
          />
        </div>
      )}
      <div className="flex justify-between pt-4">
        <Button variant="secondary" onClick={prev}>Back</Button>
        {createdProductId ? (
          <Button onClick={next}>Continue</Button>
        ) : (
          <Button onClick={handleCreateProduct} loading={saving}>Add Product</Button>
        )}
      </div>
    </div>
  )

  const renderStep3 = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Add Your First Customer</h2>
        <p className="text-gray-500 text-sm">Optional — you can add customers later.</p>
      </div>
      {createdCustomerId ? (
        <div className="bg-green-50 border border-green-200 rounded-lg p-4 text-center">
          <p className="text-green-700 font-medium">Customer added: {custForm.name}</p>
        </div>
      ) : (
        <div className="space-y-4">
          <Input
            label="Customer Name"
            value={custForm.name}
            onChange={(e) => setCustForm({ ...custForm, name: e.target.value })}
            placeholder="e.g. Emeka Motors"
          />
          <Input
            label="Phone (optional)"
            value={custForm.phone}
            onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })}
            placeholder="e.g. 08012345678"
          />
        </div>
      )}
      <div className="flex justify-between pt-4">
        <Button variant="secondary" onClick={prev}>Back</Button>
        {createdCustomerId ? (
          <Button onClick={next}>Continue</Button>
        ) : (
          <Button onClick={handleCreateCustomer} loading={saving}>
            {custForm.name.trim() ? 'Add Customer' : 'Skip'}
          </Button>
        )}
      </div>
    </div>
  )

  const renderStep4 = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Record Your First Sale</h2>
        <p className="text-gray-500 text-sm">
          Sell <span className="font-medium">{createdProductName}</span> to see how AutoStock tracks inventory.
        </p>
      </div>
      {saleComplete ? (
        <div className="space-y-3">
          <div className="bg-green-50 border border-green-200 rounded-lg p-4 text-center">
            <p className="text-green-700 font-medium">Sale recorded!</p>
            <p className="text-green-600 text-sm mt-1">Stock updated automatically.</p>
          </div>
          <div className="grid grid-cols-2 gap-3 text-center">
            <div className="bg-blue-50 rounded-lg p-3">
              <p className="text-xs text-blue-600">Revenue</p>
              <p className="text-lg font-bold text-blue-700">
                {formatNaira((parseInt(saleForm.qty) || 1) * (parseFloat(saleForm.price) || 0))}
              </p>
            </div>
            <div className="bg-amber-50 rounded-lg p-3">
              <p className="text-xs text-amber-600">Stock Remaining</p>
              <p className="text-lg font-bold text-amber-700">
                {(parseInt(prodForm.initialStock) || 0) - (parseInt(saleForm.qty) || 1)}
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-gray-50 rounded-lg p-3">
            <p className="text-sm text-gray-600">
              Product: <span className="font-medium">{createdProductName}</span>
              {createdCustomerId && <> &middot; Customer: <span className="font-medium">{custForm.name}</span></>}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Quantity"
              type="number"
              value={saleForm.qty}
              onChange={(e) => setSaleForm({ ...saleForm, qty: e.target.value })}
              placeholder="1"
            />
            <Input
              label="Unit Price"
              type="number"
              value={saleForm.price}
              onChange={(e) => setSaleForm({ ...saleForm, price: e.target.value })}
              placeholder="0.00"
            />
          </div>
          <Input
            label="Amount Paid Now"
            type="number"
            value={saleForm.paidNow}
            onChange={(e) => setSaleForm({ ...saleForm, paidNow: e.target.value })}
            placeholder={`${(parseInt(saleForm.qty) || 1) * (parseFloat(saleForm.price) || 0)}`}
            hint="Leave blank for full payment"
          />
        </div>
      )}
      <div className="flex justify-between pt-4">
        <Button variant="secondary" onClick={prev}>Back</Button>
        {saleComplete ? (
          <Button onClick={next}>Continue</Button>
        ) : (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={next}>Skip</Button>
            <Button onClick={handleRecordSale} loading={saving}>Record Sale</Button>
          </div>
        )}
      </div>
    </div>
  )

  const renderStep5 = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Sync & Offline Mode</h2>
        <p className="text-gray-500 text-sm">AutoStock works offline. Here's how sync works.</p>
      </div>
      <div className="space-y-4">
        <div className="bg-gray-50 rounded-lg p-4 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 bg-green-100 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">
              <div className="w-3 h-3 bg-green-500 rounded-full" />
            </div>
            <div>
              <p className="font-medium text-gray-900 text-sm">Online</p>
              <p className="text-gray-600 text-xs">Data syncs automatically to the cloud every few seconds.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 bg-amber-100 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">
              <div className="w-3 h-3 bg-amber-500 rounded-full" />
            </div>
            <div>
              <p className="font-medium text-gray-900 text-sm">Offline</p>
              <p className="text-gray-600 text-xs">Keep selling and adding stock. Everything syncs when internet returns.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 bg-blue-100 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">
              <div className="w-3 h-3 bg-blue-500 rounded-full" />
            </div>
            <div>
              <p className="font-medium text-gray-900 text-sm">Multi-device</p>
              <p className="text-gray-600 text-xs">Multiple devices can use the same business account. Data syncs between them.</p>
            </div>
          </div>
        </div>

        <div className="border rounded-lg p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-gray-900">Current Status</p>
              <p className="text-xs text-gray-500">
                {syncStatus.isOnline ? (
                  syncStatus.pendingCount > 0 ? `Syncing... ${syncStatus.pendingCount} pending` : 'All synced'
                ) : (
                  'Offline — data will sync when internet returns'
                )}
              </p>
            </div>
            <div className={`w-3 h-3 rounded-full ${syncStatus.isOnline ? 'bg-green-500' : 'bg-gray-400'}`} />
          </div>
          {syncStatus.isOnline && syncStatus.pendingCount > 0 && (
            <Button size="sm" variant="secondary" className="mt-3" onClick={handleSyncNow}>
              Sync Now
            </Button>
          )}
        </div>
      </div>
      <div className="flex justify-between pt-4">
        <Button variant="secondary" onClick={prev}>Back</Button>
        <Button onClick={next}>Continue</Button>
      </div>
    </div>
  )

  const renderStep6 = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Backup Your Data</h2>
        <p className="text-gray-500 text-sm">
          Internet can be unreliable. Backups protect your records even if something goes wrong.
        </p>
      </div>
      <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
        <p className="text-amber-800 text-sm font-medium">We strongly recommend creating a backup now.</p>
        <p className="text-amber-700 text-xs mt-1">You can also set up regular backups later in Settings.</p>
      </div>
      {backupDone ? (
        <div className="bg-green-50 border border-green-200 rounded-lg p-4 text-center">
          <p className="text-green-700 font-medium">Backup created successfully!</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Button onClick={handleExportBackup} fullWidth>
            Create Backup Now
          </Button>
          <Button
            variant="secondary"
            onClick={async () => {
              await handleSnoozeBackup()
              setBackupDone(true)
            }}
            fullWidth
          >
            Remind Me Later
          </Button>
        </div>
      )}
      <div className="flex justify-between pt-4">
        <Button variant="secondary" onClick={prev}>Back</Button>
        <Button onClick={handleComplete}>
          Go to Dashboard
        </Button>
      </div>
    </div>
  )

  const steps = [renderStep0, renderStep1, renderStep2, renderStep3, renderStep4, renderStep5, renderStep6]

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-50 to-primary-100 p-4">
      <div className="w-full max-w-lg">
        <div className="text-center mb-4">
          <h1 className="text-2xl font-bold text-primary-600">AutoStock</h1>
        </div>
        <Card padding="lg">
          {step > 0 && renderProgressBar()}
          {steps[step]()}
        </Card>
        {step > 0 && (
          <p className="text-center text-xs text-gray-400 mt-4">
            Step {step} of {STEP_TITLES.length - 1}
          </p>
        )}
      </div>
    </div>
  )
}
