import type { SyncDiagnosticsReport } from '@autostock/schema';
import type { ClientDiagnosticsAdapter } from './types';

export async function runAndPersistDiagnostics(
  adapter: ClientDiagnosticsAdapter,
): Promise<SyncDiagnosticsReport> {
  const report = await adapter.generateDiagnosticsReport();
  await adapter.persistDiagnosticsReport(report);
  return report;
}
