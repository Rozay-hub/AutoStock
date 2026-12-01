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
    printInvoice: (html: string) => Promise<{ success: boolean; canceled?: boolean; code?: string; error?: string }>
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
        resolveConflict: (caseId: string, resolutionChoice: 'keep_local' | 'keep_server' | 'merge') => Promise<{ success: boolean; error?: string }>
        discardEvent: (eventId: string) => Promise<{ success: boolean; error?: string }>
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
