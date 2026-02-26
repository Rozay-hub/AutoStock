export async function guardLegacySnapshotReadPath(pathName: string): Promise<boolean> {
  try {
    const status = await window.electronAPI.sync.status()
    const snapshotMode = Boolean(status?.success && status?.data?.snapshotMode)
    if (!snapshotMode) return false

    const message = `Snapshot mode guard blocked legacy read path: ${pathName}`
    console.warn(message)
    return true
  } catch {
    return false
  }
}
