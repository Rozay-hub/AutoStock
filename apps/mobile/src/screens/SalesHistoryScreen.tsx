import React, { useState, useCallback } from 'react';
import { View, Text, StyleSheet, FlatList, RefreshControl, TouchableOpacity, useWindowDimensions } from 'react-native';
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
       LIMIT 100`,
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

  const formatDate = (d: string) => {
    try {
      const date = new Date(d);
      return date.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    } catch { return d; }
  };

  const getPaymentIcon = (method: string | null) => {
    switch (method) {
      case 'Transfer': return '🏦';
      case 'POS': return '💳';
      case 'Other': return '📝';
      default: return '💵';
    }
  };

  const todayStr = new Date().toISOString().slice(0, 10);
  const todaySales = sales.filter((s) => s.created_at.startsWith(todayStr));
  const getNetTotal = (s: Sale) => {
    const isVoid = (Number(s.is_void || 0) === 1) || String(s.status || '').toUpperCase() === 'VOID';
    if (isVoid) return 0;
    return Math.max(0, Number(s.total || 0) - Number(s.total_refund || 0));
  };
  const todayTotal = todaySales.reduce((sum, s) => sum + getNetTotal(s), 0);

  return (
    <View style={styles.container}>
      {/* Summary bar */}
      <View style={styles.summary}>
        <View style={styles.summaryItem}>
          <Text style={styles.summaryValue}>{todaySales.length}</Text>
          <Text style={styles.summaryLabel}>Today's Sales</Text>
        </View>
        <View style={styles.summaryDivider} />
        <View style={styles.summaryItem}>
          <Text style={[styles.summaryValue, { color: '#059669' }]}>{formatNaira(todayTotal)}</Text>
          <Text style={styles.summaryLabel}>Today's Revenue</Text>
        </View>
      </View>

      <FlatList
        data={sales}
        keyExtractor={(item) => item.id}
        numColumns={isTablet ? 2 : 1}
        key={isTablet ? 'tablet' : 'phone'}
        columnWrapperStyle={isTablet ? { gap: 12 } : undefined}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#0b6ef9']} />}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={[styles.card, isTablet && { flex: 1 }]}
            onPress={() => navigation.navigate('SaleDetail', { saleId: item.id })}
            activeOpacity={0.7}
          >
            <View style={styles.cardTop}>
              <View style={styles.customerRow}>
                <View style={styles.avatarBg}>
                  <Text style={styles.avatarText}>
                    {(item.customer_name || 'W')[0].toUpperCase()}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.customer}>{item.customer_name || 'Walk-in Customer'}</Text>
                  <Text style={styles.date}>{formatDate(item.created_at)}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text style={styles.total}>{formatNaira(getNetTotal(item))}</Text>
                  {((Number(item.is_void || 0) === 1) || String(item.status || '').toUpperCase() === 'VOID') ? (
                    <Text style={styles.voidBadge}>VOID</Text>
                  ) : Number(item.total_refund || 0) > 0 ? (
                    <Text style={styles.returnBadge}>RETURNED</Text>
                  ) : null}
                </View>
              </View>
            </View>
            <View style={styles.cardBottom}>
              <View style={styles.metaChip}>
                <Text style={styles.metaChipText}>{item.item_count} item{item.item_count !== 1 ? 's' : ''}</Text>
              </View>
              <View style={styles.metaChip}>
                <Text style={styles.metaChipText}>{getPaymentIcon(item.payment_method)} {item.payment_method || 'Cash'}</Text>
              </View>
              <Text style={styles.soldBy}>by {item.created_by_name}</Text>
            </View>
          </TouchableOpacity>
        )}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyIcon}>📋</Text>
            <Text style={styles.emptyTitle}>No sales yet</Text>
            <Text style={styles.emptySub}>Your sales history will appear here</Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f4fa' },
  summary: {
    flexDirection: 'row', backgroundColor: '#fff', padding: 16,
    borderBottomWidth: 1, borderBottomColor: '#e5e7eb',
  },
  summaryItem: { flex: 1, alignItems: 'center' },
  summaryDivider: { width: 1, backgroundColor: '#e5e7eb' },
  summaryValue: { fontSize: 20, fontWeight: '800', color: '#0c1220' },
  summaryLabel: { fontSize: 12, color: '#6b7280', marginTop: 2, fontWeight: '500' },
  card: {
    backgroundColor: '#fff', borderRadius: 14, overflow: 'hidden',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  cardTop: { padding: 14 },
  customerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatarBg: {
    width: 40, height: 40, borderRadius: 12, backgroundColor: '#eef4ff',
    justifyContent: 'center', alignItems: 'center',
  },
  avatarText: { fontSize: 16, fontWeight: '800', color: '#0b6ef9' },
  customer: { fontSize: 15, fontWeight: '700', color: '#0c1220' },
  date: { fontSize: 12, color: '#6b7280', marginTop: 2 },
  total: { fontSize: 17, fontWeight: '800', color: '#059669' },
  voidBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: '#b91c1c',
    backgroundColor: '#fee2e2',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  returnBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: '#92400e',
    backgroundColor: '#fef3c7',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  cardBottom: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 14, paddingVertical: 10,
    backgroundColor: '#f9fafb', borderTopWidth: 1, borderTopColor: '#f3f4f6',
  },
  metaChip: {
    backgroundColor: '#fff', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3,
    borderWidth: 1, borderColor: '#e5e7eb',
  },
  metaChipText: { fontSize: 11, color: '#6b7280', fontWeight: '500' },
  soldBy: { fontSize: 11, color: '#9ca3af', marginLeft: 'auto' },
  emptyContainer: { alignItems: 'center', padding: 48 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#0c1220' },
  emptySub: { fontSize: 13, color: '#6b7280', marginTop: 4 },
});
