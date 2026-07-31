import { useState, useEffect, useCallback, useMemo } from 'react'
import { Outlet, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuthStore, useIsOwner } from '@/store/authStore'
import { Button } from '@/components/ui'

// Icons
const DashboardIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
  </svg>
)

const InventoryIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
  </svg>
)

const SalesIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
  </svg>
)

const ReportsIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
  </svg>
)

const SettingsIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
  </svg>
)

const LogoutIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
  </svg>
)

const ChevronDownIcon = () => (
  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
  </svg>
)

const ReconcileIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 7h6m0 10v-3m-3 3h.01M9 17h.01M9 14h.01M12 14h.01M15 11h.01M12 11h.01M9 11h.01M7 21h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
  </svg>
)

const CustomersIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5V4H2v16h5m10 0v-2a4 4 0 00-4-4H9a4 4 0 00-4 4v2m12 0H7m8-12a3 3 0 11-6 0 3 3 0 016 0z" />
  </svg>
)

const CatalogIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
  </svg>
)

interface NavItemProps {
  to: string
  icon: React.ReactNode
  label: string
  badge?: number
}

function NavItem({ to, icon, label, badge }: NavItemProps) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `flex items-center gap-3 px-3 py-2.5 border-l-4 transition-colors ${
          isActive
            ? 'border-primary-600 bg-white/10 text-white font-semibold'
            : 'border-transparent text-slate-300 hover:bg-white/5 hover:text-white'
        }`
      }
    >
      {icon}
      <span className="flex-1">{label}</span>
      {badge !== undefined && badge > 0 && (
        <span className="px-2 py-0.5 text-xs font-medium bg-danger-500/20 text-danger-100 rounded-full">
          {badge}
        </span>
      )}
    </NavLink>
  )
}

interface NavGroupProps {
  icon: React.ReactNode
  label: string
  children: React.ReactNode
  defaultOpen?: boolean
}

