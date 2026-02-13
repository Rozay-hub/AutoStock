import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { ensureSchema, getOne } from '../lib/db';
import {
  loginOnline, registerOwnerOnline, registerEmployeeOnline, loginOffline, getCachedAuth, logout as doLogout,
  type UserProfile, type AuthState,
} from '../lib/auth';
import { startAutoSync, getAccessToken, setOnSessionInvalidated, setOnSyncStatusChanged } from '../lib/sync-engine';

interface AuthContextValue {
  user: UserProfile | null;
  businessId: string | null;
  businessName: string | null;
  isOffline: boolean;
  isLoading: boolean;
  isInitialized: boolean;
  error: string | null;
  login: (emailOrPhone: string, password: string) => Promise<void>;
  register: (p: { businessName: string; fullName: string; email: string; phone: string; password: string }) => Promise<void>;
  registerEmployee: (p: { fullName: string; email: string; phone: string; password: string; inviteCode: string }) => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [businessId, setBusinessId] = useState<string | null>(null);
  const [businessName, setBusinessName] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        ensureSchema();
        const cached = getCachedAuth();
        if (cached?.user) {
          setUser(cached.user);
          setBusinessId(cached.businessId);
          setBusinessName(cached.businessName);
          setIsOffline(true);
          // Start auto sync if we have tokens from a previous online login
          const token = await getAccessToken();
          if (token) {
            startAutoSync();
            setIsOffline(false);
          }
        }
      } catch (e: any) {
        console.error('Init error:', e);
      } finally {
        setIsInitialized(true);
      }
    })();
  }, []);

  useEffect(() => {
    setOnSessionInvalidated((reason) => {
      console.warn('[AutoStock Mobile] session invalidated:', reason);
      void doLogout();
      setUser(null);
      setBusinessId(null);
      setBusinessName(null);
      setIsOffline(false);
      setError(reason || 'Session expired. Please log in again.');
    });
    return () => setOnSessionInvalidated(null);
  }, []);

  useEffect(() => {
    setOnSyncStatusChanged(() => {
      if (!businessId) return;
      const row = getOne<{ name: string }>('SELECT name FROM businesses WHERE id = ?', [businessId]);
      if (row?.name) {
        setBusinessName(row.name);
      }
    });
    return () => setOnSyncStatusChanged(null);
  }, [businessId]);

  const applyAuth = (state: AuthState) => {
    setUser(state.user);
    setBusinessId(state.businessId);
    setBusinessName(state.businessName);
    setIsOffline(state.isOffline);
  };

  const login = useCallback(async (emailOrPhone: string, password: string) => {
    setIsLoading(true);
    setError(null);
    try {
      // Try online first, then offline
      try {
        const state = await loginOnline(emailOrPhone, password);
        applyAuth(state);
      } catch {
        const state = loginOffline(emailOrPhone, password);
        applyAuth(state);
      }
    } catch (e: any) {
      setError(e.message);
      throw e;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const register = useCallback(async (p: { businessName: string; fullName: string; email: string; phone: string; password: string }) => {
    setIsLoading(true);
    setError(null);
    try {
      const state = await registerOwnerOnline(p);
      applyAuth(state);
    } catch (e: any) {
      setError(e.message);
      throw e;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const registerEmployee = useCallback(async (p: { fullName: string; email: string; phone: string; password: string; inviteCode: string }) => {
    setIsLoading(true);
    setError(null);
    try {
      const state = await registerEmployeeOnline(p);
      applyAuth(state);
    } catch (e: any) {
      setError(e.message);
      throw e;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    await doLogout();
    setUser(null);
    setBusinessId(null);
    setBusinessName(null);
    setIsOffline(false);
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return (
    <AuthContext.Provider value={{ user, businessId, businessName, isOffline, isLoading, isInitialized, error, login, register, registerEmployee, logout, clearError }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
