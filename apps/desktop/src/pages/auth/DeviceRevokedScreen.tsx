import { Button } from '@/components/ui'

export function DeviceRevokedScreen() {
  const handleExportBackup = async () => {
    try {
      await window.electronAPI.backup.export()
    } catch {}
  }

  const handleRestart = async () => {
    try {
      await window.electronAPI.restartApp()
    } catch {
      window.location.reload()
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-red-50 to-red-100 p-4">
      <div className="w-full max-w-md text-center space-y-6">
        <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto">
          <svg className="w-8 h-8 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
          </svg>
        </div>

        <div>
          <h1 className="text-2xl font-bold text-gray-900">Device Revoked</h1>
          <p className="text-gray-600 mt-2">
            This device has been revoked by the business owner. You can no longer use AutoStock on this device.
          </p>
          <p className="text-gray-500 text-sm mt-2">
            Contact the business owner to restore access or register a new device.
          </p>
        </div>

        <div className="space-y-3 pt-4">
          <Button variant="secondary" fullWidth onClick={handleExportBackup}>
            Export Backup (for records)
          </Button>
          <Button variant="secondary" fullWidth onClick={handleRestart}>
            Restart App
          </Button>
        </div>
      </div>
    </div>
  )
}
