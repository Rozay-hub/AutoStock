import { Component, useEffect, useState } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { BrowserRouter, HashRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom'
import { useAuthStore } from '@/store/authStore'
import { getOne } from '@/lib/db'

// Auth pages
import { LoginPage } from '@/pages/auth/LoginPage'
import { OwnerSignupPage } from '@/pages/auth/OwnerSignupPage'
import { EmployeeSignupPage } from '@/pages/auth/EmployeeSignupPage'
import { ForgotPasswordPage } from '@/pages/auth/ForgotPasswordPage'

// Onboarding
import { OnboardingWizard } from '@/pages/onboarding/OnboardingWizard'

// Dashboard
import { DashboardPage } from '@/pages/dashboard/DashboardPage'

// Inventory pages
import { ProductsPage } from '@/pages/inventory/ProductsPage'
import { SetsPage } from '@/pages/inventory/SetsPage'
import { EngineTypesPage } from '@/pages/inventory/EngineTypesPage'

// Sales pages
import { NewSalePage } from '@/pages/sales/NewSalePage'
import { SalesHistoryPage } from '@/pages/sales/SalesHistoryPage'
import { SaleDetailsPage } from '@/pages/sales/SaleDetailsPage'

// Settings pages
import { BusinessSettingsPage } from '@/pages/settings/BusinessSettingsPage'
import { PaymentSettingsPage } from '@/pages/settings/PaymentSettingsPage'
import { EmployeesPage } from '@/pages/settings/EmployeesPage'
import { VariantLabelsPage } from '@/pages/settings/VariantLabelsPage'
import { CustomersPage } from '@/pages/settings/CustomersPage'
import { ResetPage } from '@/pages/settings/ResetPage'
import { DevicesPage } from '@/pages/settings/DevicesPage'
import { BackupRestorePage } from '@/pages/settings/BackupRestorePage'

// Reports
import { ReportsCenterPage } from '@/pages/reports/ReportsCenterPage'
import { ReportDetailPage } from '@/pages/reports/ReportDetailPage'

// Reconciliation
import { ReconciliationPage } from '@/pages/reconciliation/ReconciliationPage'

// Catalog
import { CatalogPage } from '@/pages/catalog/CatalogPage'

// Layout
import { AppLayout } from '@/components/layout/AppLayout'

// Device revoked screen
import { DeviceRevokedScreen } from '@/pages/auth/DeviceRevokedScreen'

// Error boundary to prevent blank white screen on crashes
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('App crashed:', error, info.componentStack)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-surface-base p-8">
          <div className="max-w-md">
            <p className="label">AutoStock hit a problem</p>
            <h1 className="display mt-2 text-[28px] font-semibold leading-tight text-ink-600">This screen crashed. Your data is safe.</h1>
            <p className="mt-3 text-sm leading-relaxed text-paper-600">
              Everything already saved is still on this computer. Reload to carry on. If it keeps happening, send this message to support:
            </p>
            <pre className="num mt-3 max-h-32 overflow-auto rounded-md border border-border bg-surface-panel p-3 text-[12px] text-red-600">{this.state.error.message}</pre>
            <button
              onClick={() => window.location.reload()}
              className="mt-5 h-9 rounded-md bg-ink-600 px-4 text-sm font-medium text-paper-50 hover:bg-black"
            >
              Reload AutoStock
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

// Loading spinner
function LoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-base">
      <div className="flex items-center gap-2.5">
        <span className="flex h-7 w-7 animate-pulse items-center justify-center rounded-[3px] bg-ink-600 font-mono text-[13px] font-semibold text-amber-400">A</span>
        <span className="display text-[19px] font-bold uppercase tracking-[0.03em] text-ink-600">AutoStock</span>
      </div>
    </div>
  )
}

// Protected route wrapper
function ProtectedRoute({ ownerOnly = false }: { ownerOnly?: boolean }) {
  const { user, isInitialized } = useAuthStore()

  if (!isInitialized) {
    return <LoadingScreen />
  }

  if (!user) {
    return <Navigate to="/login" replace />
  }

  if (ownerOnly && user.role !== 'owner') {
    return <Navigate to="/sales/new" replace />
  }

  return <Outlet />
}

// Public route wrapper (redirect if authenticated)
function PublicRoute() {
  const { user, isInitialized } = useAuthStore()

  if (!isInitialized) {
    return <LoadingScreen />
  }

  if (user) {
    // Check if onboarding is complete
    return <Navigate to="/app-entry" replace />
  }

  return <Outlet />
}

