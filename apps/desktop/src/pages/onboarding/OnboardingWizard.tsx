import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Input } from '@/components/ui'
import { EnginePickerModal } from '@/components/EnginePickerModal'
import { useAuthStore } from '@/store/authStore'
import { run, query } from '@/lib/db'
import { addEngineWithParts } from '@/lib/engines'
import { emitBusinessUpdated, emitSettingsUpdated } from '@/lib/sync-events'

type WizardStep = 0 | 1 | 2 | 3

const STEP_TITLES = ['Welcome', 'Your shop', 'Your engines', 'Before you open']

export function OnboardingWizard() {
  const navigate = useNavigate()
  const { business, user, refreshUser } = useAuthStore()
  const [step, setStep] = useState<WizardStep>(0)
  const [saving, setSaving] = useState(false)

  const [bizForm, setBizForm] = useState({ name: '', allowOversell: false })

  // Engines already in this shop's list (also feeds the picker so it marks what's added)
  const [engines, setEngines] = useState<Array<{ id: string; name: string }>>([])
  const [addedThisSession, setAddedThisSession] = useState<string[]>([])
  const [showPicker, setShowPicker] = useState(false)
  const [addError, setAddError] = useState('')

  const [backupDone, setBackupDone] = useState(false)
  const [syncStatus, setSyncStatus] = useState<{ pendingCount: number; isOnline: boolean }>({
    pendingCount: 0,
    isOnline: false,
  })

  const businessId = business?.id || ''

  const loadEngines = async () => {
    if (!businessId) return
    const rows = await query<{ id: string; name: string }>(
      'SELECT id, name FROM engine_types WHERE business_id = ? AND is_active = 1 ORDER BY name',
      [businessId]
    )
    setEngines(rows)
  }

  useEffect(() => {
    if (!business) return
    setBizForm({ name: business.name || '', allowOversell: false })
    query<{ allow_oversell: number }>('SELECT allow_oversell FROM businesses WHERE id = ?', [business.id])
      .then((rows) => setBizForm((prev) => ({ ...prev, allowOversell: rows[0]?.allow_oversell === 1 })))
      .catch(() => {})
    loadEngines().catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const next = () => setStep((s) => Math.min(s + 1, 3) as WizardStep)
  const prev = () => setStep((s) => Math.max(s - 1, 0) as WizardStep)

  const handleSaveBusiness = async () => {
    if (!businessId) return
    setSaving(true)
    try {
      await run(
        'UPDATE businesses SET name = ?, allow_oversell = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [bizForm.name.trim(), bizForm.allowOversell ? 1 : 0, businessId]
      )
      const now = new Date().toISOString()
      await emitBusinessUpdated({ businessId, name: bizForm.name.trim(), updatedAt: now })
      await emitSettingsUpdated({ businessId, allowOversell: bizForm.allowOversell, updatedAt: now })
      await refreshUser()
      next()
    } catch (err: any) {
      alert(err.message || 'Could not save your shop details')
    } finally {
      setSaving(false)
    }
  }

  const handleAddEngine = async (engineModel: string) => {
    if (!businessId || !engineModel.trim()) return
    setAddError('')
    const name = engineModel.trim().toUpperCase()
    if (engines.some((e) => e.name.toUpperCase() === name)) {
      setAddError(`${name} is already in your list.`)
      return
    }
    setSaving(true)
    try {
      const { engineName } = await addEngineWithParts(businessId, engineModel)
      setAddedThisSession((prev) => [...prev, engineName])
      await loadEngines()
    } catch (err: any) {
      setAddError(err.message || `Could not add ${name}`)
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
      if (result.success && !result.canceled) setBackupDone(true)
    } catch {}
  }

  const handleSnoozeBackup = async () => {
    const snoozeUntil = new Date()
    snoozeUntil.setDate(snoozeUntil.getDate() + 7)
    await run('UPDATE businesses SET backup_nag_snooze_until = ? WHERE id = ?', [snoozeUntil.toISOString(), businessId])
    setBackupDone(true)
  }

  const handleComplete = async () => {
    await run('UPDATE businesses SET onboarding_complete = 1 WHERE id = ?', [businessId])
    await refreshUser()
    if (user?.role !== 'owner') {
      navigate('/sales/new', { replace: true })
    } else if (engines.length > 0) {
      // Engines come in at zero price and zero stock: the parts list is where those go next.
      navigate('/inventory/products', { replace: true })
    } else {
      navigate('/dashboard', { replace: true })
    }
  }

  const handleRestoreBackup = async () => {
    try {
      const result = await window.electronAPI.backup.restore()
      if (result.success && !result.canceled) await window.electronAPI.restartApp()
    } catch {}
  }

  const heading = (title: string, sub?: string) => (
    <div>
      <h2 className="display text-[28px] font-semibold leading-[1.1] text-ink-600">{title}</h2>
      {sub && <p className="mt-2 max-w-md text-[14px] leading-relaxed text-paper-600">{sub}</p>}
    </div>
  )

  const renderWelcome = () => (
    <div className="space-y-6">
      {heading(
        'Set up your shop',
        'Three quick steps: your shop name, the engines you stock, and a backup. Prices and stock go in afterwards, on the parts list.'
      )}
      <div className="flex max-w-xs flex-col gap-3 pt-2">
        <Button onClick={next} fullWidth>Start</Button>
        <Button variant="secondary" onClick={handleRestoreBackup} fullWidth>
          Restore from a backup file
        </Button>
        <p className="pt-1 text-sm text-paper-500">
          Already set up on another computer?{' '}
          <a
            href="#"
            className="font-medium text-ink-600 underline underline-offset-2"
            onClick={(e) => { e.preventDefault(); navigate('/login') }}
          >
            Sign in
          </a>
        </p>
      </div>
    </div>
  )

  const renderShop = () => (
    <div className="space-y-6">
      {heading('Your shop', 'This name goes on receipts and invoices.')}
      <div className="space-y-4">
        <Input
          label="Shop name"
          value={bizForm.name}
          onChange={(e) => setBizForm({ ...bizForm, name: e.target.value })}
          placeholder="e.g. Ebube Motors…"
          autoComplete="organization"
        />
        <label className="flex items-start gap-3 text-[13.5px] text-paper-700">
          <input
            type="checkbox"
            checked={bizForm.allowOversell}
            onChange={(e) => setBizForm({ ...bizForm, allowOversell: e.target.checked })}
            className="mt-0.5 h-4 w-4 rounded-sm border-border-strong accent-ink-600"
          />
          <span>
            Allow selling a size the app shows as zero
            <span className="mt-0.5 block text-[12.5px] text-paper-500">
              Turn on if stock sometimes arrives before you record it. Stock can then go below zero.
            </span>
          </span>
        </label>
        <p className="text-[13px] text-paper-500">Amounts are in naira (₦).</p>
      </div>
      <div className="flex justify-between pt-4">
        <Button variant="secondary" onClick={prev}>Back</Button>
        <Button onClick={handleSaveBusiness} loading={saving} disabled={!bizForm.name.trim()}>
          Save and continue
        </Button>
      </div>
    </div>
  )

  const renderEngines = () => (
    <div className="space-y-6">
      {heading(
        'The engines you stock',
        'Pick each engine from the built-in TAIHO catalogue, or type its code if it isn’t listed. Each one comes with its main and con-rod bearings in every size from STD to 1.00, plus the full set.'
      )}

      <div className="rounded-[3px] border border-border bg-surface-panel">
        {engines.length === 0 ? (
          <p className="px-4 py-6 text-[13.5px] text-paper-500">No engines yet.</p>
        ) : (
          <div className="max-h-[300px] overflow-y-auto">
          <table className="ledger w-full">
            <thead>
              <tr>
                <th>Engine</th>
                <th>Added</th>
              </tr>
            </thead>
            <tbody>
              {engines.map((e) => (
                <tr key={e.id}>
                  <td className="font-mono text-[13.5px] font-medium text-ink-600">{e.name}</td>
                  <td className="text-[13px] text-paper-600">
                    {addedThisSession.includes(e.name) ? 'Main, con-rod, set' : 'Already in your list'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3">
          <p className="text-[12.5px] text-paper-500">
            {engines.length === 0 ? 'Add as many as you like.' : `${engines.length} ${engines.length === 1 ? 'engine' : 'engines'}`}
          </p>
          <Button size="sm" variant="secondary" onClick={() => setShowPicker(true)} loading={saving}>
            Add an engine
          </Button>
        </div>
      </div>
      {addError && <p className="text-[13px] text-red-700">{addError}</p>}

      <p className="text-[13px] leading-relaxed text-paper-600">
        Piston rings and cylinder liners go in from the parts list with <span className="font-medium text-ink-600">Add part</span>.
        Its catalogue look-up fills in the NPR and TP part numbers.
      </p>

      <div className="flex justify-between pt-4">
        <Button variant="secondary" onClick={prev}>Back</Button>
        <Button onClick={next}>{engines.length === 0 ? 'Skip for now' : 'Continue'}</Button>
      </div>

      <EnginePickerModal
        isOpen={showPicker}
        onClose={() => setShowPicker(false)}
        existingNames={engines.map((e) => e.name)}
        onSelect={(engineModel) => {
          setShowPicker(false)
          handleAddEngine(engineModel)
        }}
      />
    </div>
  )

  const syncLine = !syncStatus.isOnline
    ? 'Offline right now. Everything you record is kept and sends when the connection is back.'
    : syncStatus.pendingCount > 0
      ? `Online. ${syncStatus.pendingCount} ${syncStatus.pendingCount === 1 ? 'change' : 'changes'} waiting to send.`
      : 'Online and up to date.'

  const renderBeforeYouOpen = () => (
    <div className="space-y-6">
      {heading('Before you open')}

      <dl className="divide-y divide-border rounded-[3px] border border-border bg-surface-panel text-[13.5px]">
        <div className="flex gap-4 px-4 py-3">
          <dt className="w-32 shrink-0 font-medium text-ink-600">No internet</dt>
          <dd className="text-paper-600">Selling and receiving stock keep working. Nothing waits on the connection.</dd>
        </div>
        <div className="flex gap-4 px-4 py-3">
          <dt className="w-32 shrink-0 font-medium text-ink-600">Sync</dt>
          <dd className="text-paper-600">About once a minute when online, so staff phones and the counter PC see the same stock.</dd>
        </div>
        <div className="flex items-center gap-4 px-4 py-3">
          <dt className="w-32 shrink-0 font-medium text-ink-600">Now</dt>
          <dd className="flex flex-1 items-center justify-between gap-3 text-paper-600">
            <span>{syncLine}</span>
            {syncStatus.isOnline && syncStatus.pendingCount > 0 && (
              <Button size="xs" variant="secondary" onClick={handleSyncNow}>Send now</Button>
            )}
          </dd>
        </div>
      </dl>

      <div className="space-y-3">
        <p className="text-[14px] leading-relaxed text-paper-700">
          Save a backup file somewhere off this computer, like a flash drive. If the computer dies, the file brings everything back.
        </p>
        {backupDone ? (
          <p className="text-[13.5px] font-medium text-green-800">Done. You can make another any time from Settings, Backup.</p>
        ) : (
          <div className="flex flex-wrap gap-3">
            <Button onClick={handleExportBackup}>Save a backup file</Button>
            <Button variant="ghost" onClick={handleSnoozeBackup}>Remind me in a week</Button>
          </div>
        )}
      </div>

      <div className="flex justify-between pt-4">
        <Button variant="secondary" onClick={prev}>Back</Button>
        <Button onClick={handleComplete}>
          {user?.role === 'owner' && engines.length > 0 ? 'Go to prices and stock' : 'Open AutoStock'}
        </Button>
      </div>
    </div>
  )

  const steps = [renderWelcome, renderShop, renderEngines, renderBeforeYouOpen]

  return (
    <div className="grid min-h-screen bg-surface-base lg:grid-cols-[280px_1fr]">
      <aside className="hidden border-r border-border bg-surface-nav px-6 py-8 lg:block">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-[3px] bg-ink-600 font-mono text-[12px] font-semibold text-amber-400">A</span>
          <span className="display text-[17px] font-bold uppercase tracking-[0.02em] text-ink-600">AutoStock</span>
        </div>
        <p className="mt-10 text-[13px] text-paper-500">Setting up {business?.name || 'your shop'}</p>
        <ol className="mt-3 space-y-1">
          {STEP_TITLES.map((title, i) => (
            <li key={title} className={`flex items-center gap-3 rounded-[3px] px-2 py-1.5 text-[13.5px] ${i === step ? 'bg-surface-panel font-semibold text-ink-600 ring-1 ring-inset ring-border-strong' : i < step ? 'text-paper-600' : 'text-paper-400'}`}>
              <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border text-[10px] ${i < step ? 'border-ink-600 bg-ink-600 text-paper-50' : i === step ? 'border-amber-500 bg-amber-500' : 'border-border-strong'}`}>
                {i < step ? '✓' : ''}
              </span>
              {title}
            </li>
          ))}
        </ol>
      </aside>
      <main className="flex items-start justify-center px-6 py-12 lg:items-center">
        <div className="w-full max-w-xl">
          {step > 0 && <p className="mb-3 text-[13px] text-paper-500 lg:hidden">Step {step} of {STEP_TITLES.length - 1}</p>}
          {steps[step]()}
        </div>
      </main>
    </div>
  )
}
