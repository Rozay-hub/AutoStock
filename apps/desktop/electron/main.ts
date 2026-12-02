// Handle Squirrel installer events (must be first!)
if (require('electron-squirrel-startup')) {
  process.exit(0)
}

// Use CommonJS require to avoid ES module interop issues
const { app, BrowserWindow, ipcMain, dialog } = require('electron')
const path = require('path')
const fs = require('fs')

function guardStreamErrors(stream: NodeJS.WriteStream | undefined) {
  if (!stream || typeof stream.on !== 'function') return
  stream.on('error', (err: any) => {
    if (err?.code === 'EPIPE') return
  })
}

function installSafeConsole() {
  const methods: Array<'log' | 'warn' | 'error' | 'info'> = ['log', 'warn', 'error', 'info']
  for (const method of methods) {
    const original = console[method]
    console[method] = ((...args: any[]) => {
      try {
        original.apply(console, args)
      } catch (err: any) {
        if (err?.code === 'EPIPE') return
        throw err
      }
    }) as any
  }
}

guardStreamErrors(process.stdout as NodeJS.WriteStream | undefined)
guardStreamErrors(process.stderr as NodeJS.WriteStream | undefined)
installSafeConsole()

import { initDatabase, getDatabase, saveDatabase, exportDatabaseSnapshot, importDatabaseSnapshot, switchDatabase, registerBusiness, listRegisteredBusinesses, getActiveBusinessId } from './database'
import {
  syncNow,
  getSyncStatus,
  getDeviceId,
  createOutboxEvent,
  getNextSeq,
  loginOnline,
  loginOffline,
  registerOwnerOnline,
  registerEmployeeOnline,
  generateInviteOnline,
  validateInviteOnline,
  listRegisteredDevicesOnline,
  revokeDeviceOnline,
  adminResetEmployeePasswordOnline,
  getCachedAuth,
  restoreSession,
  startAutoSync,
  stopAutoSync,
  setTokens,
  clearTokens,
  getApiBaseUrl,
  repairSync,
  setLowBandwidthMode,
  retryOutboxEvent,
  resolveConflictCase,
  fetchReportOnline,
  getInventoryDiagnostics,
  generateSyncDiagnosticReport,
} from './sync-engine'

let mainWindow: typeof BrowserWindow.prototype | null = null

const isDev = !app.isPackaged

function getRendererDevUrl(): string {
  const raw =
    process.env.ELECTRON_RENDERER_URL ||
    process.env.VITE_DEV_SERVER_URL ||
    'http://localhost:5173'
  return raw
}

// Prevent duplicate desktop instances competing over Chromium cache/profile files.
const singleInstanceLock = app.requestSingleInstanceLock()
if (!singleInstanceLock) {
  app.quit()
}

// ---------------------------------------------------------------------------
// Display zoom: the screens are laid out for a ~1440x900 window. On bigger
// windows (large monitors, maximised on a high-resolution screen) everything is
// scaled up together, like browser zoom, so text and buttons stay readable.
// Ctrl/Cmd + and - nudge it further and Ctrl/Cmd 0 goes back to automatic;
// that nudge is remembered between launches.
// ---------------------------------------------------------------------------
const DESIGN_WIDTH = 1440
const DESIGN_HEIGHT = 900
const MAX_AUTO_ZOOM = 1.75
const STEP = 1.1

function displayPrefsPath(): string {
  return path.join(app.getPath('userData'), 'display.json')
}

function readZoomSteps(): number {
  try {
    const raw = JSON.parse(fs.readFileSync(displayPrefsPath(), 'utf-8'))
    const steps = Number(raw?.zoomSteps)
    return Number.isFinite(steps) ? Math.max(-4, Math.min(6, Math.round(steps))) : 0
  } catch {
    return 0
  }
}

function writeZoomSteps(steps: number): void {
  try {
    fs.writeFileSync(displayPrefsPath(), JSON.stringify({ zoomSteps: steps }))
  } catch (err) {
    console.warn('[AutoStock] Could not save display zoom', err)
  }
}

