import React, { useCallback, useState } from 'react';
import {
  Alert, RefreshControl, ScrollView, StyleSheet, Text,
  TouchableOpacity, View, useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { getSyncStatus, syncNow, type SyncStatus } from '../lib/sync-engine';
import { colorTokens, typographyTokens } from '../theme/tokens';
import { formatNaira } from '@autostock/core';
import { query, getLowStockThreshold } from '../lib/db';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

interface EmployeeStats {
  salesToday: number;
  revenueToday: number;
  salesThisWeek: number;
  lowStockCount: number;
}

interface RecentSale {
  id: string;
  customer_name: string | null;
  total_amount: number;
  created_at: string;
  payment_method: string;
}

function getGreeting(name: string): string {
  const hour = new Date().getHours();
  const first = name.split(' ')[0];
  if (hour < 12) return `Good morning, ${first}`;
  if (hour < 17) return `Good afternoon, ${first}`;
  return `Good evening, ${first}`;
}

export function EmployeeHomeScreen({ navigation }: any) {
  const { businessName, user, businessId } = useAuth();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const isTablet = width >= 768;
  const gridCols = (isTablet && isLandscape) || width >= 1024 ? 4 : isTablet ? 2 : 2;
  const cardW = gridCols === 4 ? '22.5%' : '47%';
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(getSyncStatus());
  const [refreshing, setRefreshing] = useState(false);
  const [stats, setStats] = useState<EmployeeStats>({
    salesToday: 0, revenueToday: 0, salesThisWeek: 0, lowStockCount: 0,
  });
  const [recentSales, setRecentSales] = useState<RecentSale[]>([]);

  const loadData = useCallback(async () => {
    if (!user) return;
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const todayIso = today.toISOString();

      const weekAgo = new Date();
      weekAgo.setDate(weekAgo.getDate() - 7);
      weekAgo.setHours(0, 0, 0, 0);
      const weekIso = weekAgo.toISOString();

      const salesTodayRows = await query<{ count: number; total: number }>(
        'SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as total FROM sales WHERE created_by = ? AND created_at >= ?',
        [user.id, todayIso]
      );
      const returnsTodayRows = await query<{ total_refund: number }>(
        `SELECT COALESCE(SUM(sr.total_refund), 0) as total_refund
         FROM sale_returns sr
         JOIN sales s ON s.id = sr.sale_id
         WHERE s.created_by = ? AND s.created_at >= ?`,
        [user.id, todayIso]
      );
      const salesWeekRows = await query<{ count: number }>(
        'SELECT COUNT(*) as count FROM sales WHERE created_by = ? AND created_at >= ?',
        [user.id, weekIso]
      );

      let lowStockCount = 0;
      if (businessId) {
        const lowStockRows = await query<{ count: number }>(
          `SELECT COUNT(*) as count FROM product_variants v JOIN products p ON p.id = v.product_id
       WHERE v.business_id = ? AND COALESCE(v.is_active, 1) = 1 AND p.is_active = 1
         AND COALESCE(v.quantity, 0) BETWEEN 1 AND ?`,
          [businessId, getLowStockThreshold(businessId)]
        );
        lowStockCount = lowStockRows[0]?.count || 0;
      }

      const recentSalesRows = await query<RecentSale>(
        'SELECT id, customer_name, total as total_amount, created_at, payment_method FROM sales WHERE created_by = ? ORDER BY created_at DESC LIMIT 5',
        [user.id]
      );

      const grossRevenue = salesTodayRows[0]?.total || 0;
      const totalReturns = returnsTodayRows[0]?.total_refund || 0;

      setStats({
        salesToday: salesTodayRows[0]?.count || 0,
        revenueToday: Math.max(0, grossRevenue - totalReturns),
        salesThisWeek: salesWeekRows[0]?.count || 0,
        lowStockCount,
      });
      setRecentSales(recentSalesRows);
    } catch (error) {
      console.error('[EmployeeHome] Failed to load data:', error);
    }
  }, [user, businessId]);

  const loadStatus = useCallback(() => setSyncStatus(getSyncStatus()), []);

  useFocusEffect(useCallback(() => {
    loadStatus();
    loadData();
  }, [loadStatus, loadData]));

  const handleSync = async () => {
    const result = await syncNow({ reason: 'manual', forcePull: true });
    loadStatus();
    await loadData();
    if (!result.success && result.error && result.error !== 'Sync already in progress') {
      Alert.alert('Sync didn’t finish', result.error);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await handleSync();
    setRefreshing(false);
  };

  const syncDotColor = syncStatus.pendingCount > 0 ? colorTokens.warning : colorTokens.success;

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.container, isTablet && { paddingHorizontal: 32 }]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colorTokens.brandPrimary]} />}
    >
      {/* Header */}
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Text style={styles.greeting}>{getGreeting(user?.full_name || 'there')}</Text>
          <Text style={styles.businessName}>{businessName || 'My Business'}</Text>
        </View>
        <TouchableOpacity style={styles.syncPill} onPress={handleSync} activeOpacity={0.7}>
          <View style={[styles.syncDot, { backgroundColor: syncDotColor }]} />
          <Text style={styles.syncText}>
            {syncStatus.pendingCount > 0 ? `${syncStatus.pendingCount} pending` : 'Synced'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Primary CTA */}
      <TouchableOpacity
        style={styles.newSaleBtn}
        onPress={() => navigation.navigate('NewSale')}
        activeOpacity={0.85}
      >
        <Ionicons name="add-circle" size={26} color="#fff" />
        <Text style={styles.newSaleBtnText}>New sale</Text>
        <Ionicons name="chevron-forward" size={20} color="rgba(255,255,255,0.7)" style={styles.newSaleChevron} />
      </TouchableOpacity>

      {/* Stats */}
      <View style={styles.statsRow}>
        <StatCard
          icon="receipt-outline"
          value={String(stats.salesToday)}
          label="Sales today"
          color={colorTokens.brandPrimary}
          width={cardW}
        />
        <StatCard
          icon="cash-outline"
          value={formatNaira(stats.revenueToday)}
          label="Taken today"
          color="#2F6529"
          width={cardW}
        />
        <StatCard
          icon="bar-chart-outline"
          value={String(stats.salesThisWeek)}
          label="This week"
          color="#151513"
          width={cardW}
        />
      </View>

      {/* Quick Actions */}
      <Text style={styles.sectionTitle}>Quick access</Text>
      <View style={[styles.quickRow, { gap: 10 }]}>
        <QuickAction icon="cube-outline" label="Parts" onPress={() => navigation.navigate('Products')} cardWidth={cardW} />
        <QuickAction icon="receipt-outline" label="My sales" onPress={() => navigation.navigate('History', { filterByEmployee: true })} cardWidth={cardW} />
        <QuickAction icon="people-outline" label="Customers" onPress={() => navigation.navigate('Customers')} cardWidth={cardW} />
      </View>

      {/* Recent Sales */}
      {recentSales.length > 0 && (
        <>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Recent sales</Text>
            <TouchableOpacity onPress={() => navigation.navigate('History', { filterByEmployee: true })}>
              <Text style={styles.seeAll}>See all</Text>
            </TouchableOpacity>
          </View>
          {recentSales.map((sale) => (
            <TouchableOpacity
              key={sale.id}
              style={styles.saleRow}
              onPress={() => navigation.navigate('SaleDetail', { saleId: sale.id })}
              activeOpacity={0.7}
            >
              <View style={styles.saleIconShell}>
                <Ionicons name="receipt-outline" size={16} color={colorTokens.brandPrimary} />
              </View>
              <View style={styles.saleInfo}>
                <Text style={styles.saleName}>{sale.customer_name || 'Walk-in Customer'}</Text>
                <Text style={styles.saleMeta}>
                  {new Date(sale.created_at).toLocaleDateString('en-NG', {
                    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
                  })} · {sale.payment_method}
                </Text>
              </View>
              <Text style={styles.saleAmount}>{formatNaira(sale.total_amount)}</Text>
            </TouchableOpacity>
          ))}
        </>
      )}

      {recentSales.length === 0 && (
        <View style={styles.emptyState}>
          <Ionicons name="receipt-outline" size={40} color={colorTokens.textDim} />
          <Text style={styles.emptyText}>No sales yet today</Text>
          <Text style={styles.emptySubtext}>Tap "New Sale" to record your first sale</Text>
        </View>
      )}

      {/* Low Stock Alert */}
      {stats.lowStockCount > 0 && (
        <TouchableOpacity style={styles.alertCard} onPress={() => navigation.navigate('Products')} activeOpacity={0.8}>
          <View style={styles.alertIcon}>
            <Ionicons name="warning-outline" size={18} color="#D97F06" />
          </View>
          <View style={styles.alertInfo}>
            <Text style={styles.alertTitle}>{stats.lowStockCount} {stats.lowStockCount === 1 ? 'size is' : 'sizes are'} running low</Text>
            <Text style={styles.alertSub}>Tap to see which parts</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colorTokens.textMuted} />
        </TouchableOpacity>
      )}

      <View style={{ height: 32 }} />
    </ScrollView>
  );
}

