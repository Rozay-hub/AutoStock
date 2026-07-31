import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { generateSyncDiagnosticReport, getInventoryDiagnostics, getSyncStatus, repairSync, resolveConflictCase, retryOutboxEvent, setLowBandwidthMode, syncNow, type SyncStatus } from '../lib/sync-engine';
import { query } from '../lib/db';
import { colorTokens, typographyTokens } from '../theme/tokens';

type SyncTab = 'pending' | 'failed' | 'conflicts' | 'activity' | 'inventory';

export function SyncCenterScreen() {
  const [status, setStatus] = useState<SyncStatus>(getSyncStatus());
  const [tab, setTab] = useState<SyncTab>('pending');
  const [syncing, setSyncing] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [pendingRows, setPendingRows] = useState<any[]>([]);
  const [failedRows, setFailedRows] = useState<any[]>([]);
  const [conflictRows, setConflictRows] = useState<any[]>([]);
  const [activityRows, setActivityRows] = useState<any[]>([]);
  const [inventoryDiagnostics, setInventoryDiagnostics] = useState<ReturnType<typeof getInventoryDiagnostics> | null>(null);
  const [domainVersions, setDomainVersions] = useState<Array<{ domain: string; version: string; generated_at: string; checksum: string }>>([]);
  const [diagnosticPreview, setDiagnosticPreview] = useState<string | null>(null);

  const tableExists = useCallback((tableName: string): boolean => {
    try {
      return query<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
        [tableName]
      ).length > 0;
    } catch {
      return false;
    }
  }, []);

  const safeQuery = useCallback(<T = any>(sql: string): T[] => {
    try {
      return query<T>(sql);
    } catch {
      return [];
    }
  }, []);

  const load = useCallback(() => {
    setStatus(getSyncStatus());
    setInventoryDiagnostics(getInventoryDiagnostics());
    const hasOutbox = tableExists('sync_outbox');
    const hasConflicts = tableExists('conflict_cases');
    const hasActivity = tableExists('sync_activity_log');
    setPendingRows(
      hasOutbox
        ? safeQuery<any>(
        `SELECT event_id, event_type, created_at, status
         FROM sync_outbox
         WHERE status IN ('pending', 'sending')
         ORDER BY seq ASC
         LIMIT 200`
        )
        : []
    );
    setFailedRows(
      hasOutbox
        ? safeQuery<any>(
        `SELECT event_id, event_type, created_at,
                COALESCE(last_error_message, last_error, 'Sync failed') AS last_error_message,
                next_retry_at
         FROM sync_outbox
         WHERE status = 'failed'
         ORDER BY datetime(COALESCE(next_retry_at, created_at)) ASC
         LIMIT 200`
        )
        : []
    );
    setConflictRows(
      hasConflicts
        ? safeQuery<any>(
        `SELECT id, event_id, entity_type, entity_id, local_payload_json, server_payload_json, created_at
         FROM conflict_cases
         WHERE resolved_at IS NULL
         ORDER BY datetime(created_at) DESC
         LIMIT 200`
        )
        : []
    );
    setActivityRows(
      hasActivity
        ? safeQuery<any>(
        `SELECT source, event_id, summary_text, created_at
         FROM sync_activity_log
         ORDER BY datetime(created_at) DESC
         LIMIT 200`
        )
        : []
    );
    setDomainVersions(
      safeQuery<{ domain: string; version: string; generated_at: string; checksum: string }>(
        `SELECT domain, version, generated_at, checksum
         FROM domain_versions
         ORDER BY domain ASC`
      )
    );
  }, [safeQuery, tableExists]);

  useEffect(() => {
    load();
    const id = setInterval(load, 2000);
    return () => clearInterval(id);
  }, [load]);

  const handleSyncNow = async () => {
    setSyncing(true);
    const result = await syncNow({ reason: 'manual' }).catch((err: any) => ({ success: false, error: err?.message || 'Sync failed' }));
    setSyncing(false);
    if (!result.success && result.error && result.error !== 'Sync already in progress') {
      Alert.alert('Sync', result.error);
    }
    load();
  };

  const handleRepair = async () => {
    setRepairing(true);
    const result = await repairSync();
    setRepairing(false);
    if (!result.success) {
      Alert.alert('Repair Sync', result.error || 'Repair failed.');
    } else if (result.report) {
      Alert.alert(
        'Repair Report',
        `Retried ${result.report.eventsRetried}, still failing ${result.report.eventsStillFailing}, conflicts ${result.report.conflictsFound}.`
      );
    }
    load();
  };

  const handleRetry = (eventId: string) => {
    retryOutboxEvent(eventId);
    load();
  };

  const handleResolve = async (caseId: string, choice: 'keep_local' | 'keep_server' | 'merge') => {
    const result = resolveConflictCase(caseId, choice);
    if (!result.success) {
      Alert.alert('Conflict', result.error || 'Failed to resolve conflict.');
      return;
    }
    await syncNow({ reason: 'conflict_resolution' }).catch(() => {});
    load();
  };

  const handleRunDiagnostics = async () => {
    try {
      const report = await generateSyncDiagnosticReport();
      const formatted = JSON.stringify(report, null, 2);
      setDiagnosticPreview(formatted);
      Alert.alert('Diagnostics Ready', 'Sync diagnostic report generated and saved locally.');
      load();
    } catch (error: any) {
      Alert.alert('Diagnostics Failed', error?.message || 'Failed to generate sync diagnostics.');
    }
  };

  const handleShareDiagnostics = async () => {
    if (!diagnosticPreview) return;
    try {
      await Share.share({ message: diagnosticPreview });
    } catch {}
  };

  const summary = useMemo(() => ({
    connection: status.isOnline ? 'Online' : 'Offline',
    lastSuccess: status.lastSuccessfulSyncAt ? new Date(status.lastSuccessfulSyncAt).toLocaleString() : 'Never',
    lastAttempt: status.lastAttemptedSyncAt ? new Date(status.lastAttemptedSyncAt).toLocaleString() : 'Never',
  }), [status]);

  const renderConflictSummary = (row: any): string => {
    let localPayload: any = {};
    let serverSnapshot: any = {};
    try { localPayload = JSON.parse(row.local_payload_json || '{}'); } catch {}
    try { serverSnapshot = JSON.parse(row.server_payload_json || '{}'); } catch {}
    const serverPayload = serverSnapshot?.payload || {};
    if (row.entity_type === 'product') return `Price local ${String(localPayload.price ?? '-')} vs server ${String(serverPayload.price ?? '-')}`;
    if (row.entity_type === 'inventory') return `Qty delta local ${String(localPayload.qty_delta ?? '-')} vs server ${String(serverPayload.qty_delta ?? '-')}`;
    if (row.entity_type === 'customer') return `Name local ${String(localPayload.name ?? '-')} vs server ${String(serverPayload.name ?? '-')}`;
    if (row.entity_type === 'variant') return `Variant price local ${String(localPayload.price_override ?? 'base')} vs server ${String(serverPayload.price_override ?? 'base')}`;
    return 'Conflicting fields detected.';
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Sync Center</Text>
      <Text style={styles.subtitle}>Monitor sync health, retry failures, and repair conflicts.</Text>

      <View style={styles.card}>
        <Text style={styles.metaRow}>Connection: {summary.connection}</Text>
        <Text style={styles.metaRow}>Last successful sync: {summary.lastSuccess}</Text>
        <Text style={styles.metaRow}>Last attempted sync: {summary.lastAttempt}</Text>
        <Text style={styles.metaRow}>Pending: {status.pendingCount}</Text>
        <Text style={styles.metaRow}>Failed: {status.failedCount}</Text>
        <Text style={styles.metaRow}>Conflicts: {status.conflictCount}</Text>
        <Text style={styles.metaRow}>Snapshot mode: {status.snapshotMode ? 'Enabled' : 'Disabled'}</Text>
        <Text style={styles.metaRow}>Rollout phase: {status.snapshotRolloutPhase}</Text>
        <Text style={styles.metaRow}>
          Enabled domains: {status.enabledSnapshotDomains.length > 0 ? status.enabledSnapshotDomains.join(', ') : 'none'}
        </Text>
        <Text style={[styles.metaRow, { marginTop: 6, fontWeight: '700' }]}>Snapshot Domains</Text>
        {domainVersions.length > 0 ? (
          domainVersions.map((row) => (
            <Text key={`${row.domain}:${row.version}`} style={styles.metaRow}>
              {row.domain}: {row.version}
              {' | '}
              {status.snapshotIntegrityByDomain?.[row.domain] === 'ok'
                ? 'integrity ok'
                : status.snapshotIntegrityByDomain?.[row.domain] === 'failed'
                  ? 'integrity failed'
                  : 'integrity unknown'}
              {row.generated_at ? ` | ${new Date(row.generated_at).toLocaleString()}` : ''}
            </Text>
          ))
        ) : (
          <Text style={styles.metaRow}>No snapshot versions applied yet.</Text>
        )}
      </View>

      <View style={styles.actionRow}>
        <TouchableOpacity style={styles.primaryBtn} onPress={handleSyncNow} disabled={syncing || status.isSyncing}>
          <Text style={styles.primaryBtnText}>{syncing || status.isSyncing ? 'Syncing...' : 'Sync now'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.secondaryBtn} onPress={handleRepair} disabled={repairing}>
          <Text style={styles.secondaryBtnText}>{repairing ? 'Repairing...' : 'Repair Sync'}</Text>
        </TouchableOpacity>
      </View>
      <View style={styles.actionRow}>
        <TouchableOpacity style={styles.secondaryBtn} onPress={handleRunDiagnostics}>
          <Text style={styles.secondaryBtnText}>Run Diagnostics</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.secondaryBtn, !diagnosticPreview && { opacity: 0.5 }]}
          onPress={handleShareDiagnostics}
          disabled={!diagnosticPreview}
        >
          <Text style={styles.secondaryBtnText}>Share Report</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={[styles.toggleBtn, status.lowBandwidthMode && styles.toggleBtnActive]}
        onPress={() => {
          setLowBandwidthMode(!status.lowBandwidthMode);
          load();
        }}
      >
        <Text style={[styles.toggleText, status.lowBandwidthMode && styles.toggleTextActive]}>
          Low bandwidth mode: {status.lowBandwidthMode ? 'On' : 'Off'}
        </Text>
      </TouchableOpacity>

      <View style={styles.tabs}>
        {(['pending', 'failed', 'conflicts', 'activity', 'inventory'] as SyncTab[]).map((key) => (
          <TouchableOpacity key={key} style={[styles.tab, tab === key && styles.tabActive]} onPress={() => setTab(key)}>
            <Text style={[styles.tabText, tab === key && styles.tabTextActive]}>
              {key === 'pending' ? `Pending (${pendingRows.length})` :
                key === 'failed' ? `Failed (${failedRows.length})` :
                  key === 'conflicts' ? `Conflicts (${conflictRows.length})` :
                    key === 'activity' ? `Activity (${activityRows.length})` :
                      `Inventory (${inventoryDiagnostics?.perSku?.length || 0})`}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {tab === 'pending' && pendingRows.map((row) => (
        <View key={row.event_id} style={styles.rowCard}>
          <Text style={styles.rowTitle}>{row.event_type}</Text>
          <Text style={styles.rowMeta}>{new Date(row.created_at).toLocaleString()}</Text>
          <Text style={styles.rowMeta}>Status: {row.status}</Text>
        </View>
      ))}

      {tab === 'failed' && failedRows.map((row) => (
        <View key={row.event_id} style={[styles.rowCard, styles.rowDanger]}>
          <Text style={styles.rowTitle}>{row.event_type}</Text>
          <Text style={styles.rowMeta}>{new Date(row.created_at).toLocaleString()}</Text>
          <Text style={styles.rowError}>{row.last_error_message || "Some changes couldn't sync. Tap to review."}</Text>
          <Text style={styles.rowMeta}>
            Retry at: {row.next_retry_at ? new Date(row.next_retry_at).toLocaleString() : 'Manual retry required'}
          </Text>
          <TouchableOpacity style={styles.retryBtn} onPress={() => handleRetry(row.event_id)}>
            <Text style={styles.retryBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ))}

      {tab === 'conflicts' && conflictRows.map((row) => (
        <View key={row.id} style={[styles.rowCard, styles.rowWarn]}>
          <Text style={styles.rowTitle}>{row.entity_type}:{row.entity_id}</Text>
          <Text style={styles.rowMeta}>{renderConflictSummary(row)}</Text>
          <Text style={styles.rowWarnText}>Conflicting edits found. Choose which version to keep.</Text>
          <View style={styles.resolveRow}>
            <TouchableOpacity style={styles.primarySmallBtn} onPress={() => handleResolve(row.id, 'keep_local')}>
              <Text style={styles.primarySmallText}>Keep Local</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondarySmallBtn} onPress={() => handleResolve(row.id, 'keep_server')}>
              <Text style={styles.secondarySmallText}>Keep Server</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondarySmallBtn} onPress={() => handleResolve(row.id, 'merge')}>
              <Text style={styles.secondarySmallText}>Merge</Text>
            </TouchableOpacity>
          </View>
        </View>
      ))}

      {tab === 'activity' && activityRows.map((row, idx) => (
        <View key={`${row.event_id || 'activity'}-${idx}`} style={styles.rowCard}>
          <Text style={styles.rowTitle}>{row.summary_text}</Text>
          <Text style={styles.rowMeta}>{row.source} | {new Date(row.created_at).toLocaleString()}</Text>
        </View>
      ))}

      {tab === 'inventory' && inventoryDiagnostics && (
        <>
          <View style={styles.rowCard}>
            <Text style={styles.rowTitle}>Inventory Diagnostics</Text>
            <Text style={styles.rowMeta}>
              Last sync: {inventoryDiagnostics.lastSyncAt ? new Date(inventoryDiagnostics.lastSyncAt).toLocaleString() : 'Never'}
            </Text>
            <Text style={styles.rowMeta}>
              Applied events: {inventoryDiagnostics.appliedEventsCount} | Ledger rows: {inventoryDiagnostics.ledgerRowsCount}
            </Text>
            <Text style={styles.rowMeta}>
              Pending outbox: {inventoryDiagnostics.outboxPendingCount} | Drift products: {inventoryDiagnostics.driftProducts.length}
            </Text>
            <Text style={styles.rowMeta}>
              Duplicate product groups: {inventoryDiagnostics.duplicateProducts.length}
            </Text>
          </View>
          {inventoryDiagnostics.perSku.slice(0, 60).map((row) => (
            <View key={row.skuKey} style={styles.rowCard}>
              <Text style={styles.rowTitle}>{row.productName} {row.variantLabel ? `(${row.variantLabel})` : '(STD)'}</Text>
              <Text style={styles.rowMeta}>Qty on hand: {row.qtyOnHand}</Text>
              <Text style={styles.rowMeta}>Last deltas: {row.lastDeltas.length > 0 ? row.lastDeltas.join(', ') : 'none'}</Text>
              <Text style={styles.rowMeta}>
                Last movement: {row.lastMovementAt ? new Date(row.lastMovementAt).toLocaleString() : 'none'}
              </Text>
            </View>
          ))}
        </>
      )}

      {tab === 'pending' && pendingRows.length === 0 && <Text style={styles.empty}>No pending items.</Text>}
      {tab === 'failed' && failedRows.length === 0 && <Text style={styles.empty}>No failed items.</Text>}
      {tab === 'conflicts' && conflictRows.length === 0 && <Text style={styles.empty}>No conflicts.</Text>}
      {tab === 'activity' && activityRows.length === 0 && <Text style={styles.empty}>No recent activity.</Text>}
      {tab === 'inventory' && (!inventoryDiagnostics || inventoryDiagnostics.perSku.length === 0) && <Text style={styles.empty}>No inventory diagnostics available.</Text>}
      {diagnosticPreview && (
        <View style={styles.rowCard}>
          <Text style={styles.rowTitle}>Latest Diagnostic Report</Text>
          <Text style={styles.diagnosticPreview}>{diagnosticPreview}</Text>
        </View>
      )}
      <View style={{ height: 20 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colorTokens.surfaceBase },
  content: { padding: 16, gap: 10, maxWidth: 800, alignSelf: 'center', width: '100%' },
  title: { fontSize: typographyTokens.sectionHeading, fontWeight: '700', color: colorTokens.textPrimary },
  subtitle: { fontSize: typographyTokens.body, color: colorTokens.textMuted, marginTop: 2, marginBottom: 2 },
  card: {
    backgroundColor: colorTokens.panelSurface,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 12,
    padding: 12,
  },
  metaRow: { fontSize: typographyTokens.meta, color: colorTokens.textPrimary, marginBottom: 4 },
  actionRow: { flexDirection: 'row', gap: 8 },
  primaryBtn: { flex: 1, borderRadius: 10, backgroundColor: colorTokens.brandPrimary, paddingVertical: 10, alignItems: 'center' },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: typographyTokens.body },
  secondaryBtn: { flex: 1, borderRadius: 10, borderWidth: 1, borderColor: colorTokens.borderDefault, backgroundColor: '#fff', paddingVertical: 10, alignItems: 'center' },
  secondaryBtnText: { color: colorTokens.textPrimary, fontWeight: '700', fontSize: typographyTokens.body },
  toggleBtn: { borderWidth: 1, borderColor: colorTokens.borderDefault, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: '#fff' },
  toggleBtnActive: { borderColor: colorTokens.brandPrimary, backgroundColor: '#eaf2ff' },
  toggleText: { color: colorTokens.textPrimary, fontWeight: '700', fontSize: typographyTokens.meta },
  toggleTextActive: { color: colorTokens.brandPrimary },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tab: { borderWidth: 1, borderColor: colorTokens.borderDefault, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#fff' },
  tabActive: { backgroundColor: colorTokens.brandPrimary, borderColor: colorTokens.brandPrimary },
  tabText: { fontSize: typographyTokens.meta, color: colorTokens.textPrimary, fontWeight: '700' },
  tabTextActive: { color: '#fff' },
  rowCard: {
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 10,
    padding: 10,
    backgroundColor: '#fff',
  },
  rowDanger: { borderColor: '#fecaca', backgroundColor: '#fff7f7' },
  rowWarn: { borderColor: '#fcd34d', backgroundColor: '#fffbeb' },
  rowTitle: { fontSize: typographyTokens.body, fontWeight: '700', color: colorTokens.textPrimary },
  rowMeta: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, marginTop: 4 },
  rowError: { fontSize: typographyTokens.meta, color: colorTokens.danger, marginTop: 4 },
  rowWarnText: { fontSize: typographyTokens.meta, color: '#92400e', marginTop: 4 },
  retryBtn: { marginTop: 8, alignSelf: 'flex-start', borderRadius: 8, backgroundColor: '#111827', paddingHorizontal: 10, paddingVertical: 6 },
  retryBtnText: { color: '#fff', fontSize: typographyTokens.meta, fontWeight: '700' },
  resolveRow: { marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  primarySmallBtn: { borderRadius: 8, backgroundColor: colorTokens.brandPrimary, paddingHorizontal: 10, paddingVertical: 6 },
  primarySmallText: { color: '#fff', fontSize: typographyTokens.meta, fontWeight: '700' },
  secondarySmallBtn: { borderRadius: 8, borderWidth: 1, borderColor: colorTokens.borderDefault, backgroundColor: '#fff', paddingHorizontal: 10, paddingVertical: 6 },
  secondarySmallText: { color: colorTokens.textPrimary, fontSize: typographyTokens.meta, fontWeight: '700' },
  empty: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, marginTop: 4 },
  diagnosticPreview: { marginTop: 6, fontSize: 11, color: colorTokens.textMuted, fontFamily: 'monospace' },
});
