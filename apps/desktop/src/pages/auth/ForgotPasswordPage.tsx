import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Input, Card } from '@/components/ui'

export function ForgotPasswordPage() {
  const [emailOrPhone, setEmailOrPhone] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!emailOrPhone.trim()) {
      setError('Email or phone is required')
      return
    }

    setLoading(true)
    setError(null)
    try {
      const serverUrl = await window.electronAPI.getServerUrl()
      const baseUrl = serverUrl.success && serverUrl.data ? serverUrl.data : 'https://autostockapi-production.up.railway.app'

      const res = await fetch(`${baseUrl}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email_or_phone: emailOrPhone.trim() }),
      })

      if (!res.ok) {
        const data: any = await res.json().catch(() => ({}))
        throw new Error(data.message || 'Request failed')
      }

      setSubmitted(true)
    } catch (err: any) {
      setError(err.message || 'Failed to send reset request. Check your internet connection.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-50 to-primary-100 p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-primary-600">AutoStock</h1>
          <p className="text-gray-600 mt-2">Reset your password</p>
        </div>

        <Card padding="lg">
          {submitted ? (
            <div className="text-center space-y-4">
              <div className="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center mx-auto">
                <svg className="w-6 h-6 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <h2 className="text-lg font-semibold text-gray-900">Check your email</h2>
              <p className="text-gray-600 text-sm">
                If an account exists for <strong>{emailOrPhone}</strong>, you'll receive password reset instructions.
              </p>
              <Link to="/login" className="text-primary-600 hover:text-primary-700 font-medium text-sm">
                Back to Sign In
              </Link>
            </div>
          ) : (
            <>
              <h2 className="text-xl font-semibold text-gray-900 mb-2">Forgot Password</h2>
              <p className="text-gray-500 text-sm mb-6">
                Enter your email or phone number. This requires an internet connection.
              </p>

              <form onSubmit={handleSubmit} className="space-y-4">
                <Input
                  label="Email or Phone"
                  value={emailOrPhone}
                  onChange={(e) => { setEmailOrPhone(e.target.value); setError(null) }}
                  placeholder="Enter email or phone number"
                />

                {error && (
                  <div className="p-3 bg-danger-50 border border-danger-200 rounded-lg">
                    <p className="text-sm text-danger-600">{error}</p>
                  </div>
                )}

                <Button type="submit" fullWidth loading={loading}>
                  Send Reset Instructions
                </Button>
              </form>

              <div className="mt-6 pt-6 border-t border-gray-200">
                <p className="text-center text-sm text-gray-600">
                  <Link to="/login" className="text-primary-600 hover:text-primary-700 font-medium">
                    Back to Sign In
                  </Link>
                </p>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  )
}
