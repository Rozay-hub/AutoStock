import { useState } from 'react'
import { AuthShell } from '@/components/layout/AuthShell'
import { Link } from 'react-router-dom'
import { Button, Input } from '@/components/ui'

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
      const baseUrl = serverUrl.success && serverUrl.data ? serverUrl.data : 'https://autostock-api-izz7.onrender.com'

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
    <AuthShell title="Reset your password">
          {submitted ? (
            <div className="space-y-4">
              <h2 className="text-[15px] font-semibold text-ink-600">Check your email</h2>
              <p className="text-gray-600 text-sm">
                If an account exists for <strong>{emailOrPhone}</strong>, you'll receive password reset instructions.
              </p>
              <Link to="/login" className="font-medium text-ink-600 underline underline-offset-2 hover:text-black text-sm">
                Back to sign in
              </Link>
            </div>
          ) : (
            <>
              <p className="text-gray-500 text-sm mb-6">
                Enter your email or phone number. This requires an internet connection.
              </p>

              <form onSubmit={handleSubmit} className="space-y-4">
                <Input
                  label="Email or Phone"
                  value={emailOrPhone}
                  onChange={(e) => { setEmailOrPhone(e.target.value); setError(null) }}
                  placeholder="you@shop.ng or 0803…" autoComplete="username" spellCheck={false}
                />

                {error && (
                  <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2.5">
                    <p className="text-sm text-danger-600">{error}</p>
                  </div>
                )}

                <Button type="submit" fullWidth loading={loading}>
                  Send reset instructions
                </Button>
              </form>

              <div className="mt-8 border-t border-border pt-6">
                <p className="text-sm text-paper-600">
                  <Link to="/login" className="font-medium text-ink-600 underline underline-offset-2 hover:text-black">
                    Back to sign in
                  </Link>
                </p>
              </div>
            </>
          )}
        </AuthShell>
  )
}
