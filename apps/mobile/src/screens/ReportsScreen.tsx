import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { query, getOne } from '../lib/db';
import { formatNaira } from '../lib/currency';

type Period = 'today' | 'week' | 'month';

interface PaymentRow { payment_method: string | null; c: number; t: number }
interface TopProduct { item_name: string; total_qty: number; total_revenue: number }

function getStartDate(period: Period): string {
  const now = new Date();
  if (period === 'today') return now.toISOString().slice(0, 10);
  if (period === 'week') {
    const d = new Date(now);
    d.setDate(d.getDate() - 7);
    return d.toISOString().slice(0, 10);
  }
  // month
  const d = new Date(now);
  d.setDate(d.getDate() - 30);
  return d.toISOString().slice(0, 10);
}

export function ReportsScreen() {
  const { businessId } = useAuth();
  const [period, setPeriod] = useState<Period>('today');
  const [salesCount, setSalesCount] = useState(0);
  const [revenue, setRevenue] = useState(0);
  const [profit, setProfit] = useState(0);
  const [avgSale, setAvgSale] = useState(0);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [topProducts, setTopProducts] = useState<TopProduct[]>([]);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const loadData = useCallback(() => {
    if (!businessId) return;
    const startDate = getStartDate(period);

    // Sales count + revenue
    const salesRow = getOne<{ c: number; t: number }>(
      `WITH refund_totals AS (
         SELECT sale_id, COALESCE(SUM(total_refund), 0) AS refunded_total
         FROM sale_returns
         WHERE business_id = ? AND return_type = 'refund'
         GROUP BY sale_id
       ),
       void_sales AS (
         SELECT DISTINCT sale_id
         FROM sale_returns
         WHERE business_id = ? AND return_type = 'void'
       )
       SELECT
         COALESCE(SUM(CASE WHEN vs.sale_id IS NULL THEN 1 ELSE 0 END), 0) as c,
         COALESCE(SUM(
           CASE
             WHEN vs.sale_id IS NOT NULL THEN 0
             WHEN (COALESCE(s.total, 0) - COALESCE(rt.refunded_total, 0)) > 0 THEN (COALESCE(s.total, 0) - COALESCE(rt.refunded_total, 0))
             ELSE 0
           END
         ), 0) as t
       FROM sales s
       LEFT JOIN refund_totals rt ON rt.sale_id = s.id
       LEFT JOIN void_sales vs ON vs.sale_id = s.id
       WHERE s.business_id = ? AND s.created_at >= ?`,
      [businessId, businessId, businessId, startDate]
    );
    const count = salesRow?.c ?? 0;
    const rev = salesRow?.t ?? 0;
    setSalesCount(count);
    setRevenue(rev);
    setAvgSale(count > 0 ? rev / count : 0);

    // Profit: revenue - cost
    const profitRow = getOne<{ rev: number; cost: number }>(
      `WITH return_item_totals AS (
         SELECT sri.sale_item_id,
                COALESCE(SUM(sri.subtotal), 0) AS returned_subtotal,
                COALESCE(SUM(sri.cost_total), 0) AS returned_cost_total
         FROM sale_return_items sri
         JOIN sale_returns sr ON sr.id = sri.return_id
         WHERE sr.business_id = ? AND sr.return_type = 'refund'
         GROUP BY sri.sale_item_id
       ),
       void_sales AS (
         SELECT DISTINCT sale_id
         FROM sale_returns
         WHERE business_id = ? AND return_type = 'void'
       )
       SELECT
         COALESCE(SUM(
           CASE
             WHEN vs.sale_id IS NOT NULL THEN 0
             WHEN (COALESCE(si.subtotal, 0) - COALESCE(ri.returned_subtotal, 0)) > 0 THEN (COALESCE(si.subtotal, 0) - COALESCE(ri.returned_subtotal, 0))
             ELSE 0
           END
         ), 0) as rev,
         COALESCE(SUM(
           CASE
             WHEN vs.sale_id IS NOT NULL THEN 0
             WHEN (COALESCE(si.cost_total, 0) - COALESCE(ri.returned_cost_total, 0)) > 0 THEN (COALESCE(si.cost_total, 0) - COALESCE(ri.returned_cost_total, 0))
             ELSE 0
           END
         ), 0) as cost
       FROM sale_items si
       JOIN sales s ON si.sale_id = s.id
       LEFT JOIN return_item_totals ri ON ri.sale_item_id = si.id
       LEFT JOIN void_sales vs ON vs.sale_id = s.id
       WHERE s.business_id = ? AND s.created_at >= ?`,
      [businessId, businessId, businessId, startDate]
    );
    setProfit((profitRow?.rev ?? 0) - (profitRow?.cost ?? 0));

    // Payment breakdown
    const payRows = query<PaymentRow>(
      `WITH refund_totals AS (
         SELECT sale_id, COALESCE(SUM(total_refund), 0) AS refunded_total
         FROM sale_returns
         WHERE business_id = ? AND return_type = 'refund'
         GROUP BY sale_id
       ),
       void_sales AS (
         SELECT DISTINCT sale_id
         FROM sale_returns
         WHERE business_id = ? AND return_type = 'void'
       )
       SELECT
         s.payment_method,
         COALESCE(SUM(CASE WHEN vs.sale_id IS NULL THEN 1 ELSE 0 END), 0) as c,
         COALESCE(SUM(
           CASE
             WHEN vs.sale_id IS NOT NULL THEN 0
             WHEN (COALESCE(s.total, 0) - COALESCE(rt.refunded_total, 0)) > 0 THEN (COALESCE(s.total, 0) - COALESCE(rt.refunded_total, 0))
             ELSE 0
           END
         ), 0) as t
       FROM sales s
       LEFT JOIN refund_totals rt ON rt.sale_id = s.id
       LEFT JOIN void_sales vs ON vs.sale_id = s.id
       WHERE s.business_id = ? AND s.created_at >= ?
       GROUP BY s.payment_method`,
      [businessId, businessId, businessId, startDate]
    );
    setPayments(payRows);

    // Top products
    const topRows = query<TopProduct>(
      `WITH return_item_totals AS (
         SELECT sri.sale_item_id,
                COALESCE(SUM(sri.quantity), 0) AS returned_qty,
                COALESCE(SUM(sri.subtotal), 0) AS returned_subtotal
         FROM sale_return_items sri
         JOIN sale_returns sr ON sr.id = sri.return_id
         WHERE sr.business_id = ? AND sr.return_type = 'refund'
         GROUP BY sri.sale_item_id
       ),
       void_sales AS (
         SELECT DISTINCT sale_id
         FROM sale_returns
         WHERE business_id = ? AND return_type = 'void'
       )
       SELECT
         si.item_name,
         SUM(
           CASE
             WHEN vs.sale_id IS NOT NULL THEN 0
             WHEN (COALESCE(si.quantity, 0) - COALESCE(ri.returned_qty, 0)) > 0 THEN (COALESCE(si.quantity, 0) - COALESCE(ri.returned_qty, 0))
             ELSE 0
           END
         ) as total_qty,
         SUM(
           CASE
             WHEN vs.sale_id IS NOT NULL THEN 0
             WHEN (COALESCE(si.subtotal, 0) - COALESCE(ri.returned_subtotal, 0)) > 0 THEN (COALESCE(si.subtotal, 0) - COALESCE(ri.returned_subtotal, 0))
             ELSE 0
           END
         ) as total_revenue
       FROM sale_items si
       JOIN sales s ON si.sale_id = s.id
       LEFT JOIN return_item_totals ri ON ri.sale_item_id = si.id
       LEFT JOIN void_sales vs ON vs.sale_id = s.id
       WHERE s.business_id = ? AND s.created_at >= ?
       GROUP BY si.item_name
       HAVING total_revenue > 0
       ORDER BY total_qty DESC
       LIMIT 5`,
      [businessId, businessId, businessId, startDate]
    );
    setTopProducts(topRows);
  }, [businessId, period]);

  useFocusEffect(useCallback(() => { loadData(); }, [loadData]));

  const getPaymentIcon = (method: string | null) => {
    switch (method) {
      case 'Transfer': return '🏦';
      case 'POS': return '💳';
      case 'Other': return '📝';
      default: return '💵';
    }
  };

  const getPaymentLabel = (method: string | null) => method || 'Cash';

  const periods: { key: Period; label: string }[] = [
    { key: 'today', label: 'Today' },
    { key: 'week', label: 'This Week' },
    { key: 'month', label: 'This Month' },
  ];

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={[styles.container, isTablet && styles.containerTablet]}>
      {/* Period Tabs */}
      <View style={styles.tabRow}>
        {periods.map((p) => (
          <TouchableOpacity
            key={p.key}
            style={[styles.tab, period === p.key && styles.tabActive]}
            onPress={() => setPeriod(p.key)}
            activeOpacity={0.7}
          >
            <Text style={[styles.tabText, period === p.key && styles.tabTextActive]}>{p.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Stats Cards */}
      <View style={[styles.statsGrid, isTablet && styles.statsGridTablet]}>
        <View style={[styles.statCard, { backgroundColor: '#eef4ff' }]}>
          <Text style={styles.statIcon}>🛒</Text>
          <Text style={[styles.statValue, { color: '#0b6ef9' }]}>{salesCount}</Text>
          <Text style={styles.statLabel}>Sales Count</Text>
        </View>
        <View style={[styles.statCard, { backgroundColor: '#ecfdf5' }]}>
          <Text style={styles.statIcon}>💰</Text>
          <Text style={[styles.statValue, { color: '#059669' }]}>{formatNaira(revenue)}</Text>
          <Text style={styles.statLabel}>Revenue</Text>
        </View>
        <View style={[styles.statCard, { backgroundColor: '#fef3c7' }]}>
          <Text style={styles.statIcon}>📊</Text>
          <Text style={[styles.statValue, { color: '#d97706' }]}>{formatNaira(profit)}</Text>
          <Text style={styles.statLabel}>Profit</Text>
        </View>
        <View style={[styles.statCard, { backgroundColor: '#f3f0ff' }]}>
          <Text style={styles.statIcon}>📈</Text>
          <Text style={[styles.statValue, { color: '#7c3aed' }]}>{formatNaira(avgSale)}</Text>
          <Text style={styles.statLabel}>Avg Sale Value</Text>
        </View>
      </View>

      {/* Payment Breakdown */}
      <Text style={styles.sectionTitle}>Payment Breakdown</Text>
      <View style={styles.card}>
        {payments.length === 0 ? (
          <View style={styles.emptySection}>
            <Text style={styles.emptyText}>No sales in this period</Text>
          </View>
        ) : (
          payments.map((p, i) => (
            <View key={i} style={[styles.paymentRow, i < payments.length - 1 && styles.rowBorder]}>
              <View style={styles.paymentLeft}>
                <Text style={styles.paymentIcon}>{getPaymentIcon(p.payment_method)}</Text>
                <Text style={styles.paymentMethod}>{getPaymentLabel(p.payment_method)}</Text>
              </View>
              <View style={styles.paymentRight}>
                <Text style={styles.paymentCount}>{p.c} sale{p.c !== 1 ? 's' : ''}</Text>
                <Text style={styles.paymentTotal}>{formatNaira(p.t)}</Text>
              </View>
            </View>
          ))
        )}
      </View>

      {/* Top Products */}
      <Text style={styles.sectionTitle}>Top Products</Text>
      <View style={styles.card}>
        {topProducts.length === 0 ? (
          <View style={styles.emptySection}>
            <Text style={styles.emptyText}>No products sold in this period</Text>
          </View>
        ) : (
          topProducts.map((p, i) => (
            <View key={i} style={[styles.productRow, i < topProducts.length - 1 && styles.rowBorder]}>
              <View style={styles.productRank}>
                <Text style={styles.rankText}>{i + 1}</Text>
              </View>
              <View style={styles.productInfo}>
                <Text style={styles.productName} numberOfLines={1}>{p.item_name}</Text>
                <Text style={styles.productMeta}>{p.total_qty} sold</Text>
              </View>
              <Text style={styles.productRevenue}>{formatNaira(p.total_revenue)}</Text>
            </View>
          ))
        )}
      </View>

      <View style={{ height: 32 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#f0f4fa' },
  container: { padding: 16, paddingBottom: 32 },
  containerTablet: { paddingHorizontal: 32 },
  tabRow: {
    flexDirection: 'row', backgroundColor: '#fff', borderRadius: 14, padding: 4, marginBottom: 20,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  tab: {
    flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: 'center',
  },
  tabActive: {
    backgroundColor: '#0b6ef9',
    shadowColor: '#0b6ef9', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 3,
  },
  tabText: { fontSize: 13, fontWeight: '600', color: '#6b7280' },
  tabTextActive: { color: '#fff', fontWeight: '700' },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  statsGridTablet: { gap: 16 },
  statCard: {
    width: '47%', borderRadius: 16, padding: 16, minHeight: 100,
    justifyContent: 'space-between',
  },
  statIcon: { fontSize: 24, marginBottom: 8 },
  statValue: { fontSize: 20, fontWeight: '800', letterSpacing: -0.5 },
  statLabel: { fontSize: 12, color: '#6b7280', marginTop: 2, fontWeight: '500' },
  sectionTitle: {
    fontSize: 16, fontWeight: '700', color: '#0c1220', marginTop: 24, marginBottom: 12,
  },
  card: {
    backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  emptySection: { padding: 24, alignItems: 'center' },
  emptyText: { fontSize: 13, color: '#9ca3af', fontWeight: '500' },
  paymentRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingVertical: 14, paddingHorizontal: 16,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  paymentLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  paymentIcon: { fontSize: 20 },
  paymentMethod: { fontSize: 14, fontWeight: '600', color: '#0c1220' },
  paymentRight: { alignItems: 'flex-end' },
  paymentCount: { fontSize: 12, color: '#6b7280' },
  paymentTotal: { fontSize: 15, fontWeight: '700', color: '#059669', marginTop: 2 },
  productRow: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16, gap: 12,
  },
  productRank: {
    width: 28, height: 28, borderRadius: 8, backgroundColor: '#eef4ff',
    justifyContent: 'center', alignItems: 'center',
  },
  rankText: { fontSize: 13, fontWeight: '800', color: '#0b6ef9' },
  productInfo: { flex: 1 },
  productName: { fontSize: 14, fontWeight: '600', color: '#0c1220' },
  productMeta: { fontSize: 12, color: '#6b7280', marginTop: 2 },
  productRevenue: { fontSize: 14, fontWeight: '700', color: '#059669' },
});
