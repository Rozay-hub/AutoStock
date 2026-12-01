import { useState } from 'react'
import { AuthShell } from '@/components/layout/AuthShell'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuthStore } from '@/store/authStore'
import { Button, Input } from '@/components/ui'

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
    <AuthShell title="Sign in" intro="Use the email or phone number you registered with.">

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label="Email or phone"
              name="emailOrPhone"
              type="text"
              placeholder="you@shop.ng or 0803…"
              value={formData.emailOrPhone}
              onChange={handleChange}
              error={formErrors.emailOrPhone}
              autoComplete="username"
            />

            <Input
              label="Password"
              name="password"
              type="password"
              placeholder=""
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
                className="h-4 w-4"
              />
              <label htmlFor="rememberMe" className="ml-2 text-[13px] text-paper-600">
                Keep me signed in on this computer
              </label>
            </div>

            {sessionMessage && (
              <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2.5">
                <p className="text-sm text-amber-700">{sessionMessage}</p>
              </div>
            )}

            {error && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2.5">
                <p className="text-sm text-danger-600">{error}</p>
              </div>
            )}

            <Button type="submit" fullWidth size="lg" loading={isLoading}>
              Sign in
            </Button>
          </form>

          <div className="mt-4">
            <Link to="/forgot-password" className="text-[13px] text-paper-500 hover:text-ink-600">
              Forgot password?
            </Link>
          </div>

          <div className="mt-8 border-t border-border pt-6">
            <p className="text-sm text-paper-600">
              New to AutoStock?{' '}
              <Link to="/signup" className="font-medium text-ink-600 underline underline-offset-2 hover:text-black">
                Set up your shop
              </Link>
            </p>
            <p className="mt-2 text-sm text-paper-500">
              Staff with an invite code?{' '}
              <Link to="/signup/employee" className="font-medium text-ink-600 underline underline-offset-2 hover:text-black">
                Join your shop
              </Link>
            </p>
          </div>
        </AuthShell>
  )
}