function StatCard({
  icon, value, label, color, width,
}: {
  icon: IoniconName; value: string; label: string; color: string; width: string;
}) {
  return (
    <View style={[styles.statCard, { width: width as any }]}>
      <View style={[styles.statIconShell, { backgroundColor: color + '18' }]}>
        <Ionicons name={icon} size={16} color={color} />
      </View>
      <Text style={[styles.statValue, { color }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function QuickAction({
  icon, label, onPress, cardWidth,
}: {
  icon: IoniconName; label: string; onPress: () => void; cardWidth: string;
}) {
  return (
    <TouchableOpacity
      style={[styles.quickCard, { width: cardWidth as any }]}
      onPress={onPress}
      activeOpacity={0.75}
    >
      <View style={styles.quickIconShell}>
        <Ionicons name={icon} size={20} color={colorTokens.brandPrimary} />
      </View>
      <Text style={styles.quickLabel}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: colorTokens.surfaceBg },
  container: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 40 },

  // Header
  headerRow: {
    flexDirection: 'row', alignItems: 'flex-start',
    justifyContent: 'space-between', marginBottom: 20,
  },
  headerLeft: { flex: 1, marginRight: 12 },
  greeting: {
    fontSize: 22, fontWeight: '800', color: colorTokens.textPrimary, letterSpacing: -0.5,
  },
  businessName: {
    fontSize: typographyTokens.meta, color: colorTokens.textMuted, marginTop: 3, fontWeight: '500',
  },
  syncPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colorTokens.panelSurface,
    borderWidth: 1, borderColor: colorTokens.borderDefault,
    borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6,
  },
  syncDot: { width: 8, height: 8, borderRadius: 4 },
  syncText: { fontSize: 11, fontWeight: '700', color: colorTokens.textPrimary },

  // New Sale CTA
  newSaleBtn: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: colorTokens.brandPrimary,
    borderRadius: 6, paddingVertical: 18, paddingHorizontal: 20,
    marginBottom: 20,
    shadowColor: colorTokens.brandPrimary, shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 10, elevation: 6,
  },
  newSaleBtnText: {
    fontSize: 17, fontWeight: '800', color: '#fff', marginLeft: 10, flex: 1,
  },
  newSaleChevron: { marginLeft: 'auto' },

  // Stats
  statsRow: {
    flexDirection: 'row', gap: 10, marginBottom: 24, flexWrap: 'wrap',
  },
  statCard: {
    flex: 1, minWidth: 90,
    backgroundColor: colorTokens.panelSurface,
    borderRadius: 6, borderWidth: 1, borderColor: colorTokens.borderDefault,
    paddingVertical: 14, paddingHorizontal: 12,
  },
  statIconShell: {
    width: 30, height: 30, borderRadius: 4,
    alignItems: 'center', justifyContent: 'center', marginBottom: 8,
  },
  statValue: {
    fontSize: 18, fontWeight: '800', marginBottom: 2,
  },
  statLabel: {
    fontSize: 11, color: colorTokens.textMuted, fontWeight: '600',
  },

  // Quick actions
  sectionTitle: {
    fontSize: typographyTokens.heading, fontWeight: '700',
    color: colorTokens.textPrimary, marginBottom: 10,
  },
  sectionHeader: {
    flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', marginBottom: 10, marginTop: 4,
  },
  seeAll: { fontSize: typographyTokens.body, color: colorTokens.brandPrimary, fontWeight: '600' },
  quickRow: {
    flexDirection: 'row', flexWrap: 'wrap', marginBottom: 24,
  },
  quickCard: {
    backgroundColor: colorTokens.panelSurface,
    borderRadius: 6, borderWidth: 1, borderColor: colorTokens.borderDefault,
    paddingVertical: 14, paddingHorizontal: 12,
    alignItems: 'center', gap: 6,
  },
  quickIconShell: {
    width: 42, height: 42, borderRadius: 6, backgroundColor: '#F2F1EE',
    alignItems: 'center', justifyContent: 'center',
  },
  quickLabel: {
    fontSize: 12, fontWeight: '700', color: colorTokens.textPrimary, textAlign: 'center',
  },

  // Recent sales
  saleRow: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: colorTokens.panelSurface,
    borderRadius: 6, borderWidth: 1, borderColor: colorTokens.borderDefault,
    paddingHorizontal: 14, paddingVertical: 12, marginBottom: 8,
  },
  saleIconShell: {
    width: 34, height: 34, borderRadius: 5, backgroundColor: '#F2F1EE',
    alignItems: 'center', justifyContent: 'center', marginRight: 12,
  },
  saleInfo: { flex: 1 },
  saleName: { fontSize: typographyTokens.body, fontWeight: '600', color: colorTokens.textPrimary },
  saleMeta: { fontSize: 11, color: colorTokens.textMuted, marginTop: 2 },
  saleAmount: {
    fontSize: typographyTokens.body, fontWeight: '800',
    color: colorTokens.brandPrimary, marginLeft: 10,
  },

  // Empty state
  emptyState: {
    alignItems: 'center', paddingVertical: 40, paddingHorizontal: 24,
    marginBottom: 16,
  },
  emptyText: {
    fontSize: typographyTokens.heading, fontWeight: '700',
    color: colorTokens.textMuted, marginTop: 12,
  },
  emptySubtext: {
    fontSize: typographyTokens.meta, color: colorTokens.textDim,
    marginTop: 6, textAlign: 'center',
  },

  // Alert
  alertCard: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#FDF5E6', borderRadius: 6,
    borderWidth: 1, borderColor: '#EFB451',
    paddingHorizontal: 14, paddingVertical: 12, marginTop: 8,
  },
  alertIcon: {
    width: 34, height: 34, borderRadius: 5, backgroundColor: '#FDF5E6',
    alignItems: 'center', justifyContent: 'center', marginRight: 12,
  },
  alertInfo: { flex: 1 },
  alertTitle: { fontSize: typographyTokens.body, fontWeight: '700', color: '#8F5207' },
  alertSub: { fontSize: 11, color: '#8F5207', marginTop: 2 },
});
