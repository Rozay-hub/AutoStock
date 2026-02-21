import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, useWindowDimensions, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { query, getOne } from '../lib/db';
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
      contentContainerStyle={[styles.container, isTablet && styles.containerTablet, { paddingTop: 16, paddingBottom: 40 }]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colorTokens.brandPrimary]} />}
    >
      <View style={styles.screenHeader}>
        <Text style={styles.screenTitle}>Dashboard</Text>
        {syncStatus && (
          <View style={styles.inlineSyncPill}>
            <View
              style={[
                styles.inlineSyncDot,
                { backgroundColor: syncStatus.pendingCount > 0 ? colorTokens.warning : colorTokens.success },
              ]}
            />
            <Text style={styles.inlineSyncText}>
              {syncStatus.pendingCount > 0 ? `${syncStatus.pendingCount} pending` : 'Synced'}
            </Text>
          </View>
        )}
      </View>

      {isOffline && (
        <View style={styles.offlineBanner}>
          <Ionicons name="cloud-offline-outline" size={16} color="#92400e" style={styles.offlineIcon} />
          <Text style={styles.offlineText}>Offline mode - changes will sync when connected</Text>
        </View>
      )}

      <View style={styles.greetingArea}>
        <View>
          <Text style={styles.greeting}>{timeGreeting()},</Text>
          <Text style={styles.userName}>{user?.full_name}</Text>
        </View>
        <View style={styles.businessBadge}>
          <Ionicons name="business-outline" size={14} color={colorTokens.textMuted} style={styles.businessIcon} />
          <Text style={styles.businessLabel} numberOfLines={1}>{businessName}</Text>
        </View>
      </View>

      <View style={[styles.grid, isTablet && styles.gridTablet]}>
        <StatCard title="Sales Today" label="Completed sales" value={String(todaySales)} accent={colorTokens.brandPrimary} bg="#eaf2ff" />
        <StatCard title="Revenue Today" label="Gross revenue" value={formatNaira(todayRevenue)} accent={colorTokens.success} bg="#ecfdf5" />
        <StatCard title="Profit Today" label="Net profit" value={formatNaira(todayProfit)} accent={colorTokens.success} bg="#ecfdf5" />
        <StatCard title="Products" label="Active products" value={String(productCount)} accent={colorTokens.brandPrimary} bg="#eef2ff" />
        <StatCard title="Low Stock" label="Needs restock" value={String(lowStock)} accent={colorTokens.warning} bg="#fffbeb" />
        <StatCard
          title="Negative Stock"
          label="Needs reconciliation"
          value={String(negativeStock)}
          accent={colorTokens.danger}
          bg="#fef2f2"
          onPress={negativeStock > 0 ? () => navigation.navigate('Reconciliation') : undefined}
          dimmed={negativeStock === 0}
        />
      </View>

      <Text style={styles.sectionTitle}>Priority Actions</Text>
      <View style={[styles.actionsRow, isTablet && { gap: 16 }]}>
        <QuickActionCard
          icon="people-outline"
          title="Customers"
          subtitle="View customer list"
          onPress={() => navigation.navigate('Customers')}
        />
        <QuickActionCard
          icon="bar-chart-outline"
          title="Inventory Valuation"
          subtitle="Open valuation report"
          onPress={() => navigation.navigate('Reports')}
        />
      </View>

      <TouchableOpacity
        style={styles.creditCard}
        onPress={() => navigation.navigate('Customers', { filter: 'outstanding-credit' })}
        activeOpacity={0.7}
      >
        <Text style={styles.creditLabel}>Customers With Outstanding Credit</Text>
        <Text style={styles.creditValue}>{outstandingCreditCustomers}</Text>
      </TouchableOpacity>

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

      <View style={{ height: 24 }} />
    </ScrollView>
  );
}

function StatCard({
  title,
  label,
  value,
  accent,
  bg,
  onPress,
  dimmed,
}: {
  title: string;
  label: string;
  value: string;
  accent: string;
  bg: string;
  onPress?: () => void;
  dimmed?: boolean;
}) {
  const cardStyle = [styles.stat, { backgroundColor: bg }, dimmed && styles.statDimmed];

  if (onPress) {
    return (
      <TouchableOpacity style={cardStyle} onPress={onPress} activeOpacity={0.8}>
        <Text style={styles.statTitle}>{title}</Text>
        <Text style={[styles.statValue, { color: accent }]}>{value}</Text>
        <Text style={styles.statLabel}>{label}</Text>
      </TouchableOpacity>
    );
  }

  return (
    <View style={cardStyle}>
      <Text style={styles.statTitle}>{title}</Text>
      <Text style={[styles.statValue, { color: accent }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function QuickActionCard({
  icon,
  title,
  subtitle,
  onPress,
}: {
  icon: IoniconName;
  title: string;
  subtitle: string;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity style={styles.actionCard} onPress={onPress} activeOpacity={0.75}>
      <View style={styles.actionIconShell}>
        <Ionicons name={icon} size={20} color={colorTokens.brandPrimary} style={styles.actionIcon} />
      </View>
      <Text style={styles.actionLabel}>{title}</Text>
      <Text style={styles.actionSub}>{subtitle}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: colorTokens.surfaceBase },
  container: { paddingHorizontal: 24 },
  containerTablet: { paddingHorizontal: 32 },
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
    backgroundColor: '#fffbeb',
    padding: 12,
    borderRadius: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#fcd34d',
  },
  offlineIcon: { marginTop: 1 },
  offlineText: { color: '#92400e', fontSize: typographyTokens.body, fontWeight: '500', flex: 1 },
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
    borderRadius: 20,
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
    width: '48%',
    borderRadius: 16,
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
    borderRadius: 14,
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
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    padding: 16,
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  actionIconShell: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#eaf2ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionIcon: { marginTop: 1 },
  actionLabel: { fontSize: typographyTokens.body, fontWeight: '700', color: colorTokens.textPrimary },
  actionSub: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, marginTop: 2 },
  creditCard: {
    marginTop: 14,
    backgroundColor: colorTokens.panelSurface,
    borderRadius: 14,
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
    borderRadius: 16,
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
});

