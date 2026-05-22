import React, { useCallback, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { getSyncStatus, syncNow, type SyncStatus } from '../lib/sync-engine';
import { colorTokens, typographyTokens } from '../theme/tokens';
import { formatNaira } from '@autostock/core';
import { query } from '../lib/db';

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

export function EmployeeHomeScreen({ navigation }: any) {
  const { businessName, user, businessId } = useAuth();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const isTablet = width >= 768;
  const gridCols = (isTablet && isLandscape) || width >= 1024 ? 4 : isTablet ? 2 : 2;
  const cardW = gridCols === 4 ? '22.5%' : '47%';
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(getSyncStatus());
  const [refreshing, setRefreshing] = useState(false);
  const [stats, setStats] = useState<EmployeeStats>({ salesToday: 0, revenueToday: 0, salesThisWeek: 0, lowStockCount: 0 });
  const [recentSales, setRecentSales] = useState<RecentSale[]>([]);

  const loadData = useCallback(async () => {
    if (!user) {
      console.log('[EmployeeHome] No user, skipping data load');
      return;
    }

    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const todayIso = today.toISOString();

      const weekAgo = new Date();
      weekAgo.setDate(weekAgo.getDate() - 7);
      weekAgo.setHours(0, 0, 0, 0);
      const weekIso = weekAgo.toISOString();

      // Get employee's sales stats
      const salesTodayRows = await query<{ count: number; total: number }>(
        'SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as total FROM sales WHERE created_by = ? AND created_at >= ?',
        [user.id, todayIso]
      );

      // Get returns for employee's sales today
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

      // Get low stock count (only if business is available)
      let lowStockCount = 0;
      if (businessId) {
        const lowStockRows = await query<{ count: number }>(
          'SELECT COUNT(*) as count FROM products WHERE business_id = ? AND is_active = 1 AND quantity < 50 AND quantity >= 0',
          [businessId]
        );
        lowStockCount = lowStockRows[0]?.count || 0;
      }

      // Get recent sales
      const recentSalesRows = await query<RecentSale>(
        'SELECT id, customer_name, total as total_amount, created_at, payment_method FROM sales WHERE created_by = ? ORDER BY created_at DESC LIMIT 3',
        [user.id]
      );

      const grossRevenue = salesTodayRows[0]?.total || 0;
      const totalReturns = returnsTodayRows[0]?.total_refund || 0;
      const netRevenue = Math.max(0, grossRevenue - totalReturns);

      setStats({
        salesToday: salesTodayRows[0]?.count || 0,
        revenueToday: netRevenue,
        salesThisWeek: salesWeekRows[0]?.count || 0,
        lowStockCount,
      });

      setRecentSales(recentSalesRows);
    } catch (error) {
      console.error('[EmployeeHome] Failed to load data:', error);
      // Don't throw, just show what we can
    }
  }, [user, businessId]);

  const loadStatus = useCallback(() => {
    setSyncStatus(getSyncStatus());
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadStatus();
      loadData();
    }, [loadStatus, loadData])
  );

  const handleSync = async () => {
    const result = await syncNow({ reason: 'manual', forcePull: true });
    loadStatus();
    await loadData();
    if (!result.success && result.error && result.error !== 'Sync already in progress') {
      Alert.alert('Sync Failed', result.error);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await handleSync();
    setRefreshing(false);
  };

  const openCustomers = () => {
    navigation.navigate('Customers');
  };

  const openOutstandingCredit = () => {
    navigation.navigate('Customers', { filter: 'outstanding-credit' });
  };

  const openNewSale = () => {
    navigation.navigate('NewSale');
  };

  const openProducts = () => {
    navigation.navigate('Products');
  };

  const openMySales = () => {
    navigation.navigate('History', { filterByEmployee: true });
  };

  const openSaleDetail = (saleId: string) => {
    navigation.navigate('SaleDetail', { saleId });
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.container, { paddingTop: 16, paddingBottom: 40 }]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colorTokens.brandPrimary]} />}
    >
      <View style={styles.headerRow}>
        <Text style={styles.title}>Employee Dashboard</Text>
        <View style={styles.syncPill}>
          <View style={[styles.syncPillDot, { backgroundColor: syncStatus.pendingCount > 0 ? colorTokens.warning : colorTokens.success }]} />
          <Text style={styles.syncPillText}>{syncStatus.pendingCount > 0 ? `${syncStatus.pendingCount} pending` : 'Synced'}</Text>
        </View>
      </View>
      <Text style={styles.subtitle}>{businessName || 'My Business'}</Text>

      {/* Stats Row */}
      <View style={styles.statsRow}>
        <View style={styles.statCard}>
          <Text style={styles.statValue}>{stats.salesToday}</Text>
          <Text style={styles.statLabel}>Sales Today</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statValue}>{formatNaira(stats.revenueToday)}</Text>
          <Text style={styles.statLabel}>Revenue Today</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statValue}>{stats.salesThisWeek}</Text>
          <Text style={styles.statLabel}>This Week</Text>
        </View>
      </View>

      {/* Quick Actions */}
      <Text style={styles.sectionTitle}>Quick Actions</Text>
      <View style={[styles.quickGrid, { gap: gridCols > 2 ? 10 : 12 }]}>
        <QuickAction icon="add-circle-outline" title="New Sale" subtitle="Create a sale" onPress={openNewSale} primary cardWidth={cardW} />
        <QuickAction icon="search-outline" title="Products" subtitle="Search stock" onPress={openProducts} cardWidth={cardW} />
        <QuickAction icon="receipt-outline" title="My Sales" subtitle="View history" onPress={openMySales} cardWidth={cardW} />
      </View>

      {/* Recent Sales */}
      {recentSales.length > 0 && (
        <>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Recent Sales</Text>
            <TouchableOpacity onPress={openMySales}>
              <Text style={styles.seeAllLink}>See all</Text>
            </TouchableOpacity>
          </View>
          {recentSales.map((sale) => (
            <TouchableOpacity key={sale.id} style={styles.saleCard} onPress={() => openSaleDetail(sale.id)} activeOpacity={0.7}>
              <View style={styles.saleCardLeft}>
                <Text style={styles.saleCustomer}>{sale.customer_name || 'Walk-in Customer'}</Text>
                <Text style={styles.saleMeta}>
                  {new Date(sale.created_at).toLocaleDateString('en-NG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · {sale.payment_method}
                </Text>
              </View>
              <Text style={styles.saleAmount}>{formatNaira(sale.total_amount)}</Text>
            </TouchableOpacity>
          ))}
        </>
      )}

      {/* Low Stock Alert */}
      {stats.lowStockCount > 0 && (
        <TouchableOpacity style={styles.alertCard} onPress={openProducts} activeOpacity={0.8}>
          <View style={styles.alertIconShell}>
            <Ionicons name="warning-outline" size={18} color={colorTokens.warning} />
          </View>
          <View style={styles.alertContent}>
            <Text style={styles.alertTitle}>{stats.lowStockCount} Low Stock Items</Text>
            <Text style={styles.alertSubtitle}>Products running low</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={colorTokens.textMuted} />
        </TouchableOpacity>
      )}

    </ScrollView>
  );
}