function autoZoomFor(width: number, height: number): number {
  const fit = Math.min(width / DESIGN_WIDTH, height / DESIGN_HEIGHT)
  return Math.max(1, Math.min(MAX_AUTO_ZOOM, fit))
}

function setUpDisplayZoom(win: typeof BrowserWindow.prototype): void {
  let steps = readZoomSteps()
  let timer: NodeJS.Timeout | null = null

  const apply = () => {
    if (win.isDestroyed()) return
    const [width, height] = win.getContentSize()
    const factor = Math.round(autoZoomFor(width, height) * Math.pow(STEP, steps) * 100) / 100
    win.webContents.setZoomFactor(Math.max(0.7, Math.min(2.5, factor)))
  }
  const applySoon = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(apply, 80)
  }

  win.webContents.on('did-finish-load', apply)
  win.on('resize', applySoon)
  win.on('maximize', applySoon)
  win.on('unmaximize', applySoon)
  win.on('enter-full-screen', applySoon)
  win.on('leave-full-screen', applySoon)

  win.webContents.on('before-input-event', (event: any, input: any) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return
    const key = String(input.key)
    let next = steps
    if (key === '=' || key === '+') next = Math.min(6, steps + 1)
    else if (key === '-' || key === '_') next = Math.max(-4, steps - 1)
    else if (key === '0') next = 0
    else return
    event.preventDefault()
    if (next !== steps) {
      steps = next
      writeZoomSteps(steps)
    }
    apply()
  })
}