// App entry point: checks onboarding status and redirects
function AppEntryRedirect() {
  const { user, business } = useAuthStore()
  const [checked, setChecked] = useState(false)
  const [needsOnboarding, setNeedsOnboarding] = useState(false)

  useEffect(() => {
    if (!business || user?.role === 'employee') {
      setChecked(true)
      return
    }

    let timedOut = false

    // Timeout fallback - never hang on loading screen forever
    const timeout = setTimeout(() => {
      timedOut = true
      console.warn('[AppEntryRedirect] onboarding check timed out, proceeding')
      setChecked(true)
    }, 3000)

    getOne<{ onboarding_complete: number }>('SELECT onboarding_complete FROM businesses WHERE id = ?', [business.id])
      .then(async (row) => {
        if (timedOut) return
        clearTimeout(timeout)

        // If onboarding_complete isn't set, check if business already has data
        if (!row || row.onboarding_complete !== 1) {
          try {
            const products = await getOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM products WHERE business_id = ?', [business.id])
            if (products && products.cnt > 0) {
              // Business has data - mark onboarding complete and skip
              await import('@/lib/db').then(m => m.run('UPDATE businesses SET onboarding_complete = 1 WHERE id = ?', [business.id]))
              setNeedsOnboarding(false)
              setChecked(true)
              return
            }
          } catch { /* fall through to normal onboarding check */ }
        }

        setNeedsOnboarding(!row || row.onboarding_complete !== 1)
        setChecked(true)
      })
      .catch(() => {
        if (!timedOut) {
          clearTimeout(timeout)
          setChecked(true)
        }
      })

    return () => clearTimeout(timeout)
  }, [business, user])

  if (!checked) return <LoadingScreen />

  if (needsOnboarding) {
    return <Navigate to="/onboarding" replace />
  }

  return <Navigate to={user?.role === 'owner' ? '/dashboard' : '/sales/new'} replace />
}

export default function App() {
  const { initialize, isInitialized } = useAuthStore()
  const [deviceRevoked, setDeviceRevoked] = useState(false)
  const Router = window.location.protocol === 'file:' ? HashRouter : BrowserRouter

  useEffect(() => {
    initialize()
  }, [initialize])

  // Listen for device revocation
  useEffect(() => {
    if (!window.electronAPI?.sync) return
    window.electronAPI.sync.onSessionInvalidated((data: any) => {
      if (data?.reason === 'DEVICE_REVOKED' || data?.code === 'DEVICE_REVOKED') {
        setDeviceRevoked(true)
      }
    })
    return () => {
      window.electronAPI?.sync?.removeSessionInvalidatedListener()
    }
  }, [])

  if (!isInitialized) {
    return <LoadingScreen />
  }

  if (deviceRevoked) {
    return <DeviceRevokedScreen />
  }

  return (
    <ErrorBoundary>
      <Router>
        <Routes>
          {/* Public routes (login/signup) */}
          <Route element={<PublicRoute />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<OwnerSignupPage />} />
            <Route path="/signup/employee" element={<EmployeeSignupPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          </Route>

          {/* Onboarding wizard (authenticated but not yet onboarded) */}
          <Route element={<ProtectedRoute />}>
            <Route path="/onboarding" element={<OnboardingWizard />} />
          </Route>

          {/* App entry redirect (checks onboarding status) */}
          <Route element={<ProtectedRoute />}>
            <Route path="/app-entry" element={<AppEntryRedirect />} />
          </Route>

          {/* Protected routes with layout */}
          <Route element={<ProtectedRoute />}>
            <Route element={<AppLayout />}>
              {/* Employee accessible routes */}
              <Route path="/sales/new" element={<NewSalePage />} />
              <Route path="/sales/history" element={<SalesHistoryPage />} />
              <Route path="/sales/:saleId" element={<SaleDetailsPage />} />
              <Route path="/inventory/products" element={<ProductsPage />} />
              <Route path="/inventory/sets" element={<SetsPage />} />
              <Route path="/catalog" element={<CatalogPage />} />

              {/* Owner only routes */}
              <Route element={<ProtectedRoute ownerOnly />}>
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/inventory/engine-types" element={<EngineTypesPage />} />
                <Route path="/reconciliation" element={<ReconciliationPage />} />
                <Route path="/reports" element={<ReportsCenterPage />} />
                <Route path="/reports/:reportType" element={<ReportDetailPage />} />
                <Route path="/settings/business" element={<BusinessSettingsPage />} />
                <Route path="/settings/payment" element={<PaymentSettingsPage />} />
                <Route path="/settings/employees" element={<EmployeesPage />} />
                <Route path="/customers" element={<CustomersPage />} />
                <Route path="/settings/customers" element={<Navigate to="/customers" replace />} />
                <Route path="/settings/variant-labels" element={<VariantLabelsPage />} />
                <Route path="/settings/devices" element={<DevicesPage />} />
                <Route path="/settings/backup" element={<BackupRestorePage />} />
                <Route path="/settings/reset" element={<ResetPage />} />
              </Route>
            </Route>
          </Route>

          {/* Redirect root to appropriate page */}
          <Route path="/" element={<Navigate to="/login" replace />} />

          {/* Catch all - 404 */}
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </Router>
    </ErrorBoundary>
  )
}
