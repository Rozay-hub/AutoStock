import { useState, useEffect, useCallback } from 'react'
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

const MenuIcon = () => (
  <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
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
  onClick?: () => void
  badge?: number
}

function NavItem({ to, icon, label, onClick, badge }: NavItemProps) {
  return (
    <NavLink
      to={to}
      onClick={onClick}
      className={({ isActive }) =>
        `flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${
          isActive
            ? 'bg-gradient-to-r from-primary-500/10 via-sky-500/10 to-indigo-500/10 text-primary-700 font-medium border border-primary-100'
            : 'text-gray-600 hover:bg-white/70'
        }`
      }
    >
      {icon}
      <span className="flex-1">{label}</span>
      {badge !== undefined && badge > 0 && (
        <span className="px-2 py-0.5 text-xs font-medium bg-danger-50 text-danger-600 rounded-full">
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
        className="w-full flex items-center justify-between px-4 py-3 rounded-lg text-gray-600 hover:bg-white/70 transition-colors"
      >
        <div className="flex items-center gap-3">
          {icon}
          <span>{label}</span>
        </div>
        <ChevronDownIcon />
      </button>
      {isOpen && (
        <div className="ml-4 mt-1 space-y-1">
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
    ? 'bg-yellow-400 animate-pulse'
    : status.failedCount > 0
    ? 'bg-red-400'
    : status.pendingCount > 0
    ? 'bg-yellow-400'
    : 'bg-green-400'

  const lastSync = status.lastSyncAt
    ? new Date(status.lastSyncAt).toLocaleTimeString()
    : 'Never'

  return (
    <div className="px-4 py-3 border-t border-gray-100">
      <div className="flex items-center gap-2 text-xs text-gray-500">
        <span className={`w-2 h-2 rounded-full ${dotColor}`} />
        <span className="flex-1">
          {status.isSyncing ? 'Syncing...' : `Last sync: ${lastSync}`}
        </span>
        {status.pendingCount > 0 && (
          <span className="text-yellow-600">{status.pendingCount} pending</span>
        )}
      </div>
      <button
        onClick={handleSync}
        disabled={syncing || status.isSyncing}
        className="mt-1 w-full text-xs text-primary-600 hover:text-primary-700 disabled:text-gray-400"
      >
        {syncing || status.isSyncing ? 'Syncing...' : 'Sync Now'}
      </button>
      {syncError && (
        <p className="mt-2 text-xs text-danger-600">{syncError}</p>
      )}
    </div>
  )
}

export function AppLayout() {
  const { user, business, logout, isOffline, refreshUser } = useAuthStore()
  const isOwner = useIsOwner()
  const navigate = useNavigate()
  const location = useLocation()
  const [sidebarOpen, setSidebarOpen] = useState(true)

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

  const closeSidebar = () => {
    if (window.innerWidth < 1024) {
      setSidebarOpen(false)
    }
  }

  return (
    <div className="min-h-screen flex">
      {/* Offline Banner */}
      {isOffline && (
        <div className="fixed top-0 left-0 right-0 z-50 bg-yellow-500 text-white text-center text-sm py-1 font-medium">
          Offline mode — changes will sync when connected
        </div>
      )}

      {/* Sidebar */}
      <aside
        className={`
          fixed lg:static inset-y-0 left-0 z-40
          w-64 bg-white/90 backdrop-blur border-r border-white/60 shadow-sm
          transform transition-transform duration-200 ease-in-out
          ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}
          ${isOffline ? 'mt-7' : ''}
          no-print
        `}
      >
        <div className="h-full flex flex-col">
          {/* Logo/Brand */}
          <div className="px-6 py-5 border-b border-white/60 bg-gradient-to-r from-primary-600 to-sky-500 text-white">
            <h1 className="text-xl font-bold tracking-tight">AutoStock</h1>
            <p className="text-sm text-white/80 truncate">{business?.name}</p>
            {!isOwner && (
              <p className="mt-2 inline-flex items-center rounded-full bg-white/15 px-2 py-0.5 text-xs font-medium text-white">
                Employee Workspace
              </p>
            )}
          </div>

          {/* Navigation */}
          <nav className="flex-1 overflow-y-auto p-4 space-y-1">
            {isOwner && (
              <NavItem to="/dashboard" icon={<DashboardIcon />} label="Dashboard" onClick={closeSidebar} />
            )}

            {isOwner ? (
              <>
                <NavGroup icon={<SalesIcon />} label="Sales" defaultOpen>
                  <NavItem to="/sales/new" icon={<span className="w-5" />} label="New Sale" onClick={closeSidebar} />
                  <NavItem to="/sales/history" icon={<span className="w-5" />} label="History" onClick={closeSidebar} />
                </NavGroup>

                <NavGroup icon={<InventoryIcon />} label="Inventory" defaultOpen>
                  <NavItem to="/inventory/products" icon={<span className="w-5" />} label="Products" onClick={closeSidebar} />
                  <NavItem to="/inventory/sets" icon={<span className="w-5" />} label="Sets" onClick={closeSidebar} />
                  {isOwner && (
                    <NavItem to="/inventory/engine-types" icon={<span className="w-5" />} label="Engine Types" onClick={closeSidebar} />
                  )}
                </NavGroup>
              </>
            ) : (
              <>
                <NavItem to="/sales/new" icon={<SalesIcon />} label="Quick Sale" onClick={closeSidebar} />
                <NavItem to="/sales/history" icon={<SalesIcon />} label="Sales History" onClick={closeSidebar} />
                <NavItem to="/inventory/products" icon={<InventoryIcon />} label="Stock Lookup" onClick={closeSidebar} />
                <NavItem to="/inventory/sets" icon={<InventoryIcon />} label="Set Lookup" onClick={closeSidebar} />
              </>
            )}

            {isOwner && (
              <>
                <NavItem to="/reconciliation" icon={<ReconcileIcon />} label="Reconciliation" onClick={closeSidebar} />
                <NavItem to="/reports" icon={<ReportsIcon />} label="Reports" onClick={closeSidebar} />
                <NavItem to="/customers" icon={<CustomersIcon />} label="Customers" onClick={closeSidebar} />

                <NavGroup icon={<SettingsIcon />} label="Settings">
                  <NavItem to="/settings/business" icon={<span className="w-5" />} label="Business" onClick={closeSidebar} />
                  <NavItem to="/settings/payment" icon={<span className="w-5" />} label="Payment" onClick={closeSidebar} />
                  <NavItem to="/settings/variant-labels" icon={<span className="w-5" />} label="Variant Labels" onClick={closeSidebar} />
                  <NavItem to="/settings/employees" icon={<span className="w-5" />} label="Employees" onClick={closeSidebar} />
                  <NavItem to="/settings/devices" icon={<span className="w-5" />} label="Devices" onClick={closeSidebar} />
                  <NavItem to="/settings/backup" icon={<span className="w-5" />} label="Backup" onClick={closeSidebar} />
                  <NavItem to="/settings/reset" icon={<span className="w-5" />} label="Reset" onClick={closeSidebar} />
                </NavGroup>
              </>
            )}
          </nav>

          {/* Sync Status */}
          <SyncStatusBar onSessionExpired={handleLogout} />

          {/* User section */}
          <div className="p-4 border-t border-gray-200">
            <div className="flex items-center gap-3 px-4 py-3">
              <div className="w-10 h-10 rounded-full bg-primary-100 flex items-center justify-center">
                <span className="text-primary-700 font-medium">
                  {user?.full_name?.charAt(0).toUpperCase()}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-gray-900 truncate">
                  {user?.full_name}
                </p>
                <p className="text-xs text-gray-500 capitalize">{user?.role}</p>
              </div>
            </div>
            <Button
              variant="ghost"
              fullWidth
              onClick={() => {
                void handleLogout()
              }}
              className="mt-2 justify-start text-danger-600 hover:bg-danger-50"
            >
              <LogoutIcon />
              <span>Logout</span>
            </Button>
          </div>
        </div>
      </aside>

      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-30 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Main content */}
      <main className={`flex-1 flex flex-col min-h-screen bg-gradient-to-br from-white via-sky-50 to-indigo-50 ${isOffline ? 'mt-7' : ''}`}>
        {/* Mobile header */}
        <header className="lg:hidden sticky top-0 z-20 bg-white/80 backdrop-blur border-b border-white/60 px-4 py-3 flex items-center gap-4 no-print">
          <button
            onClick={() => setSidebarOpen(true)}
            className="p-2 -ml-2 text-gray-600 hover:bg-gray-100 rounded-lg"
          >
            <MenuIcon />
          </button>
          <h1 className="text-lg font-semibold text-primary-600">AutoStock</h1>
        </header>

        {/* Page content */}
        <div className="flex-1 p-6">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
