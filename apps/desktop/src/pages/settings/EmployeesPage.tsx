import { useEffect, useState } from 'react'
import { Button, Empty, Input, Modal, PageHeader, PageLoading, Segmented } from '@/components/ui'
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
    return <PageLoading />
  }

  return (
    <div className="max-w-[980px]">
      <PageHeader
        title="Staff"
        meta={<>{activeCount} active{inactiveCount > 0 ? ` · ${inactiveCount} switched off` : ''} · staff can sell and check stock; only you see takings, reports and settings</>}
        actions={<Button onClick={generateInviteCode}>Invite staff</Button>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Name, email or phone"
          className="h-9 w-full max-w-xs rounded-md border border-border-strong bg-surface-panel px-3 text-sm"
        />
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'active', label: 'Active' },
            { value: 'inactive', label: 'Switched off' },
            { value: 'all', label: 'All' },
          ]}
        />
      </div>

      <div className="rounded-lg border border-border bg-surface-panel px-4">
        {employees.length === 0 ? (
          <Empty action={<Button onClick={generateInviteCode}>Invite staff</Button>}>
            No staff yet. Create an invite code and they sign up with it on their own phone or computer.
          </Empty>
        ) : filteredEmployees.length === 0 ? (
          <Empty>No one matches this filter.</Empty>
        ) : (
          <table className="ledger">
            <thead>
              <tr>
                <th className="!pl-0">Name</th>
                <th>Contact</th>
                <th>Status</th>
                <th className="!pr-0" />
              </tr>
            </thead>
            <tbody>
              {filteredEmployees.map((emp) => (
                <tr key={emp.id} className={emp.is_active ? '' : 'opacity-60'}>
                  <td className="!pl-0 font-medium text-ink-600">{emp.full_name || 'Unknown user'}</td>
                  <td className="text-[13px] text-paper-600">{emp.email || emp.phone || '—'}</td>
                  <td>{emp.is_active ? <span className="tag tag-good">Can sign in</span> : <span className="tag">Switched off</span>}</td>
                  <td className="!pr-0 text-right text-[13px]">
                    <button className="rounded px-2 py-1 text-paper-600 hover:bg-paper-100 hover:text-ink-600" onClick={() => openResetModal(emp)}>
                      New password
                    </button>
                    <button
                      className={`rounded px-2 py-1 ${emp.is_active ? 'text-paper-600 hover:bg-red-50 hover:text-red-600' : 'font-medium text-ink-600 hover:bg-paper-100'}`}
                      onClick={() => toggleEmployee(emp)}
                      disabled={workingEmployeeId === emp.id}
                    >
                      {workingEmployeeId === emp.id ? 'Saving…' : emp.is_active ? 'Switch off' : 'Switch on'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Modal isOpen={!!resetTarget} onClose={() => setResetTarget(null)} title={resetTarget ? `New password for ${resetTarget.full_name}` : 'New password'} size="sm">
        {resetTarget && (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-paper-700">
              They'll be signed out everywhere and need this password to sign back in. Tell them in person.
            </p>
            <Input
              label="New password"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 6 characters"
            />
            <Input
              label="Type it again"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="secondary" onClick={() => setResetTarget(null)} disabled={resetting}>
                Cancel
              </Button>
              <Button onClick={handleResetPassword} loading={resetting}>
                Set password
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal isOpen={showCodeModal} onClose={() => setShowCodeModal(false)} title="Invite code" size="sm">
        <div>
          <p className="text-sm text-paper-700">Give this code to the new staff member. They enter it when they create their account.</p>
          <div className="mt-4 flex items-center justify-between gap-3 rounded-md border border-border-strong bg-paper-50 px-4 py-3">
            <code className="num text-[26px] font-semibold tracking-[0.12em] text-ink-600">{newCode}</code>
            <Button size="sm" variant="secondary" onClick={copyInviteCode}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          {newCodeExpiry && (
            <p className="mt-2 text-[12.5px] text-paper-500">Works until {new Date(newCodeExpiry).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}. One person per code.</p>
          )}
          <div className="mt-5 flex justify-end">
            <Button onClick={() => setShowCodeModal(false)}>Done</Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
