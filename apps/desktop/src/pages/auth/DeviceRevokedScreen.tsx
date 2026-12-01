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
    <div className="flex min-h-screen items-center justify-center bg-surface-base p-6">
      <div className="w-full max-w-md space-y-6">

        <div>
          <h1 className="display text-[28px] font-semibold leading-[1.1] text-ink-600">This device was removed</h1>
          <p className="mt-3 text-sm leading-relaxed text-paper-700">
            The shop owner took this computer off the business, so it can't sell or sync any more.
          </p>
          <p className="mt-2 text-sm text-paper-500">
            Ask the owner to add it back from Settings → Devices, or sign in on another device.
          </p>
        </div>

        <div className="space-y-3 pt-4">
          <Button variant="secondary" fullWidth onClick={handleExportBackup}>
            Save a backup of this computer's data
          </Button>
          <Button variant="secondary" fullWidth onClick={handleRestart}>
            Restart app
          </Button>
        </div>
      </div>
    </div>
  )
}
