import { useState } from 'react'
import { Button, Card, Input, Modal } from '@/components/ui'
import { run } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'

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
      // Set all product quantities to 0
      await run('UPDATE products SET quantity = 0 WHERE business_id = ?', [business.id])

      // Log the reset
      await run(
        `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note)
         SELECT hex(randomblob(16)), id, 'reset', quantity, quantity, 0, ?, ?, 'Inventory reset'
         FROM products WHERE business_id = ?`,
        [user.id, user.full_name, business.id]
      )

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
        <h1 className="text-2xl font-bold text-gray-900">Reset Options</h1>
        <p className="text-gray-500">Careful! These actions cannot be undone.</p>
      </div>

      <Card className="border-warning-500">
        <h2 className="text-lg font-semibold mb-2">Reset Inventory</h2>
        <p className="text-gray-600 mb-4">
          Set all product quantities to zero. Product definitions and prices will be preserved.
        </p>
        <Button variant="secondary" onClick={() => setShowResetInventory(true)}>
          Reset Inventory
        </Button>
      </Card>

      <Card className="border-danger-500">
        <h2 className="text-lg font-semibold text-danger-600 mb-2">Reset Entire Application</h2>
        <p className="text-gray-600 mb-4">
          Delete all data including products, sales, employees, and customers. Only your owner account will remain.
          <br />
          <strong className="text-danger-600">This action is irreversible!</strong>
        </p>
        <Button variant="danger" onClick={() => setShowResetApp(true)}>
          Reset Application
        </Button>
      </Card>

      {/* Reset Inventory Modal */}
      <Modal
        isOpen={showResetInventory}
        onClose={() => setShowResetInventory(false)}
        title="Confirm Reset Inventory"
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
        title="Confirm Reset Application"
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
              Reset Everything
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
