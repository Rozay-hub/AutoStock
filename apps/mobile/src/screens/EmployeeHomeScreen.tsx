import React, { useCallback, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { getSyncStatus, syncNow, type SyncStatus } from '../lib/sync-engine';
import { colorTokens, typographyTokens } from '../theme/tokens';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

export function EmployeeHomeScreen({ navigation }: any) {
  const { businessName } = useAuth();
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(getSyncStatus());
  const [refreshing, setRefreshing] = useState(false);

  const loadStatus = useCallback(() => {
    setSyncStatus(getSyncStatus());
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadStatus();
    }, [loadStatus])
  );

  const handleSync = async () => {
    const result = await syncNow({ reason: 'manual', forcePull: true });
    loadStatus();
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

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.container, { paddingTop: 16, paddingBottom: 40 }]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colorTokens.brandPrimary]} />}
    >
      <View style={styles.headerRow}>
        <Text style={styles.title}>Runner Dashboard</Text>
        <View style={styles.syncPill}>
          <View style={[styles.syncPillDot, { backgroundColor: syncStatus.pendingCount > 0 ? colorTokens.warning : colorTokens.success }]} />
          <Text style={styles.syncPillText}>{syncStatus.pendingCount > 0 ? `${syncStatus.pendingCount} pending` : 'Synced'}</Text>
        </View>
      </View>
      <Text style={styles.subtitle}>{businessName || 'My Business'}</Text>

      <Text style={styles.sectionTitle}>Priority Actions</Text>
      <View style={styles.quickGrid}>
        <QuickAction icon="people-outline" title="Customers" subtitle="All customer records" onPress={openCustomers} />
        <QuickAction icon="wallet-outline" title="Outstanding Credit" subtitle="Customers with debt" onPress={openOutstandingCredit} />
      </View>

    </ScrollView>
  );
}

function QuickAction({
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
    <TouchableOpacity style={styles.actionCard} onPress={onPress} activeOpacity={0.8}>
      <View style={styles.actionIconShell}>
        <Ionicons name={icon} size={20} color={colorTokens.brandPrimary} style={styles.actionIcon} />
      </View>
      <Text style={styles.actionTitle}>{title}</Text>
      <Text style={styles.actionSubtitle}>{subtitle}</Text>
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
  quickGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: typographyTokens.heading,
    fontWeight: '700',
    color: colorTokens.textPrimary,
    marginTop: 4,
    marginBottom: 12,
  },
  actionCard: {
    width: '48.5%',
    minHeight: 132,
    minWidth: 150,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    backgroundColor: colorTokens.panelSurface,
    paddingHorizontal: 14,
    paddingVertical: 14,
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  actionIconShell: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#eaf2ff',
  },
  actionIcon: { marginTop: 1 },
  actionTitle: {
    marginTop: 8,
    fontSize: typographyTokens.body,
    fontWeight: '700',
    color: colorTokens.textPrimary,
  },
  actionSubtitle: {
    marginTop: 2,
    fontSize: typographyTokens.meta,
    color: colorTokens.textMuted,
  },
});

