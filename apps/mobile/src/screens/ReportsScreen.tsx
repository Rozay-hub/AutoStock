import React, { useEffect, useMemo, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  TextInput,
  useWindowDimensions,
} from 'react-native';
import { useAuth } from '../context/AuthContext';
import { query } from '../lib/db';
import { colorTokens, typographyTokens } from '../theme/tokens';
import { ReportCharts } from '../components/ReportCharts';
import { formatNaira } from '../lib/currency';
import {
  fetchReportOnline,
  REPORT_CARDS,
  REPORT_CARD_MAP,
  type DatePreset,
  type ReportFilters,
  type ReportType,
} from '../lib/reports';
import {
  getFilterHash,
  getFilterState,
  getLatestSnapshot,
  getLatestSnapshotsByType,
  saveFilterState,
  saveSnapshot,
  type ReportPayload,
} from '../lib/report-cache';

type ScreenMode = 'center' | 'detail';

interface OptionRow {
  id: string;
  name: string;
}

const PRESETS: Array<{ value: DatePreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last7', label: 'Last 7' },
  { value: 'last30', label: 'Last 30' },
  { value: 'thisMonth', label: 'This month' },
  { value: 'lastMonth', label: 'Last month' },
  { value: 'custom', label: 'Custom' },
];

const CATEGORY_FILTERS = ['', 'main', 'conrod', 'thrust_washer', 'piston_ring', 'cylinder_liner', 'other', 'set'];
const DEFAULT_TABLE_ROWS = 10;
const TABLE_ROWS_STEP = 10;

