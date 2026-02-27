import { useEffect, useState } from 'react'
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

// Layout
import { AppLayout } from '@/components/layout/AppLayout'

// Device revoked screen
import { DeviceRevokedScreen } from '@/pages/auth/DeviceRevokedScreen'

// Loading spinner
function LoadingScreen() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="flex flex-col items-center gap-4">
        <div className="w-12 h-12 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
        <p className="text-gray-500">Loading AutoStock...</p>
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
    if (!business) {
      setChecked(true)
      return
    }
    getOne<{ onboarding_complete: number }>('SELECT onboarding_complete FROM businesses WHERE id = ?', [business.id])
      .then((row) => {
        setNeedsOnboarding(!row || row.onboarding_complete !== 1)
        setChecked(true)
      })
      .catch(() => {
        setChecked(true)
      })
  }, [business])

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
    window.electronAPI.sync.onSessionInvalidated((data: any) => {
      if (data?.reason === 'DEVICE_REVOKED' || data?.code === 'DEVICE_REVOKED') {
        setDeviceRevoked(true)
      }
    })
    return () => {
      window.electronAPI.sync.removeSessionInvalidatedListener()
    }
  }, [])

  if (!isInitialized) {
    return <LoadingScreen />
  }

  if (deviceRevoked) {
    return <DeviceRevokedScreen />
  }

  return (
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
  )
}
