/// <reference types="vite/client" />

interface Window {
  electronAPI: {
    db: {
      query: (sql: string, params?: any[]) => Promise<{ success: boolean; data?: any; error?: string }>
      get: (sql: string, params?: any[]) => Promise<{ success: boolean; data?: any; error?: string }>
      run: (sql: string, params?: any[]) => Promise<{ success: boolean; data?: { lastInsertRowid: number; changes: number }; error?: string }>
      transaction: (queries: { sql: string; params?: any[] }[]) => Promise<{ success: boolean; data?: any[]; error?: string }>
    }
    print: (options?: { silent?: boolean }) => Promise<{ success: boolean; error?: string }>
    exportPdf: (options?: { defaultPath?: string }) => Promise<{ success: boolean; filePath?: string; canceled?: boolean; error?: string }>
    printInvoice: (html: string) => Promise<{ success: boolean; error?: string }>
    exportInvoicePdf: (html: string, options?: { defaultPath?: string }) => Promise<{ success: boolean; filePath?: string; canceled?: boolean; error?: string }>
    backup: {
      export: (defaultPath?: string) => Promise<{ success: boolean; data?: { filePath: string }; canceled?: boolean; error?: string }>
      restore: (sourcePath?: string) => Promise<{ success: boolean; data?: { sourcePath: string; requiresRestart: boolean }; canceled?: boolean; error?: string }>
    }
    getAppVersion: () => Promise<{ success: boolean; data?: string; error?: string }>
    getServerUrl: () => Promise<{ success: boolean; data?: string; error?: string }>
    restartApp: () => Promise<{ success: boolean; error?: string }>
    sync: {
      now: () => Promise<{ success: boolean; error?: string }>
      status: () => Promise<{ success: boolean; data?: { pendingCount: number; failedCount: number; lastSyncAt: string | null; cursor: string; isOnline: boolean; isSyncing: boolean }; error?: string }>
      deviceId: () => Promise<{ success: boolean; data?: string; error?: string }>
      createEvent: (params: { eventId: string; businessId: string; deviceId: string; seq: number; eventType: string; payloadJson: string; createdAt: string }) => Promise<{ success: boolean; error?: string }>
      nextSeq: () => Promise<{ success: boolean; data?: number; error?: string }>
      onStatusChanged: (callback: (data: any) => void) => void
      removeStatusListener: () => void
      onSessionInvalidated: (callback: (data: any) => void) => void
      removeSessionInvalidatedListener: () => void
    }
    auth: {
      loginOnline: (emailOrPhone: string, password: string) => Promise<{ success: boolean; data?: any; error?: string }>
      loginOffline: (emailOrPhone: string, password: string) => Promise<{ success: boolean; data?: any; error?: string }>
      registerOwnerOnline: (params: { businessName: string; fullName: string; email: string; phone: string; password: string }) => Promise<{ success: boolean; data?: any; error?: string }>
      registerEmployeeOnline: (params: { fullName: string; email: string; phone: string; password: string; inviteCode: string }) => Promise<{ success: boolean; data?: any; error?: string }>
      getCached: () => Promise<{ success: boolean; data?: any; error?: string }>
      restoreSession: () => Promise<{ success: boolean; data?: { restored: boolean }; error?: string }>
      logout: () => Promise<{ success: boolean; error?: string }>
    }
    invites: {
      generateOnline: () => Promise<{ success: boolean; data?: any; error?: string }>
      validateOnline: (code: string) => Promise<{ success: boolean; data?: any; error?: string }>
    }
    devices: {
      listOnline: () => Promise<{ success: boolean; data?: any[]; error?: string }>
      revokeOnline: (deviceId: string, reason?: string) => Promise<{ success: boolean; data?: any; error?: string }>
    }
  }
}
