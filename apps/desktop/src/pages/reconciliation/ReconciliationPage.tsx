import { useEffect, useState } from 'react'
import { Button, Card, Input, Modal } from '@/components/ui'
import { formatQuantity } from '@/lib/currency'
import { query, run } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import { v4 as uuid } from 'uuid'
import { emitCorrectionRecorded, emitInventoryMovement } from '@/lib/sync-events'

interface NegativeStockProduct {
  product_id: string
  variant_id: string
  product_name: string
  variant_label: string
  quantity: number
  engine_name: string | null
}

interface RecentMovement {
  id: string
  action: string
  quantity: number
  previous_quantity: number
  new_quantity: number
  performed_by_name: string
  note: string | null
  created_at: string
}

interface StockConflict {
  product_id: string
  product_name: string
  product_qty: number
  variant_qty: number
  qty_diff: number
}

export function ReconciliationPage() {
  const { business, user } = useAuthStore()
  const [products, setProducts] = useState<NegativeStockProduct[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedProduct, setSelectedProduct] = useState<NegativeStockProduct | null>(null)
  const [movements, setMovements] = useState<RecentMovement[]>([])
  const [showStockCountModal, setShowStockCountModal] = useState(false)
  const [showAdjustModal, setShowAdjustModal] = useState(false)
  const [actualCount, setActualCount] = useState('')
  const [adjustDelta, setAdjustDelta] = useState('')
  const [adjustNote, setAdjustNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [conflicts, setConflicts] = useState<StockConflict[]>([])
  const [selectedConflict, setSelectedConflict] = useState<StockConflict | null>(null)
  const [resolvingConflict, setResolvingConflict] = useState(false)

  useEffect(() => {
    loadData()
  }, [business])

  const loadData = async () => {
    if (!business) return
    try {
      const data = await query<NegativeStockProduct>(
        `SELECT
            p.id as product_id,
            pv.variant_id,
            p.name as product_name,
            pv.label as variant_label,
            pv.quantity,
            e.name as engine_name
         FROM product_variants pv
         JOIN products p ON p.id = pv.product_id
         LEFT JOIN engine_types e ON e.id = p.engine_type_id
         WHERE pv.business_id = ?
           AND p.is_active = 1
           AND pv.is_active = 1
           AND pv.quantity < 0
         ORDER BY pv.quantity ASC, p.name ASC`,
        [business.id]
      )
      setProducts(data)

      const conflictRows = await query<StockConflict>(
        `SELECT
           p.id as product_id,
           p.name as product_name,
           COALESCE(p.quantity, 0) as product_qty,
           COALESCE(SUM(CASE WHEN pv.is_active = 1 THEN pv.quantity ELSE 0 END), 0) as variant_qty,
           COALESCE(p.quantity, 0) - COALESCE(SUM(CASE WHEN pv.is_active = 1 THEN pv.quantity ELSE 0 END), 0) as qty_diff
         FROM products p
         LEFT JOIN product_variants pv ON pv.product_id = p.id
         WHERE p.business_id = ? AND p.is_active = 1
         GROUP BY p.id, p.name, p.quantity
         HAVING qty_diff <> 0
         ORDER BY ABS(qty_diff) DESC, p.name ASC`,
        [business.id]
      )
      setConflicts(conflictRows)
    } catch (error) {
      console.error('Failed to load negative stock products:', error)
    } finally {
      setLoading(false)
    }
  }

  const loadMovements = async (productId: string, variantId: string) => {
    try {
      const data = await query<RecentMovement>(
        `SELECT * FROM inventory_logs
         WHERE product_id = ? AND COALESCE(variant_id, '') = COALESCE(?, '')
         ORDER BY created_at DESC LIMIT 20`,
        [productId, variantId]
      )
      setMovements(data)
    } catch (error) {
      console.error('Failed to load movements:', error)
    }
  }

  const selectProduct = async (product: NegativeStockProduct) => {
    setSelectedProduct(product)
    await loadMovements(product.product_id, product.variant_id)
  }

  const handleStockCount = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedProduct || !user || !business) return

    const actual = parseInt(actualCount)
    if (isNaN(actual) || actual < 0) return

    setSaving(true)
    try {
      const delta = actual - selectedProduct.quantity
      const movementId = uuid()
      const now = new Date().toISOString()
      const action = delta >= 0 ? 'added' : 'removed'

      await run(
        'UPDATE product_variants SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
        [actual, selectedProduct.variant_id]
      )
      await run(
        `UPDATE products
         SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [selectedProduct.product_id, selectedProduct.product_id]
      )

      await run(
        `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [movementId, selectedProduct.product_id, action, Math.abs(delta), selectedProduct.quantity, actual, user.id, user.full_name, `Stock count (${selectedProduct.variant_label}): set actual to ${actual}`, selectedProduct.variant_id]
      )

      await emitInventoryMovement({
        businessId: business.id,
        movementId,
        productId: selectedProduct.product_id,
        variantId: selectedProduct.variant_id,
        variantLabel: selectedProduct.variant_label,
        qtyDelta: delta,
        reason: 'stock_count',
        note: `Stock count (${selectedProduct.variant_label}): set actual to ${actual}`,
        performedByUserId: user.id,
        createdAt: now,
      })

      setShowStockCountModal(false)
      setActualCount('')
      setSelectedProduct(null)
      await loadData()
    } catch (error) {
      console.error('Failed to set stock count:', error)
    } finally {
      setSaving(false)
    }
  }

  const handleAdjustment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedProduct || !user || !business) return

    const delta = parseInt(adjustDelta)
    if (isNaN(delta) || delta === 0) return

    setSaving(true)
    try {
      const newQty = selectedProduct.quantity + delta
      const movementId = uuid()
      const now = new Date().toISOString()

      await run(
        'UPDATE product_variants SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
        [newQty, selectedProduct.variant_id]
      )
      await run(
        `UPDATE products
         SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [selectedProduct.product_id, selectedProduct.product_id]
      )

      const action = delta > 0 ? 'added' : 'removed'
      await run(
        `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [movementId, selectedProduct.product_id, action, Math.abs(delta), selectedProduct.quantity, newQty, user.id, user.full_name, adjustNote || `Manual adjustment (${selectedProduct.variant_label})`, selectedProduct.variant_id]
      )

      await emitInventoryMovement({
        businessId: business.id,
        movementId,
        productId: selectedProduct.product_id,
        variantId: selectedProduct.variant_id,
        variantLabel: selectedProduct.variant_label,
        qtyDelta: delta,
        reason: 'adjustment',
        note: adjustNote || `Manual adjustment (${selectedProduct.variant_label})`,
        performedByUserId: user.id,
        createdAt: now,
      })

      setShowAdjustModal(false)
      setAdjustDelta('')
      setAdjustNote('')
      setSelectedProduct(null)
      await loadData()
    } catch (error) {
      console.error('Failed to adjust stock:', error)
    } finally {
      setSaving(false)
    }
  }

  const resolveConflict = async (choice: 'product' | 'variants') => {
    if (!selectedConflict || !user || !business) return
    setResolvingConflict(true)
    try {
      const now = new Date().toISOString()
      let appliedQty = selectedConflict.product_qty
      let rejectedQty = selectedConflict.variant_qty

      if (choice === 'variants') {
        appliedQty = selectedConflict.variant_qty
        rejectedQty = selectedConflict.product_qty
        await run(
          'UPDATE products SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [appliedQty, selectedConflict.product_id]
        )
      } else {
        const delta = selectedConflict.product_qty - selectedConflict.variant_qty
        if (delta !== 0) {
          const stdVariant = await query<{ variant_id: string; label: string }>(
            `SELECT variant_id, label
             FROM product_variants
             WHERE product_id = ? AND is_active = 1
             ORDER BY CASE WHEN label = 'STD' THEN 0 ELSE 1 END, label
             LIMIT 1`,
            [selectedConflict.product_id]
          )
          const targetVariant = stdVariant[0]
          if (targetVariant?.variant_id) {
            await run(
              'UPDATE product_variants SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP WHERE variant_id = ?',
              [delta, targetVariant.variant_id]
            )
            await run(
              `INSERT INTO inventory_logs
                (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                uuid(),
                selectedConflict.product_id,
                delta >= 0 ? 'added' : 'removed',
                Math.abs(delta),
                selectedConflict.variant_qty,
                selectedConflict.product_qty,
                user.id,
                user.full_name,
                'Conflict resolution alignment',
                targetVariant.variant_id,
              ]
            )
            await emitInventoryMovement({
              businessId: business.id,
              movementId: uuid(),
              productId: selectedConflict.product_id,
              variantId: targetVariant.variant_id,
              variantLabel: targetVariant.label,
              qtyDelta: delta,
              reason: 'adjustment',
              note: 'Conflict resolution alignment',
              performedByUserId: user.id,
              createdAt: now,
            })
          }
          await run(
            'UPDATE products SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [selectedConflict.product_qty, selectedConflict.product_id]
          )
        }
      }

      const payload = {
        productId: selectedConflict.product_id,
        productName: selectedConflict.product_name,
        appliedSource: choice,
        appliedValue: appliedQty,
        rejectedValue: rejectedQty,
        resolvedAt: now,
      }

      await run(
        `INSERT OR IGNORE INTO audit_logs
          (id, business_id, event_type, entity_type, entity_id, payload_json, created_by, created_by_name, created_at)
         VALUES (?, ?, 'CONFLICT_RESOLUTION_ARCHIVED', 'product', ?, ?, ?, ?, ?)`,
        [uuid(), business.id, selectedConflict.product_id, JSON.stringify(payload), user.id, user.full_name, now]
      )

      await emitCorrectionRecorded({
        correctionId: uuid(),
        businessId: business.id,
        entityType: 'product',
        entityId: selectedConflict.product_id,
        correctionType: 'conflict_resolution',
        note: `Resolved product/variant quantity split for ${selectedConflict.product_name}`,
        dataJson: payload,
        createdByUserId: user.id,
        createdByName: user.full_name,
        createdAt: now,
      })

      setSelectedConflict(null)
      await loadData()
    } catch (error) {
      console.error('Failed to resolve conflict:', error)
    } finally {
      setResolvingConflict(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Reconciliation</h1>
        <p className="text-gray-500">
          Review and fix negative stock from multi-device sales
        </p>
      </div>

      {conflicts.length > 0 && (
        <Card>
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-section text-slate-900">Cross-Device Conflicts ({conflicts.length})</h2>
              <p className="text-meta text-slate-500">Choose source of truth per SKU</p>
            </div>
            <div className="space-y-2">
              {conflicts.slice(0, 6).map((conflict) => (
                <button
                  key={conflict.product_id}
                  type="button"
                  onClick={() => setSelectedConflict(conflict)}
                  className="w-full rounded-lg border border-warning-300 bg-warning-50 p-3 text-left hover:bg-warning-100 transition-colors"
                >
                  <p className="text-body font-semibold text-slate-900">{conflict.product_name}</p>
                  <p className="text-meta text-slate-600 mt-1">
                    Product qty {formatQuantity(conflict.product_qty)} vs variants total {formatQuantity(conflict.variant_qty)}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </Card>
      )}

      {products.length === 0 ? (
        <Card>
          <div className="text-center py-12 text-gray-500">
            <p className="text-lg font-medium">No negative stock items</p>
            <p className="text-sm mt-1">All products have non-negative inventory levels.</p>
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Negative Stock List */}
          <Card>
            <h2 className="text-lg font-semibold text-gray-900 mb-4">
              Negative Stock Items ({products.length})
            </h2>
            <div className="space-y-2">
              {products.map((product) => (
                <button
                  key={`${product.product_id}:${product.variant_id}`}
                  onClick={() => selectProduct(product)}
                  className={`w-full text-left p-4 rounded-lg border transition-colors ${
                    selectedProduct?.variant_id === product.variant_id
                      ? 'border-primary-300 bg-primary-50'
                      : 'border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-medium text-gray-900">{product.product_name} ({product.variant_label})</p>
                      {product.engine_name && (
                        <p className="text-xs text-gray-500">{product.engine_name}</p>
                      )}
                    </div>
                    <span className="text-danger-600 font-bold text-lg">
                      {formatQuantity(product.quantity)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </Card>

          {/* Product Detail + Actions */}
          {selectedProduct && (
            <Card>
              <h2 className="text-lg font-semibold text-gray-900 mb-2">
                {selectedProduct.product_name} ({selectedProduct.variant_label})
              </h2>
              <p className="text-sm text-gray-500 mb-4">
                Current stock: <span className="text-danger-600 font-bold">{formatQuantity(selectedProduct.quantity)}</span>
              </p>

              <div className="flex gap-3 mb-6">
                <Button
                  onClick={() => {
                    setActualCount('')
                    setShowStockCountModal(true)
                  }}
                >
                  Stock Count (Set Actual)
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setAdjustDelta('')
                    setAdjustNote('')
                    setShowAdjustModal(true)
                  }}
                >
                  Adjustment (+/-)
                </Button>
              </div>

              <h3 className="text-sm font-semibold text-gray-700 mb-2">Recent Movements</h3>
              {movements.length === 0 ? (
                <p className="text-sm text-gray-500">No recent movements</p>
              ) : (
                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {movements.map((m) => (
                    <div key={m.id} className="text-xs p-3 bg-gray-50 rounded-lg">
                      <div className="flex justify-between">
                        <span className={`font-medium ${m.action === 'added' ? 'text-green-600' : 'text-red-600'}`}>
                          {m.action === 'added' ? '+' : '-'}{m.quantity}
                        </span>
                        <span className="text-gray-400">
                          {new Date(m.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-gray-600 mt-1">
                        {m.previous_quantity} -&gt; {m.new_quantity} | by {m.performed_by_name}
                      </p>
                      {m.note && <p className="text-gray-500 mt-0.5">{m.note}</p>}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {/* Stock Count Modal */}
      <Modal isOpen={showStockCountModal} onClose={() => setShowStockCountModal(false)} title="Stock Count (Set Actual)" size="sm">
        <form onSubmit={handleStockCount} className="space-y-4">
          <p className="text-sm text-gray-600">
            Current computed stock: <strong className="text-danger-600">{formatQuantity(selectedProduct?.quantity ?? 0)}</strong>
          </p>
          <Input
            label="Actual Count"
            type="number"
            min="0"
            value={actualCount}
            onChange={(e) => setActualCount(e.target.value)}
            placeholder="Enter actual physical count"
            required
          />
          {actualCount && selectedProduct && (
            <p className="text-sm text-gray-600">
              Delta: <strong>{parseInt(actualCount) - selectedProduct.quantity}</strong> units will be adjusted
            </p>
          )}
          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setShowStockCountModal(false)}>Cancel</Button>
            <Button type="submit" loading={saving}>Apply</Button>
          </div>
        </form>
      </Modal>

      {/* Adjustment Modal */}
      <Modal isOpen={showAdjustModal} onClose={() => setShowAdjustModal(false)} title="Stock Adjustment (+/-)" size="sm">
        <form onSubmit={handleAdjustment} className="space-y-4">
          <p className="text-sm text-gray-600">
            Current stock: <strong className="text-danger-600">{formatQuantity(selectedProduct?.quantity ?? 0)}</strong>
          </p>
          <Input
            label="Adjustment (+/-)"
            type="number"
            value={adjustDelta}
            onChange={(e) => setAdjustDelta(e.target.value)}
            placeholder="e.g., +10 or -5"
            required
          />
          <Input
            label="Note"
            value={adjustNote}
            onChange={(e) => setAdjustNote(e.target.value)}
            placeholder="Reason for adjustment"
          />
          {adjustDelta && selectedProduct && (
            <p className="text-sm text-gray-600">
              New stock: <strong>{selectedProduct.quantity + (parseInt(adjustDelta) || 0)}</strong>
            </p>
          )}
          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setShowAdjustModal(false)}>Cancel</Button>
            <Button type="submit" loading={saving}>Apply</Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={!!selectedConflict}
        onClose={() => setSelectedConflict(null)}
        title="Conflict Resolution"
        size="md"
      >
        {selectedConflict && (
          <div className="space-y-4">
            <p className="text-body font-semibold text-slate-900">{selectedConflict.product_name}</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-primary-200 bg-primary-50 p-3">
                <p className="text-meta text-slate-500">Device A Value</p>
                <p className="text-body text-slate-600">Product quantity ledger</p>
                <p className="text-total text-slate-900">{formatQuantity(selectedConflict.product_qty)}</p>
              </div>
              <div className="rounded-lg border border-warning-200 bg-warning-50 p-3">
                <p className="text-meta text-slate-500">Device B Value</p>
                <p className="text-body text-slate-600">Variant totals ledger</p>
                <p className="text-total text-slate-900">{formatQuantity(selectedConflict.variant_qty)}</p>
              </div>
            </div>
            <p className="text-meta text-slate-500">
              Select the correct value. The discarded value is archived, and the decision is synced as a correction event.
            </p>
            <div className="flex flex-wrap gap-2 justify-end">
              <Button variant="secondary" onClick={() => setSelectedConflict(null)}>
                Cancel
              </Button>
              <Button
                variant="secondary"
                loading={resolvingConflict}
                onClick={() => void resolveConflict('product')}
              >
                Keep Device A
              </Button>
              <Button
                loading={resolvingConflict}
                onClick={() => void resolveConflict('variants')}
              >
                Keep Device B
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
