import React, { useState, useEffect, useCallback } from 'react'
import { Outlet, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuthStore, useIsOwner } from '@/store/authStore'
import { Button, useConfirm } from '@/components/ui'

function timeAgo(iso: string | null): string {
  if (!iso) return 'never'
  const diff = Math.max(0, Date.now() - new Date(iso).getTime())
  const m = Math.round(diff / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  return new Date(iso).toLocaleDateString('en-NG')
}

interface NavItemProps {
  to: string
  label: string
  badge?: number
  end?: boolean
}

function NavItem({ to, label, badge, end }: NavItemProps) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `group relative flex h-8 items-center justify-between rounded-[3px] pl-3 pr-2 text-[13.5px] transition-colors ${
          isActive
            ? 'bg-surface-panel font-semibold text-ink-600 ring-1 ring-inset ring-border-strong'
            : 'text-paper-600 hover:bg-paper-200/70 hover:text-ink-600'
        }`
      }
    >
      <span className="truncate">{label}</span>
      {badge !== undefined && badge > 0 && (
        <span className="num rounded-sm bg-red-500 px-1.5 text-[11px] font-semibold leading-[18px] text-paper-50">{badge}</span>
      )}
    </NavLink>
  )
}

function NavSection({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mt-5 first:mt-0">
      <p className="col-head mb-1 px-3 text-[10.5px] text-paper-400">{label}</p>
      <div className="space-y-px">{children}</div>
    </div>
  )
}

const SETTINGS_TABS: Array<{ to: string; label: string }> = [
  { to: '/settings/business', label: 'Business' },
  { to: '/settings/payment', label: 'Payment details' },
  { to: '/settings/employees', label: 'Staff' },
  { to: '/settings/variant-labels', label: 'Sizes' },
  { to: '/settings/devices', label: 'Devices' },
  { to: '/settings/backup', label: 'Backup' },
  { to: '/settings/reset', label: 'Reset' },
]

