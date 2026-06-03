import { useEffect, useState } from 'react'
import { Button, Card, Modal } from '@/components/ui'
import { query, run } from '@/lib/db'
import { emitEmployeeDeactivated, emitEmployeeReactivated } from '@/lib/sync-events'
import { useAuthStore } from '@/store/authStore'
import type { User } from '@/types'

export function EmployeesPage() {
  const { business } = useAuthStore()
  const [employees, setEmployees] = useState<User[]>([])
  const [loading, setLoading] = useState(true)
  const [searchTerm, setSearchTerm] = useState('')
  const [filter, setFilter] = useState<'all' | 'active' | 'inactive'>('active')
  const [workingEmployeeId, setWorkingEmployeeId] = useState<string | null>(null)
  const [showCodeModal, setShowCodeModal] = useState(false)
  const [newCode, setNewCode] = useState('')
  const [newCodeExpiry, setNewCodeExpiry] = useState('')
  const [copied, setCopied] = useState(false)

  const [resetTarget, setResetTarget] = useState<User | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showNewPw, setShowNewPw] = useState(false)
  const [showConfirmPw, setShowConfirmPw] = useState(false)
  const [resetting, setResetting] = useState(false)

  useEffect(() => {
    loadData()
  }, [business])

  const loadData = async () => {
    if (!business) return
    try {
      const emps = await query<User>(
        `SELECT * FROM users WHERE business_id = ? AND LOWER(role) = 'employee' ORDER BY is_active DESC, full_name`,
        [business.id]
      )
      setEmployees(emps)
    } catch (error) {
      console.error('Failed to load employees:', error)
    } finally {
      setLoading(false)
    }
  }

  const filteredEmployees = employees.filter((emp) => {
    const term = searchTerm.trim().toLowerCase()
    const matchesSearch =
      term.length === 0 ||
      emp.full_name.toLowerCase().includes(term) ||
      (emp.email || '').toLowerCase().includes(term) ||
      (emp.phone || '').toLowerCase().includes(term)

    const matchesFilter =
      filter === 'all' ||
      (filter === 'active' && !!emp.is_active) ||
      (filter === 'inactive' && !emp.is_active)

    return matchesSearch && matchesFilter
  })

  const activeCount = employees.filter((e) => !!e.is_active).length
  const inactiveCount = employees.filter((e) => !e.is_active).length

  const generateInviteCode = async () => {
    try {
      const result = await window.electronAPI.invites.generateOnline()
      if (!result.success || !result.data?.code) {
        throw new Error(result.error || 'Failed to generate invite code')
      }

      setNewCode(result.data.code)
      setNewCodeExpiry(result.data.expires_at || '')
      setCopied(false)
      setShowCodeModal(true)
    } catch (error: any) {
      alert(error.message || 'Failed to generate code')
    }
  }

  const copyInviteCode = async () => {
    if (!newCode) return
    try {
      await navigator.clipboard.writeText(newCode)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      alert('Failed to copy code. Copy manually.')
    }
  }

  const toggleEmployee = async (emp: User) => {
    if (!business) return
    try {
      setWorkingEmployeeId(emp.id)
      const nextActive = emp.is_active ? 0 : 1
      await run('UPDATE users SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [nextActive, emp.id])
      if (nextActive === 0) {
        await emitEmployeeDeactivated({ businessId: business.id, userId: emp.id })
      } else {
        await emitEmployeeReactivated({ businessId: business.id, userId: emp.id })
      }
      await loadData()
    } catch (error) {
      console.error('Failed to toggle employee:', error)
    } finally {
      setWorkingEmployeeId(null)
    }
  }

  const openResetModal = (emp: User) => {
    setResetTarget(emp)
    setNewPassword('')
    setConfirmPassword('')
    setShowNewPw(false)
    setShowConfirmPw(false)
  }

  const handleResetPassword = async () => {
    if (!resetTarget) return
    if (newPassword.length < 6) {
      alert('Password must be at least 6 characters.')
      return
    }
    if (newPassword !== confirmPassword) {
      alert('Passwords do not match.')
      return
    }
    try {
      setResetting(true)
      const result = await window.electronAPI.auth.adminResetEmployeePassword({
        userId: resetTarget.id,
        newPassword,
      })
      if (!result.success) throw new Error(result.error || 'Failed to reset password')
      setResetTarget(null)
      alert(`Password reset for ${resetTarget.full_name}. They will need to log in again.`)
    } catch (error: any) {
      alert(error.message || 'Failed to reset password')
    } finally {
      setResetting(false)
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center h-64">
      <div className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
    </div>
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Employees</h1>
          <p className="text-gray-500">Manage staff access, status, and onboarding.</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="rounded-xl border border-white/70 bg-white/70 px-4 py-2 text-sm">
            <span className="text-gray-500">Active:</span>{' '}
            <span className="font-semibold text-emerald-700">{activeCount}</span>
          </div>
          <div className="rounded-xl border border-white/70 bg-white/70 px-4 py-2 text-sm">
            <span className="text-gray-500">Inactive:</span>{' '}
            <span className="font-semibold text-gray-700">{inactiveCount}</span>
          </div>
          <Button onClick={generateInviteCode}>Generate Invite Code</Button>
        </div>
      </div>

      <Card>
        <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <h2 className="text-lg font-semibold">Employee Directory</h2>
          <div className="flex flex-col gap-2 md:flex-row md:items-center">
            <input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by name, email, phone"
              className="min-w-[260px] rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
            />
            <div className="inline-flex rounded-xl border border-gray-200 bg-white p-1">
              {(['active', 'inactive', 'all'] as const).map((value) => (
                <button
                  key={value}
                  onClick={() => setFilter(value)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize ${
                    filter === value ? 'bg-primary-600 text-white' : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
        </div>

        {employees.length === 0 ? (
          <p className="text-gray-500 text-center py-8">No employees yet. Share an invite code to add staff.</p>
        ) : filteredEmployees.length === 0 ? (
          <p className="text-gray-500 text-center py-8">No employees match this filter.</p>
        ) : (
          <div className="space-y-3">
            {filteredEmployees.map((emp) => (
              <div
                key={emp.id}
                className={`flex items-center justify-between gap-4 rounded-xl border p-4 ${
                  emp.is_active ? 'bg-white border-gray-200' : 'bg-gray-50 border-gray-200 opacity-90'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`flex h-10 w-10 items-center justify-center rounded-xl text-sm font-semibold ${
                      emp.is_active ? 'bg-primary-50 text-primary-700' : 'bg-gray-200 text-gray-600'
                    }`}
                  >
                    {(emp.full_name || 'U').charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <p className={`font-medium ${!emp.is_active ? 'text-gray-500' : 'text-gray-900'}`}>{emp.full_name || 'Unknown user'}</p>
                    <p className="text-sm text-gray-500">{emp.email || emp.phone || 'No contact info'}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                      emp.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-200 text-gray-700'
                    }`}
                  >
                    {emp.is_active ? 'Active' : 'Inactive'}
                  </span>
                  <Button
                    size="sm"
                    variant={emp.is_active ? 'danger' : 'primary'}
                    onClick={() => toggleEmployee(emp)}
                    loading={workingEmployeeId === emp.id}
                  >
                    {emp.is_active ? 'Deactivate' : 'Activate'}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => openResetModal(emp)}
                    className="border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100"
                  >
                    Reset Password
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal isOpen={!!resetTarget} onClose={() => setResetTarget(null)} title="Reset Employee Password" size="sm">
        {resetTarget && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-xl bg-purple-50 p-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-purple-100 text-purple-700 text-lg font-bold">
                {(resetTarget.full_name || 'U').charAt(0).toUpperCase()}
              </div>
              <div>
                <p className="font-medium text-gray-900">{resetTarget.full_name}</p>
                <p className="text-xs text-gray-500">{resetTarget.email || resetTarget.phone || 'No contact'}</p>
              </div>
            </div>
            <p className="text-sm text-gray-600">
              The employee will be signed out of all devices and must log in again with the new password.
            </p>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700">New Password</label>
                <div className="relative">
                  <input
                    type={showNewPw ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min. 6 characters"
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 pr-10 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPw(!showNewPw)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    {showNewPw ? '🙈' : '👁'}
                  </button>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700">Confirm Password</label>
                <div className="relative">
                  <input
                    type={showConfirmPw ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat new password"
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 pr-10 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPw(!showConfirmPw)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    {showConfirmPw ? '🙈' : '👁'}
                  </button>
                </div>
              </div>
            </div>
            <div className="flex gap-2 justify-end pt-1">
              <Button variant="secondary" onClick={() => setResetTarget(null)} disabled={resetting}>
                Cancel
              </Button>
              <Button
                onClick={handleResetPassword}
                loading={resetting}
                className="bg-purple-600 hover:bg-purple-700 text-white"
              >
                Reset Password
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal isOpen={showCodeModal} onClose={() => setShowCodeModal(false)} title="Invite Code Generated" size="sm">
        <div className="text-center">
          <p className="text-gray-600 mb-4">Share this code with your employee:</p>
          <code className="block text-2xl font-mono bg-gray-100 p-4 rounded-lg">{newCode}</code>
          <div className="mt-3 flex items-center justify-center gap-2">
            <Button size="sm" variant="secondary" onClick={copyInviteCode}>
              {copied ? 'Copied' : 'Copy Code'}
            </Button>
          </div>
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
