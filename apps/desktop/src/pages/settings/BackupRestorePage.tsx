import { useState } from 'react'
import { Button, Card, useConfirm } from '@/components/ui'

export function BackupRestorePage() {
  const [confirmDialog, confirm] = useConfirm()
  const [exporting, setExporting] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [lastMessage, setLastMessage] = useState<string>('')

  const exportBackup = async () => {
    setExporting(true)
    setLastMessage('')
    try {
      const result = await window.electronAPI.backup.export()
      if (!result.success) {
        if (result.canceled) return
        throw new Error(result.error || 'Failed to export backup')
      }
      setLastMessage(`Backup exported: ${result.data?.filePath || ''}`)
    } catch (error: any) {
      alert(error?.message || 'Failed to export backup')
    } finally {
      setExporting(false)
    }
  }

  const restoreBackup = async () => {
    const { ok } = await confirm({
      title: 'Restore from a backup file?',
      body: 'Everything on this computer is replaced with what is in the file you pick, and AutoStock restarts. Anything recorded on this computer after that backup was made is replaced too.',
      confirmLabel: 'Choose backup file',
      danger: true,
    })
    if (!ok) return

    setRestoring(true)
    setLastMessage('')
    try {
      const result = await window.electronAPI.backup.restore()
      if (!result.success) {
        if (result.canceled) return
        throw new Error(result.error || 'Failed to restore backup')
      }
      setLastMessage(`Backup restored from: ${result.data?.sourcePath || ''}`)
      await window.electronAPI.restartApp()
    } catch (error: any) {
      alert(error?.message || 'Failed to restore backup')
    } finally {
      setRestoring(false)
    }
  }

  return (
    <div className="space-y-6">
      {confirmDialog}
      <div>
        <h1 className="display text-[28px] font-semibold leading-[1.1] text-ink-600">Backup</h1>
        <p className="mt-1 text-[13px] text-paper-500">Save a copy of everything on this computer, or restore from one.</p>
      </div>

      <Card>
        <div className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Export backup</h2>
            <p className="text-sm text-gray-600">
              Saves everything on this computer to one file: parts and stock, sales, customers and what they owe.
            </p>
            <div className="mt-3">
              <Button onClick={() => void exportBackup()} loading={exporting}>Export backup file</Button>
            </div>
          </div>

          <div className="border-t border-gray-100 pt-4">
            <h2 className="text-lg font-semibold text-danger-600">Restore backup</h2>
            <p className="text-sm text-gray-600">
              Restores from a previous backup file and restarts the app. Current local data will be replaced.
            </p>
            <div className="mt-3">
              <Button variant="danger" onClick={() => void restoreBackup()} loading={restoring}>
                Restore from backup
              </Button>
            </div>
          </div>
        </div>
      </Card>

      {lastMessage && (
        <Card>
          <p className="text-sm text-gray-700">{lastMessage}</p>
        </Card>
      )}
    </div>
  )
}

