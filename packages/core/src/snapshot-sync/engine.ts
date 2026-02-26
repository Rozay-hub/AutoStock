import type { SnapshotDomainName } from '@autostock/schema';
import type {
  SnapshotSyncRunOptions,
  SnapshotSyncRunResult,
} from './types';

export type SnapshotRolloutPhase = 1 | 2 | 3 | 4;

const PHASE_DOMAIN_MATRIX: Record<SnapshotRolloutPhase, SnapshotDomainName[]> = {
  1: ['inventory', 'settings'],
  2: ['inventory', 'settings', 'sales', 'payments'],
  3: ['inventory', 'settings', 'sales', 'payments', 'customers'],
  4: ['inventory', 'settings', 'sales', 'payments', 'customers', 'catalog'],
};

const DEFAULT_DOMAINS: SnapshotDomainName[] = PHASE_DOMAIN_MATRIX[1];

export async function runSnapshotConvergentSync(
  options: SnapshotSyncRunOptions,
): Promise<SnapshotSyncRunResult> {
  const attemptedAt = new Date().toISOString();
  const cursorBefore = await options.adapter.getLastCursor();

  if (!options.enabled) {
    return {
      success: true,
      skipped: true,
      pushed: 0,
      domainsApplied: [],
      cursorBefore,
      cursorAfter: cursorBefore,
    };
  }

  const enabledDomains =
    options.enabledDomains.length > 0 ? options.enabledDomains : DEFAULT_DOMAINS;

  try {
    const push = await options.adapter.pushOutbox();
    const pushed = push.results.length;
    const hasUnresolvedWrites = push.results.some(
      (row) => row.status === 'conflict' || row.status === 'rejected',
    );
    const canPullSnapshots = push.canPullSnapshots && !hasUnresolvedWrites;

    if (!canPullSnapshots) {
      await options.adapter.updateSyncState({
        lastCursor: cursorBefore,
        lastSnapshotManifestJson: '',
        lastAttemptedSyncAt: attemptedAt,
        lastSuccessfulSyncAt: '',
        lastError: 'Push has unresolved write conflicts/rejections. Snapshot pull skipped.',
      });
      return {
        success: false,
        skipped: false,
        pushed,
        domainsApplied: [],
        cursorBefore,
        cursorAfter: cursorBefore,
        error: 'UNRESOLVED_WRITES',
      };
    }

    const manifest = await options.adapter.fetchSnapshotManifest(cursorBefore);
    const changed = new Set(
      (manifest.domains || []).map((domain) => domain.name),
    );
    const domainsToApply = enabledDomains.filter((domain) => changed.has(domain));

    const applied: SnapshotDomainName[] = [];
    for (const domain of domainsToApply) {
      const snapshot = await options.adapter.fetchDomainSnapshot(domain, cursorBefore);
      await options.adapter.applyDomainSnapshot(domain, snapshot);
      applied.push(domain);
    }

    await options.adapter.postApplyRebuild();

    const successfulAt = new Date().toISOString();
    await options.adapter.updateSyncState({
      lastCursor: manifest.currentCursor || cursorBefore,
      lastSnapshotManifestJson: JSON.stringify(manifest),
      lastAttemptedSyncAt: attemptedAt,
      lastSuccessfulSyncAt: successfulAt,
      lastError: null,
    });

    return {
      success: true,
      skipped: false,
      pushed,
      domainsApplied: applied,
      cursorBefore,
      cursorAfter: manifest.currentCursor || cursorBefore,
    };
  } catch (error: any) {
    const message = String(error?.message || error || 'SNAPSHOT_SYNC_FAILED');
    await options.adapter.updateSyncState({
      lastCursor: cursorBefore,
      lastSnapshotManifestJson: '',
      lastAttemptedSyncAt: attemptedAt,
      lastSuccessfulSyncAt: '',
      lastError: message,
    });
    return {
      success: false,
      skipped: false,
      pushed: 0,
      domainsApplied: [],
      cursorBefore,
      cursorAfter: cursorBefore,
      error: message,
    };
  }
}

export function parseSnapshotDomains(raw: string | null | undefined): SnapshotDomainName[] {
  if (!raw || !raw.trim()) return [];
  const normalized = raw.trim();
  if (normalized.startsWith('[')) {
    try {
      const parsed = JSON.parse(normalized);
      if (Array.isArray(parsed)) {
        return parsed
          .map((entry) => String(entry || '').trim() as SnapshotDomainName)
          .filter(Boolean);
      }
    } catch {
      return [];
    }
  }
  return normalized
    .split(',')
    .map((entry) => entry.trim() as SnapshotDomainName)
    .filter(Boolean);
}

export function parseSnapshotRolloutPhase(raw: string | null | undefined): SnapshotRolloutPhase {
  if (!raw || !raw.trim()) return 1;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 1) return 1;
  if (parsed >= 4) return 4;
  return parsed as SnapshotRolloutPhase;
}

export function resolveSnapshotDomains(params: {
  rawDomains?: string | null | undefined;
  rawPhase?: string | null | undefined;
}): SnapshotDomainName[] {
  const parsedDomains = parseSnapshotDomains(params.rawDomains);
  if (parsedDomains.length > 0) return parsedDomains;
  const phase = parseSnapshotRolloutPhase(params.rawPhase);
  return [...PHASE_DOMAIN_MATRIX[phase]];
}

export function parseSnapshotMode(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on';
}