function createWindow() {
  mainWindow = new BrowserWindow({
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    show: false,
  })

  // Show window when ready
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })

  if (isDev) {
    const devUrl = getRendererDevUrl()
    console.log(`[AutoStock] Loading renderer from ${devUrl}`)
    mainWindow.loadURL(devUrl)
    // Developer tools only when asked for: AUTOSTOCK_DEVTOOLS=1
    if (process.env.AUTOSTOCK_DEVTOOLS === '1') mainWindow.webContents.openDevTools()
  } else {
    const distIndexPath = path.join(__dirname, '../dist/index.html')
    console.log(`[AutoStock] Loading renderer file ${distIndexPath}`)
    mainWindow.loadFile(distIndexPath)
  }

  mainWindow.webContents.on('did-fail-load', (_event: any, code: number, desc: string, validatedURL: string) => {
    console.error(`[AutoStock] Renderer failed to load (${code}) ${desc} URL=${validatedURL}`)
  })

  mainWindow.webContents.on('did-finish-load', () => {
    console.log('[AutoStock] Renderer page finished loading')
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  setUpDisplayZoom(mainWindow)

  // In dev on a Mac the dock would show Electron's own icon; show ours.
  if (process.platform === 'darwin' && app.dock && !app.isPackaged) {
    try { app.dock.setIcon(path.join(__dirname, '..', 'assets', 'icon.png')) } catch {}
  }

  // Trigger sync on window focus
  mainWindow.on('focus', () => {
    syncNow({ reason: 'app_active' }).catch(() => {})
  })
}

// Initialize app
app.whenReady().then(async () => {
  // Initialize database (async for sql.js)
  await initDatabase()
  console.log(`[AutoStock] API base URL: ${getApiBaseUrl()}`)

  // Restore tokens from cached_auth and start auto-sync if valid session exists
  restoreSession()

  // Backfill: mark onboarding complete only for businesses that already have products
  // (existing users before migration 026 added the column)
  try {
    const currentDb = getDatabase()
    if (currentDb) {
      currentDb.run(`UPDATE businesses SET onboarding_complete = 1
        WHERE (onboarding_complete = 0 OR onboarding_complete IS NULL)
        AND id IN (SELECT DISTINCT business_id FROM products)`)
      saveDatabase()
    }
  } catch {}

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// ============================================
// IPC Handlers - Database Operations (sql.js)
// ============================================

// Helper to convert sql.js results to array of objects
function resultsToObjects(result: any): any[] {
  if (!result || result.length === 0) return []
  const columns = result[0].columns
  const values = result[0].values
  return values.map((row: any[]) => {
    const obj: any = {}
    columns.forEach((col: string, i: number) => {
      obj[col] = row[i]
    })
    return obj
  })
}

// Generic query handler (SELECT)
ipcMain.handle('db:query', async (_event: any, { sql, params }: { sql: string, params?: any[] }) => {
  const db = getDatabase()
  try {
    let result
    if (params && params.length > 0) {
      const stmt = db.prepare(sql)
      stmt.bind(params)
      const rows: any[] = []
      while (stmt.step()) {
        rows.push(stmt.getAsObject())
      }
      stmt.free()
      result = rows
    } else {
      const execResult = db.exec(sql)
      result = resultsToObjects(execResult)
    }
    return { success: true, data: result }
  } catch (error: any) {
    console.error('Database query error:', error)
    return { success: false, error: error.message }
  }
})

// Get single row
ipcMain.handle('db:get', async (_event: any, { sql, params }: { sql: string, params?: any[] }) => {
  const db = getDatabase()
  try {
    const stmt = db.prepare(sql)
    if (params && params.length > 0) {
      stmt.bind(params)
    }
    let result = null
    if (stmt.step()) {
      result = stmt.getAsObject()
    }
    stmt.free()
    return { success: true, data: result }
  } catch (error: any) {
    console.error('Database get error:', error)
    return { success: false, error: error.message }
  }
})

// Run insert/update/delete
ipcMain.handle('db:run', async (_event: any, { sql, params }: { sql: string, params?: any[] }) => {
  const db = getDatabase()
  try {
    if (params && params.length > 0) {
      db.run(sql, params)
    } else {
      db.run(sql)
    }
    // sql.js doesn't provide lastInsertRowid directly, but we can query it
    const lastIdResult = db.exec('SELECT last_insert_rowid() as id')
    const lastId = lastIdResult.length > 0 ? lastIdResult[0].values[0][0] : 0
    const changesResult = db.exec('SELECT changes() as changes')
    const changes = changesResult.length > 0 ? changesResult[0].values[0][0] : 0

    // Save database after write operations
    saveDatabase()

    return { success: true, data: { lastInsertRowid: lastId, changes } }
  } catch (error: any) {
    console.error('Database run error:', error)
    return { success: false, error: error.message }
  }
})

// Transaction support
ipcMain.handle('db:transaction', async (_event: any, { queries }: { queries: { sql: string, params?: any[] }[] }) => {
  const db = getDatabase()
  try {
    db.run('BEGIN TRANSACTION')
    const results: any[] = []

    for (const { sql, params } of queries) {
      if (sql.trim().toUpperCase().startsWith('SELECT')) {
        const stmt = db.prepare(sql)
        if (params && params.length > 0) {
          stmt.bind(params)
        }
        const rows: any[] = []
        while (stmt.step()) {
          rows.push(stmt.getAsObject())
        }
        stmt.free()
        results.push(rows)
      } else {
        if (params && params.length > 0) {
          db.run(sql, params)
        } else {
          db.run(sql)
        }
        const changesResult = db.exec('SELECT changes() as changes')
        const changes = changesResult.length > 0 ? changesResult[0].values[0][0] : 0
        results.push({ changes })
      }
    }

    db.run('COMMIT')
    saveDatabase()

    return { success: true, data: results }
  } catch (error: any) {
    console.error('Transaction error:', error)
    try {
      db.run('ROLLBACK')
    } catch {}
    return { success: false, error: error.message }
  }
})

// ============================================
// IPC Handlers - Backup / Restore
// ============================================

ipcMain.handle('backup:export', async (_event: any, { defaultPath }: { defaultPath?: string }) => {
  try {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    const suggested = defaultPath || `autostock-backup-${timestamp}.db`
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export AutoStock Backup',
      defaultPath: suggested,
      filters: [{ name: 'AutoStock Backup', extensions: ['db', 'sqlite', 'bak'] }],
    })
    if (canceled || !filePath) {
      return { success: false, canceled: true }
    }

    saveDatabase()
    exportDatabaseSnapshot(filePath)
    return { success: true, data: { filePath } }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('backup:restore', async (_event: any, { sourcePath }: { sourcePath?: string }) => {
  try {
    let selectedPath = sourcePath
    if (!selectedPath) {
      const picked = await dialog.showOpenDialog({
        title: 'Restore AutoStock Backup',
        properties: ['openFile'],
        filters: [{ name: 'AutoStock Backup', extensions: ['db', 'sqlite', 'bak'] }],
      })
      if (picked.canceled || !picked.filePaths.length) {
        return { success: false, canceled: true }
      }
      selectedPath = picked.filePaths[0]
    }
    if (!selectedPath) {
      return { success: false, error: 'Backup file path is required' }
    }

    importDatabaseSnapshot(selectedPath)
    return { success: true, data: { sourcePath: selectedPath, requiresRestart: true } }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('app:restart', async () => {
  app.relaunch()
  app.exit(0)
  return { success: true }
})

// ============================================
// IPC Handlers - Printing
// ============================================
ipcMain.handle('print:dialog', async (event: any, { options }: { options?: { silent?: boolean } }) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) {
      return { success: false, error: 'No active window to print.' }
    }

    const ok = await new Promise<boolean>((resolve, reject) => {
      win.webContents.print(
        {
          silent: options?.silent ?? false,
          printBackground: true,
        },
        (success: boolean, failureReason: string) => {
          if (!success) {
            reject(new Error(failureReason || 'Print failed'))
            return
          }
          resolve(true)
        }
      )
    })

    return { success: ok }
  } catch (error: any) {
    console.error('Print error:', error)
    return { success: false, error: error.message }
  }
})

ipcMain.handle('print:pdf', async (event: any, { options }: { options?: { defaultPath?: string } }) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) {
      return { success: false, error: 'No active window to export.' }
    }

    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Save Invoice PDF',
      defaultPath: options?.defaultPath || 'invoice.pdf',
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })

    if (canceled || !filePath) {
      return { success: false, canceled: true }
    }

    const pdfData = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
    })

    fs.writeFileSync(filePath, pdfData)
    return { success: true, filePath }
  } catch (error: any) {
    console.error('PDF export error:', error)
    return { success: false, error: error.message }
  }
})