export function ReportsScreen() {
  const { businessId } = useAuth();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;
  const [mode, setMode] = useState<ScreenMode>('center');
  const [selectedType, setSelectedType] = useState<ReportType | null>(null);
  const [filters, setFilters] = useState<ReportFilters>(defaultFilters());
  const [loading, setLoading] = useState(false);
  const [payload, setPayload] = useState<ReportPayload | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [products, setProducts] = useState<OptionRow[]>([]);
  const [customers, setCustomers] = useState<OptionRow[]>([]);
  const [centerSnapshots, setCenterSnapshots] = useState<Record<string, any>>({});
  const [tableRowLimits, setTableRowLimits] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!businessId) return;
    loadCenterCards();
    loadFilterOptions();
  }, [businessId]);

  const tableEntries = useMemo(() => Object.entries(payload?.tables || {}), [payload]);
  const currency = payload?.meta?.currency || 'NGN';

  useEffect(() => {
    setTableRowLimits({});
  }, [selectedType, payload?.meta?.generatedAt]);

  const loadCenterCards = () => {
    setCenterSnapshots(getLatestSnapshotsByType());
  };

  const loadFilterOptions = () => {
    if (!businessId) return;
    const productRows = query<OptionRow>(
      `SELECT id, name
       FROM products
       WHERE business_id = ? AND is_active = 1
       ORDER BY name
       LIMIT 50`,
      [businessId]
    );
    const customerRows = query<OptionRow>(
      `SELECT id, name
       FROM customers
       WHERE business_id = ? AND is_active = 1
       ORDER BY name
       LIMIT 50`,
      [businessId]
    );
    setProducts(productRows);
    setCustomers(customerRows);
  };

  const openReport = async (reportType: ReportType) => {
    const saved = getFilterState<ReportFilters>(reportType);
    // A saved preset like "Last 30" is re-worked from today, so yesterday's dates don't stick.
    const nextFilters = saved
      ? saved.preset === 'custom'
        ? saved
        : { ...saved, ...presetToRange(saved.preset) }
      : defaultFilters();
    setSelectedType(reportType);
    setFilters(nextFilters);
    setMode('detail');
    await loadReport(reportType, nextFilters);
  };

  const applyPreset = (preset: DatePreset) => {
    const range = presetToRange(preset);
    setFilters((current) => ({
      ...current,
      preset,
      start: range.start,
      end: range.end,
    }));
  };

  const resetFilters = async () => {
    if (!selectedType) return;
    const next = defaultFilters();
    setFilters(next);
    await loadReport(selectedType, next);
  };

  const applyFilters = async () => {
    if (!selectedType) return;
    await loadReport(selectedType, filters);
  };

  const loadReport = async (reportType: ReportType, nextFilters: ReportFilters) => {
    setLoading(true);
    setBanner(null);

    const filterHash = await getFilterHash({
      reportType,
      start: nextFilters.start,
      end: nextFilters.end,
      categoryId: nextFilters.categoryId || null,
      productId: nextFilters.productId || null,
      customerId: nextFilters.customerId || null,
      branchId: nextFilters.branchId || null,
      deadDays: nextFilters.deadDays,
    });

    try {
      const onlinePayload = await fetchReportOnline(reportType, nextFilters);
      setPayload(onlinePayload);
      saveSnapshot(reportType, filterHash, onlinePayload);
      saveFilterState(reportType, nextFilters);
      setBanner(null);
      loadCenterCards();
      return;
    } catch (error) {
      console.warn('[Reports] refresh failed:', error);
    } finally {
      setLoading(false);
    }

    const exact = getLatestSnapshot(reportType, filterHash);
    if (exact?.payload) {
      setPayload(exact.payload);
      saveFilterState(reportType, nextFilters);
      setBanner(`Offline: showing last saved report from ${new Date(exact.generatedAt).toLocaleString()}`);
      return;
    }

    const latest = getLatestSnapshot(reportType);
    if (latest?.payload) {
      setPayload(latest.payload);
      saveFilterState(reportType, nextFilters);
      setBanner(`Could not refresh. Showing last saved report from ${new Date(latest.generatedAt).toLocaleString()}`);
      return;
    }

    setPayload(null);
    setBanner('Could not refresh and no cached snapshot exists yet.');
  };

  if (mode === 'center') {
    return (
      <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
        <Text style={styles.title}>Reports center</Text>
        <Text style={styles.subtitle}>Open a report to fetch live data and keep an offline snapshot.</Text>

        {REPORT_CARDS.map((card) => {
          const snapshot = centerSnapshots[card.type];
          return (
            <TouchableOpacity
              key={card.type}
              style={styles.card}
              activeOpacity={0.85}
              onPress={() => {
                void openReport(card.type);
              }}
            >
              <Text style={styles.cardTitle}>{card.name}</Text>
              <Text style={styles.cardDesc}>{card.description}</Text>
              <View style={styles.kpiBox}>
                <Text style={styles.kpiLabel}>{card.quickKpiLabel}</Text>
                <Text style={styles.kpiValue}>{extractQuickKpi(snapshot?.payload, card.quickKpiLabel)}</Text>
                <Text style={styles.kpiMeta}>
                  Last updated: {snapshot?.generatedAt ? new Date(snapshot.generatedAt).toLocaleString() : 'No snapshot'}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    );
  }

  const card = selectedType ? REPORT_CARD_MAP[selectedType] : null;
  if (!card || !selectedType) {
    return null;
  }

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
      <TouchableOpacity onPress={() => setMode('center')}>
        <Text style={styles.backLink}>Back to reports</Text>
      </TouchableOpacity>
      <Text style={styles.title}>{card.name}</Text>
      <Text style={styles.subtitle}>{card.description}</Text>

      {banner ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{banner}</Text>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Filters</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
          {PRESETS.map((preset) => (
            <TouchableOpacity
              key={preset.value}
              style={[styles.chip, filters.preset === preset.value && styles.chipActive]}
              onPress={() => applyPreset(preset.value)}
            >
              <Text style={[styles.chipText, filters.preset === preset.value && styles.chipTextActive]}>
                {preset.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <TextInput
          style={styles.input}
          value={filters.start}
          onChangeText={(text) => setFilters((current) => ({ ...current, start: text, preset: 'custom' }))}
          placeholder="Start (YYYY-MM-DD)"
        />
        <TextInput
          style={styles.input}
          value={filters.end}
          onChangeText={(text) => setFilters((current) => ({ ...current, end: text, preset: 'custom' }))}
          placeholder="End (YYYY-MM-DD)"
        />
        <TextInput
          style={styles.input}
          value={String(filters.deadDays)}
          keyboardType="number-pad"
          onChangeText={(text) =>
            setFilters((current) => ({
              ...current,
              deadDays: Number(text) > 0 ? Number(text) : 90,
            }))
          }
          placeholder="Dead stock days"
        />

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
          {CATEGORY_FILTERS.map((category) => (
            <TouchableOpacity
              key={category || 'all'}
              style={[styles.chip, filters.categoryId === category && styles.chipActive]}
              onPress={() => setFilters((current) => ({ ...current, categoryId: category }))}
            >
              <Text style={[styles.chipText, filters.categoryId === category && styles.chipTextActive]}>
                {category ? category.replace('_', ' ') : 'All categories'}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
          {[{ id: '', name: 'All products' }, ...products.slice(0, 12)].map((product) => (
            <TouchableOpacity
              key={product.id || 'all-products'}
              style={[styles.chip, filters.productId === product.id && styles.chipActive]}
              onPress={() => setFilters((current) => ({ ...current, productId: product.id }))}
            >
              <Text style={[styles.chipText, filters.productId === product.id && styles.chipTextActive]}>
                {product.name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
          {[{ id: '', name: 'All customers' }, ...customers.slice(0, 12)].map((customer) => (
            <TouchableOpacity
              key={customer.id || 'all-customers'}
              style={[styles.chip, filters.customerId === customer.id && styles.chipActive]}
              onPress={() => setFilters((current) => ({ ...current, customerId: customer.id }))}
            >
              <Text style={[styles.chipText, filters.customerId === customer.id && styles.chipTextActive]}>
                {customer.name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <View style={styles.buttonRow}>
          <TouchableOpacity style={styles.primaryBtn} onPress={() => void applyFilters()} disabled={loading}>
            <Text style={styles.primaryBtnText}>{loading ? 'Loading...' : 'Apply'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => void resetFilters()} disabled={loading}>
            <Text style={styles.secondaryBtnText}>Reset</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.secondaryBtn, styles.disabledBtn]} disabled>
            <Text style={styles.secondaryBtnText}>Export (Desktop only)</Text>
          </TouchableOpacity>
        </View>
      </View>

      {payload?.kpis ? (
        <View style={styles.kpiGrid}>
          {Object.entries(payload.kpis).map(([key, value]) => (
            <View key={key} style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>{humanize(key)}</Text>
              <Text style={styles.kpiValue}>{formatValue(value, key, currency)}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {selectedType ? (
        <ReportCharts reportType={selectedType} payload={payload} start={filters.start} end={filters.end} />
      ) : null}

      {tableEntries.map(([name, rows]) => (
        <TableCard
          key={name}
          name={name}
          rows={rows}
          currency={currency}
          rowLimit={tableRowLimits[name] || DEFAULT_TABLE_ROWS}
          onShowMore={() =>
            setTableRowLimits((current) => ({
              ...current,
              [name]: Math.min(rows.length, (current[name] || DEFAULT_TABLE_ROWS) + TABLE_ROWS_STEP),
            }))
          }
          onShowLess={() =>
            setTableRowLimits((current) => ({
              ...current,
              [name]: DEFAULT_TABLE_ROWS,
            }))
          }
        />
      ))}
    </ScrollView>
  );
}

function TableCard({
  name,
  rows,
  currency,
  rowLimit,
  onShowMore,
  onShowLess,
}: {
  name: string;
  rows: any[];
  currency: string;
  rowLimit: number;
  onShowMore: () => void;
  onShowLess: () => void;
}) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const headers = Object.keys(rows[0] || {});
  const visibleRows = rows.slice(0, rowLimit);
  const numericKey = headers.find((header) => typeof rows[0][header] === 'number') || null;
  const maxValue = numericKey
    ? Math.max(1, ...rows.map((row) => (typeof row[numericKey] === 'number' ? Math.abs(row[numericKey]) : 0)))
    : 1;

  return (
    <View style={styles.card}>
      <Text style={styles.sectionTitle}>{humanize(name)}</Text>
      {visibleRows.map((row, index) => (
        <View key={`${name}-${index}`} style={styles.row}>
          <Text style={styles.rowLabel}>
            {headers
              .slice(0, 2)
              .map((header) => formatValue(row[header], header, currency))
              .join(' | ')}
          </Text>
          {numericKey && typeof row[numericKey] === 'number' ? (
            <View style={styles.barWrap}>
              <Text style={styles.rowValue}>{formatValue(row[numericKey], numericKey, currency)}</Text>
              <View style={styles.track}>
                <View
                  style={[
                    styles.bar,
                    { width: `${Math.min(100, Math.max(4, (Math.abs(row[numericKey]) / maxValue) * 100))}%` },
                  ]}
                />
              </View>
            </View>
          ) : null}
        </View>
      ))}
      {rows.length > DEFAULT_TABLE_ROWS ? (
        <View style={styles.tableFooter}>
          <Text style={styles.footerText}>
            Showing {Math.min(rowLimit, rows.length)} of {rows.length}
          </Text>
          <View style={styles.footerBtnRow}>
            {rowLimit < rows.length ? (
              <TouchableOpacity style={styles.footerBtn} onPress={onShowMore}>
                <Text style={styles.footerBtnText}>Show more</Text>
              </TouchableOpacity>
            ) : null}
            {rowLimit > DEFAULT_TABLE_ROWS ? (
              <TouchableOpacity style={styles.footerBtn} onPress={onShowLess}>
                <Text style={styles.footerBtnText}>Show less</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function defaultFilters(): ReportFilters {
  const range = presetToRange('last30');
  return {
    preset: 'last30',
    start: range.start,
    end: range.end,
    categoryId: '',
    productId: '',
    customerId: '',
    branchId: '',
    deadDays: 90,
  };
}

function presetToRange(preset: DatePreset): { start: string; end: string } {
  const now = new Date();
  const today = toDateText(now);
  if (preset === 'today') return { start: today, end: today };
  if (preset === 'yesterday') {
    const prev = new Date(now);
    prev.setDate(prev.getDate() - 1);
    const text = toDateText(prev);
    return { start: text, end: text };
  }
  if (preset === 'last7') {
    const start = new Date(now);
    start.setDate(start.getDate() - 6);
    return { start: toDateText(start), end: today };
  }
  if (preset === 'last30') {
    const start = new Date(now);
    start.setDate(start.getDate() - 29);
    return { start: toDateText(start), end: today };
  }
  if (preset === 'thisMonth') {
    return { start: toDateText(new Date(now.getFullYear(), now.getMonth(), 1)), end: today };
  }
  if (preset === 'lastMonth') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    return { start: toDateText(start), end: toDateText(end) };
  }
  return { start: today, end: today };
}

function toDateText(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function extractQuickKpi(payload: ReportPayload | undefined, quickKpiLabel: string): string {
  if (!payload?.kpis) return '--';
  const entries = Object.entries(payload.kpis);
  if (!entries.length) return '--';
  const firstNumeric = entries.find(([, value]) => typeof value === 'number');
  if (!firstNumeric) return String(entries[0][1] ?? '--');
  const value = Number(firstNumeric[1]);
  if (!Number.isFinite(value)) return '--';
  const likelyCurrency = /(revenue|profit|value|spend|amount|cost|price)/i.test(quickKpiLabel);
  if (likelyCurrency) {
    const currency = payload.meta?.currency || 'NGN';
    return currency === 'NGN'
      ? formatNaira(value)
      : new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 }).format(value);
  }
  return value.toLocaleString();
}

// Plain names for the server's report keys (table titles, column heads, figures).
const REPORT_LABELS: Record<string, string> = {
  topProducts: 'Top sellers, by part and size',
  topProductsByProfit: 'Most profit, by part and size',
  worstProductsByProfit: 'Least profit, by part and size',
  unitsSoldByProduct: 'Units sold, by part and size',
  revenueByProduct: 'Money made, by part and size',
  returnCounts: 'Returns, by part and size',
  skuValuation: 'Stock value, by part and size',
  deadStock: 'Not sold lately',
  fastMoving: 'Selling fast',
  slowMoving: 'Selling slowly',
  revenueByDay: 'Takings by day',
  revenueByCategory: 'Takings by part type',
  profitByCategory: 'Profit by part type',
  valueByCategory: 'Value by part type',
  topCustomersBySpend: 'Customers who spend most',
  customerFrequency: 'How often customers buy',
  recencyBuckets: 'When customers last bought',
  part: 'Part and size',
  product: 'Part',
  units_sold: 'Units sold',
  qty_on_hand: 'In stock',
  avg_cost: 'Average cost',
  cogs: 'Cost',
  margin_pct: 'Margin %',
  invoice_count: 'Sales',
  return_count: 'Returned',
  share_pct: 'Share %',
  last_sold_date: 'Last sold',
  days_since_sold: 'Days since sold',
  opening_qty: 'Opening stock',
  closing_qty: 'Closing stock',
  avg_inventory: 'Average stock',
  turnover_rate: 'Turnover',
  avg_inventory_approx: 'Estimated',
  grossRevenue: 'Takings',
  invoiceCount: 'Sales',
  averageOrderValue: 'Average sale',
  totalInventoryValue: 'Stock value',
  deadStockCount: 'Sizes not sold lately',
  skuCount: 'Sizes counted',
  bestSellerUnits: 'Units of best seller',
  topRevenueProduct: 'Top part and size',
  topRevenueValue: 'Its takings',
  avgSpendPerCustomer: 'Average spend per customer',
  fastMovingCount: 'Sizes selling fast',
  slowMovingCount: 'Sizes selling slowly',
  grossMarginPct: 'Margin %',
  grossProfit: 'Profit',
  overallTurnover: 'Turnover',
};

function humanize(text: string): string {
  if (REPORT_LABELS[text]) return REPORT_LABELS[text];
  const label = text
    .replace(/([A-Z])/g, ' $1')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
  return label.replace(/\bPct\b/gi, '%');
}

function formatValue(value: any, key = '', currency = 'NGN'): string {
  if (value === null || value === undefined || value === '') return '--';
  if (key.toLowerCase() === 'sku') {
    return normalizeSku(String(value));
  }
  if (typeof value === 'number') {
    if (isPercentField(key)) {
      return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;
    }
    if (isCurrencyField(key)) {
      return currency === 'NGN'
        ? formatNaira(value)
        : new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 }).format(value);
    }
    return Number.isInteger(value)
      ? value.toLocaleString()
      : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  return String(value);
}

function isCurrencyField(key: string): boolean {
  return /(revenue|profit|cogs|cost|value|spend|amount|price)/i.test(key);
}

function isPercentField(key: string): boolean {
  return /(margin|pct|percent|share)/i.test(key);
}

function normalizeSku(raw: string): string {
  const parts = raw.split(':');
  const base = parts[0] || raw;
  if (!looksLikeInternalId(base)) return raw;
  const compactBase = `ID-${base.slice(0, 8)}`;
  return parts.length > 1 ? `${compactBase}:${parts.slice(1).join(':')}` : compactBase;
}

function looksLikeInternalId(value: string): boolean {
  if (value.length < 20) return false;
  return /^[a-f0-9-]+$/i.test(value);
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: colorTokens.surfaceBase },
  container: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 24, gap: 12, maxWidth: 900, alignSelf: 'center', width: '100%' },
  backLink: { color: colorTokens.brandPrimary, fontSize: typographyTokens.meta, fontWeight: '700' },
  title: { fontSize: typographyTokens.sectionHeading, color: colorTokens.textPrimary, fontWeight: '700' },
  subtitle: { fontSize: typographyTokens.meta, color: colorTokens.textMuted },
  card: {
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 6,
    backgroundColor: colorTokens.panelSurface,
    padding: 14,
    gap: 10,
  },
  cardTitle: { fontSize: typographyTokens.body, color: colorTokens.textPrimary, fontWeight: '700' },
  cardDesc: { fontSize: typographyTokens.meta, color: colorTokens.textMuted },
  sectionTitle: { fontSize: typographyTokens.body, color: colorTokens.textPrimary, fontWeight: '700' },
  kpiBox: {
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 6,
    padding: 10,
    backgroundColor: '#F2F1EE',
  },
  kpiLabel: { fontSize: typographyTokens.meta, color: colorTokens.textMuted },
  kpiValue: { fontSize: typographyTokens.heading, color: colorTokens.textPrimary, fontWeight: '700', marginTop: 2 },
  kpiMeta: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, marginTop: 2 },
  banner: {
    borderWidth: 1,
    borderColor: '#EFB451',
    backgroundColor: '#FDF5E6',
    borderRadius: 6,
    padding: 10,
  },
  bannerText: { fontSize: typographyTokens.meta, color: '#8F5207', fontWeight: '600' },
  chipRow: { marginTop: 2 },
  chip: {
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginRight: 8,
    backgroundColor: '#ffffff',
  },
  chipActive: { borderColor: colorTokens.brandPrimary, backgroundColor: '#F2F1EE' },
  chipText: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, fontWeight: '600' },
  chipTextActive: { color: colorTokens.brandPrimary },
  input: {
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 5,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: typographyTokens.body,
    color: colorTokens.textPrimary,
    backgroundColor: '#ffffff',
  },
  buttonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  primaryBtn: { backgroundColor: colorTokens.brandPrimary, borderRadius: 5, paddingHorizontal: 14, paddingVertical: 10 },
  primaryBtnText: { color: '#ffffff', fontWeight: '700', fontSize: typographyTokens.meta },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 5,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#ffffff',
  },
  secondaryBtnText: { color: colorTokens.textPrimary, fontWeight: '700', fontSize: typographyTokens.meta },
  disabledBtn: { opacity: 0.6 },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpiCard: {
    width: '47%',
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 6,
    padding: 10,
    backgroundColor: colorTokens.panelSurface,
  },
  row: { paddingVertical: 8, borderTopWidth: 1, borderTopColor: colorTokens.borderDefault, gap: 4 },
  rowLabel: { fontSize: typographyTokens.meta, color: colorTokens.textPrimary, fontWeight: '600' },
  barWrap: { gap: 4 },
  rowValue: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, fontWeight: '700' },
  track: { width: '100%', height: 8, backgroundColor: '#E1DFDA', borderRadius: 999, overflow: 'hidden' },
  bar: { height: 8, backgroundColor: colorTokens.brandPrimary, borderRadius: 999 },
  tableFooter: { borderTopWidth: 1, borderTopColor: colorTokens.borderDefault, paddingTop: 10, gap: 8 },
  footerText: { fontSize: typographyTokens.meta, color: colorTokens.textMuted },
  footerBtnRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  footerBtn: {
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: '#ffffff',
  },
  footerBtnText: { fontSize: typographyTokens.meta, color: colorTokens.textPrimary, fontWeight: '700' },
});
