import { useEffect, useState } from 'react'
import { Button, Card, Modal } from '@/components/ui'
import { query, run } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import type { User, InviteCode } from '@/types'
import { v4 as uuid } from 'uuid'

export function EmployeesPage() {
  const { business } = useAuthStore()
  const [employees, setEmployees] = useState<User[]>([])
  const [inviteCodes, setInviteCodes] = useState<InviteCode[]>([])
  const [loading, setLoading] = useState(true)
  const [showCodeModal, setShowCodeModal] = useState(false)
  const [newCode, setNewCode] = useState('')

  useEffect(() => {
    loadData()
  }, [business])

  const loadData = async () => {
    if (!business) return
    try {
      const [emps, codes] = await Promise.all([
        query<User>(
          `SELECT * FROM users WHERE business_id = ? AND role = 'employee' ORDER BY full_name`,
          [business.id]
        ),
        query<InviteCode>(
          `SELECT * FROM invite_codes WHERE business_id = ? AND used_by IS NULL ORDER BY created_at DESC`,
          [business.id]
        ),
      ])
      setEmployees(emps)
      setInviteCodes(codes)
    } catch (error) {
      console.error('Failed to load data:', error)
    } finally {
      setLoading(false)
    }
  }

  const generateInviteCode = async () => {
    if (!business) return
    try {
      const code = uuid().slice(0, 8).toUpperCase()
      await run(
        'INSERT INTO invite_codes (id, business_id, code) VALUES (?, ?, ?)',
        [uuid(), business.id, code]
      )
      setNewCode(code)
      setShowCodeModal(true)
      await loadData()
    } catch (error) {
      console.error('Failed to generate code:', error)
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

      {/* Active invite codes */}
      {inviteCodes.length > 0 && (
        <Card>
          <h2 className="text-lg font-semibold mb-4">Active Invite Codes</h2>
          <div className="space-y-2">
            {inviteCodes.map((code) => (
              <div key={code.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                <code className="font-mono text-lg">{code.code}</code>
                <span className="text-sm text-gray-500">
                  Created {new Date(code.created_at).toLocaleDateString()}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Employees list */}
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

      {/* New code modal */}
      <Modal isOpen={showCodeModal} onClose={() => setShowCodeModal(false)} title="Invite Code Generated" size="sm">
        <div className="text-center">
          <p className="text-gray-600 mb-4">Share this code with your employee:</p>
          <code className="block text-2xl font-mono bg-gray-100 p-4 rounded-lg">{newCode}</code>
          <p className="text-sm text-gray-500 mt-4">
            They can use this at the employee signup page.
          </p>
          <Button className="mt-4" onClick={() => setShowCodeModal(false)}>Done</Button>
        </div>
      </Modal>
    </div>
  )
}
