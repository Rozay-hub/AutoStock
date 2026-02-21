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
  lastSyncAt: string | null
  isSyncing: boolean
  isOnline: boolean
}

function SyncStatusBar({ onSessionExpired }: { onSessionExpired: (reason?: string) => Promise<void> | void }) {
  const [status, setStatus] = useState<SyncStatus>({
    pendingCount: 0, failedCount: 0, lastSyncAt: null, isSyncing: false, isOnline: false,
  })
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)

  const refreshStatus = useCallback(async () => {
    try {
      const result = await window.electronAPI.sync.status()
      if (result.success && result.data) {
        setStatus(result.data)
      }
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
    } catch {} finally {
      setSyncing(false)
    }
  }

  const dotColor = status.isSyncing
    ? 'bg-warning-500 animate-pulse'
    : status.failedCount > 0
    ? 'bg-danger-500'
    : status.pendingCount > 0
    ? 'bg-warning-500 animate-pulse'
    : 'bg-success-500'

  const lastSync = status.lastSyncAt
    ? new Date(status.lastSyncAt).toLocaleTimeString()
    : 'Never'

  return (
    <div className="space-y-2">
      <div className="inline-flex max-w-full items-center gap-2 rounded-full border border-slate-600 bg-slate-900/70 px-3 py-1.5 text-xs text-slate-100">
        <span className={`h-2.5 w-2.5 rounded-full ${dotColor}`} />
        <span className="truncate">
          {status.isOnline ? 'Online' : 'Offline'} | {status.pendingCount} pending
        </span>
      </div>
      <button
        onClick={handleSync}
        disabled={syncing || status.isSyncing}
        className="w-full rounded-lg border border-slate-600 px-3 py-2 text-left text-xs font-medium text-slate-200 hover:border-primary-500 hover:text-white disabled:text-slate-500"
      >
        {syncing || status.isSyncing ? 'Syncing...' : `Sync now - Last ${lastSync}`}
      </button>
      {syncError && (
        <p className="text-xs text-danger-500">{syncError}</p>
      )}
    </div>
  )
}

export function AppLayout() {
  const { user, business, logout, isOffline, refreshUser } = useAuthStore()
  const isOwner = useIsOwner()
  const navigate = useNavigate()
  const location = useLocation()

  const handleLogout = useCallback(async (reason?: string) => {
    await logout()
    navigate('/login', reason ? { replace: true, state: { message: reason } } : { replace: true })
  }, [logout, navigate])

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
              </>
            ) : (
              <>
                <NavItem to="/sales/new" icon={<SalesIcon />} label="Quick Sale" />
                <NavItem to="/sales/history" icon={<SalesIcon />} label="Sales History" />
                <NavItem to="/inventory/products" icon={<InventoryIcon />} label="Stock Lookup" />
                <NavItem to="/inventory/sets" icon={<InventoryIcon />} label="Set Lookup" />
              </>
            )}

            {isOwner && (
              <>
                <NavItem to="/reconciliation" icon={<ReconcileIcon />} label="Reconciliation" />
                <NavItem to="/reports/valuation" icon={<ReportsIcon />} label="Reports" />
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
            <SyncStatusBar onSessionExpired={handleLogout} />

            <div className="mt-3 rounded-xl border border-slate-700 bg-slate-900/50 p-3">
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
            </div>
          </div>
        </aside>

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
                {isOffline ? (
                  <span className="rounded-full border border-warning-500 bg-warning-50 px-3 py-1 text-xs font-medium text-amber-700">
                    Save to Device
                  </span>
                ) : (
                  <span className="rounded-full border border-success-500 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
                    Online
                  </span>
                )}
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


