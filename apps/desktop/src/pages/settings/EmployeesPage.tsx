import { useEffect, useState } from 'react'
import { Button, Card, Modal } from '@/components/ui'
import { query, run } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import type { User } from '@/types'

export function EmployeesPage() {
  const { business } = useAuthStore()
  const [employees, setEmployees] = useState<User[]>([])
  const [loading, setLoading] = useState(true)
  const [showCodeModal, setShowCodeModal] = useState(false)
  const [newCode, setNewCode] = useState('')
  const [newCodeExpiry, setNewCodeExpiry] = useState('')

  useEffect(() => {
    loadData()
  }, [business])

  const loadData = async () => {
    if (!business) return
    try {
      const emps = await query<User>(
        `SELECT * FROM users WHERE business_id = ? AND role = 'employee' ORDER BY full_name`,
        [business.id]
      )
      setEmployees(emps)
    } catch (error) {
      console.error('Failed to load employees:', error)
    } finally {
      setLoading(false)
    }
  }

  const generateInviteCode = async () => {
    try {
      const result = await window.electronAPI.invites.generateOnline()
      if (!result.success || !result.data?.code) {
        throw new Error(result.error || 'Failed to generate invite code')
      }

      setNewCode(result.data.code)
      setNewCodeExpiry(result.data.expires_at || '')
      setShowCodeModal(true)
    } catch (error: any) {
      alert(error.message || 'Failed to generate code')
    }
  }

  const toggleEmployee = async (emp: User) => {
    try {
      await run('UPDATE users SET is_active = ? WHERE id = ?', [emp.is_active ? 0 : 1, emp.id])
      await loadData()
    } catch (error) {
      console.error('Failed to toggle employee:', error)
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center h-64">
      <div className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
    </div>
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Employees</h1>
          <p className="text-gray-500">Manage staff access</p>
        </div>
        <Button onClick={generateInviteCode}>Generate Invite Code</Button>
      </div>

      <Card>
        <h2 className="text-lg font-semibold mb-4">Employee List</h2>
        {employees.length === 0 ? (
          <p className="text-gray-500 text-center py-8">No employees yet. Share an invite code to add staff.</p>
        ) : (
          <div className="space-y-2">
            {employees.map((emp) => (
              <div
                key={emp.id}
                className={`flex items-center justify-between p-4 rounded-lg border ${
                  emp.is_active ? 'bg-white border-gray-200' : 'bg-gray-50 border-gray-200'
                }`}
              >
                <div>
                  <p className={`font-medium ${!emp.is_active && 'text-gray-400'}`}>{emp.full_name}</p>
                  <p className="text-sm text-gray-500">{emp.email || emp.phone}</p>
                </div>
                <Button
                  size="sm"
                  variant={emp.is_active ? 'danger' : 'primary'}
                  onClick={() => toggleEmployee(emp)}
                >
                  {emp.is_active ? 'Deactivate' : 'Activate'}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal isOpen={showCodeModal} onClose={() => setShowCodeModal(false)} title="Invite Code Generated" size="sm">
        <div className="text-center">
          <p className="text-gray-600 mb-4">Share this code with your employee:</p>
          <code className="block text-2xl font-mono bg-gray-100 p-4 rounded-lg">{newCode}</code>
          {newCodeExpiry && (
            <p className="text-sm text-gray-500 mt-3">Expires: {new Date(newCodeExpiry).toLocaleString()}</p>
          )}
          <p className="text-sm text-gray-500 mt-3">
            Employee should register online using this invite code.
          </p>
          <Button className="mt-4" onClick={() => setShowCodeModal(false)}>Done</Button>
        </div>
      </Modal>
    </div>
  )
}