function SettingsTabs() {
  return (
    <div className="no-print -mx-8 mb-6 border-b border-border px-8">
      <p className="col-head pt-1 text-paper-400">Settings</p>
      <nav className="-mb-px mt-2 flex gap-5 overflow-x-auto">
        {SETTINGS_TABS.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            className={({ isActive }) =>
              `whitespace-nowrap border-b-2 pb-2.5 text-[13.5px] transition-colors ${
                isActive ? 'border-amber-500 font-semibold text-ink-600' : 'border-transparent text-paper-500 hover:text-ink-600'
              }`
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

interface SyncStatus {
  pendingCount: number
  failedCount: number
  blockedCount: number
  conflictCount: number
  lastSyncAt: string | null
  lastSuccessfulSyncAt: string | null
  lastAttemptedSyncAt: string | null
  lowBandwidthMode: boolean
  lastError: string | null
  isSyncing: boolean
  isOnline: boolean
  snapshotMode: boolean
  snapshotRolloutPhase: 1 | 2 | 3 | 4
  enabledSnapshotDomains: string[]
  snapshotIntegrityByDomain: Record<string, 'ok' | 'failed' | 'unknown'>
  snapshotDomainVersions: Array<{ domain: string; version: string; generatedAt: string; checksum: string }>
}

type SyncTab = 'pending' | 'failed' | 'conflicts' | 'activity' | 'inventory'

interface InventoryDiagnostics {
  perSku: Array<{
    skuKey: string
    productId: string
    productName: string
    variantId: string | null
    variantLabel: string | null
    qtyOnHand: number
    lastDeltas: number[]
    lastMovementAt: string | null
  }>
  driftProducts: Array<{
    productId: string
    name: string
    productQty: number
    variantSum: number
    drift: number
  }>
  recentMovements: Array<{
    id: string
    productId: string
    productName: string
    variantId: string | null
    variantLabel: string | null
    qtyDelta: number
    action: string
    note: string | null
    createdAt: string
  }>
  duplicateProducts: Array<{
    key: string
    count: number
    productIds: string[]
  }>
  appliedEventsCount: number
  ledgerRowsCount: number
  outboxPendingCount: number
  lastSyncAt: string | null
}

function SyncIndicator({ onSessionExpired }: { onSessionExpired: (reason?: string) => Promise<void> | void }) {
  const [confirmDialog, confirm] = useConfirm()
  const [status, setStatus] = useState<SyncStatus>({
    pendingCount: 0,
    failedCount: 0,
    blockedCount: 0,
    conflictCount: 0,
    lastSyncAt: null,
    lastSuccessfulSyncAt: null,
    lastAttemptedSyncAt: null,
    lowBandwidthMode: false,
    lastError: null,
    isSyncing: false,
    isOnline: false,
    snapshotMode: false,
    snapshotRolloutPhase: 1,
    enabledSnapshotDomains: [],
    snapshotIntegrityByDomain: {},
    snapshotDomainVersions: [],
  })
  const [open, setOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<SyncTab>('pending')
  const [syncing, setSyncing] = useState(false)
  const [repairing, setRepairing] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [repairReport, setRepairReport] = useState<string | null>(null)
  const [pendingRows, setPendingRows] = useState<any[]>([])
  const [failedRows, setFailedRows] = useState<any[]>([])
  const [conflictRows, setConflictRows] = useState<any[]>([])
  const [activityRows, setActivityRows] = useState<any[]>([])
  const [inventoryDiagnostics, setInventoryDiagnostics] = useState<InventoryDiagnostics | null>(null)
  const [domainVersions, setDomainVersions] = useState<Array<{ domain: string; version: string; generated_at: string; checksum: string }>>([])
  const [diagnosticPreview, setDiagnosticPreview] = useState<string | null>(null)

  const refreshStatus = useCallback(async () => {
    try {
      const result = await window.electronAPI.sync.status()
      if (result.success && result.data) {
        setStatus(result.data)
      }
    } catch {}
  }, [])

  const loadDetails = useCallback(async () => {
    try {
      const [pending, failed, conflicts, activity, inventory, domainVersionResult] = await Promise.all([
        window.electronAPI.db.query(
          `SELECT event_id, event_type, created_at, status
           FROM sync_outbox
           WHERE status IN ('pending', 'sending')
           ORDER BY seq ASC
           LIMIT 200`
        ),
        window.electronAPI.db.query(
          `SELECT event_id, event_type, created_at,
                  COALESCE(last_error_message, last_error, 'Sync failed') AS last_error_message,
                  next_retry_at
           FROM sync_outbox
           WHERE status = 'failed'
           ORDER BY datetime(COALESCE(next_retry_at, created_at)) ASC
           LIMIT 200`
        ),
        window.electronAPI.db.query(
          `SELECT id, event_id, entity_type, entity_id, local_payload_json, server_payload_json, created_at
           FROM conflict_cases
           WHERE resolved_at IS NULL
           ORDER BY datetime(created_at) DESC
           LIMIT 200`
        ),
        window.electronAPI.db.query(
          `SELECT source, event_id, summary_text, created_at
           FROM sync_activity_log
           ORDER BY datetime(created_at) DESC
           LIMIT 200`
        ),
        window.electronAPI.sync.inventoryDiagnostics(),
        window.electronAPI.db.query(
          `SELECT domain, version, generated_at, checksum
           FROM domain_versions
           ORDER BY domain ASC`
        ),
      ])

      setPendingRows(pending.success ? pending.data || [] : [])
      setFailedRows(failed.success ? failed.data || [] : [])
      setConflictRows(conflicts.success ? conflicts.data || [] : [])
      setActivityRows(activity.success ? activity.data || [] : [])
      setInventoryDiagnostics(inventory.success ? (inventory.data || null) : null)
      setDomainVersions(domainVersionResult.success ? domainVersionResult.data || [] : [])
    } catch {}
  }, [])

  useEffect(() => {
    refreshStatus()
    const interval = setInterval(refreshStatus, 10000)

    window.electronAPI.sync.onStatusChanged((data: any) => {
      setStatus((prev) => ({ ...prev, ...data }))
    })

    return () => {
      clearInterval(interval)
      window.electronAPI.sync.removeStatusListener()
    }
  }, [refreshStatus])

  useEffect(() => {
    if (open) {
      loadDetails()
    }
  }, [open, loadDetails, status.pendingCount, status.failedCount, status.conflictCount])

  const handleSync = async () => {
    setSyncing(true)
    setSyncError(null)
    try {
      const result = await window.electronAPI.sync.now()
      if (!result.success) {
        const message = result.error || 'Sync failed'
        if (message === 'Authentication expired') {
          await onSessionExpired('Session expired. Please log in online again.')
        } else {
          setSyncError(message)
        }
      }
      await refreshStatus()
      await loadDetails()
    } catch {} finally {
      setSyncing(false)
    }
  }

  const handleRepair = async () => {
    setRepairing(true)
    setSyncError(null)
    setRepairReport(null)
    try {
      const result = await window.electronAPI.sync.repair()
      if (!result.success) {
        setSyncError(result.error || 'Repair Sync failed.')
      } else if (result.report) {
        setRepairReport(
          `Retried ${result.report.eventsRetried}, still failing ${result.report.eventsStillFailing}, conflicts ${result.report.conflictsFound}.`
        )
      }
      await refreshStatus()
      await loadDetails()
    } catch (err: any) {
      setSyncError(err?.message || 'Repair Sync failed.')
    } finally {
      setRepairing(false)
    }
  }

  const handleRetryEvent = async (eventId: string) => {
    await window.electronAPI.sync.retryEvent(eventId)
    await refreshStatus()
    await loadDetails()
  }

  const handleResolveConflict = async (caseId: string, resolutionChoice: 'keep_local' | 'keep_server' | 'merge') => {
    const result = await window.electronAPI.sync.resolveConflict(caseId, resolutionChoice)
    if (!result.success) {
      setSyncError(result.error || 'Failed to resolve conflict.')
    }
    await refreshStatus()
    await loadDetails()
  }

  const handleLowBandwidthToggle = async () => {
    await window.electronAPI.sync.setLowBandwidthMode(!status.lowBandwidthMode)
    await refreshStatus()
  }

  const handleRunDiagnostics = async () => {
    setSyncError(null)
    try {
      const result = await window.electronAPI.sync.runDiagnostics()
      if (!result.success || !result.data) {
        setSyncError(result.error || 'Failed to run diagnostics.')
        return
      }
      setDiagnosticPreview(JSON.stringify(result.data, null, 2))
      await loadDetails()
    } catch (err: any) {
      setSyncError(err?.message || 'Failed to run diagnostics.')
    }
  }

  const handleExportSyncReport = async () => {
    setSyncError(null)
    try {
      const exportResult = await window.electronAPI.sync.exportDiagnosticReport(
        diagnosticPreview ? JSON.parse(diagnosticPreview) : undefined
      )
      if (!exportResult.success && !exportResult.canceled) {
        setSyncError(exportResult.error || 'Failed to export sync report.')
      }
    } catch (err: any) {
      setSyncError(err?.message || 'Failed to export sync report.')
    }
  }

  const dotColor = !status.isOnline
    ? 'bg-paper-400'
    : status.isSyncing || status.pendingCount > 0
      ? 'bg-amber-500 animate-pulse'
      : status.failedCount > 0 || status.blockedCount > 0 || status.lastError || status.conflictCount > 0
        ? 'bg-red-500'
        : 'bg-green-500'

  const labelText = !status.isOnline
    ? 'Offline, saving here'
    : status.isSyncing
      ? 'Syncing'
      : status.failedCount > 0 || status.blockedCount > 0
        ? 'Sync problem'
        : status.conflictCount > 0
          ? 'Needs a decision'
          : status.pendingCount > 0
            ? 'Sending changes'
            : 'All synced'

  const lastSuccess = status.lastSuccessfulSyncAt
    ? new Date(status.lastSuccessfulSyncAt).toLocaleString('en-NG')
    : 'Never'
  const lastAttempt = status.lastAttemptedSyncAt
    ? new Date(status.lastAttemptedSyncAt).toLocaleString('en-NG')
    : 'Never'

  const renderConflictSummary = (row: any) => {
    let localPayload: any = {}
    let serverSnapshot: any = {}
    try { localPayload = JSON.parse(row.local_payload_json || '{}') } catch {}
    try { serverSnapshot = JSON.parse(row.server_payload_json || '{}') } catch {}
    const serverPayload = serverSnapshot?.payload || {}
    if (row.entity_type === 'product') {
      return `price local ${String(localPayload.price ?? '-')} vs server ${String(serverPayload.price ?? '-')}`
    }
    if (row.entity_type === 'inventory') {
      return `qty delta local ${String(localPayload.qty_delta ?? '-')} vs server ${String(serverPayload.qty_delta ?? '-')}`
    }
    if (row.entity_type === 'customer') {
      return `name local ${String(localPayload.name ?? '-')} vs server ${String(serverPayload.name ?? '-')}`
    }
    if (row.entity_type === 'variant') {
      return `variant price local ${String(localPayload.price_override ?? 'base')} vs server ${String(serverPayload.price_override ?? 'base')}`
    }
    return 'Conflicting fields detected.'
  }

  return (
    <>
      {confirmDialog}
      <button
        onClick={() => setOpen(true)}
        className="group flex w-full items-center gap-2 rounded-[3px] px-3 py-2 text-left hover:bg-paper-200/50"
        title="Open sync details"
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${dotColor}`} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] font-medium text-ink-600">{labelText}</span>
          <span className="block truncate text-[11.5px] text-paper-500">
            {status.pendingCount > 0 || status.failedCount > 0 || status.conflictCount > 0
              ? [
                  status.pendingCount > 0 ? `${status.pendingCount} waiting` : null,
                  status.failedCount > 0 ? `${status.failedCount} failed` : null,
                  status.conflictCount > 0 ? `${status.conflictCount} to resolve` : null,
                ].filter(Boolean).join(' · ')
              : `Last sync ${timeAgo(status.lastSuccessfulSyncAt)}`}
          </span>
        </span>
      </button>
      {open && (
        <div className="fixed inset-0 z-50">
          <div className="absolute inset-0 bg-ink-600/30" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 right-0 flex w-[540px] max-w-[100vw] flex-col border-l border-border-strong bg-surface-panel shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <span className={`h-2.5 w-2.5 rounded-full ${dotColor}`} />
                <h3 className="text-[15px] font-semibold text-ink-600">Sync</h3>
                <span className="text-[13px] text-paper-500">{status.isOnline ? 'Online' : 'Offline'}</span>
              </div>
              <button onClick={() => setOpen(false)} className="flex h-7 w-7 items-center justify-center rounded text-paper-500 hover:bg-paper-100 hover:text-ink-600" aria-label="Close">
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="square" strokeWidth={1.8} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 pb-10 pt-4">
              <p className="text-[13.5px] leading-relaxed text-paper-700">
                {!status.isOnline
                  ? 'This computer is offline. Sales and stock changes are saved here and will send when the connection is back.'
                  : status.failedCount > 0 || status.blockedCount > 0
                    ? 'Some changes could not send. Retry them below, or run a repair.'
                    : status.conflictCount > 0
                      ? 'Another device changed the same records. Choose which version to keep.'
                      : status.pendingCount > 0
                        ? 'Changes are waiting to send.'
                        : 'Everything on this computer matches the server.'}
              </p>

              <div className="mt-4 grid grid-cols-3 divide-x divide-border rounded-md border border-border">
                {[
                  ['Waiting', status.pendingCount, false],
                  ['Failed', status.failedCount, status.failedCount > 0],
                  ['To resolve', status.conflictCount, status.conflictCount > 0],
                ].map(([label, value, bad]) => (
                  <div key={String(label)} className="px-3 py-2.5">
                    <p className="label">{label as string}</p>
                    <p className={`num mt-1 text-lg font-semibold ${bad ? 'text-red-500' : 'text-ink-600'}`}>{value as number}</p>
                  </div>
                ))}
              </div>
              <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
                <dt className="text-paper-500">Last successful sync</dt>
                <dd className="num text-ink-600">{lastSuccess}</dd>
                <dt className="text-paper-500">Last attempt</dt>
                <dd className="num text-ink-600">{lastAttempt}</dd>
              </dl>

              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="sm" onClick={handleSync} loading={syncing || status.isSyncing}>
                  {syncing || status.isSyncing ? 'Syncing' : 'Sync now'}
                </Button>
                <Button size="sm" variant="secondary" onClick={handleRepair} loading={repairing}>
                  Repair
                </Button>
                <Button size="sm" variant="secondary" onClick={handleLowBandwidthToggle}>
                  {status.lowBandwidthMode ? 'Low data: on' : 'Low data: off'}
                </Button>
              </div>

              <details className="mt-4 rounded-md border border-border text-[12.5px] text-paper-600 [&_summary]:cursor-pointer">
                <summary className="px-3 py-2 font-medium text-paper-700">Technical details</summary>
                <div className="space-y-1 border-t border-border px-3 py-2.5">
                  <p>Snapshot mode: {status.snapshotMode ? 'on' : 'off'} · rollout phase {status.snapshotRolloutPhase}</p>
                  <p>Domains: {status.enabledSnapshotDomains.length > 0 ? status.enabledSnapshotDomains.join(', ') : 'none'}</p>
                  {domainVersions.length > 0 ? (
                    domainVersions.map((row) => (
                      <p key={`${row.domain}:${row.version}`} className="num text-[11.5px]">
                        {row.domain} {row.version} ·{' '}
                        {status.snapshotIntegrityByDomain?.[row.domain] === 'ok'
                          ? 'ok'
                          : status.snapshotIntegrityByDomain?.[row.domain] === 'failed'
                            ? 'integrity failed'
                            : 'unchecked'}
                        {row.generated_at ? ` · ${new Date(row.generated_at).toLocaleString('en-NG')}` : ''}
                      </p>
                    ))
                  ) : (
                    <p>No snapshot versions applied yet.</p>
                  )}
                  <div className="flex flex-wrap gap-2 pt-2">
                    <Button size="xs" variant="secondary" onClick={loadDetails}>Reload details</Button>
                    <Button size="xs" variant="secondary" onClick={handleRunDiagnostics}>Run diagnostics</Button>
                    <Button size="xs" variant="secondary" onClick={handleExportSyncReport}>Export report</Button>
                  </div>
                </div>
              </details>

              {syncError && <p className="mt-2 text-xs text-danger-600">{syncError}</p>}
              {repairReport && <p className="mt-2 text-xs text-success-700">{repairReport}</p>}
              {diagnosticPreview && (
                <div className="mt-2 rounded border border-slate-200 bg-slate-50 p-2">
                  <p className="text-xs font-semibold text-slate-700">Latest Diagnostic Report</p>
                  <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap text-[10px] text-slate-600">{diagnosticPreview}</pre>
                </div>
              )}

              <div className="mt-6 flex gap-4 border-b border-border">
                {(['pending', 'failed', 'conflicts', 'activity', 'inventory'] as SyncTab[]).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setActiveTab(tab)}
                    className={`-mb-px border-b-2 pb-2 text-[12.5px] ${
                      activeTab === tab ? 'border-amber-500 font-semibold text-ink-600' : 'border-transparent text-paper-500 hover:text-ink-600'
                    }`}
                  >
                    {tab === 'pending' ? `Waiting ${pendingRows.length}` :
                      tab === 'failed' ? `Failed ${failedRows.length}` :
                        tab === 'conflicts' ? `To resolve ${conflictRows.length}` :
                          tab === 'activity' ? 'Activity' :
                            'Stock check'}
                  </button>
                ))}
              </div>

              <div className="mt-3 space-y-2">
                {activeTab === 'pending' && pendingRows.map((row) => (
                  <div key={row.event_id} className="rounded-md border border-border px-3 py-2 text-xs">
                    <p className="font-semibold text-slate-800">{row.event_type}</p>
                    <p className="text-slate-500">{new Date(row.created_at).toLocaleString('en-NG')}</p>
                    <p className="text-slate-500">Status: {row.status}</p>
                  </div>
                ))}

                {activeTab === 'failed' && failedRows.map((row) => (
                  <div key={row.event_id} className="rounded-md border border-danger-200 bg-danger-50/40 p-2 text-xs">
                    <p className="font-semibold text-slate-800">{row.event_type}</p>
                    <p className="text-slate-500">{new Date(row.created_at).toLocaleString('en-NG')}</p>
                    <p className="text-danger-700">{row.last_error_message || "Some changes couldn't sync. Tap to review."}</p>
                    <p className="text-slate-500">
                      Retry at: {row.next_retry_at ? new Date(row.next_retry_at).toLocaleString('en-NG') : 'Manual retry required'}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        onClick={() => handleRetryEvent(row.event_id)}
                        className="rounded bg-ink-600 px-2 py-1 text-[11px] font-semibold text-paper-50"
                      >
                        Retry
                      </button>
                      <button
                        onClick={async () => {
                          const { ok } = await confirm({
                            title: 'Discard this change?',
                            body: 'It is removed from this computer and never reaches the server or other devices. This cannot be undone.',
                            confirmLabel: 'Discard',
                            danger: true,
                          })
                          if (ok) {
                            await window.electronAPI.sync.discardEvent(row.event_id)
                            await refreshStatus()
                            await loadDetails()
                          }
                        }}
                        className="rounded border border-danger-300 bg-white px-2 py-1 text-[11px] font-semibold text-danger-700"
                      >
                        Discard
                      </button>
                    </div>
                  </div>
                ))}

                {activeTab === 'conflicts' && conflictRows.map((row) => (
                  <div key={row.id} className="rounded-md border border-warning-300 bg-warning-50/50 p-2 text-xs">
                    <p className="font-semibold text-slate-800">
                      {row.entity_type}:{row.entity_id}
                    </p>
                    <p className="text-slate-600">{renderConflictSummary(row)}</p>
                    <p className="mt-1 text-warning-800">Conflicting edits found. Choose which version to keep.</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        onClick={() => handleResolveConflict(row.id, 'keep_local')}
                        className="rounded bg-ink-600 px-2 py-1 text-[11px] font-semibold text-paper-50"
                      >
                        Keep Local
                      </button>
                      <button
                        onClick={() => handleResolveConflict(row.id, 'keep_server')}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
                      >
                        Keep Server
                      </button>
                      <button
                        onClick={() => handleResolveConflict(row.id, 'merge')}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
                      >
                        Merge
                      </button>
                    </div>
                  </div>
                ))}

                {activeTab === 'activity' && activityRows.map((row, idx) => (
                  <div key={`${row.event_id || 'activity'}-${idx}`} className="rounded-md border border-border px-3 py-2 text-xs">
                    <p className="font-semibold text-slate-800">{row.summary_text}</p>
                    <p className="text-slate-500">
                      {row.source} | {new Date(row.created_at).toLocaleString('en-NG')}
                    </p>
                  </div>
                ))}

                {activeTab === 'inventory' && inventoryDiagnostics && (
                  <>
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-2 text-xs">
                      <p className="font-semibold text-slate-900">Inventory Diagnostics</p>
                      <p className="text-slate-600">
                        Last sync: {inventoryDiagnostics.lastSyncAt ? new Date(inventoryDiagnostics.lastSyncAt).toLocaleString('en-NG') : 'Never'}
                      </p>
                      <p className="text-slate-600">
                        Applied events: {inventoryDiagnostics.appliedEventsCount} | Ledger rows: {inventoryDiagnostics.ledgerRowsCount} | Pending outbox: {inventoryDiagnostics.outboxPendingCount}
                      </p>
                      <p className={`font-semibold ${inventoryDiagnostics.driftProducts.length > 0 ? 'text-danger-700' : 'text-success-700'}`}>
                        Drift products: {inventoryDiagnostics.driftProducts.length}
                      </p>
                      <p className={`font-semibold ${inventoryDiagnostics.duplicateProducts.length > 0 ? 'text-warning-700' : 'text-success-700'}`}>
                        Duplicate product groups: {inventoryDiagnostics.duplicateProducts.length}
                      </p>
                    </div>
                    {inventoryDiagnostics.perSku.slice(0, 60).map((row) => (
                      <div key={row.skuKey} className="rounded-md border border-border px-3 py-2 text-xs">
                        <p className="font-semibold text-slate-800">
                          {row.productName} {row.variantLabel ? `(${row.variantLabel})` : '(STD)'}
                        </p>
                        <p className="text-slate-600">Qty on hand: {row.qtyOnHand}</p>
                        <p className="text-slate-500">
                          Last deltas: {row.lastDeltas.length > 0 ? row.lastDeltas.join(', ') : 'none'}
                        </p>
                        <p className="text-slate-500">
                          Last movement: {row.lastMovementAt ? new Date(row.lastMovementAt).toLocaleString('en-NG') : 'none'}
                        </p>
                      </div>
                    ))}
                  </>
                )}

                {activeTab === 'pending' && pendingRows.length === 0 && <p className="text-xs text-slate-500">No pending items.</p>}
                {activeTab === 'failed' && failedRows.length === 0 && <p className="text-xs text-slate-500">No failed items.</p>}
                {activeTab === 'conflicts' && conflictRows.length === 0 && <p className="text-xs text-slate-500">No conflicts.</p>}
                {activeTab === 'activity' && activityRows.length === 0 && <p className="text-xs text-slate-500">No recent activity.</p>}
                {activeTab === 'inventory' && (!inventoryDiagnostics || inventoryDiagnostics.perSku.length === 0) && <p className="text-xs text-slate-500">No inventory diagnostics available.</p>}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// Business switch icon

export function AppLayout() {
  const { user, business, logout, isOffline, refreshUser } = useAuthStore()
  const isOwner = useIsOwner()
  const navigate = useNavigate()
  const location = useLocation()
  const [showBusinessSwitch, setShowBusinessSwitch] = useState(false)
  const [registeredBusinesses, setRegisteredBusinesses] = useState<Array<{ id: string; name: string; dbFile: string; lastUsedAt: string }>>([])
  const [switchingTo, setSwitchingTo] = useState<string | null>(null)

  const handleLogout = useCallback(async (reason?: string) => {
    await logout()
    navigate('/login', reason ? { replace: true, state: { message: reason } } : { replace: true })
  }, [logout, navigate])

  const handleOpenBusinessSwitch = useCallback(async () => {
    const result = await window.electronAPI.business.list()
    if (result.success && result.data) {
      setRegisteredBusinesses(result.data)
      setShowBusinessSwitch(true)
    }
  }, [])

  const handleSwitchBusiness = useCallback(async (businessId: string) => {
    setSwitchingTo(businessId)
    try {
      const result = await window.electronAPI.business.switchTo(businessId)
      if (result.success) {
        // Reload the app to re-initialize with new DB
        window.location.reload()
      }
    } finally {
      setSwitchingTo(null)
    }
  }, [])

  useEffect(() => {
    const onInvalidated = async (data: any) => {
      await handleLogout(data?.reason || 'Session expired. Please log in online again.')
    }

    window.electronAPI.sync.onSessionInvalidated(onInvalidated)
    return () => {
      window.electronAPI.sync.removeSessionInvalidatedListener()
    }
  }, [handleLogout])

  useEffect(() => {
    const id = setInterval(() => {
      const active = document.activeElement as HTMLElement | null
      const isEditing =
        !!active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable)

      if (isEditing || location.pathname.startsWith('/settings/business') || location.pathname.startsWith('/settings/payment')) {
        return
      }

      refreshUser().catch(() => {})
    }, 30000)
    return () => clearInterval(id)
  }, [refreshUser, location.pathname])

  // F2 opens a new sale from anywhere.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'F2') {
        event.preventDefault()
        navigate('/sales/new')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate])

  // Show which server this copy syncs to whenever it isn't the live one, so test data never gets mistaken for the shop's.
  const [testServer, setTestServer] = useState<string | null>(null)
  useEffect(() => {
    window.electronAPI
      ?.getServerUrl?.()
      .then((res) => {
        const url = res?.data || ''
        if (url && !url.includes('autostock-api-izz7.onrender.com')) setTestServer(url.replace(/^https?:\/\//, ''))
      })
      .catch(() => {})
  }, [])

  const isSalePage = location.pathname.startsWith('/sales/new')
  const isSettings = location.pathname.startsWith('/settings')

  return (
    <div className="h-screen overflow-hidden bg-surface-base">
      <div className="flex h-full">
        <aside className="no-print flex h-full w-[220px] shrink-0 flex-col border-r border-border bg-surface-nav">
          <div className="px-4 pb-4 pt-5">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-[3px] bg-ink-600 font-mono text-[12px] font-semibold text-amber-400">A</span>
              <span className="display text-[17px] font-bold uppercase tracking-[0.02em] text-ink-600">AutoStock</span>
            </div>
            <p className="mt-2 truncate text-[12.5px] text-paper-500" title={business?.name}>{business?.name}</p>
          </div>

          <div className="px-3">
            <NavLink
              to="/sales/new"
              className={({ isActive }) =>
                `flex h-9 items-center justify-between rounded-md px-3 text-[13.5px] font-semibold transition-colors ${
                  isActive ? 'bg-amber-500 text-ink-600' : 'bg-ink-600 text-paper-50 hover:bg-black'
                }`
              }
            >
              <span>New sale</span>
              <span className="font-mono text-[10.5px] font-medium opacity-60">F2</span>
            </NavLink>
          </div>

          <nav className="mt-5 flex-1 overflow-y-auto px-3 pb-4">
            {isOwner ? (
              <>
                <NavSection label="Shop">
                  <NavItem to="/dashboard" label="Today" />
                  <NavItem to="/sales/history" label="Sales" />
                  <NavItem to="/customers" label="Customers & credit" />
                  <NavItem to="/reports" label="Reports" />
                </NavSection>
                <NavSection label="Stock">
                  <NavItem to="/inventory/products" label="Parts" />
                  <NavItem to="/inventory/sets" label="Sets" />
                  <NavItem to="/inventory/engine-types" label="Engines" />
                  <NavItem to="/catalog" label="Parts catalogue" />
                  <NavItem to="/reconciliation" label="Stock check" />
                </NavSection>
                <NavSection label="Admin">
                  <NavItem to="/settings/business" label="Settings" />
                </NavSection>
              </>
            ) : (
              <NavSection label="Counter">
                <NavItem to="/sales/history" label="Sales" />
                <NavItem to="/inventory/products" label="Check stock" />
                <NavItem to="/inventory/sets" label="Sets" />
                <NavItem to="/catalog" label="Parts catalogue" />
              </NavSection>
            )}
          </nav>

          <div className="border-t border-border px-1.5 py-2">
            <SyncIndicator onSessionExpired={handleLogout} />
          </div>
          <div className="flex items-center gap-2 border-t border-border px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-ink-600">{user?.full_name}</p>
              <p className="text-[11.5px] text-paper-500">{isOwner ? 'Owner' : 'Staff'}</p>
            </div>
            {isOwner && (
              <button
                onClick={() => void handleOpenBusinessSwitch()}
                className="rounded px-1.5 py-1 text-[12px] text-paper-500 hover:bg-paper-200/60 hover:text-ink-600"
                title="Switch business"
              >
                Switch
              </button>
            )}
            <button
              onClick={() => {
                void handleLogout()
              }}
              className="rounded px-1.5 py-1 text-[12px] text-paper-500 hover:bg-paper-200/60 hover:text-red-600"
              title="Sign out"
            >
              Sign out
            </button>
          </div>
        </aside>

        {showBusinessSwitch && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-600/40" onClick={() => setShowBusinessSwitch(false)}>
            <div className="w-full max-w-md rounded-lg border border-border-strong bg-surface-panel shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <h2 className="border-b border-border px-5 py-3.5 text-[15px] font-semibold text-ink-600">Switch business</h2>
              <div className="max-h-72 overflow-y-auto">
                {registeredBusinesses.map((b) => (
                  <button
                    key={b.id}
                    disabled={switchingTo !== null}
                    onClick={() => void handleSwitchBusiness(b.id)}
                    className="flex w-full items-center justify-between border-b border-border px-5 py-3 text-left last:border-b-0 hover:bg-paper-50"
                  >
                    <div>
                      <p className="text-sm font-medium text-ink-600">{b.name}</p>
                      <p className="text-[12px] text-paper-500">Last opened {new Date(b.lastUsedAt).toLocaleDateString('en-NG')}</p>
                    </div>
                    {b.id === business?.id && <span className="tag">Open now</span>}
                    {switchingTo === b.id && <span className="h-4 w-4 animate-spin rounded-full border-2 border-paper-300 border-r-ink-600" />}
                  </button>
                ))}
                {registeredBusinesses.length === 0 && (
                  <p className="px-5 py-6 text-center text-sm text-paper-500">This computer only has one business.</p>
                )}
              </div>
              <div className="flex justify-end border-t border-border bg-paper-50 px-5 py-3">
                <Button variant="secondary" size="sm" onClick={() => setShowBusinessSwitch(false)}>Close</Button>
              </div>
            </div>
          </div>
        )}

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {testServer && (
            <div className="no-print flex shrink-0 items-center gap-2 border-b border-ink-600 bg-ink-600 px-8 py-1.5 text-[12.5px] text-paper-200">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              <span>
                <strong className="font-semibold text-amber-400">Test server</strong> · {testServer} · nothing here reaches the shop's real records.
              </span>
            </div>
          )}
          {isOffline && (
            <div className="no-print flex shrink-0 items-center gap-2 border-b border-amber-300 bg-amber-50 px-8 py-2 text-[13px] text-amber-800">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              <span>
                <strong className="font-semibold">Offline.</strong> Sales save on this computer and send when you're back online.
              </span>
            </div>
          )}
          <section className={isSalePage ? 'min-h-0 flex-1 overflow-hidden' : 'min-h-0 flex-1 overflow-y-auto px-8 py-7'}>
            {isSettings && <SettingsTabs />}
            <Outlet />
          </section>
        </main>
      </div>
    </div>
  )
}