function NavGroup({ icon, label, children, defaultOpen = false }: NavGroupProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen)

  return (
    <div>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-slate-300 hover:bg-white/5 hover:text-white transition-colors"
      >
        <div className="flex items-center gap-3">
          {icon}
          <span>{label}</span>
        </div>
        <div className={`${isOpen ? 'rotate-180' : ''} transition-transform`}>
          <ChevronDownIcon />
        </div>
      </button>
      {isOpen && (
        <div className="ml-3 mt-1 space-y-1">
          {children}
        </div>
      )}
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
    ? 'bg-slate-400'
    : status.isSyncing || status.pendingCount > 0
      ? 'bg-warning-500 animate-pulse'
      : status.failedCount > 0 || status.blockedCount > 0 || status.lastError
        ? 'bg-danger-500'
        : 'bg-success-500'

  const labelText = !status.isOnline
    ? 'Offline'
    : status.isSyncing
      ? 'Syncing'
      : status.failedCount > 0 || status.blockedCount > 0
        ? 'Error'
        : status.pendingCount > 0
          ? 'Pending'
          : 'Synced'

  const lastSuccess = status.lastSuccessfulSyncAt
    ? new Date(status.lastSuccessfulSyncAt).toLocaleString()
    : 'Never'
  const lastAttempt = status.lastAttemptedSyncAt
    ? new Date(status.lastAttemptedSyncAt).toLocaleString()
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
      <button
        onClick={() => setOpen(true)}
        className="inline-flex max-w-full items-center gap-2 rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 hover:border-primary-500"
      >
        <span className={`h-2.5 w-2.5 rounded-full ${dotColor}`} />
        <span className="truncate">{labelText}</span>
        {(status.pendingCount > 0 || status.failedCount > 0 || status.conflictCount > 0) && (
          <span className="text-[10px] font-semibold text-slate-600">
            P:{status.pendingCount} F:{status.failedCount} C:{status.conflictCount}
          </span>
        )}
      </button>
      {open && (
        <div className="fixed inset-0 z-50">
          <div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} />
          <div className="absolute right-6 top-20 h-[calc(100vh-6rem)] w-[560px] max-w-[calc(100vw-3rem)] overflow-hidden rounded-xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h3 className="text-base font-semibold text-slate-900">Sync Center</h3>
              <button onClick={() => setOpen(false)} className="rounded p-1 text-slate-500 hover:bg-slate-100">x</button>
            </div>

            <div className="h-full overflow-y-auto px-4 pb-20 pt-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                <p><span className="font-medium">Connection:</span> {status.isOnline ? 'Online' : 'Offline'}</p>
                <p><span className="font-medium">Last successful sync:</span> {lastSuccess}</p>
                <p><span className="font-medium">Last attempted sync:</span> {lastAttempt}</p>
                <p><span className="font-medium">Pending:</span> {status.pendingCount}</p>
                <p><span className="font-medium">Failed:</span> {status.failedCount}</p>
                <p><span className="font-medium">Conflicts:</span> {status.conflictCount}</p>
                <p><span className="font-medium">Snapshot mode:</span> {status.snapshotMode ? 'Enabled' : 'Disabled'}</p>
                <p><span className="font-medium">Rollout phase:</span> {status.snapshotRolloutPhase}</p>
                <p className="text-xs text-slate-600">
                  <span className="font-medium">Enabled domains:</span> {status.enabledSnapshotDomains.length > 0 ? status.enabledSnapshotDomains.join(', ') : 'none'}
                </p>
                <p className="mt-2 font-medium">Snapshot domains:</p>
                {domainVersions.length > 0 ? (
                  domainVersions.map((row) => (
                    <p key={`${row.domain}:${row.version}`} className="text-xs text-slate-600">
                      {row.domain}: {row.version}
                      {' '}|
                      {' '}
                      {status.snapshotIntegrityByDomain?.[row.domain] === 'ok'
                        ? 'integrity ok'
                        : status.snapshotIntegrityByDomain?.[row.domain] === 'failed'
                          ? 'integrity failed'
                          : 'integrity unknown'}
                      {row.generated_at ? ` | ${new Date(row.generated_at).toLocaleString()}` : ''}
                    </p>
                  ))
                ) : (
                  <p className="text-xs text-slate-500">No snapshot versions applied yet.</p>
                )}
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  onClick={handleSync}
                  disabled={syncing || status.isSyncing}
                  className="rounded-md bg-primary-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {syncing || status.isSyncing ? 'Syncing...' : 'Sync now'}
                </button>
                <button
                  onClick={handleRepair}
                  disabled={repairing}
                  className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50"
                >
                  {repairing ? 'Repairing...' : 'Repair Sync'}
                </button>
                <button
                  onClick={loadDetails}
                  className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700"
                >
                  View Details
                </button>
                <button
                  onClick={handleRunDiagnostics}
                  className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700"
                >
                  Run Diagnostics
                </button>
                <button
                  onClick={handleExportSyncReport}
                  className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700"
                >
                  Export Sync Report
                </button>
                <button
                  onClick={handleLowBandwidthToggle}
                  className={`rounded-md border px-3 py-2 text-xs font-semibold ${
                    status.lowBandwidthMode
                      ? 'border-primary-500 bg-primary-50 text-primary-700'
                      : 'border-slate-300 text-slate-700'
                  }`}
                >
                  Low bandwidth mode: {status.lowBandwidthMode ? 'On' : 'Off'}
                </button>
              </div>

              {syncError && <p className="mt-2 text-xs text-danger-600">{syncError}</p>}
              {repairReport && <p className="mt-2 text-xs text-success-700">{repairReport}</p>}
              {diagnosticPreview && (
                <div className="mt-2 rounded border border-slate-200 bg-slate-50 p-2">
                  <p className="text-xs font-semibold text-slate-700">Latest Diagnostic Report</p>
                  <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap text-[10px] text-slate-600">{diagnosticPreview}</pre>
                </div>
              )}

              <div className="mt-4 flex gap-2 border-b border-slate-200 pb-2">
                {(['pending', 'failed', 'conflicts', 'activity', 'inventory'] as SyncTab[]).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setActiveTab(tab)}
                    className={`rounded-md px-2 py-1 text-xs font-semibold ${
                      activeTab === tab ? 'bg-primary-600 text-white' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {tab === 'pending' ? `Pending (${pendingRows.length})` :
                      tab === 'failed' ? `Failed (${failedRows.length})` :
                        tab === 'conflicts' ? `Conflicts (${conflictRows.length})` :
                          tab === 'activity' ? `Activity (${activityRows.length})` :
                            `Inventory (${inventoryDiagnostics?.perSku?.length || 0})`}
                  </button>
                ))}
              </div>

              <div className="mt-3 space-y-2">
                {activeTab === 'pending' && pendingRows.map((row) => (
                  <div key={row.event_id} className="rounded-md border border-slate-200 p-2 text-xs">
                    <p className="font-semibold text-slate-800">{row.event_type}</p>
                    <p className="text-slate-500">{new Date(row.created_at).toLocaleString()}</p>
                    <p className="text-slate-500">Status: {row.status}</p>
                  </div>
                ))}

                {activeTab === 'failed' && failedRows.map((row) => (
                  <div key={row.event_id} className="rounded-md border border-danger-200 bg-danger-50/40 p-2 text-xs">
                    <p className="font-semibold text-slate-800">{row.event_type}</p>
                    <p className="text-slate-500">{new Date(row.created_at).toLocaleString()}</p>
                    <p className="text-danger-700">{row.last_error_message || "Some changes couldn't sync. Tap to review."}</p>
                    <p className="text-slate-500">
                      Retry at: {row.next_retry_at ? new Date(row.next_retry_at).toLocaleString() : 'Manual retry required'}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        onClick={() => handleRetryEvent(row.event_id)}
                        className="rounded bg-slate-800 px-2 py-1 text-[11px] font-semibold text-white"
                      >
                        Retry
                      </button>
                      <button
                        onClick={async () => {
                          if (confirm('Discard this event? It will not be synced to the server.')) {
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
                        className="rounded bg-primary-600 px-2 py-1 text-[11px] font-semibold text-white"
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
                  <div key={`${row.event_id || 'activity'}-${idx}`} className="rounded-md border border-slate-200 p-2 text-xs">
                    <p className="font-semibold text-slate-800">{row.summary_text}</p>
                    <p className="text-slate-500">
                      {row.source} | {new Date(row.created_at).toLocaleString()}
                    </p>
                  </div>
                ))}

                {activeTab === 'inventory' && inventoryDiagnostics && (
                  <>
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-2 text-xs">
                      <p className="font-semibold text-slate-900">Inventory Diagnostics</p>
                      <p className="text-slate-600">
                        Last sync: {inventoryDiagnostics.lastSyncAt ? new Date(inventoryDiagnostics.lastSyncAt).toLocaleString() : 'Never'}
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
                      <div key={row.skuKey} className="rounded-md border border-slate-200 p-2 text-xs">
                        <p className="font-semibold text-slate-800">
                          {row.productName} {row.variantLabel ? `(${row.variantLabel})` : '(STD)'}
                        </p>
                        <p className="text-slate-600">Qty on hand: {row.qtyOnHand}</p>
                        <p className="text-slate-500">
                          Last deltas: {row.lastDeltas.length > 0 ? row.lastDeltas.join(', ') : 'none'}
                        </p>
                        <p className="text-slate-500">
                          Last movement: {row.lastMovementAt ? new Date(row.lastMovementAt).toLocaleString() : 'none'}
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
const SwitchIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
  </svg>
)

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

  const pageTitle = useMemo(() => {
    const path = location.pathname
    if (path.startsWith('/sales/new')) return 'New Sale'
    if (path.startsWith('/sales/history')) return 'Sales History'
    if (path.startsWith('/sales/')) return 'Sale Details'
    if (path.startsWith('/inventory/products')) return 'Products'
    if (path.startsWith('/inventory/sets')) return 'Sets'
    if (path.startsWith('/inventory/engine-types')) return 'Engine Types'
    if (path.startsWith('/catalog')) return 'Bearing Catalog'
    if (path.startsWith('/reports')) return 'Reports'
    if (path.startsWith('/reconciliation')) return 'Reconciliation'
    if (path.startsWith('/customers')) return 'Customers'
    if (path.startsWith('/settings/business')) return 'Business Settings'
    if (path.startsWith('/settings/payment')) return 'Payment Settings'
    if (path.startsWith('/settings/variant-labels')) return 'Variant Labels'
    if (path.startsWith('/settings/employees')) return 'Employees'
    if (path.startsWith('/settings/devices')) return 'Devices'
    if (path.startsWith('/settings/backup')) return 'Backup & Restore'
    if (path.startsWith('/settings/reset')) return 'Reset'
    return isOwner ? 'Dashboard' : 'Workspace'
  }, [location.pathname, isOwner])

  const workspaceContentClass = location.pathname.startsWith('/sales/new')
    ? 'flex-1 min-h-0 overflow-hidden p-6'
    : 'flex-1 min-h-0 overflow-y-auto p-6'

  return (
    <div className={`h-screen overflow-hidden box-border bg-surface-base ${isOffline ? 'border-2 border-warning-500' : ''}`}>
      {isOffline && (
        <div className="pointer-events-none fixed right-4 top-3 z-50 rounded-md border border-warning-500 bg-warning-50 px-3 py-1.5 text-xs font-semibold text-amber-700 shadow-sm">
          Offline mode
        </div>
      )}

      <div className="flex h-full">
        <aside className="no-print flex h-full w-[240px] shrink-0 flex-col border-r border-slate-700 bg-surface-nav">
          <div className="h-16 border-b border-slate-700 px-4 py-3 text-white">
            <h1 className="text-base font-semibold tracking-wide">AutoStock</h1>
            <p className="truncate text-xs text-slate-300">{business?.name}</p>
          </div>

          <nav className="flex-1 space-y-1 overflow-hidden px-3 py-4">
            {isOwner && (
              <NavItem to="/dashboard" icon={<DashboardIcon />} label="Dashboard" />
            )}

            {isOwner ? (
              <>
                <NavGroup icon={<SalesIcon />} label="Sales" defaultOpen>
                  <NavItem to="/sales/new" icon={<span className="w-5" />} label="New Sale" />
                  <NavItem to="/sales/history" icon={<span className="w-5" />} label="History" />
                </NavGroup>

                <NavGroup icon={<InventoryIcon />} label="Inventory" defaultOpen>
                  <NavItem to="/inventory/products" icon={<span className="w-5" />} label="Products" />
                  <NavItem to="/inventory/sets" icon={<span className="w-5" />} label="Sets" />
                  {isOwner && (
                    <NavItem to="/inventory/engine-types" icon={<span className="w-5" />} label="Engine Types" />
                  )}
                </NavGroup>
                <NavItem to="/catalog" icon={<CatalogIcon />} label="Bearing Catalog" />
              </>
            ) : (
              <>
                <NavItem to="/sales/new" icon={<SalesIcon />} label="Quick Sale" />
                <NavItem to="/sales/history" icon={<SalesIcon />} label="Sales History" />
                <NavItem to="/inventory/products" icon={<InventoryIcon />} label="Stock Lookup" />
                <NavItem to="/inventory/sets" icon={<InventoryIcon />} label="Set Lookup" />
                <NavItem to="/catalog" icon={<CatalogIcon />} label="Bearing Catalog" />
              </>
            )}

            {isOwner && (
              <>
                <NavItem to="/reconciliation" icon={<ReconcileIcon />} label="Reconciliation" />
                <NavItem to="/reports" icon={<ReportsIcon />} label="Reports" />
                <NavItem to="/customers" icon={<CustomersIcon />} label="Customers" />

                <NavGroup icon={<SettingsIcon />} label="Settings">
                  <NavItem to="/settings/business" icon={<span className="w-5" />} label="Business" />
                  <NavItem to="/settings/payment" icon={<span className="w-5" />} label="Payment" />
                  <NavItem to="/settings/variant-labels" icon={<span className="w-5" />} label="Variant Labels" />
                  <NavItem to="/settings/employees" icon={<span className="w-5" />} label="Employees" />
                  <NavItem to="/settings/devices" icon={<span className="w-5" />} label="Devices" />
                  <NavItem to="/settings/backup" icon={<span className="w-5" />} label="Backup" />
                  <NavItem to="/settings/reset" icon={<span className="w-5" />} label="Reset" />
                </NavGroup>
              </>
            )}
          </nav>

          <div className="border-t border-slate-700 px-4 py-3">
            <div className="rounded-xl border border-slate-700 bg-slate-900/50 p-3">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-600/25">
                  <span className="text-sm font-semibold text-primary-100">
                    {user?.full_name?.charAt(0).toUpperCase()}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-white">{user?.full_name}</p>
                  <p className="truncate text-xs capitalize text-slate-300">{user?.role}</p>
                </div>
              </div>
              <Button
                variant="ghost"
                fullWidth
                onClick={() => {
                  void handleLogout()
                }}
                className="mt-3 justify-start text-danger-500 hover:bg-danger-50/10"
              >
                <LogoutIcon />
                <span>Logout</span>
              </Button>
              {isOwner && (
                <Button
                  variant="ghost"
                  fullWidth
                  onClick={() => void handleOpenBusinessSwitch()}
                  className="mt-1 justify-start text-slate-400 hover:bg-slate-700/50"
                >
                  <SwitchIcon />
                  <span>Switch Business</span>
                </Button>
              )}
            </div>
          </div>
        </aside>

        {/* Business Switch Modal */}
        {showBusinessSwitch && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setShowBusinessSwitch(false)}>
            <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
              <h2 className="text-lg font-semibold text-gray-900 mb-4">Switch Business</h2>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {registeredBusinesses.map((b) => (
                  <button
                    key={b.id}
                    disabled={switchingTo !== null}
                    onClick={() => void handleSwitchBusiness(b.id)}
                    className={`w-full flex items-center justify-between rounded-lg border px-4 py-3 text-left transition ${
                      b.id === business?.id
                        ? 'border-primary-500 bg-primary-50'
                        : 'border-gray-200 hover:border-primary-300 hover:bg-gray-50'
                    }`}
                  >
                    <div>
                      <p className="font-medium text-gray-900">{b.name}</p>
                      <p className="text-xs text-gray-500">Last used: {new Date(b.lastUsedAt).toLocaleDateString()}</p>
                    </div>
                    {b.id === business?.id && (
                      <span className="text-xs font-medium text-primary-600 bg-primary-100 px-2 py-0.5 rounded-full">Current</span>
                    )}
                    {switchingTo === b.id && (
                      <div className="w-5 h-5 border-2 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
                    )}
                  </button>
                ))}
              </div>
              {registeredBusinesses.length === 0 && (
                <p className="text-center text-gray-500 py-4">No other businesses found.</p>
              )}
              <div className="mt-4 flex justify-end">
                <Button variant="ghost" onClick={() => setShowBusinessSwitch(false)}>Cancel</Button>
              </div>
            </div>
          </div>
        )}

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-surface-base">
          <header className="h-16 shrink-0 border-b border-border bg-surface-panel px-6">
            <div className="flex h-full items-center justify-between">
              <div>
                <p className="text-meta uppercase tracking-[0.08em] text-slate-500">
                  {isOwner ? 'Owner Workspace' : 'Employee Workspace'}
                </p>
                <h1 className="text-section text-text-primary">{pageTitle}</h1>
              </div>
              <div className="flex items-center gap-3">
                <SyncIndicator onSessionExpired={handleLogout} />
                <span className="text-sm font-medium text-slate-600">{business?.name}</span>
              </div>
            </div>
          </header>

          <section className={workspaceContentClass}>
            <Outlet />
          </section>
        </main>
      </div>
    </div>
  )
}


