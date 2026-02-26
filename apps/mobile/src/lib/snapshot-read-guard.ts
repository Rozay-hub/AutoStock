import { getSyncStatus } from './sync-engine';

export function guardLegacySnapshotReadPath(pathName: string): boolean {
  try {
    const status = getSyncStatus();
    if (!status.snapshotMode) return false;

    const message = `Snapshot mode guard blocked legacy read path: ${pathName}`;
    console.warn(message);
    return true;
  } catch {
    return false;
  }
}