function buildPrintWindow(html: string) {
  const win = new BrowserWindow({
    show: false,
    width: 800,
    height: 1100,
    backgroundColor: '#ffffff',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  const tempDir = app.getPath('userData')
  const tempFile = path.join(tempDir, `invoice_print_${Date.now()}.html`)
  fs.writeFileSync(tempFile, html, 'utf-8')
  win.loadFile(tempFile)
  return { win, tempFile }
}

ipcMain.handle('print:invoice', async (_event: any, { html }: { html: string }) => {
  let printWindow: typeof BrowserWindow.prototype | null = null
  let tempFile: string | null = null
  try {
    const built = buildPrintWindow(html)
    printWindow = built.win
    tempFile = built.tempFile
    await new Promise<void>((resolve) => {
      printWindow?.webContents.once('did-finish-load', () => resolve())
    })

    const cleanUp = () => {
      printWindow?.close()
      if (tempFile) {
        try { fs.unlinkSync(tempFile) } catch {}
      }
    }

    // No printer installed: say so plainly so the screen can offer a PDF instead.
    const printers = await printWindow.webContents.getPrintersAsync()
    if (!printers || printers.length === 0) {
      cleanUp()
      return { success: false, code: 'NO_PRINTER', error: 'No printer is set up on this computer.' }
    }

    const outcome = await new Promise<'printed' | 'canceled'>((resolve, reject) => {
      printWindow!.webContents.print(
        {
          silent: false,
          printBackground: true,
        },
        (success: boolean, failureReason: string) => {
          if (success) return resolve('printed')
          // Closing the print dialog is a choice, not an error.
          if (/cancel/i.test(failureReason || '')) return resolve('canceled')
          if (/no printers/i.test(failureReason || '')) return reject(Object.assign(new Error(failureReason), { code: 'NO_PRINTER' }))
          reject(new Error(failureReason || 'Invoice print failed'))
        }
      )
    })

    cleanUp()
    return outcome === 'canceled' ? { success: false, canceled: true } : { success: true }
  } catch (error: any) {
    console.error('Invoice print error:', error)
    if (printWindow && !printWindow.isDestroyed()) {
      printWindow.close()
    }
    if (tempFile) {
      try { fs.unlinkSync(tempFile) } catch {}
    }
    return { success: false, code: error?.code, error: error.message }
  }
})

ipcMain.handle('print:invoice-pdf', async (_event: any, { html, options }: { html: string; options?: { defaultPath?: string } }) => {
  let printWindow: typeof BrowserWindow.prototype | null = null
  let tempFile: string | null = null
  try {
    const built = buildPrintWindow(html)
    printWindow = built.win
    tempFile = built.tempFile
    await new Promise<void>((resolve) => {
      printWindow?.webContents.once('did-finish-load', () => resolve())
    })

    const { canceled, filePath } = await dialog.showSaveDialog(printWindow, {
      title: 'Save Invoice PDF',
      defaultPath: options?.defaultPath || 'invoice.pdf',
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })

    if (canceled || !filePath) {
      printWindow.close()
      if (tempFile) {
        try { fs.unlinkSync(tempFile) } catch {}
      }
      return { success: false, canceled: true }
    }

    const pdfData = await printWindow.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
    })

    fs.writeFileSync(filePath, pdfData)
    printWindow.close()
    if (tempFile) {
      try { fs.unlinkSync(tempFile) } catch {}
    }
    return { success: true, filePath }
  } catch (error: any) {
    console.error('Invoice PDF export error:', error)
    if (printWindow) {
      printWindow.close()
    }
    if (tempFile) {
      try { fs.unlinkSync(tempFile) } catch {}
    }
    return { success: false, error: error.message }
  }
})

