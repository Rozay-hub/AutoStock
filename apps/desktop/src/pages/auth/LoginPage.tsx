import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuthStore } from '@/store/authStore'
import { Button, Input, Card } from '@/components/ui'

export function LoginPage() {
  const { login, isLoading, error, clearError } = useAuthStore()
  const navigate = useNavigate()
  const location = useLocation()
  const sessionMessage = (location.state as { message?: string } | null)?.message || null

  const [formData, setFormData] = useState({
    emailOrPhone: '',
    password: '',
    rememberMe: true,
  })
  const [formErrors, setFormErrors] = useState<Record<string, string>>({})

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value, type, checked } = e.target
    setFormData((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value,
    }))
    // Clear field error on change
    if (formErrors[name]) {
      setFormErrors((prev) => ({ ...prev, [name]: '' }))
    }
    if (sessionMessage) {
      navigate('/login', { replace: true })
    }
    clearError()
  }

  const validate = () => {
    const errors: Record<string, string> = {}

    if (!formData.emailOrPhone.trim()) {
      errors.emailOrPhone = 'Email or phone is required'
    }

    if (!formData.password) {
      errors.password = 'Password is required'
    }

    setFormErrors(errors)
    return Object.keys(errors).length === 0
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    console.log('[LoginPage] handleSubmit fired, emailOrPhone:', formData.emailOrPhone)

    if (!validate()) {
      console.log('[LoginPage] validation failed:', formErrors)
      return
    }

    console.log('[LoginPage] calling login...')
    try {
      await login(formData.emailOrPhone, formData.password, formData.rememberMe)
      console.log('[LoginPage] login succeeded')
    } catch (err: any) {
      console.error('[LoginPage] login error:', err?.message)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-50 to-primary-100 p-4">
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-primary-600">AutoStock</h1>
          <p className="text-gray-600 mt-2">Inventory & Sales Management</p>
        </div>

        <Card padding="lg">
          <h2 className="text-xl font-semibold text-gray-900 mb-6">Sign In</h2>

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label="Email or Phone"
              name="emailOrPhone"
              type="text"
              placeholder="Enter email or phone number"
              value={formData.emailOrPhone}
              onChange={handleChange}
              error={formErrors.emailOrPhone}
              autoComplete="username"
            />

            <Input
              label="Password"
              name="password"
              type="password"
              placeholder="Enter your password"
              value={formData.password}
              onChange={handleChange}
              error={formErrors.password}
              autoComplete="current-password"
            />

            <div className="flex items-center">
              <input
                type="checkbox"
                id="rememberMe"
                name="rememberMe"
                checked={formData.rememberMe}
                onChange={handleChange}
                className="h-4 w-4 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
              />
              <label htmlFor="rememberMe" className="ml-2 text-sm text-gray-600">
                Remember me
              </label>
            </div>

            {sessionMessage && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
                <p className="text-sm text-amber-700">{sessionMessage}</p>
              </div>
            )}

            {error && (
              <div className="p-3 bg-danger-50 border border-danger-200 rounded-lg">
                <p className="text-sm text-danger-600">{error}</p>
              </div>
            )}

            <Button type="submit" fullWidth loading={isLoading}>
              Sign In
            </Button>
          </form>

          <div className="mt-4 text-center">
            <Link to="/forgot-password" className="text-sm text-gray-500 hover:text-primary-600">
              Forgot password?
            </Link>
          </div>

          <div className="mt-6 pt-6 border-t border-gray-200">
            <p className="text-center text-sm text-gray-600">
              Don't have an account?{' '}
              <Link to="/signup" className="text-primary-600 hover:text-primary-700 font-medium">
                Create Business Account
              </Link>
            </p>
            <p className="text-center text-sm text-gray-500 mt-2">
              <Link to="/signup/employee" className="hover:text-gray-700">
                Join as Employee (with invite code)
              </Link>
            </p>
          </div>
        </Card>
      </div>
    </div>
  )
}
