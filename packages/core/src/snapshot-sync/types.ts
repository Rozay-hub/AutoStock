import type {
  DomainSnapshotResponse,
  SnapshotDomainName,
  SnapshotManifestResponse,
  SyncDiagnosticsReport,
  SyncEventResult,
} from '@autostock/schema';

export interface PushOutboxResult {
  results: SyncEventResult[];
  serverTime: string;
  serverCursorAfterApply?: string;
  canPullSnapshots: boolean;
}

export interface SnapshotSyncStateUpdate {
  lastCursor: string;
  lastSnapshotManifestJson: string;
  lastSuccessfulSyncAt: string;
  lastAttemptedSyncAt: string;
  lastError?: string | null;
}

export interface SnapshotSyncAdapter {
  getLastCursor(): Promise<string>;
  pushOutbox(): Promise<PushOutboxResult>;
  fetchSnapshotManifest(sinceCursor: string): Promise<SnapshotManifestResponse>;
  fetchDomainSnapshot(
    domain: SnapshotDomainName,
    sinceCursor: string,
  ): Promise<DomainSnapshotResponse>;
  applyDomainSnapshot(
    domain: SnapshotDomainName,
    snapshot: DomainSnapshotResponse,
  ): Promise<void>;
  postApplyRebuild(): Promise<void>;
  updateSyncState(next: SnapshotSyncStateUpdate): Promise<void>;
}

export interface SnapshotSyncRunOptions {
  enabled: boolean;
  enabledDomains: SnapshotDomainName[];
  adapter: SnapshotSyncAdapter;
}

export interface SnapshotSyncRunResult {
  success: boolean;
  skipped: boolean;
  pushed: number;
  domainsApplied: SnapshotDomainName[];
  cursorBefore: string;
  cursorAfter: string;
  error?: string;
}

export interface ClientDiagnosticsAdapter {
  generateDiagnosticsReport(): Promise<SyncDiagnosticsReport>;
  persistDiagnosticsReport(report: SyncDiagnosticsReport): Promise<void>;
}
