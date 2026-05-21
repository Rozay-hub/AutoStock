import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { User, Business, Session } from '@/types'
import { getOne, run } from '@/lib/db'
import { v4 as uuid } from 'uuid'

interface AuthState {
  user: User | null
  business: Business | null
  session: Session | null
  isLoading: boolean
  isInitialized: boolean
  isOffline: boolean
  error: string | null

  initialize: () => Promise<void>
  login: (emailOrPhone: string, password: string, rememberMe: boolean) => Promise<void>
  logout: () => Promise<void>
  ownerSignup: (data: {
    businessName: string
    fullName: string
    email: string
    phone: string
    password: string
  }) => Promise<void>
  employeeSignup: (data: {
    fullName: string
    email: string
    phone: string
    password: string
    inviteCode: string
  }) => Promise<void>
  refreshUser: () => Promise<void>
  clearError: () => void
}

const SESSION_DURATION_DAYS = 30

async function upsertLocalUserAndBusiness(profile: any, businessNameHint?: string): Promise<void> {
  await run(
    `INSERT OR REPLACE INTO users (id, business_id, full_name, email, phone, password_hash, role, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, COALESCE((SELECT password_hash FROM users WHERE id = ?), ''), ?, 1,
       COALESCE((SELECT created_at FROM users WHERE id = ?), CURRENT_TIMESTAMP), CURRENT_TIMESTAMP)`,
    [profile.id, profile.business_id, profile.full_name, profile.email, profile.phone, profile.id, profile.role, profile.id]
  )

  await run(
    `INSERT OR REPLACE INTO businesses (id, name, address_street, address_city, address_state, phone, email, logo_path, created_at, updated_at)
     VALUES (
       ?,
       COALESCE((SELECT name FROM businesses WHERE id = ?), ?),
       (SELECT address_street FROM businesses WHERE id = ?),
       (SELECT address_city FROM businesses WHERE id = ?),
       (SELECT address_state FROM businesses WHERE id = ?),
       COALESCE((SELECT phone FROM businesses WHERE id = ?), ?),
       COALESCE((SELECT email FROM businesses WHERE id = ?), ?),
       (SELECT logo_path FROM businesses WHERE id = ?),
       COALESCE((SELECT created_at FROM businesses WHERE id = ?), CURRENT_TIMESTAMP),
       CURRENT_TIMESTAMP
     )`,
    [
      profile.business_id,
      profile.business_id,
      businessNameHint || `${profile.full_name}'s Business`,
      profile.business_id,
      profile.business_id,
      profile.business_id,
      profile.business_id, profile.phone || null,
      profile.business_id, profile.email || null,
      profile.business_id,
      profile.business_id,
    ]
  )

  const defaultLabels: Array<{ label: string; numeric: number | null }> = [
    { label: 'STD', numeric: null },
    { label: '0.25', numeric: 0.25 },
    { label: '0.50', numeric: 0.5 },
    { label: '0.75', numeric: 0.75 },
    { label: '1.00', numeric: 1.0 },
  ]
  for (const entry of defaultLabels) {
    await run(
      `INSERT OR IGNORE INTO business_variant_labels
        (id, business_id, label, numeric_value, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [uuid(), profile.business_id, entry.label, entry.numeric]
    )
  }
}

async function createRememberSession(userId: string, rememberMe: boolean): Promise<Session | null> {
  if (!rememberMe) return null
  const sessionId = uuid()
  const expiresAt = new Date()
  expiresAt.setDate(expiresAt.getDate() + SESSION_DURATION_DAYS)

  await run(
    'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    [sessionId, userId, expiresAt.toISOString()]
  )

  return {
    id: sessionId,
    user_id: userId,
    expires_at: expiresAt.toISOString(),
    created_at: new Date().toISOString(),
  }
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      business: null,
      session: null,
      isLoading: false,
      isInitialized: false,
      isOffline: false,
      error: null,

      initialize: async () => {
        // Timeout guard: never hang on initialization
        const timeout = setTimeout(() => {
          console.warn('[auth] initialize timed out, forcing isInitialized=true')
          const { isInitialized } = get()
          if (!isInitialized) {
            set({ isInitialized: true })
          }
        }, 5000)

        try {
          const { session } = get()

          if (!session) {
            clearTimeout(timeout)
            set({ isInitialized: true })
            return
          }

          if (new Date(session.expires_at) < new Date()) {
            await run('DELETE FROM sessions WHERE id = ?', [session.id])
            clearTimeout(timeout)
            set({ user: null, business: null, session: null, isInitialized: true })
            return
          }

          const user = await getOne<User>('SELECT * FROM users WHERE id = ? AND is_active = 1', [session.user_id])
          if (!user) {
            clearTimeout(timeout)
            set({ user: null, business: null, session: null, isInitialized: true })
            return
          }

          const business = await getOne<Business>('SELECT * FROM businesses WHERE id = ?', [user.business_id])
          clearTimeout(timeout)
          set({ user, business, isInitialized: true })

          window.electronAPI?.auth?.restoreSession().catch(() => {})
        } catch (error: any) {
          clearTimeout(timeout)
          console.error('Failed to initialize auth:', error)
          set({ isInitialized: true, error: error.message })
        }
      },

      login: async (emailOrPhone, password, rememberMe) => {
        set({ isLoading: true, error: null })

        try {
          let profile: any = null
          let businessNameHint: string | undefined
          let offline = false

          try {
            const onlineResult = await window.electronAPI.auth.loginOnline(emailOrPhone, password)
            if (onlineResult.success && onlineResult.data?.user_profile) {
              profile = onlineResult.data.user_profile
              businessNameHint = onlineResult.data.business_name
            } else if (!onlineResult.success && onlineResult.error) {
              // Surface auth errors (wrong password, etc.) — don't hide them as offline fallback
              throw new Error(onlineResult.error)
            }
          } catch (onlineErr: any) {
            const msg: string = onlineErr?.message || ''
            // Only fall back to offline on network errors — propagate auth errors immediately
            const isNetworkError = msg.includes('fetch') || msg.includes('network') || msg.includes('ECONNREFUSED') || msg.includes('Failed to fetch')
            if (!isNetworkError) throw onlineErr
          }

          if (!profile) {
            const offlineResult = await window.electronAPI.auth.loginOffline(emailOrPhone, password)
            if (!offlineResult.success || !offlineResult.data?.user_profile) {
              throw new Error(offlineResult.error || 'Invalid email/phone or password')
            }
            profile = offlineResult.data.user_profile
            offline = true
          }

          await upsertLocalUserAndBusiness(profile, businessNameHint)
          // Mark onboarding complete for returning users logging in online
          if (!offline) {
            await run('UPDATE businesses SET onboarding_complete = 1 WHERE id = ?', [profile.business_id]).catch(() => {})
          }
          const user = await getOne<User>('SELECT * FROM users WHERE id = ?', [profile.id])
          const business = await getOne<Business>('SELECT * FROM businesses WHERE id = ?', [profile.business_id])
          const session = await createRememberSession(profile.id, rememberMe)

          set({
            user,
            business,
            session,
            isOffline: offline,
            isLoading: false,
          })
        } catch (error: any) {
          set({ isLoading: false, error: error.message })
          throw error
        }
      },

      logout: async () => {
        const { session } = get()
        if (session) {
          await run('DELETE FROM sessions WHERE id = ?', [session.id])
        }

        await window.electronAPI.auth.logout()
        set({ user: null, business: null, session: null, isOffline: false })
      },

      ownerSignup: async (data) => {
        set({ isLoading: true, error: null })

        try {
          const result = await window.electronAPI.auth.registerOwnerOnline(data)
          if (!result.success || !result.data?.user_profile) {
            throw new Error(result.error || 'Registration failed')
          }

          const profile = result.data.user_profile
          await upsertLocalUserAndBusiness(profile, data.businessName)
          await run('INSERT OR IGNORE INTO payment_details (id, business_id) VALUES (?, ?)', [uuid(), profile.business_id])

          const user = await getOne<User>('SELECT * FROM users WHERE id = ?', [profile.id])
          const business = await getOne<Business>('SELECT * FROM businesses WHERE id = ?', [profile.business_id])
          const session = await createRememberSession(profile.id, true)

          set({ user, business, session, isOffline: false, isLoading: false })
        } catch (error: any) {
          set({ isLoading: false, error: error.message })
          throw error
        }
      },

      employeeSignup: async (data) => {
        set({ isLoading: true, error: null })

        try {
          const code = data.inviteCode.trim().toUpperCase()
          const valid = await window.electronAPI.invites.validateOnline(code)
          if (!valid.success || !valid.data?.valid) {
            throw new Error(valid.error || 'Invalid invite code')
          }

          const result = await window.electronAPI.auth.registerEmployeeOnline({
            fullName: data.fullName,
            email: data.email,
            phone: data.phone,
            password: data.password,
            inviteCode: code,
          })

          if (!result.success || !result.data?.user_profile) {
            throw new Error(result.error || 'Registration failed')
          }

          const profile = result.data.user_profile
          await upsertLocalUserAndBusiness(profile)
          const user = await getOne<User>('SELECT * FROM users WHERE id = ?', [profile.id])
          const business = await getOne<Business>('SELECT * FROM businesses WHERE id = ?', [profile.business_id])
          const session = await createRememberSession(profile.id, true)

          set({ user, business, session, isOffline: false, isLoading: false })
        } catch (error: any) {
          set({ isLoading: false, error: error.message })
          throw error
        }
      },

      refreshUser: async () => {
        const { user } = get()
        if (!user) return

        const updatedUser = await getOne<User>('SELECT * FROM users WHERE id = ?', [user.id])
        if (updatedUser) {
          const business = await getOne<Business>('SELECT * FROM businesses WHERE id = ?', [updatedUser.business_id])
          set({ user: updatedUser, business })
        }
      },

      clearError: () => set({ error: null }),
    }),
    {
      name: 'autostock-auth',
      partialize: (state) => ({
        session: state.session,
      }),
    }
  )
)

export const useIsOwner = () => {
  const user = useAuthStore((state) => state.user)
  return user?.role === 'owner'
}

export const useIsAuthenticated = () => {
  const user = useAuthStore((state) => state.user)
  return !!user
}
