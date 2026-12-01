import { useState } from 'react'
import { Button, Card, Input, Modal } from '@/components/ui'
import { query, run } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import { emitInventoryResetApplied } from '@/lib/sync-events'
import { v4 as uuid } from 'uuid'

export function ResetPage() {
  const { business, user } = useAuthStore()
  const [showResetInventory, setShowResetInventory] = useState(false)
  const [showResetApp, setShowResetApp] = useState(false)
  const [confirmText, setConfirmText] = useState('')
  const [resetting, setResetting] = useState(false)

  const handleResetInventory = async () => {
    if (!business || !user) return
    setResetting(true)
    try {
      const now = new Date().toISOString()

      // Query all variants with non-zero stock
      const variants = await query<{
        variant_id: string; product_id: string; label: string; quantity: number
      }>(
        'SELECT variant_id, product_id, label, quantity FROM product_variants WHERE business_id = ? AND quantity != 0',
        [business.id]
      )

      // Create a reset movement per variant
      const movements: Array<{
        movementId: string; productId: string; variantId: string; variantLabel: string; qtyDelta: number
      }> = []

      for (const v of variants) {
        const movementId = uuid()
        const prevQty = v.quantity
        movements.push({
          movementId,
          productId: v.product_id,
          variantId: v.variant_id,
          variantLabel: v.label,
          qtyDelta: -prevQty,
        })
        // Insert inventory_log for audit trail
        await run(
          `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
           VALUES (?, ?, 'reset', ?, ?, 0, ?, '', 'Inventory reset', ?, ?)`,
          [movementId, v.product_id, Math.abs(prevQty), prevQty, user.id, v.variant_id, now]
        )
      }

      // Zero all variant and product quantities
      await run('UPDATE product_variants SET quantity = 0, updated_at = ? WHERE business_id = ?', [now, business.id])
      await run('UPDATE products SET quantity = 0, updated_at = ? WHERE business_id = ?', [now, business.id])

      // Emit single INVENTORY_RESET_APPLIED with all movements
      await emitInventoryResetApplied({
        businessId: business.id,
        performedByUserId: user.id,
        resetAt: now,
        movements,
      })

      alert('Inventory has been reset to zero.')
      setShowResetInventory(false)
    } catch (error) {
      console.error('Failed to reset inventory:', error)
      alert('Failed to reset inventory.')
    } finally {
      setResetting(false)
    }
  }

  const handleResetApp = async () => {
    if (!business || confirmText !== 'RESET') return
    setResetting(true)
    try {
      // Delete all data except owner user and business
      await run('DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE business_id = ?)', [business.id])
      await run('DELETE FROM invoices WHERE business_id = ?', [business.id])
      await run('DELETE FROM sales WHERE business_id = ?', [business.id])
      await run('DELETE FROM inventory_batches WHERE business_id = ?', [business.id])
      await run('DELETE FROM inventory_logs WHERE product_id IN (SELECT id FROM products WHERE business_id = ?)', [business.id])
      await run('DELETE FROM set_items WHERE set_id IN (SELECT id FROM sets WHERE business_id = ?)', [business.id])
      await run('DELETE FROM sets WHERE business_id = ?', [business.id])
      await run('DELETE FROM products WHERE business_id = ?', [business.id])
      await run('DELETE FROM engine_types WHERE business_id = ?', [business.id])
      await run('DELETE FROM customers WHERE business_id = ?', [business.id])
      await run('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE business_id = ? AND role = ?)', [business.id, 'employee'])
      await run('DELETE FROM users WHERE business_id = ? AND role = ?', [business.id, 'employee'])
      await run('DELETE FROM invite_codes WHERE business_id = ?', [business.id])

      alert('Application has been reset. All data except your account has been deleted.')
      setShowResetApp(false)
      setConfirmText('')
    } catch (error) {
      console.error('Failed to reset app:', error)
      alert('Failed to reset application.')
    } finally {
      setResetting(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="display text-[28px] font-semibold leading-[1.1] text-ink-600">Reset</h1>
        <p className="mt-1 text-[13px] text-paper-500">These delete data and can't be undone. Make a backup first.</p>
      </div>

      <Card className="border-warning-500">
        <h2 className="text-lg font-semibold mb-2">Reset inventory</h2>
        <p className="text-gray-600 mb-4">
          Set all product quantities to zero. Product definitions and prices will be preserved.
        </p>
        <Button variant="secondary" onClick={() => setShowResetInventory(true)}>
          Reset inventory
        </Button>
      </Card>

      <Card className="border-danger-500">
        <h2 className="text-lg font-semibold text-danger-600 mb-2">Reset entire application</h2>
        <p className="text-gray-600 mb-4">
          Delete all data including products, sales, employees, and customers. Only your owner account will remain.
          <br />
          <strong className="text-red-600">There is no undo. Export a backup first.</strong>
        </p>
        <Button variant="danger" onClick={() => setShowResetApp(true)}>
          Reset application
        </Button>
      </Card>

      {/* Reset Inventory Modal */}
      <Modal
        isOpen={showResetInventory}
        onClose={() => setShowResetInventory(false)}
        title="Reset all stock to zero?"
        size="sm"
      >
        <p className="text-gray-600 mb-4">
          Are you sure you want to reset all inventory quantities to zero?
          This action cannot be undone.
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setShowResetInventory(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={handleResetInventory} loading={resetting}>
            Yes, Reset Inventory
          </Button>
        </div>
      </Modal>

      {/* Reset App Modal */}
      <Modal
        isOpen={showResetApp}
        onClose={() => {
          setShowResetApp(false)
          setConfirmText('')
        }}
        title="Erase everything on this computer?"
        size="sm"
      >
        <div className="space-y-4">
          <div className="p-3 bg-danger-50 border border-danger-200 rounded-lg">
            <p className="text-danger-700 font-medium">Warning!</p>
            <p className="text-danger-600 text-sm">
              This will permanently delete all products, sales, employees, and customers.
              Only your owner account will remain.
            </p>
          </div>
          <Input
            label="Type RESET to confirm"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder="RESET"
          />
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={() => {
              setShowResetApp(false)
              setConfirmText('')
            }}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={handleResetApp}
              loading={resetting}
              disabled={confirmText !== 'RESET'}
            >
              Reset everything
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
