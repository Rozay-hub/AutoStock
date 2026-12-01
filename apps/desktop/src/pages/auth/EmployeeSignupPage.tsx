import { useState } from 'react'
import { AuthShell } from '@/components/layout/AuthShell'
import { Link } from 'react-router-dom'
import { useAuthStore } from '@/store/authStore'
import { Button, Input } from '@/components/ui'

export function EmployeeSignupPage() {
  const { employeeSignup, isLoading, error, clearError } = useAuthStore()

  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    inviteCode: '',
  })
  const [formErrors, setFormErrors] = useState<Record<string, string>>({})

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target
    setFormData((prev) => ({ ...prev, [name]: value }))
    if (formErrors[name]) {
      setFormErrors((prev) => ({ ...prev, [name]: '' }))
    }
    clearError()
  }

  const validate = () => {
    const errors: Record<string, string> = {}

    if (!formData.fullName.trim()) {
      errors.fullName = 'Full name is required'
    }

    if (!formData.email.trim() && !formData.phone.trim()) {
      errors.email = 'Email or phone is required'
      errors.phone = 'Email or phone is required'
    }

    if (formData.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      errors.email = 'Invalid email address'
    }

    if (!formData.password) {
      errors.password = 'Password is required'
    } else if (formData.password.length < 6) {
      errors.password = 'Password must be at least 6 characters'
    }

    if (formData.password !== formData.confirmPassword) {
      errors.confirmPassword = 'Passwords do not match'
    }

    if (!formData.inviteCode.trim()) {
      errors.inviteCode = 'Invite code is required'
    }

    setFormErrors(errors)
    return Object.keys(errors).length === 0
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!validate()) return

    try {
      await employeeSignup({
        fullName: formData.fullName,
        email: formData.email,
        phone: formData.phone,
        password: formData.password,
        inviteCode: formData.inviteCode,
      })
    } catch {
      // Error is set in store
    }
  }

  return (
    <AuthShell title="Join your shop" intro="Your boss gives you an invite code from Settings → Staff.">

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label="Invite code"
              name="inviteCode"
              type="text"
              placeholder="e.g. 7KQ2-M9XD…" autoComplete="off" spellCheck={false} autoCapitalize="characters"
              value={formData.inviteCode}
              onChange={handleChange}
              error={formErrors.inviteCode}
            />

            <Input
              label="Your full name"
              name="fullName"
              type="text"
              placeholder="e.g. Chinedu Okafor…" autoComplete="name"
              value={formData.fullName}
              onChange={handleChange}
              error={formErrors.fullName}
            />

            <Input
              label="Email address"
              name="email"
              type="email"
              placeholder="you@shop.ng…" autoComplete="email" spellCheck={false}
              value={formData.email}
              onChange={handleChange}
              error={formErrors.email}
              hint="At least one of email or phone is required"
            />

            <Input
              label="Phone number"
              name="phone"
              type="tel"
              placeholder="0803 123 4567…" autoComplete="tel" inputMode="tel"
              value={formData.phone}
              onChange={handleChange}
              error={formErrors.phone}
            />

            <Input
              label="Password"
              name="password"
              type="password"
              placeholder="At least 6 characters…" autoComplete="new-password"
              value={formData.password}
              onChange={handleChange}
              error={formErrors.password}
            />

            <Input
              label="Confirm password"
              name="confirmPassword"
              type="password"
              placeholder="Type it again…" autoComplete="new-password"
              value={formData.confirmPassword}
              onChange={handleChange}
              error={formErrors.confirmPassword}
            />

            {error && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2.5">
                <p className="text-sm text-danger-600">{error}</p>
              </div>
            )}

            <Button type="submit" fullWidth loading={isLoading}>
              Join business
            </Button>
          </form>

          <div className="mt-8 border-t border-border pt-6">
            <p className="text-sm text-paper-600">
              Already have an account?{' '}
              <Link to="/login" className="font-medium text-ink-600 underline underline-offset-2 hover:text-black">
                Sign in
              </Link>
            </p>
            <p className="mt-2 text-sm text-paper-500">
              <Link to="/signup" className="hover:text-ink-600">
                Create a new business instead
              </Link>
            </p>
          </div>
        </AuthShell>
  )
}
