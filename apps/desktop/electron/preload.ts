import { contextBridge, ipcRenderer } from 'electron'

// Expose protected methods to the renderer process
contextBridge.exposeInMainWorld('electronAPI', {
  // Database operations
  db: {
    query: (sql: string, params?: any[]) =>
      ipcRenderer.invoke('db:query', { sql, params }),

    get: (sql: string, params?: any[]) =>
      ipcRenderer.invoke('db:get', { sql, params }),

    run: (sql: string, params?: any[]) =>
      ipcRenderer.invoke('db:run', { sql, params }),

    transaction: (queries: { sql: string; params?: any[] }[]) =>
      ipcRenderer.invoke('db:transaction', { queries }),
  },

  // Printing
  print: (options?: { silent?: boolean }) =>
    ipcRenderer.invoke('print:dialog', { options }),

  exportPdf: (options?: { defaultPath?: string }) =>
    ipcRenderer.invoke('print:pdf', { options }),

  // Invoice printing via isolated window (ensures white background)
  printInvoice: (html: string) =>
    ipcRenderer.invoke('print:invoice', { html }),

  exportInvoicePdf: (html: string, options?: { defaultPath?: string }) =>
    ipcRenderer.invoke('print:invoice-pdf', { html, options }),

  backup: {
    export: (defaultPath?: string) => ipcRenderer.invoke('backup:export', { defaultPath }),
    restore: (sourcePath?: string) => ipcRenderer.invoke('backup:restore', { sourcePath }),
  },

  // App info
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getServerUrl: () => ipcRenderer.invoke('app:get-server-url'),
  restartApp: () => ipcRenderer.invoke('app:restart'),

  // Sync operations
  sync: {
    now: () => ipcRenderer.invoke('sync:now'),
    status: () => ipcRenderer.invoke('sync:status'),
    deviceId: () => ipcRenderer.invoke('sync:device-id'),
    createEvent: (params: {
      eventId: string;
      businessId: string;
      deviceId: string;
      seq: number;
      eventType: string;
      payloadJson: string;
      createdAt: string;
    }) => ipcRenderer.invoke('sync:create-event', params),
    nextSeq: () => ipcRenderer.invoke('sync:next-seq'),
    repair: () => ipcRenderer.invoke('sync:repair'),
    inventoryDiagnostics: () => ipcRenderer.invoke('sync:inventory-diagnostics'),
    runDiagnostics: () => ipcRenderer.invoke('sync:run-diagnostics'),
    exportDiagnosticReport: (report?: any) => ipcRenderer.invoke('sync:export-diagnostic-report', { report }),
    setLowBandwidthMode: (enabled: boolean) => ipcRenderer.invoke('sync:set-low-bandwidth', { enabled }),
    retryEvent: (eventId: string) => ipcRenderer.invoke('sync:retry-event', { eventId }),
    discardEvent: (eventId: string) => ipcRenderer.invoke('sync:discard-event', { eventId }),
    resolveConflict: (caseId: string, resolutionChoice: 'keep_local' | 'keep_server' | 'merge') =>
      ipcRenderer.invoke('sync:resolve-conflict', { caseId, resolutionChoice }),
    onStatusChanged: (callback: (data: any) => void) => {
      ipcRenderer.on('sync:status-changed', (_event, data) => callback(data))
    },
    removeStatusListener: () => {
      ipcRenderer.removeAllListeners('sync:status-changed')
    },
    onSessionInvalidated: (callback: (data: any) => void) => {
      ipcRenderer.on('sync:session-invalidated', (_event, data) => callback(data))
    },
    removeSessionInvalidatedListener: () => {
      ipcRenderer.removeAllListeners('sync:session-invalidated')
    },
  },

  // Online auth operations
  auth: {
    loginOnline: (emailOrPhone: string, password: string) =>
      ipcRenderer.invoke('auth:login-online', { emailOrPhone, password }),
    loginOffline: (emailOrPhone: string, password: string) =>
      ipcRenderer.invoke('auth:login-offline', { emailOrPhone, password }),
    registerOwnerOnline: (params: {
      businessName: string;
      fullName: string;
      email: string;
      phone: string;
      password: string;
    }) => ipcRenderer.invoke('auth:register-owner-online', params),
    registerEmployeeOnline: (params: {
      fullName: string;
      email: string;
      phone: string;
      password: string;
      inviteCode: string;
    }) => ipcRenderer.invoke('auth:register-employee-online', params),
    getCached: () => ipcRenderer.invoke('auth:cached'),
    restoreSession: () => ipcRenderer.invoke('auth:restore-session'),
    logout: () => ipcRenderer.invoke('auth:logout'),
    adminResetEmployeePassword: (params: { userId: string; newPassword: string }) =>
      ipcRenderer.invoke('auth:admin-reset-employee-password', params),
  },

  invites: {
    generateOnline: () => ipcRenderer.invoke('invites:generate-online'),
    validateOnline: (code: string) => ipcRenderer.invoke('invites:validate-online', { code }),
  },

  devices: {
    listOnline: () => ipcRenderer.invoke('devices:list-online'),
    revokeOnline: (deviceId: string, reason?: string) => ipcRenderer.invoke('devices:revoke-online', { deviceId, reason }),
  },

  reports: {
    get: (path: string) => ipcRenderer.invoke('reports:get', { path }),
  },

  // Business registry (multi-business DB namespacing)
  business: {
    list: () => ipcRenderer.invoke('business:list'),
    activeId: () => ipcRenderer.invoke('business:active-id'),
    switchTo: (businessId: string, businessName?: string) =>
      ipcRenderer.invoke('business:switch', { businessId, businessName }),
  },
})

