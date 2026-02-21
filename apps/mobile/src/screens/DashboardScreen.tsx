import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, useWindowDimensions, Alert,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { query, getOne } from '../lib/db';
import { formatNaira } from '../lib/currency';
import { syncNow, getSyncStatus, type SyncStatus } from '../lib/sync-engine';

export function DashboardScreen({ navigation }: any) {
  const { businessId, businessName, user, isOffline } = useAuth();
  const [todaySales, setTodaySales] = useState(0);
  const [todayRevenue, setTodayRevenue] = useState(0);
  const [productCount, setProductCount] = useState(0);
  const [lowStock, setLowStock] = useState(0);
  const [todayProfit, setTodayProfit] = useState(0);
  const [negativeStock, setNegativeStock] = useState(0);
  const [outstandingCreditCustomers, setOutstandingCreditCustomers] = useState(0);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [employeeBreakdown, setEmployeeBreakdown] = useState<{ name: string; salesCount: number; revenue: number }[]>([]);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const loadData = useCallback(() => {
    if (!businessId) return;
    const today = new Date().toISOString().slice(0, 10);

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
       WHERE s.business_id = ? AND date(s.created_at) = ?`,
      [businessId, businessId, businessId, today]
    );
    setTodaySales(salesRow?.c ?? 0);
    setTodayRevenue(salesRow?.t ?? 0);

    const profitRow = getOne<{ p: number }>(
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
       SELECT COALESCE(SUM(
         CASE
           WHEN vs.sale_id IS NOT NULL THEN 0
           ELSE
             (CASE WHEN (COALESCE(si.subtotal, 0) - COALESCE(ri.returned_subtotal, 0)) > 0 THEN (COALESCE(si.subtotal, 0) - COALESCE(ri.returned_subtotal, 0)) ELSE 0 END)
             -
             (CASE WHEN (COALESCE(si.cost_total, 0) - COALESCE(ri.returned_cost_total, 0)) > 0 THEN (COALESCE(si.cost_total, 0) - COALESCE(ri.returned_cost_total, 0)) ELSE 0 END)
         END
       ), 0) as p
       FROM sale_items si
       JOIN sales s ON si.sale_id = s.id
       LEFT JOIN return_item_totals ri ON ri.sale_item_id = si.id
       LEFT JOIN void_sales vs ON vs.sale_id = s.id
       WHERE s.business_id = ? AND date(s.created_at) = ?`,
      [businessId, businessId, businessId, today]
    );
    setTodayProfit(profitRow?.p ?? 0);

    const pcRow = getOne<{ c: number }>('SELECT COUNT(*) as c FROM products WHERE business_id = ? AND is_active = 1', [businessId]);
    setProductCount(pcRow?.c ?? 0);

    const lsRow = getOne<{ c: number }>('SELECT COUNT(*) as c FROM products WHERE business_id = ? AND is_active = 1 AND quantity < 50 AND quantity >= 0', [businessId]);
    setLowStock(lsRow?.c ?? 0);

    const nsRow = getOne<{ c: number }>(
      'SELECT COUNT(*) as c FROM product_variants WHERE business_id = ? AND is_active = 1 AND quantity < 0',
      [businessId]
    );
    setNegativeStock(nsRow?.c ?? 0);

    const outstandingRow = getOne<{ c: number }>(
      'SELECT COUNT(*) as c FROM customers WHERE business_id = ? AND is_active = 1 AND COALESCE(credit_balance, 0) > 0',
      [businessId]
    );
    setOutstandingCreditCustomers(outstandingRow?.c ?? 0);

    // Employee sales breakdown (owner only)
    if (user?.role === 'owner') {
      const weekStart = new Date();
      weekStart.setDate(weekStart.getDate() - weekStart.getDay());
      weekStart.setHours(0, 0, 0, 0);
      const weekEnd = new Date();
      weekEnd.setHours(23, 59, 59, 999);
      const empRows = query<{ name: string; salesCount: number; revenue: number }>(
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
          COALESCE(s.created_by_name, 'Unknown') as name,
          COALESCE(SUM(CASE WHEN vs.sale_id IS NULL THEN 1 ELSE 0 END), 0) as salesCount,
          COALESCE(SUM(
            CASE
              WHEN vs.sale_id IS NOT NULL THEN 0
              WHEN (COALESCE(s.total, 0) - COALESCE(rt.refunded_total, 0)) > 0 THEN (COALESCE(s.total, 0) - COALESCE(rt.refunded_total, 0))
              ELSE 0
            END
          ), 0) as revenue
         FROM sales s
         LEFT JOIN refund_totals rt ON rt.sale_id = s.id
         LEFT JOIN void_sales vs ON vs.sale_id = s.id
         WHERE s.business_id = ?
           AND datetime(s.created_at) >= datetime(?)
           AND datetime(s.created_at) <= datetime(?)
         GROUP BY s.created_by
         ORDER BY revenue DESC`,
        [businessId, businessId, businessId, weekStart.toISOString(), weekEnd.toISOString()]
      );
      setEmployeeBreakdown(empRows);
    }

    setSyncStatus(getSyncStatus());
  }, [businessId, user]);

  useFocusEffect(useCallback(() => { loadData(); }, [loadData]));

  const onRefresh = async () => {
    setRefreshing(true);
    const result = await syncNow().catch((e: any) => ({ success: false, error: e?.message || 'Sync failed' }));
    if (result.success) {
      Alert.alert('Sync Complete', 'All data synced successfully');
    } else if (result.error && result.error !== 'Sync already in progress') {
      Alert.alert('Sync Failed', result.error);
    }
    loadData();
    setRefreshing(false);
  };

  const timeGreeting = () => {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.container, isTablet && styles.containerTablet]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#0b6ef9']} />}
    >
      {isOffline && (
        <View style={styles.offlineBanner}>
          <Text style={styles.offlineIcon}>📡</Text>
          <Text style={styles.offlineText}>Offline mode — changes will sync when connected</Text>
        </View>
      )}

      {/* Greeting */}
      <View style={styles.greetingArea}>
        <View>
          <Text style={styles.greeting}>{timeGreeting()},</Text>
          <Text style={styles.userName}>{user?.full_name}</Text>
        </View>
        <View style={styles.businessBadge}>
          <Text style={styles.businessIcon}>🏪</Text>
          <Text style={styles.businessLabel} numberOfLines={1}>{businessName}</Text>
        </View>
      </View>

      {/* Stats Grid */}
      <View style={[styles.grid, isTablet && styles.gridTablet]}>
        <StatCard icon="💰" label="Today's Sales" value={String(todaySales)} accent="#0b6ef9" bg="#eef4ff" />
        <StatCard icon="📈" label="Revenue" value={formatNaira(todayRevenue)} accent="#059669" bg="#ecfdf5" />
        <StatCard icon="💵" label="Profit" value={formatNaira(todayProfit)} accent="#059669" bg="#ecfdf5" />
        <StatCard icon="📦" label="Products" value={String(productCount)} accent="#7c3aed" bg="#f3f0ff" />
        <StatCard icon="⚠️" label="Low Stock" value={String(lowStock)} accent="#d97706" bg="#fffbeb" />
        <StatCard icon="🔴" label="Negative" value={String(negativeStock)} accent="#ef4444" bg="#fef2f2" />
      </View>

      {/* Negative stock alert */}
      {negativeStock > 0 && (
        <TouchableOpacity style={styles.alertCard} onPress={() => navigation.navigate('Reconciliation')} activeOpacity={0.7}>
          <View style={styles.alertLeft}>
            <Text style={styles.alertIcon}>🔴</Text>
            <View>
              <Text style={styles.alertTitle}>{negativeStock} variant(s) with negative stock</Text>
              <Text style={styles.alertSub}>Tap to review and fix stock counts</Text>
            </View>
          </View>
          <Text style={styles.alertArrow}>→</Text>
        </TouchableOpacity>
      )}

      <TouchableOpacity
        style={styles.creditCard}
        onPress={() => navigation.navigate('Customers', { filter: 'outstanding-credit' })}
        activeOpacity={0.7}
      >
        <Text style={styles.creditLabel}>Customers With Outstanding Credit</Text>
        <Text style={styles.creditValue}>{outstandingCreditCustomers}</Text>
      </TouchableOpacity>

      {/* Quick Actions */}
      <Text style={styles.sectionTitle}>Quick Actions</Text>
      <View style={[styles.actionsRow, isTablet && { gap: 16 }]}>
        <TouchableOpacity style={styles.actionCard} onPress={() => navigation.navigate('NewSale')} activeOpacity={0.7}>
          <Text style={styles.actionIcon}>🛒</Text>
          <Text style={styles.actionLabel}>New Sale</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.actionCard} onPress={() => navigation.navigate('Products')} activeOpacity={0.7}>
          <Text style={styles.actionIcon}>➕</Text>
          <Text style={styles.actionLabel}>Add Product</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.actionCard} onPress={() => navigation.navigate('History')} activeOpacity={0.7}>
          <Text style={styles.actionIcon}>📋</Text>
          <Text style={styles.actionLabel}>View Sales</Text>
        </TouchableOpacity>
      </View>

      {/* Employee Sales Breakdown (owner only) */}
      {user?.role === 'owner' && employeeBreakdown.length > 0 && (
        <View style={styles.empCard}>
          <Text style={styles.empTitle}>Employee Sales (Week)</Text>
          <Text style={styles.empSubtitle}>Sales breakdown by team member</Text>
          {employeeBreakdown.map((emp) => (
            <View key={emp.name} style={styles.empRow}>
              <View>
                <Text style={styles.empName}>{emp.name}</Text>
                <Text style={styles.empSales}>{emp.salesCount} sales</Text>
              </View>
              <Text style={styles.empRevenue}>{formatNaira(emp.revenue)}</Text>
            </View>
          ))}
        </View>
      )}

      {/* Sync Status */}
      {syncStatus && (
        <View style={styles.syncCard}>
          <View style={styles.syncHeader}>
            <Text style={styles.syncTitle}>Sync Status</Text>
            <View style={[
              styles.syncDot,
              { backgroundColor: syncStatus.pendingCount === 0 ? '#22c55e' : '#f59e0b' },
            ]} />
          </View>
          <View style={styles.syncDetails}>
            <View style={styles.syncStat}>
              <Text style={styles.syncStatValue}>{syncStatus.pendingCount}</Text>
              <Text style={styles.syncStatLabel}>Pending</Text>
            </View>
            <View style={styles.syncStat}>
              <Text style={styles.syncStatValue}>{syncStatus.failedCount}</Text>
              <Text style={styles.syncStatLabel}>Failed</Text>
            </View>
            <View style={styles.syncStat}>
              <Text style={styles.syncStatValue}>
                {syncStatus.lastSyncAt ? new Date(syncStatus.lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Never'}
              </Text>
              <Text style={styles.syncStatLabel}>Last Sync</Text>
            </View>
          </View>
          <TouchableOpacity style={styles.syncButton} onPress={onRefresh} activeOpacity={0.7}>
            <Text style={styles.syncButtonText}>🔄 Sync Now</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={{ height: 24 }} />
    </ScrollView>
  );
}

function StatCard({ icon, label, value, accent, bg }: { icon: string; label: string; value: string; accent: string; bg: string }) {
  return (
    <View style={[styles.stat, { backgroundColor: bg }]}>
      <Text style={styles.statIcon}>{icon}</Text>
      <Text style={[styles.statValue, { color: accent }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#f0f4fa' },
  container: { padding: 16, paddingBottom: 32 },
  containerTablet: { paddingHorizontal: 32 },
  offlineBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#fef3c7', padding: 12, borderRadius: 12, marginBottom: 16,
    borderWidth: 1, borderColor: '#fde68a',
  },
  offlineIcon: { fontSize: 16 },
  offlineText: { color: '#92400e', fontSize: 13, fontWeight: '500', flex: 1 },
  greetingArea: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start',
    marginBottom: 20,
  },
  greeting: { fontSize: 15, color: '#6b7280' },
  userName: { fontSize: 24, fontWeight: '800', color: '#0c1220', letterSpacing: -0.5 },
  businessBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#fff', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6,
    maxWidth: 160,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1,
  },
  businessIcon: { fontSize: 14 },
  businessLabel: { fontSize: 12, fontWeight: '600', color: '#374151' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  gridTablet: { gap: 16 },
  stat: {
    width: '47%', borderRadius: 16, padding: 14, minHeight: 90,
    justifyContent: 'space-between',
  },
  statIcon: { fontSize: 24, marginBottom: 8 },
  statValue: { fontSize: 22, fontWeight: '800', letterSpacing: -0.5 },
  statLabel: { fontSize: 12, color: '#6b7280', marginTop: 2, fontWeight: '500' },
  alertCard: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#fff', borderRadius: 14, padding: 16, marginTop: 16,
    borderLeftWidth: 4, borderLeftColor: '#ef4444',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1,
  },
  alertLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  alertIcon: { fontSize: 20 },
  alertTitle: { fontSize: 14, fontWeight: '700', color: '#0c1220' },
  alertSub: { fontSize: 12, color: '#6b7280', marginTop: 2 },
  alertArrow: { fontSize: 18, color: '#9ca3af' },
  creditCard: {
    marginTop: 12,
    backgroundColor: '#fff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#dbeafe',
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 1,
  },
  creditLabel: { fontSize: 13, color: '#1e293b', fontWeight: '600' },
  creditValue: { fontSize: 22, color: '#0b6ef9', fontWeight: '800' },
  sectionTitle: {
    fontSize: 16, fontWeight: '700', color: '#0c1220', marginTop: 24, marginBottom: 12,
  },
  actionsRow: { flexDirection: 'row', gap: 12 },
  actionCard: {
    flex: 1, backgroundColor: '#fff', borderRadius: 14, padding: 16,
    alignItems: 'center', gap: 8,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1,
  },
  actionIcon: { fontSize: 28 },
  actionLabel: { fontSize: 12, fontWeight: '600', color: '#374151' },
  syncCard: {
    backgroundColor: '#fff', borderRadius: 16, padding: 18, marginTop: 20,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1,
  },
  syncHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  syncTitle: { fontSize: 15, fontWeight: '700', color: '#0c1220' },
  syncDot: { width: 10, height: 10, borderRadius: 5 },
  syncDetails: { flexDirection: 'row', gap: 16, marginBottom: 14 },
  syncStat: { flex: 1, alignItems: 'center' },
  syncStatValue: { fontSize: 16, fontWeight: '700', color: '#0c1220' },
  syncStatLabel: { fontSize: 11, color: '#6b7280', marginTop: 2 },
  syncButton: {
    backgroundColor: '#0b6ef9', borderRadius: 12, paddingVertical: 12,
    alignItems: 'center',
  },
  syncButtonText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  empCard: {
    backgroundColor: '#fff', borderRadius: 16, padding: 18, marginTop: 20,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1,
  },
  empTitle: { fontSize: 15, fontWeight: '700', color: '#0c1220' },
  empSubtitle: { fontSize: 12, color: '#6b7280', marginBottom: 14 },
  empRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingVertical: 10, borderTopWidth: 1, borderTopColor: '#f3f4f6',
  },
  empName: { fontSize: 14, fontWeight: '600', color: '#0c1220' },
  empSales: { fontSize: 12, color: '#6b7280', marginTop: 2 },
  empRevenue: { fontSize: 14, fontWeight: '700', color: '#0c1220' },
});