function QuickAction({
  icon,
  title,
  subtitle,
  onPress,
  primary,
  cardWidth,
}: {
  icon: IoniconName;
  title: string;
  subtitle: string;
  onPress: () => void;
  primary?: boolean;
  cardWidth?: string;
}) {
  return (
    <TouchableOpacity
      style={[styles.actionCard, primary && styles.actionCardPrimary, cardWidth ? { width: cardWidth as any } : null]}
      onPress={onPress}
      activeOpacity={0.8}
    >
      <View style={[styles.actionIconShell, primary && styles.actionIconShellPrimary]}>
        <Ionicons name={icon} size={20} color={primary ? '#ffffff' : colorTokens.brandPrimary} style={styles.actionIcon} />
      </View>
      <Text style={[styles.actionTitle, primary && styles.actionTitlePrimary]}>{title}</Text>
      <Text style={[styles.actionSubtitle, primary && styles.actionSubtitlePrimary]}>{subtitle}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: colorTokens.surfaceBg },
  container: { paddingHorizontal: 24 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: typographyTokens.sectionHeading,
    fontWeight: '700',
    color: colorTokens.textPrimary,
  },
  syncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colorTokens.panelSurface,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  syncPillDot: { width: 8, height: 8, borderRadius: 4 },
  syncPillText: {
    fontSize: typographyTokens.meta,
    fontWeight: '700',
    color: colorTokens.textPrimary,
  },
  subtitle: {
    fontSize: typographyTokens.body,
    color: colorTokens.textMuted,
    marginTop: 4,
    marginBottom: 16,
    fontWeight: '500',
  },
  statsRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 20,
  },
  statCard: {
    flex: 1,
    backgroundColor: colorTokens.panelSurface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    paddingVertical: 16,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  statValue: {
    fontSize: 20,
    fontWeight: '700',
    color: colorTokens.brandPrimary,
    marginBottom: 4,
  },
  statLabel: {
    fontSize: typographyTokens.meta,
    color: colorTokens.textMuted,
    fontWeight: '600',
    textAlign: 'center',
  },
  quickGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 20,
  },
  sectionTitle: {
    fontSize: typographyTokens.heading,
    fontWeight: '700',
    color: colorTokens.textPrimary,
    marginTop: 4,
    marginBottom: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
    marginBottom: 12,
  },
  seeAllLink: {
    fontSize: typographyTokens.body,
    color: colorTokens.brandPrimary,
    fontWeight: '600',
  },
  actionCard: {
    width: '47%',
    minHeight: 120,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    backgroundColor: colorTokens.panelSurface,
    paddingHorizontal: 14,
    paddingVertical: 14,
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  actionCardPrimary: {
    backgroundColor: colorTokens.brandPrimary,
    borderColor: colorTokens.brandPrimary,
  },
  actionIconShell: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#eaf2ff',
  },
  actionIconShellPrimary: {
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  actionIcon: { marginTop: 1 },
  actionTitle: {
    marginTop: 8,
    fontSize: typographyTokens.body,
    fontWeight: '700',
    color: colorTokens.textPrimary,
  },
  actionTitlePrimary: {
    color: '#ffffff',
  },
  actionSubtitle: {
    marginTop: 2,
    fontSize: typographyTokens.meta,
    color: colorTokens.textMuted,
  },
  actionSubtitlePrimary: {
    color: 'rgba(255, 255, 255, 0.8)',
  },
  saleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colorTokens.panelSurface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 8,
  },
  saleCardLeft: {
    flex: 1,
  },
  saleCustomer: {
    fontSize: typographyTokens.body,
    fontWeight: '600',
    color: colorTokens.textPrimary,
    marginBottom: 4,
  },
  saleMeta: {
    fontSize: typographyTokens.meta,
    color: colorTokens.textMuted,
  },
  saleAmount: {
    fontSize: typographyTokens.body,
    fontWeight: '700',
    color: colorTokens.brandPrimary,
    marginLeft: 12,
  },
  alertCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fffbeb',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#fef3c7',
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginTop: 12,
  },
  alertIconShell: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fef3c7',
    marginRight: 12,
  },
  alertContent: {
    flex: 1,
  },
  alertTitle: {
    fontSize: typographyTokens.body,
    fontWeight: '700',
    color: colorTokens.textPrimary,
    marginBottom: 2,
  },
  alertSubtitle: {
    fontSize: typographyTokens.meta,
    color: colorTokens.textMuted,
  },
});

