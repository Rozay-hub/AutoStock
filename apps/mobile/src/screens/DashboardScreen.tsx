import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, useWindowDimensions, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { getOne, getLowStockThreshold } from '../lib/db';
import { getDashboardStats } from '../lib/read-model';
import { formatNaira } from '../lib/currency';
import { syncNow, getSyncStatus, type SyncStatus } from '../lib/sync-engine';
import { colorTokens, typographyTokens } from '../theme/tokens';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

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
  const { width, height } = useWindowDimensions();
  const isTablet = width >= 768;
  const isLandscape = width > height;

  const loadData = useCallback(() => {
    if (!businessId) return;
    const stats = getDashboardStats(businessId);
    setTodaySales(Number(stats.today?.salesCount ?? 0));
    setTodayRevenue(Number(stats.today?.revenue ?? 0));
    setTodayProfit(Number(stats.today?.profit ?? 0));

    const pcRow = getOne<{ c: number }>('SELECT COUNT(*) as c FROM products WHERE business_id = ? AND is_active = 1', [businessId]);
    setProductCount(pcRow?.c ?? 0);

    // Sizes (not whole parts) at or under the shop's running-low level, same rule as the desktop.
    const lsRow = getOne<{ c: number }>(
      `SELECT COUNT(*) as c FROM product_variants v JOIN products p ON p.id = v.product_id
       WHERE v.business_id = ? AND COALESCE(v.is_active, 1) = 1 AND p.is_active = 1
         AND COALESCE(v.quantity, 0) BETWEEN 1 AND ?`,
      [businessId, getLowStockThreshold(businessId)]
    );
    setLowStock(lsRow?.c ?? 0);
    setNegativeStock(Number(stats.inventory?.negativeVariants ?? 0));
    setOutstandingCreditCustomers(Number(stats.inventory?.outstandingCreditCustomers ?? 0));
    setEmployeeBreakdown(stats.employeeBreakdown || []);

    setSyncStatus(getSyncStatus());
  }, [businessId]);

  useFocusEffect(
    useCallback(() => {
      loadData();
      const id = setInterval(loadData, 3000);
      return () => clearInterval(id);
    }, [loadData])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    const result = await syncNow({ reason: 'manual', forcePull: true }).catch((e: any) => ({ success: false, error: e?.message || 'Sync failed' }));
    if (result.success) {
      Alert.alert('Synced', 'All data synced successfully');
    } else if (result.error && result.error !== 'Sync already in progress') {
      Alert.alert('Sync didn’t finish', result.error);
    }
    loadData();
    setRefreshing(false);
  };



  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.container, isTablet && styles.containerTablet, { paddingTop: 16, paddingBottom: 40 }]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colorTokens.brandPrimary]} />}
    >
      <View style={styles.screenHeader}>
        <View>
          <Text style={styles.screenTitle}>Today</Text>
          <Text style={styles.todayDate}>{new Date().toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
        </View>
        {syncStatus && (
          <TouchableOpacity style={styles.inlineSyncPill} onPress={() => navigation.navigate('SyncCenter')} activeOpacity={0.8}>
            <View
              style={[
                styles.inlineSyncDot,
                {
                  backgroundColor: !syncStatus.isOnline
                    ? '#A3A09A'
                    : syncStatus.isSyncing || syncStatus.pendingCount > 0
                      ? colorTokens.warning
                      : (syncStatus.failedCount > 0 || syncStatus.conflictCount > 0)
                        ? colorTokens.danger
                        : colorTokens.success,
                },
              ]}
            />
            <Text style={styles.inlineSyncText}>
              {!syncStatus.isOnline
                ? 'Offline'
                : syncStatus.isSyncing
                  ? 'Syncing'
                  : syncStatus.failedCount > 0 || syncStatus.conflictCount > 0
                    ? 'Sync problem'
                    : syncStatus.pendingCount > 0
                      ? `${syncStatus.pendingCount} waiting`
                      : 'All synced'}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {isOffline && (
        <View style={styles.offlineBanner}>
          <Ionicons name="cloud-offline-outline" size={16} color="#8F5207" style={styles.offlineIcon} />
          <Text style={styles.offlineText}>Offline. Sales save on this phone and send when you're back online.</Text>
        </View>
      )}

      <View style={styles.takenPanel}>
        <Text style={styles.label}>Taken today</Text>
        <Text style={styles.takenValue} numberOfLines={1} adjustsFontSizeToFit>{formatNaira(todayRevenue)}</Text>
        <Text style={styles.takenMeta}>
          {todaySales} {todaySales === 1 ? 'sale' : 'sales'}
          {todaySales > 0 ? `  /  profit ${formatNaira(todayProfit)}` : ''}
        </Text>
      </View>

      <Text style={styles.label}>Needs attention</Text>
      <View style={styles.ledgerBox}>
        {negativeStock > 0 && (
          <TouchableOpacity style={styles.ledgerRow} onPress={() => navigation.navigate('Reconciliation')} activeOpacity={0.6}>
            <View style={[styles.dot, { backgroundColor: colorTokens.danger }]} />
            <Text style={styles.ledgerText}><Text style={styles.ledgerStrong}>{negativeStock}</Text> {negativeStock === 1 ? 'size shows' : 'sizes show'} below-zero stock</Text>
            <Ionicons name="chevron-forward" size={16} color={colorTokens.textDim} />
          </TouchableOpacity>
        )}
        {lowStock > 0 && (
          <TouchableOpacity style={styles.ledgerRow} onPress={() => navigation.navigate('Products')} activeOpacity={0.6}>
            <View style={[styles.dot, { backgroundColor: colorTokens.signal }]} />
            <Text style={styles.ledgerText}><Text style={styles.ledgerStrong}>{lowStock}</Text> {lowStock === 1 ? 'size is' : 'sizes are'} running low</Text>
            <Ionicons name="chevron-forward" size={16} color={colorTokens.textDim} />
          </TouchableOpacity>
        )}
        {outstandingCreditCustomers > 0 && (
          <TouchableOpacity style={styles.ledgerRow} onPress={() => navigation.navigate('Customers', { filter: 'outstanding-credit' })} activeOpacity={0.6}>
            <View style={[styles.dot, { backgroundColor: colorTokens.textDim }]} />
            <Text style={styles.ledgerText}><Text style={styles.ledgerStrong}>{outstandingCreditCustomers}</Text> {outstandingCreditCustomers === 1 ? 'customer owes' : 'customers owe'} you</Text>
            <Ionicons name="chevron-forward" size={16} color={colorTokens.textDim} />
          </TouchableOpacity>
        )}
        {negativeStock === 0 && lowStock === 0 && outstandingCreditCustomers === 0 && (
          <View style={styles.ledgerRow}>
            <Text style={styles.ledgerText}>Nothing right now. Stock and credit are clear.</Text>
          </View>
        )}
      </View>

      <View style={styles.linkRow}>
        <TouchableOpacity style={styles.linkBtn} onPress={() => navigation.navigate('Customers')} activeOpacity={0.7}>
          <Text style={styles.linkBtnText}>Customers & credit</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.linkBtn} onPress={() => navigation.navigate('Reports')} activeOpacity={0.7}>
          <Text style={styles.linkBtnText}>Reports</Text>
        </TouchableOpacity>
      </View>
      <Text style={styles.footNote}>{productCount} parts in stock list</Text>

      {user?.role === 'owner' && employeeBreakdown.length > 0 && (
        <View style={styles.empCard}>
          <Text style={styles.empTitle}>Staff this week</Text>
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

      <View style={{ height: 24 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: colorTokens.surfaceBase },
  container: { paddingHorizontal: 16 },
  containerTablet: { paddingHorizontal: 28 },
  screenHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  screenTitle: {
    fontSize: typographyTokens.sectionHeading,
    fontWeight: '700',
    color: colorTokens.textPrimary,
  },
  inlineSyncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colorTokens.panelSurface,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    gap: 6,
  },
  inlineSyncDot: { width: 8, height: 8, borderRadius: 4 },
  inlineSyncText: {
    fontSize: typographyTokens.meta,
    fontWeight: '700',
    color: colorTokens.textPrimary,
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FDF5E6',
    padding: 12,
    borderRadius: 6,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#EFB451',
  },
  offlineIcon: { marginTop: 1 },
  offlineText: { color: '#8F5207', fontSize: typographyTokens.body, fontWeight: '500', flex: 1 },
  greetingArea: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  greeting: { fontSize: typographyTokens.body, color: colorTokens.textMuted },
  userName: { fontSize: typographyTokens.displayTotal, fontWeight: '800', color: colorTokens.textPrimary, letterSpacing: -0.5 },
  businessBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colorTokens.panelSurface,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    maxWidth: 160,
  },
  businessLabel: { fontSize: typographyTokens.meta, fontWeight: '600', color: colorTokens.textPrimary },
  businessIcon: { marginTop: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 4 },
  gridTablet: { gap: 16 },
  stat: {
    width: '47%',  // overridden inline via statW
    borderRadius: 6,
    padding: 14,
    minHeight: 108,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    justifyContent: 'space-between',
  },
  statDimmed: { opacity: 0.7 },
  statTitle: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, fontWeight: '700' },
  statValue: { fontSize: 22, fontWeight: '800', letterSpacing: -0.5, marginTop: 2 },
  statLabel: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, marginTop: 2, fontWeight: '500' },
  alertCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colorTokens.panelSurface,
    borderRadius: 6,
    padding: 16,
    marginTop: 16,
    borderLeftWidth: 4,
    borderLeftColor: colorTokens.danger,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
  },
  alertLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  alertSymbol: { fontSize: 16, color: colorTokens.danger, fontWeight: '800', width: 16, textAlign: 'center' },
  alertTitle: { fontSize: typographyTokens.body, fontWeight: '700', color: colorTokens.textPrimary },
  alertSub: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, marginTop: 2 },
  alertChevron: { fontSize: 17, fontWeight: '700', color: colorTokens.textMuted },
  sectionTitle: { fontSize: typographyTokens.heading, fontWeight: '700', color: colorTokens.textPrimary, marginTop: 20, marginBottom: 12 },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 2 },
  actionCard: {
    width: '48%',
    minHeight: 132,
    backgroundColor: colorTokens.panelSurface,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    padding: 16,
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  actionIconShell: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: '#F2F1EE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionIcon: { marginTop: 1 },
  actionLabel: { fontSize: typographyTokens.body, fontWeight: '700', color: colorTokens.textPrimary },
  actionSub: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, marginTop: 2 },
  creditCard: {
    marginTop: 14,
    backgroundColor: colorTokens.panelSurface,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  creditLabel: { fontSize: typographyTokens.body, color: colorTokens.textPrimary, fontWeight: '600' },
  creditValue: { fontSize: 22, color: colorTokens.brandPrimary, fontWeight: '800' },
  empCard: {
    backgroundColor: colorTokens.panelSurface,
    borderRadius: 6,
    padding: 18,
    marginTop: 20,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
  },
  empTitle: { fontSize: typographyTokens.body, fontWeight: '700', color: colorTokens.textPrimary },
  empSubtitle: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, marginBottom: 14 },
  empRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colorTokens.borderDefault,
  },
  empName: { fontSize: typographyTokens.body, fontWeight: '600', color: colorTokens.textPrimary },
  empSales: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, marginTop: 2 },
  empRevenue: { fontSize: typographyTokens.body, fontWeight: '700', color: colorTokens.textPrimary },
  todayDate: { marginTop: 2, fontSize: 13, color: colorTokens.textMuted },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, color: colorTokens.textMuted, marginBottom: 8 },
  takenPanel: {
    backgroundColor: colorTokens.panelSurface, borderWidth: 1, borderColor: colorTokens.borderDefault,
    borderRadius: 6, paddingHorizontal: 16, paddingVertical: 18, marginBottom: 22,
  },
  takenValue: { fontSize: 40, fontWeight: '700', color: colorTokens.textPrimary, letterSpacing: -1, fontVariant: ['tabular-nums'] },
  takenMeta: { marginTop: 6, fontSize: 14, color: colorTokens.textMuted, fontVariant: ['tabular-nums'] },
  ledgerBox: {
    backgroundColor: colorTokens.panelSurface, borderWidth: 1, borderColor: colorTokens.borderDefault,
    borderRadius: 6, marginBottom: 16, overflow: 'hidden',
  },
  ledgerRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52,
    paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colorTokens.borderDefault,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  ledgerText: { flex: 1, fontSize: 15, color: '#3D3B37' },
  ledgerStrong: { fontWeight: '700', color: colorTokens.textPrimary, fontVariant: ['tabular-nums'] },
  linkRow: { flexDirection: 'row', gap: 10 },
  linkBtn: {
    flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: colorTokens.borderStrong, borderRadius: 5, backgroundColor: colorTokens.panelSurface,
  },
  linkBtnText: { fontSize: 15, fontWeight: '600', color: colorTokens.textPrimary },
  footNote: { marginTop: 10, marginBottom: 18, fontSize: 12, color: colorTokens.textDim },
});

