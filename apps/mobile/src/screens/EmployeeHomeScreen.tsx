import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert, ScrollView, RefreshControl } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { getSyncStatus, syncNow, type SyncStatus } from '../lib/sync-engine';

export function EmployeeHomeScreen({ navigation }: any) {
  const { user, businessName } = useAuth();
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(getSyncStatus());
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const loadStatus = useCallback(() => {
    setSyncStatus(getSyncStatus());
  }, []);

  useFocusEffect(useCallback(() => {
    loadStatus();
  }, [loadStatus]));

  const handleSync = async () => {
    setSyncing(true);
    const result = await syncNow();
    setSyncing(false);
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

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#0b6ef9']} />}
    >
      <Text style={styles.title}>Welcome, {user?.full_name?.split(' ')[0] || 'Employee'}</Text>
      <Text style={styles.subtitle}>{businessName || 'My Business'}</Text>

      <TouchableOpacity style={styles.primaryAction} onPress={() => navigation.navigate('NewSale')} activeOpacity={0.8}>
        <Text style={styles.primaryActionTitle}>New Sale</Text>
        <Text style={styles.primaryActionSub}>Start a sale quickly</Text>
      </TouchableOpacity>

      <TouchableOpacity style={styles.secondaryAction} onPress={() => navigation.navigate('Products')} activeOpacity={0.8}>
        <Text style={styles.secondaryActionTitle}>Stock Lookup</Text>
        <Text style={styles.secondaryActionSub}>Search products and check stock/price</Text>
      </TouchableOpacity>

      <View style={styles.syncCard}>
        <View style={styles.syncRow}>
          <Text style={styles.syncLabel}>Pending</Text>
          <Text style={styles.syncValue}>{syncStatus.pendingCount}</Text>
        </View>
        <View style={styles.syncRow}>
          <Text style={styles.syncLabel}>Failed</Text>
          <Text style={styles.syncValue}>{syncStatus.failedCount}</Text>
        </View>
        <View style={styles.syncRow}>
          <Text style={styles.syncLabel}>Last Sync</Text>
          <Text style={styles.syncValue}>
            {syncStatus.lastSyncAt
              ? new Date(syncStatus.lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              : 'Never'}
          </Text>
        </View>
        <TouchableOpacity style={styles.syncBtn} onPress={handleSync} disabled={syncing} activeOpacity={0.7}>
          <Text style={styles.syncBtnText}>{syncing ? 'Syncing...' : 'Sync Now'}</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#f0f4fa' },
  container: { padding: 16, gap: 14, paddingBottom: 40 },
  title: { fontSize: 24, fontWeight: '800', color: '#0c1220' },
  subtitle: { fontSize: 14, color: '#6b7280', marginTop: -6, marginBottom: 2 },
  primaryAction: {
    backgroundColor: '#0b6ef9',
    borderRadius: 16,
    paddingVertical: 26,
    paddingHorizontal: 18,
  },
  primaryActionTitle: { color: '#fff', fontSize: 24, fontWeight: '800' },
  primaryActionSub: { color: '#dbeafe', marginTop: 6, fontSize: 14, fontWeight: '500' },
  secondaryAction: {
    backgroundColor: '#fff',
    borderRadius: 16,
    paddingVertical: 20,
    paddingHorizontal: 18,
    borderWidth: 1,
    borderColor: '#dbeafe',
  },
  secondaryActionTitle: { color: '#0c1220', fontSize: 20, fontWeight: '700' },
  secondaryActionSub: { color: '#6b7280', marginTop: 4, fontSize: 13 },
  syncCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e5e7eb',
  },
  syncRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  syncLabel: { color: '#6b7280', fontSize: 13, fontWeight: '600' },
  syncValue: { color: '#0c1220', fontSize: 13, fontWeight: '700' },
  syncBtn: {
    backgroundColor: '#0b6ef9',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 10,
  },
  syncBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
});
