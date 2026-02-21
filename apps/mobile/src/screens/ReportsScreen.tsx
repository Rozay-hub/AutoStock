import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { query } from '../lib/db';
import { formatNaira } from '../lib/currency';
import { colorTokens, typographyTokens } from '../theme/tokens';

type GroupMode = 'engine' | 'category';

interface VariantSnapshotRow {
  variant_id: string;
  product_id: string;
  engine_group: string;
  category_group: string;
  current_qty: number;
  avg_cost: number;
}

interface LogDeltaRow {
  variant_id: string;
  product_id: string;
  created_at: string;
  qty_delta: number;
}

interface GroupSummary {
  key: string;
  assetValue: number;
  negativeImpact: number;
  netAssetValue: number;
}

const PERIODS = [
  { key: '7d', label: '7 days', days: 7 },
  { key: '30d', label: '30 days', days: 30 },
  { key: '90d', label: '90 days', days: 90 },
] as const;

function roundCurrency(value: number): number {
  return Number((Number.isFinite(value) ? value : 0).toFixed(2));
}

export function ReportsScreen() {
  const { businessId } = useAuth();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const pagerRef = useRef<ScrollView | null>(null);

  const [periodIndex, setPeriodIndex] = useState(1);
  const [groupMode, setGroupMode] = useState<GroupMode>('engine');
  const [includeNegative, setIncludeNegative] = useState(true);
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<VariantSnapshotRow[]>([]);
  const [logRows, setLogRows] = useState<LogDeltaRow[]>([]);

  const selectedPeriod = PERIODS[periodIndex];
  const cardWidth = Math.max(260, width - 48);

  const bounds = useMemo(() => {
    const now = new Date();
    const rangeEnd = new Date(now);
    rangeEnd.setHours(23, 59, 59, 999);

    const rangeStart = new Date(rangeEnd);
    rangeStart.setDate(rangeStart.getDate() - selectedPeriod.days + 1);
    rangeStart.setHours(0, 0, 0, 0);

    const previousEnd = new Date(rangeStart.getTime() - 1);
    const previousStart = new Date(previousEnd);
    previousStart.setDate(previousStart.getDate() - selectedPeriod.days + 1);
    previousStart.setHours(0, 0, 0, 0);

    return {
      rangeStartIso: rangeStart.toISOString(),
      rangeEndIso: rangeEnd.toISOString(),
      previousStartIso: previousStart.toISOString(),
      previousEndIso: previousEnd.toISOString(),
    };
  }, [selectedPeriod.days]);

  const loadValuation = useCallback(() => {
    if (!businessId) return;
    setLoading(true);

    const variantRows = query<VariantSnapshotRow>(
      `SELECT
         pv.variant_id,
         pv.product_id,
         COALESCE(e.name, 'General') AS engine_group,
         CASE
           WHEN p.type = 'main' THEN 'Main Bearing'
           WHEN p.type = 'conrod' THEN 'Conrod Bearing'
           ELSE 'Other'
         END AS category_group,
         COALESCE(pv.quantity, 0) AS current_qty,
         COALESCE(NULLIF(p.cost_price, 0), 0) AS avg_cost
       FROM product_variants pv
       JOIN products p ON p.id = pv.product_id
       LEFT JOIN engine_types e ON e.id = p.engine_type_id
       WHERE pv.business_id = ?
         AND p.is_active = 1
         AND pv.is_active = 1`,
      [businessId]
    );

    const movementRows = query<LogDeltaRow>(
      `SELECT
         COALESCE(il.variant_id, '') AS variant_id,
         il.product_id,
         il.created_at,
         COALESCE(il.new_quantity, 0) - COALESCE(il.previous_quantity, 0) AS qty_delta
       FROM inventory_logs il
       JOIN products p ON p.id = il.product_id
       WHERE p.business_id = ?
         AND datetime(il.created_at) > datetime(?)`,
      [businessId, bounds.previousEndIso]
    );

    setRows(variantRows);
    setLogRows(movementRows);
    setLoading(false);
  }, [businessId, bounds.previousEndIso]);

  useEffect(() => {
    loadValuation();
  }, [loadValuation]);

  const deltaMaps = useMemo(() => {
    const sinceRangeEnd = new Map<string, number>();
    const sincePreviousEnd = new Map<string, number>();
    const rangeEnd = new Date(bounds.rangeEndIso).getTime();
    const previousEnd = new Date(bounds.previousEndIso).getTime();

    for (const row of logRows) {
      const key = row.variant_id || `product:${row.product_id}`;
      const createdAt = new Date(row.created_at).getTime();
      const delta = Number(row.qty_delta || 0);

      if (createdAt > rangeEnd) {
        sinceRangeEnd.set(key, (sinceRangeEnd.get(key) || 0) + delta);
      }
      if (createdAt > previousEnd) {
        sincePreviousEnd.set(key, (sincePreviousEnd.get(key) || 0) + delta);
      }
    }

    return { sinceRangeEnd, sincePreviousEnd };
  }, [logRows, bounds.rangeEndIso, bounds.previousEndIso]);

  const aggregate = useCallback((which: 'current' | 'previous') => {
    const map = new Map<string, GroupSummary>();
    const deltaMap = which === 'current' ? deltaMaps.sinceRangeEnd : deltaMaps.sincePreviousEnd;

    for (const row of rows) {
      const key = row.variant_id || `product:${row.product_id}`;
      const qty = Number(row.current_qty || 0) - (deltaMap.get(key) || 0);
      const cost = Number(row.avg_cost || 0);
      const groupKey = (groupMode === 'engine' ? row.engine_group : row.category_group) || 'Uncategorized';

      const current = map.get(groupKey) || {
        key: groupKey,
        assetValue: 0,
        negativeImpact: 0,
        netAssetValue: 0,
      };

      current.assetValue += Math.max(qty, 0) * cost;
      current.negativeImpact += Math.abs(Math.min(qty, 0)) * cost;
      map.set(groupKey, current);
    }

    return [...map.values()].map((row) => {
      const negativeImpact = includeNegative ? row.negativeImpact : 0;
      return {
        ...row,
        assetValue: roundCurrency(row.assetValue),
        negativeImpact: roundCurrency(negativeImpact),
        netAssetValue: roundCurrency(row.assetValue - negativeImpact),
      };
    }).sort((a, b) => b.assetValue - a.assetValue || a.key.localeCompare(b.key));
  }, [rows, groupMode, includeNegative, deltaMaps]);

  const currentRows = useMemo(() => aggregate('current'), [aggregate]);
  const previousRows = useMemo(() => aggregate('previous'), [aggregate]);

  const currentTotals = useMemo(() => {
    const assetValue = currentRows.reduce((sum, row) => sum + row.assetValue, 0);
    const negativeImpact = currentRows.reduce((sum, row) => sum + row.negativeImpact, 0);
    return {
      assetValue: roundCurrency(assetValue),
      negativeImpact: roundCurrency(negativeImpact),
      netAssetValue: roundCurrency(assetValue - negativeImpact),
      oversoldGroups: currentRows.filter((row) => row.negativeImpact > 0).length,
    };
  }, [currentRows]);

  const previousNet = useMemo(() => {
    const assetValue = previousRows.reduce((sum, row) => sum + row.assetValue, 0);
    const negativeImpact = previousRows.reduce((sum, row) => sum + row.negativeImpact, 0);
    return roundCurrency(assetValue - negativeImpact);
  }, [previousRows]);

  const navChange = useMemo(() => {
    if (previousNet === 0) return 0;
    return roundCurrency(((currentTotals.netAssetValue - previousNet) / Math.abs(previousNet)) * 100);
  }, [currentTotals.netAssetValue, previousNet]);

  const maxStackValue = useMemo(() => {
    return Math.max(
      1,
      ...currentRows.map((row) => Math.abs(row.assetValue) + Math.abs(row.negativeImpact))
    );
  }, [currentRows]);

  const handleSwipeEnd = (offsetX: number) => {
    const nextIndex = Math.max(0, Math.min(PERIODS.length - 1, Math.round(offsetX / cardWidth)));
    setPeriodIndex(nextIndex);
  };

  const jumpToPeriod = (index: number) => {
    setPeriodIndex(index);
    pagerRef.current?.scrollTo({ x: index * cardWidth, animated: true });
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.container, { paddingTop: 16, paddingBottom: insets.bottom + 20 }]}
      showsVerticalScrollIndicator={false}
    >
      <Text style={styles.title}>Inventory Valuation</Text>
      <Text style={styles.subtitle}>Mobile analytics snapshot for warehouse operations</Text>

      <View style={styles.tabRow}>
        {PERIODS.map((period, index) => (
          <TouchableOpacity
            key={period.key}
            style={[styles.tab, periodIndex === index && styles.tabActive]}
            onPress={() => jumpToPeriod(index)}
          >
            <Text style={[styles.tabText, periodIndex === index && styles.tabTextActive]}>{period.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <ScrollView
        ref={pagerRef}
        horizontal
        pagingEnabled
        snapToInterval={cardWidth}
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(event) => handleSwipeEnd(event.nativeEvent.contentOffset.x)}
      >
        {PERIODS.map((period) => (
          <View key={period.key} style={[styles.rangeCard, { width: cardWidth }]}>
            <Text style={styles.rangeTitle}>{period.label} window</Text>
            <Text style={styles.rangeMeta}>From {bounds.rangeStartIso.slice(0, 10)} to {bounds.rangeEndIso.slice(0, 10)}</Text>
            <Text style={styles.rangeMeta}>Swipe left or right to change date range</Text>
          </View>
        ))}
      </ScrollView>

      <View style={styles.switchRow}>
        <View style={styles.modeSwitch}>
          <TouchableOpacity style={[styles.modeBtn, groupMode === 'engine' && styles.modeBtnActive]} onPress={() => setGroupMode('engine')}>
            <Text style={[styles.modeBtnText, groupMode === 'engine' && styles.modeBtnTextActive]}>Engine</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.modeBtn, groupMode === 'category' && styles.modeBtnActive]} onPress={() => setGroupMode('category')}>
            <Text style={[styles.modeBtnText, groupMode === 'category' && styles.modeBtnTextActive]}>Category</Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity style={[styles.negToggle, includeNegative && styles.negToggleActive]} onPress={() => setIncludeNegative((value) => !value)}>
          <Text style={[styles.negToggleText, includeNegative && styles.negToggleTextActive]}>
            {includeNegative ? 'Negatives On' : 'Negatives Off'}
          </Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.skeletonWrap}>
          <View style={styles.skeletonCard} />
          <View style={styles.skeletonCard} />
          <View style={styles.skeletonChart} />
        </View>
      ) : (
        <>
          <View style={styles.kpiGrid}>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>Net Asset Value</Text>
              <Text style={styles.kpiValue}>{formatNaira(currentTotals.netAssetValue)}</Text>
              <Text style={[styles.kpiDelta, navChange >= 0 ? styles.kpiDeltaUp : styles.kpiDeltaDown]}>
                {navChange >= 0 ? '+' : ''}{navChange.toFixed(2)}% vs previous
              </Text>
            </View>
            <View style={[styles.kpiCard, styles.kpiCardDanger]}>
              <Text style={styles.kpiLabel}>Negative Impact</Text>
              <Text style={[styles.kpiValue, styles.kpiValueDanger]}>{formatNaira(currentTotals.negativeImpact)}</Text>
              <Text style={styles.kpiMeta}>{currentTotals.oversoldGroups} oversold group(s)</Text>
            </View>
          </View>

          <View style={styles.chartCard}>
            <Text style={styles.chartTitle}>Stacked valuation bars</Text>
            {currentRows.map((row) => {
              const widthPercent = Math.max(6, Math.round(((Math.abs(row.assetValue) + Math.abs(row.negativeImpact)) / maxStackValue) * 100));
              const total = row.assetValue + row.negativeImpact;
              const assetFlex = Math.max(1, Math.round((Math.abs(row.assetValue) / Math.max(total, 1)) * 100));
              const negativeFlex = Math.max(1, Math.round((Math.abs(row.negativeImpact) / Math.max(total, 1)) * 100));
              return (
                <View key={row.key} style={styles.chartRow}>
                  <View style={styles.chartHeader}>
                    <Text style={styles.chartLabel}>{row.key}</Text>
                    <Text style={styles.chartValue}>{formatNaira(row.netAssetValue)}</Text>
                  </View>
                  <View style={styles.stackTrack}>
                    <View style={[styles.stackBar, { width: `${widthPercent}%` }]}>
                      <View style={[styles.stackAsset, { flex: assetFlex }]} />
                      <View style={[styles.stackNegative, { flex: negativeFlex }]} />
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: colorTokens.surfaceBase },
  container: { paddingHorizontal: 24, gap: 12 },
  title: { fontSize: typographyTokens.heading, fontWeight: '700', color: colorTokens.textPrimary },
  subtitle: { fontSize: typographyTokens.meta, color: colorTokens.textMuted },
  tabRow: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: colorTokens.panelSurface,
  },
  tab: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  tabActive: { backgroundColor: colorTokens.brandPrimary },
  tabText: { fontSize: typographyTokens.meta, fontWeight: '600', color: colorTokens.textMuted },
  tabTextActive: { color: '#ffffff' },
  rangeCard: {
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 12,
    padding: 14,
    marginRight: 8,
    backgroundColor: colorTokens.panelSurface,
  },
  rangeTitle: { fontSize: typographyTokens.body, fontWeight: '700', color: colorTokens.textPrimary },
  rangeMeta: { marginTop: 4, fontSize: typographyTokens.meta, color: colorTokens.textMuted },
  switchRow: { marginTop: 4, flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  modeSwitch: {
    flex: 1,
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: colorTokens.panelSurface,
  },
  modeBtn: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  modeBtnActive: { backgroundColor: colorTokens.brandPrimary },
  modeBtnText: { color: colorTokens.textMuted, fontWeight: '600', fontSize: typographyTokens.meta },
  modeBtnTextActive: { color: '#ffffff' },
  negToggle: {
    minWidth: 120,
    minHeight: 44,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colorTokens.panelSurface,
    paddingHorizontal: 12,
  },
  negToggleActive: { borderColor: colorTokens.brandPrimary, backgroundColor: '#eaf2ff' },
  negToggleText: { color: colorTokens.textMuted, fontWeight: '600', fontSize: typographyTokens.meta },
  negToggleTextActive: { color: colorTokens.brandPrimary },
  kpiGrid: { flexDirection: 'row', gap: 10 },
  kpiCard: {
    flex: 1,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 12,
    padding: 12,
    backgroundColor: colorTokens.panelSurface,
  },
  kpiCardDanger: { borderColor: '#fecaca', backgroundColor: '#fff1f2' },
  kpiLabel: { fontSize: typographyTokens.meta, color: colorTokens.textMuted },
  kpiValue: { marginTop: 4, fontSize: typographyTokens.heading, fontWeight: '700', color: colorTokens.textPrimary },
  kpiValueDanger: { color: colorTokens.danger },
  kpiMeta: { marginTop: 4, fontSize: typographyTokens.meta, color: colorTokens.textMuted },
  kpiDelta: { marginTop: 4, fontSize: typographyTokens.meta, fontWeight: '700' },
  kpiDeltaUp: { color: colorTokens.success },
  kpiDeltaDown: { color: colorTokens.danger },
  chartCard: {
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 12,
    padding: 12,
    backgroundColor: colorTokens.panelSurface,
    gap: 10,
  },
  chartTitle: { fontSize: typographyTokens.body, fontWeight: '700', color: colorTokens.textPrimary },
  chartRow: { gap: 4 },
  chartHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chartLabel: { fontSize: typographyTokens.meta, color: colorTokens.textPrimary, fontWeight: '600' },
  chartValue: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, fontWeight: '600' },
  stackTrack: {
    width: '100%',
    height: 14,
    borderRadius: 999,
    backgroundColor: '#f1f5f9',
    overflow: 'hidden',
  },
  stackBar: { height: 14, borderRadius: 999, overflow: 'hidden', flexDirection: 'row' },
  stackAsset: { backgroundColor: colorTokens.brandPrimary },
  stackNegative: { backgroundColor: colorTokens.danger },
  skeletonWrap: { gap: 10 },
  skeletonCard: { height: 92, borderRadius: 12, backgroundColor: '#e2e8f0' },
  skeletonChart: { height: 220, borderRadius: 12, backgroundColor: '#e2e8f0' },
});
