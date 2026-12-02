import React, { useState, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, SectionList, RefreshControl, TouchableOpacity, TextInput, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { query } from '../lib/db';
import { formatNaira } from '../lib/currency';
import { syncNow } from '../lib/sync-engine';

interface Sale {
  id: string; customer_name: string | null; total: number;
  total_refund?: number;
  is_void?: number;
  status?: string | null;
  payment_method: string | null; created_by_name: string; created_at: string;
  item_count: number;
}

export function SalesHistoryScreen({ navigation, route }: any) {
  const { businessId, user } = useAuth();
  const [sales, setSales] = useState<Sale[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  // Check if filtering by employee (from route params)
  const filterByEmployee = route?.params?.filterByEmployee === true;

  const loadSales = useCallback(() => {
    if (!businessId) return;

    // Filter by employee only if route param says so
    const employeeFilter = filterByEmployee && user?.id ? 'AND s.created_by = ?' : '';
    const params = filterByEmployee && user?.id ? [businessId, businessId, user.id] : [businessId, businessId];

    const data = query<Sale>(
      `WITH return_totals AS (
         SELECT sale_id,
                COALESCE(SUM(CASE WHEN return_type = 'refund' THEN total_refund ELSE 0 END), 0) AS total_refund,
                MAX(CASE WHEN return_type = 'void' THEN 1 ELSE 0 END) AS is_void
         FROM sale_returns
         WHERE business_id = ?
         GROUP BY sale_id
       )
       SELECT
         s.*,
         COALESCE(rt.total_refund, 0) as total_refund,
         COALESCE(rt.is_void, 0) as is_void,
         (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) as item_count
       FROM sales s
       LEFT JOIN return_totals rt ON rt.sale_id = s.id
       WHERE s.business_id = ? ${employeeFilter}
       ORDER BY s.created_at DESC
       LIMIT 1000`,
      params
    );
    setSales(data);
  }, [businessId, user, filterByEmployee]);

  useFocusEffect(useCallback(() => { loadSales(); }, [loadSales]));

  const onRefresh = async () => {
    setRefreshing(true);
    await syncNow({ reason: 'manual', forcePull: true }).catch(() => {});
    loadSales();
    setRefreshing(false);
  };

  const [range, setRange] = useState<RangeKey>('week');
  const [search, setSearch] = useState('');

  const isVoid = (s: Sale) => Number(s.is_void || 0) === 1 || String(s.status || '').toUpperCase() === 'VOID';
  const netTotal = (s: Sale) => (isVoid(s) ? 0 : Math.max(0, Number(s.total || 0) - Number(s.total_refund || 0)));

  const visible = useMemo(() => {
    const from = rangeStart(range);
    const q = search.trim().toLowerCase();
    return sales.filter((s) => {
      if (from && new Date(s.created_at).getTime() < from.getTime()) return false;
      if (!q) return true;
      return [s.customer_name || 'walk-in', s.created_by_name || '', s.payment_method || 'cash'].some((v) => v.toLowerCase().includes(q));
    });
  }, [sales, range, search]);

  const sections = useMemo(() => {
    const byDay = new Map<string, Sale[]>();
    for (const s of visible) {
      const key = dayKey(s.created_at);
      (byDay.get(key) || byDay.set(key, []).get(key)!).push(s);
    }
    return [...byDay.entries()].map(([key, data]) => ({
      key,
      title: dayTitle(data[0].created_at),
      count: data.filter((s) => !isVoid(s)).length,
      total: data.reduce((sum, s) => sum + netTotal(s), 0),
      data,
    }));
  }, [visible]);

  const shownTotal = visible.reduce((sum, s) => sum + netTotal(s), 0);
  const shownCount = visible.filter((s) => !isVoid(s)).length;

  return (
    <View style={styles.container}>
      <View style={styles.topBar}>
        <View style={styles.rangeRow}>
          {RANGES.map((r) => (
            <TouchableOpacity key={r.key} onPress={() => setRange(r.key)} style={[styles.rangeItem, range === r.key && styles.rangeItemOn]}>
              <Text style={[styles.rangeText, range === r.key && styles.rangeTextOn]}>{r.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <View style={styles.searchRow}>
          <Ionicons name="search" size={17} color="#75726C" />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder="Customer, staff or payment"
            placeholderTextColor="#A3A09A"
            autoCorrect={false}
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch('')} hitSlop={10} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color="#A3A09A" />
            </TouchableOpacity>
          )}
        </View>
        <Text style={styles.summary}>
          <Text style={styles.summaryStrong}>{shownCount}</Text> {shownCount === 1 ? 'sale' : 'sales'} ·{' '}
          <Text style={styles.summaryStrong}>{formatNaira(shownTotal)}</Text>
        </Text>
      </View>

      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#151513']} />}
        contentContainerStyle={[styles.listContent, isTablet && styles.listContentWide]}
        renderSectionHeader={({ section }) => (
          <View style={styles.dayHeader}>
            <Text style={styles.dayTitle}>{section.title}</Text>
            <Text style={styles.dayMeta}>
              {section.count} {section.count === 1 ? 'sale' : 'sales'} · <Text style={styles.dayTotal}>{formatNaira(section.total)}</Text>
            </Text>
          </View>
        )}
        renderItem={({ item }) => {
          const voided = isVoid(item);
          const refunded = !voided && Number(item.total_refund || 0) > 0;
          return (
            <TouchableOpacity
              style={styles.row}
              onPress={() => navigation.navigate('SaleDetail', { saleId: item.id })}
              activeOpacity={0.7}
            >
              <Text style={styles.time}>{timeOf(item.created_at)}</Text>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.customer, !item.customer_name && styles.walkIn]} numberOfLines={1}>
                  {item.customer_name || 'Walk-in'}
                  {voided ? <Text style={styles.voidTag}>  Void</Text> : refunded ? <Text style={styles.refundTag}>  Part refund</Text> : null}
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {[paymentName(item.payment_method), `${item.item_count} ${item.item_count === 1 ? 'item' : 'items'}`, item.created_by_name].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <Text style={[styles.amount, voided && styles.amountVoid]}>{formatNaira(voided ? Number(item.total || 0) : netTotal(item))}</Text>
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyTitle}>{search ? 'No sales match' : range === 'today' ? 'No sales yet today' : 'No sales in this period'}</Text>
            <Text style={styles.emptySub}>{search ? 'Try another name.' : 'Sales from every phone and computer show up here.'}</Text>
          </View>
        }
      />
    </View>
  );
}

type RangeKey = 'today' | 'week' | 'month' | 'all';
const RANGES: Array<{ key: RangeKey; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
  { key: 'all', label: 'All' },
];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Week starts on Monday, like the desktop.
function rangeStart(range: RangeKey): Date | null {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (range === 'today') return start;
  if (range === 'week') { start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); return start; }
  if (range === 'month') return new Date(now.getFullYear(), now.getMonth(), 1);
  return null;
}
function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}
function dayTitle(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yest = new Date(); yest.setDate(today.getDate() - 1);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, today)) return 'Today';
  if (same(d, yest)) return 'Yesterday';
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
function paymentName(method: string | null): string {
  const m = String(method || 'cash').trim().toLowerCase();
  if (m === 'pos') return 'POS';
  return m.charAt(0).toUpperCase() + m.slice(1);
}
function timeOf(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F2F1EE' },
  topBar: { backgroundColor: '#fff', paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, gap: 10, borderBottomWidth: 1, borderBottomColor: '#E1DFDA' },
  rangeRow: { flexDirection: 'row', borderWidth: 1, borderColor: '#E1DFDA', borderRadius: 6, overflow: 'hidden', alignSelf: 'flex-start' },
  rangeItem: { paddingHorizontal: 12, minHeight: 36, justifyContent: 'center', backgroundColor: '#fff' },
  rangeItemOn: { backgroundColor: '#151513' },
  rangeText: { fontSize: 13, fontWeight: '600', color: '#57544F' },
  rangeTextOn: { color: '#fff' },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F2F1EE', borderRadius: 6, paddingHorizontal: 12, minHeight: 44 },
  searchInput: { flex: 1, paddingVertical: 10, fontSize: 15, color: '#151513' },
  summary: { fontSize: 13, color: '#75726C', fontVariant: ['tabular-nums'] },
  summaryStrong: { color: '#151513', fontWeight: '700' },
  listContent: { paddingBottom: 24 },
  listContentWide: { maxWidth: 900, width: '100%', alignSelf: 'center' },
  dayHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline',
    paddingHorizontal: 14, paddingTop: 16, paddingBottom: 6, backgroundColor: '#F2F1EE',
  },
  dayTitle: { fontSize: 13, fontWeight: '700', color: '#151513' },
  dayMeta: { fontSize: 12, color: '#75726C', fontVariant: ['tabular-nums'] },
  dayTotal: { color: '#151513', fontWeight: '700' },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff',
    paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#E1DFDA',
  },
  time: { width: 44, fontSize: 13, color: '#75726C', fontVariant: ['tabular-nums'] },
  customer: { fontSize: 15, fontWeight: '600', color: '#151513' },
  walkIn: { color: '#57544F', fontWeight: '500' },
  voidTag: { fontSize: 12, fontWeight: '700', color: '#97301D' },
  refundTag: { fontSize: 12, fontWeight: '700', color: '#B86A04' },
  meta: { fontSize: 12, color: '#75726C', marginTop: 2 },
  amount: { fontSize: 15, fontWeight: '700', color: '#151513', fontVariant: ['tabular-nums'] },
  amountVoid: { color: '#A3A09A', textDecorationLine: 'line-through' },
  emptyContainer: { alignItems: 'center', padding: 48, gap: 4 },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: '#151513' },
  emptySub: { fontSize: 13, color: '#75726C', textAlign: 'center' },
});
