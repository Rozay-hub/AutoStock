import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { User, Business, Session } from '@/types'
import { getOne, run } from '@/lib/db'
import { v4 as uuid } from 'uuid'
import bcrypt from 'bcryptjs'

interface AuthState {
  user: User | null
  business: Business | null
  session: Session | null
  isLoading: boolean
  isInitialized: boolean
  isOffline: boolean
  error: string | null

  // Actions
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
        try {
          const { session } = get()

          if (!session) {
            set({ isInitialized: true })
            return
          }

          // Check if session is expired
          if (new Date(session.expires_at) < new Date()) {
            // Session expired, clean up
            await run('DELETE FROM sessions WHERE id = ?', [session.id])
            set({ user: null, business: null, session: null, isInitialized: true })
            return
          }

          // Load user and business
          const user = await getOne<User>(
            'SELECT * FROM users WHERE id = ? AND is_active = 1',
            [session.user_id]
          )

          if (!user) {
            set({ user: null, business: null, session: null, isInitialized: true })
            return
          }

          const business = await getOne<Business>(
            'SELECT * FROM businesses WHERE id = ?',
            [user.business_id]
          )

          set({ user, business, isInitialized: true })

          // Restore tokens in main process and start auto-sync
          window.electronAPI.auth.restoreSession().catch(() => {})
        } catch (error: any) {
          console.error('Failed to initialize auth:', error)
          set({ isInitialized: true, error: error.message })
        }
      },

      login: async (emailOrPhone, password, rememberMe) => {
        set({ isLoading: true, error: null })

        try {
          // Try online login first via main process
          let onlineSuccess = false
          try {
            const onlineResult = await window.electronAPI.auth.loginOnline(emailOrPhone, password)
            if (onlineResult.success && onlineResult.data) {
              const profile = onlineResult.data.user_profile
              // Ensure user exists in local DB
              const existingUser = await getOne<User>('SELECT * FROM users WHERE id = ?', [profile.id])
              if (!existingUser) {
                // Create user locally for offline use
                const passwordHash = bcrypt.hashSync(password, 10)
                await run(
                  `INSERT OR REPLACE INTO users (id, business_id, full_name, email, phone, password_hash, role)
                   VALUES (?, ?, ?, ?, ?, ?, ?)`,
                  [profile.id, profile.business_id, profile.full_name, profile.email, profile.phone, passwordHash, profile.role]
                )
                // Ensure business exists locally
                const existingBusiness = await getOne<Business>('SELECT * FROM businesses WHERE id = ?', [profile.business_id])
                if (!existingBusiness) {
                  await run('INSERT INTO businesses (id, name) VALUES (?, ?)', [profile.business_id, profile.full_name + "'s Business"])
                }
              }
              onlineSuccess = true
              set({ isOffline: false })
            }
          } catch {
            // Online login failed (network error) — try offline
          }

          if (!onlineSuccess) {
            // Try offline login via cached auth
            try {
              const offlineResult = await window.electronAPI.auth.loginOffline(emailOrPhone, password)
              if (offlineResult.success && offlineResult.data) {
                set({ isOffline: true })
                onlineSuccess = true
              }
            } catch {
              // Offline also failed — fall through to local DB login
            }
          }

          // Fall back to local DB login (existing behavior)
          const user = await getOne<User & { password_hash: string }>(
            'SELECT * FROM users WHERE (email = ? OR phone = ?) AND is_active = 1',
            [emailOrPhone, emailOrPhone]
          )

          if (!user) {
            throw new Error('Invalid email/phone or password')
          }

          const isValid = bcrypt.compareSync(password, user.password_hash)
          if (!isValid) {
            throw new Error('Invalid email/phone or password')
          }

          const business = await getOne<Business>(
            'SELECT * FROM businesses WHERE id = ?',
            [user.business_id]
          )

          let session: Session | null = null

          if (rememberMe) {
            const sessionId = uuid()
            const expiresAt = new Date()
            expiresAt.setDate(expiresAt.getDate() + SESSION_DURATION_DAYS)

            await run(
              'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
              [sessionId, user.id, expiresAt.toISOString()]
            )

            session = {
              id: sessionId,
              user_id: user.id,
              expires_at: expiresAt.toISOString(),
              created_at: new Date().toISOString(),
            }
          }

          const { password_hash: _, ...userWithoutPassword } = user

          set({
            user: userWithoutPassword as User,
            business,
            session,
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

        // Clear tokens from main process
        await window.electronAPI.auth.logout()

        set({ user: null, business: null, session: null, isOffline: false })
      },

      ownerSignup: async (data) => {
        set({ isLoading: true, error: null })

        try {
          const { businessName, fullName, email, phone, password } = data

          // Check if email or phone already exists
          const existingUser = await getOne<User>(
            'SELECT id FROM users WHERE email = ? OR phone = ?',
            [email || null, phone || null]
          )

          if (existingUser) {
            throw new Error('Email or phone already registered')
          }

          // Create business
          const businessId = uuid()
          await run(
            'INSERT INTO businesses (id, name) VALUES (?, ?)',
            [businessId, businessName]
          )

          // Create owner user
          const userId = uuid()
          const passwordHash = bcrypt.hashSync(password, 10)

          await run(
            `INSERT INTO users (id, business_id, full_name, email, phone, password_hash, role)
             VALUES (?, ?, ?, ?, ?, ?, 'owner')`,
            [userId, businessId, fullName, email || null, phone || null, passwordHash]
          )

          // Create default payment details entry
          await run(
            'INSERT INTO payment_details (id, business_id) VALUES (?, ?)',
            [uuid(), businessId]
          )

          // Create session
          const sessionId = uuid()
          const expiresAt = new Date()
          expiresAt.setDate(expiresAt.getDate() + SESSION_DURATION_DAYS)

          await run(
            'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
            [sessionId, userId, expiresAt.toISOString()]
          )

          // Load created data
          const user = await getOne<User>('SELECT * FROM users WHERE id = ?', [userId])
          const business = await getOne<Business>('SELECT * FROM businesses WHERE id = ?', [businessId])

          set({
            user,
            business,
            session: {
              id: sessionId,
              user_id: userId,
              expires_at: expiresAt.toISOString(),
              created_at: new Date().toISOString(),
            },
            isLoading: false,
          })
        } catch (error: any) {
          set({ isLoading: false, error: error.message })
          throw error
        }
      },

      employeeSignup: async (data) => {
        set({ isLoading: true, error: null })

        try {
          const { fullName, email, phone, password, inviteCode } = data

          // Validate invite code
          const normalizedCode = inviteCode.trim().toUpperCase()
          const invite = await getOne<{ id: string; business_id: string; used_by: string | null; expires_at: string | null }>(
            'SELECT * FROM invite_codes WHERE code = ?',
            [normalizedCode]
          )

          if (!invite) {
            throw new Error('Invalid invite code')
          }

          if (invite.used_by) {
            throw new Error('Invite code has already been used')
          }

          if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
            throw new Error('Invite code has expired')
          }

          // Check if email or phone already exists
          const existingUser = await getOne<User>(
            'SELECT id FROM users WHERE email = ? OR phone = ?',
            [email || null, phone || null]
          )

          if (existingUser) {
            throw new Error('Email or phone already registered')
          }

          // Create employee user
          const userId = uuid()
          const passwordHash = bcrypt.hashSync(password, 10)

          await run(
            `INSERT INTO users (id, business_id, full_name, email, phone, password_hash, role)
             VALUES (?, ?, ?, ?, ?, ?, 'employee')`,
            [userId, invite.business_id, fullName, email || null, phone || null, passwordHash]
          )

          // Mark invite code as used
          await run(
            'UPDATE invite_codes SET used_by = ? WHERE id = ?',
            [userId, invite.id]
          )

          // Create session
          const sessionId = uuid()
          const expiresAt = new Date()
          expiresAt.setDate(expiresAt.getDate() + SESSION_DURATION_DAYS)

          await run(
            'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
            [sessionId, userId, expiresAt.toISOString()]
          )

          // Load created data
          const user = await getOne<User>('SELECT * FROM users WHERE id = ?', [userId])
          const business = await getOne<Business>('SELECT * FROM businesses WHERE id = ?', [invite.business_id])

          set({
            user,
            business,
            session: {
              id: sessionId,
              user_id: userId,
              expires_at: expiresAt.toISOString(),
              created_at: new Date().toISOString(),
            },
            isLoading: false,
          })
        } catch (error: any) {
          set({ isLoading: false, error: error.message })
          throw error
        }
      },

      refreshUser: async () => {
        const { user } = get()
        if (!user) return

        const updatedUser = await getOne<User>(
          'SELECT * FROM users WHERE id = ?',
          [user.id]
        )

        if (updatedUser) {
          const business = await getOne<Business>(
            'SELECT * FROM businesses WHERE id = ?',
            [updatedUser.business_id]
          )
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

// Helper hook to check if user is owner
export const useIsOwner = () => {
  const user = useAuthStore((state) => state.user)
  return user?.role === 'owner'
}

// Helper hook to check if user is authenticated
export const useIsAuthenticated = () => {
  const user = useAuthStore((state) => state.user)
  return !!user
}