// TypeScript type declarations
declare global {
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
      printInvoice: (html: string) => Promise<{ success: boolean; canceled?: boolean; code?: string; error?: string }>
      exportInvoicePdf: (html: string, options?: { defaultPath?: string }) => Promise<{ success: boolean; filePath?: string; canceled?: boolean; error?: string }>
      backup: {
        export: (defaultPath?: string) => Promise<{ success: boolean; data?: { filePath: string }; canceled?: boolean; error?: string }>
        restore: (sourcePath?: string) => Promise<{ success: boolean; data?: { sourcePath: string; requiresRestart: boolean }; canceled?: boolean; error?: string }>
      }
      getServerUrl: () => Promise<{ success: boolean; data?: string; error?: string }>
      restartApp: () => Promise<{ success: boolean; error?: string }>
      sync: {
        now: () => Promise<{ success: boolean; error?: string }>
        status: () => Promise<{ success: boolean; data?: { pendingCount: number; failedCount: number; blockedCount: number; conflictCount: number; lastSyncAt: string | null; lastSuccessfulSyncAt: string | null; lastAttemptedSyncAt: string | null; cursor: string; lowBandwidthMode: boolean; isOnline: boolean; isSyncing: boolean; lastError: string | null; snapshotMode: boolean; snapshotRolloutPhase: 1 | 2 | 3 | 4; enabledSnapshotDomains: string[]; snapshotIntegrityByDomain: Record<string, 'ok' | 'failed' | 'unknown'>; snapshotDomainVersions: Array<{ domain: string; version: string; generatedAt: string; checksum: string }> }; error?: string }>
        deviceId: () => Promise<{ success: boolean; data?: string; error?: string }>
        createEvent: (params: { eventId: string; businessId: string; deviceId: string; seq: number; eventType: string; payloadJson: string; createdAt: string }) => Promise<{ success: boolean; error?: string }>
        nextSeq: () => Promise<{ success: boolean; data?: number; error?: string }>
        repair: () => Promise<{ success: boolean; report?: { eventsRetried: number; eventsStillFailing: number; conflictsFound: number; invalidEvents: number; resetFromSending: number }; error?: string }>
        inventoryDiagnostics: () => Promise<{
          success: boolean
          data?: {
            perSku: Array<{
              skuKey: string
              productId: string
              productName: string
              variantId: string | null
              variantLabel: string | null
              qtyOnHand: number
              lastDeltas: number[]
              lastMovementAt: string | null
            }>
            driftProducts: Array<{ productId: string; name: string; productQty: number; variantSum: number; drift: number }>
            recentMovements: Array<{
              id: string
              productId: string
              productName: string
              variantId: string | null
              variantLabel: string | null
              qtyDelta: number
              action: string
              note: string | null
              createdAt: string
            }>
            duplicateProducts: Array<{
              key: string
              count: number
              productIds: string[]
            }>
            appliedEventsCount: number
            ledgerRowsCount: number
            outboxPendingCount: number
            lastSyncAt: string | null
          }
          error?: string
        }>
        runDiagnostics: () => Promise<{ success: boolean; data?: any; error?: string }>
        exportDiagnosticReport: (report?: any) => Promise<{ success: boolean; canceled?: boolean; data?: { filePath: string }; error?: string }>
        setLowBandwidthMode: (enabled: boolean) => Promise<{ success: boolean; error?: string }>
        retryEvent: (eventId: string) => Promise<{ success: boolean; error?: string }>
        discardEvent: (eventId: string) => Promise<{ success: boolean; error?: string }>
        resolveConflict: (caseId: string, resolutionChoice: 'keep_local' | 'keep_server' | 'merge') => Promise<{ success: boolean; error?: string }>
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
        adminResetEmployeePassword: (params: { userId: string; newPassword: string }) => Promise<{ success: boolean; data?: any; error?: string }>
      }
      invites: {
        generateOnline: () => Promise<{ success: boolean; data?: any; error?: string }>
        validateOnline: (code: string) => Promise<{ success: boolean; data?: any; error?: string }>
      }
      devices: {
        listOnline: () => Promise<{ success: boolean; data?: any[]; error?: string }>
        revokeOnline: (deviceId: string, reason?: string) => Promise<{ success: boolean; data?: any; error?: string }>
      }
      reports: {
        get: (path: string) => Promise<{ success: boolean; data?: any; error?: string }>
      }
      business: {
        list: () => Promise<{ success: boolean; data?: Array<{ id: string; name: string; dbFile: string; lastUsedAt: string }>; error?: string }>
        activeId: () => Promise<{ success: boolean; data?: string | null; error?: string }>
        switchTo: (businessId: string, businessName?: string) => Promise<{ success: boolean; error?: string }>
      }
    }
  }
}