// ============================================
// IPC Handlers - Sync Engine
// ============================================

ipcMain.handle('sync:now', async () => {
  try {
    return await syncNow()
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('sync:status', async () => {
  try {
    return { success: true, data: getSyncStatus() }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('sync:device-id', async () => {
  try {
    return { success: true, data: getDeviceId() }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('sync:create-event', async (_event: any, { eventId, businessId, deviceId, seq, eventType, payloadJson, createdAt }: any) => {
  try {
    createOutboxEvent(eventId, businessId, deviceId, seq, eventType, payloadJson, createdAt)
    return { success: true }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('sync:next-seq', async () => {
  try {
    return { success: true, data: getNextSeq() }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('sync:repair', async () => {
  try {
    return await repairSync()
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('sync:inventory-diagnostics', async () => {
  try {
    return { success: true, data: getInventoryDiagnostics() }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('sync:run-diagnostics', async () => {
  try {
    const report = await generateSyncDiagnosticReport()
    return { success: true, data: report }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('sync:export-diagnostic-report', async (_event: any, { report }: { report?: any }) => {
  try {
    const payload = report || (await generateSyncDiagnosticReport())
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export Sync Diagnostic Report',
      defaultPath: `autostock-sync-report-${timestamp}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (canceled || !filePath) {
      return { success: false, canceled: true }
    }
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf-8')
    return { success: true, data: { filePath } }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('sync:set-low-bandwidth', async (_event: any, { enabled }: { enabled: boolean }) => {
  try {
    setLowBandwidthMode(!!enabled)
    return { success: true }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('sync:retry-event', async (_event: any, { eventId }: { eventId: string }) => {
  try {
    retryOutboxEvent(eventId)
    return { success: true }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('sync:discard-event', async (_event: any, { eventId }: { eventId: string }) => {
  try {
    const db = getDatabase()
    db.run('DELETE FROM sync_outbox WHERE event_id = ?', [eventId])
    saveDatabase()
    return { success: true }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('sync:resolve-conflict', async (_event: any, { caseId, resolutionChoice }: { caseId: string; resolutionChoice: 'keep_local' | 'keep_server' | 'merge' }) => {
  try {
    return resolveConflictCase(caseId, resolutionChoice)
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

// ============================================
// IPC Handlers - Online Auth
// ============================================

ipcMain.handle('auth:login-online', async (_event: any, { emailOrPhone, password }: { emailOrPhone: string; password: string }) => {
  console.log('[auth:login-online] attempt for:', emailOrPhone)
  try {
    const result = await loginOnline(emailOrPhone, password)
    console.log('[auth:login-online] success, business_id:', result?.user_profile?.business_id)
    // Switch to the business-specific database
    if (result?.user_profile?.business_id) {
      await switchDatabase(result.user_profile.business_id, result.business_name || undefined)
      // Mark onboarding complete for returning users logging in online
      try {
        const currentDb = getDatabase()
        currentDb.run('UPDATE businesses SET onboarding_complete = 1 WHERE id = ?', [result.user_profile.business_id])
        saveDatabase()
      } catch {}
    }
    return { success: true, data: result }
  } catch (error: any) {
    console.log('[auth:login-online] error:', error.message)
    return { success: false, error: error.message }
  }
})

ipcMain.handle('auth:login-offline', async (_event: any, { emailOrPhone, password }: { emailOrPhone: string; password: string }) => {
  try {
    const result = loginOffline(emailOrPhone, password)
    return { success: true, data: result }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('auth:register-owner-online', async (_event: any, { businessName, fullName, email, phone, password }: any) => {
  try {
    const result = await registerOwnerOnline(businessName, fullName, email, phone, password)
    // Switch to the new business-specific database
    if (result?.user_profile?.business_id) {
      await switchDatabase(result.user_profile.business_id, result.business_name || businessName)
    }
    return { success: true, data: result }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('auth:register-employee-online', async (_event: any, { fullName, email, phone, password, inviteCode }: any) => {
  try {
    const result = await registerEmployeeOnline(fullName, email, phone, password, inviteCode)
    // Switch to the business-specific database
    if (result?.user_profile?.business_id) {
      await switchDatabase(result.user_profile.business_id, result.business_name || undefined)
    }
    return { success: true, data: result }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('auth:cached', async () => {
  try {
    const result = getCachedAuth()
    return { success: true, data: result }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('auth:restore-session', async () => {
  try {
    const restored = restoreSession()
    return { success: true, data: { restored } }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('auth:logout', async () => {
  clearTokens()
  stopAutoSync()
  return { success: true }
})

ipcMain.handle('invites:generate-online', async () => {
  try {
    const result = await generateInviteOnline()
    return { success: true, data: result }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('invites:validate-online', async (_event: any, { code }: { code: string }) => {
  try {
    const result = await validateInviteOnline(code)
    return { success: true, data: result }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('devices:list-online', async () => {
  try {
    const result = await listRegisteredDevicesOnline()
    return { success: true, data: result }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('devices:revoke-online', async (_event: any, { deviceId, reason }: { deviceId: string; reason?: string }) => {
  try {
    const result = await revokeDeviceOnline(deviceId, reason)
    return { success: true, data: result }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('auth:admin-reset-employee-password', async (_event: any, { userId, newPassword }: { userId: string; newPassword: string }) => {
  try {
    const result = await adminResetEmployeePasswordOnline(userId, newPassword)
    return { success: true, data: result }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('reports:get', async (_event: any, { path }: { path: string }) => {
  try {
    const data = await fetchReportOnline(path)
    return { success: true, data }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('app:get-server-url', async () => {
  try {
    return { success: true, data: getApiBaseUrl() }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('get-app-version', async () => {
  try {
    return { success: true, data: app.getVersion() }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

// ============================================
// IPC Handlers - Business Registry
// ============================================

ipcMain.handle('business:list', async () => {
  try {
    return { success: true, data: listRegisteredBusinesses() }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('business:active-id', async () => {
  try {
    return { success: true, data: getActiveBusinessId() }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})

ipcMain.handle('business:switch', async (_event: any, { businessId, businessName }: { businessId: string; businessName?: string }) => {
  try {
    await switchDatabase(businessId, businessName)
    restoreSession()
    return { success: true }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
})
