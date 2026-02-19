import React, { useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Alert, ScrollView, useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { getSyncStatus, syncNow } from '../lib/sync-engine';
import { getApiUrl } from '../lib/api';
import { getOne, query, run, generateUUID } from '../lib/db';
import { emitInventoryResetApplied } from '../lib/sync-events';

export function SettingsScreen({ navigation }: any) {
  const { user, businessId, businessName, isOffline, logout } = useAuth();
  const isOwner = user?.role === 'owner';
  const syncStatus = getSyncStatus();
  const [syncing, setSyncing] = useState(false);
  const [resettingInventory, setResettingInventory] = useState(false);
  const [localBusinessName, setLocalBusinessName] = useState(businessName || '-');
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  useFocusEffect(
    React.useCallback(() => {
      if (!businessId) return;
      const row = getOne<{ name: string }>('SELECT name FROM businesses WHERE id = ?', [businessId]);
      setLocalBusinessName(row?.name || businessName || '-');
    }, [businessId, businessName])
  );

  const handleSync = async () => {
    setSyncing(true);
    const result = await syncNow();
    setSyncing(false);
    if (result.success) {
      Alert.alert('Sync Complete', 'All data synced successfully');
    } else {
      if (result.error === 'Authentication expired') {
        Alert.alert('Session Expired', 'Please log in online again.', [
          { text: 'OK', onPress: logout },
        ]);
      } else {
        Alert.alert('Sync Failed', result.error || 'Unknown error');
      }
    }
  };

  const handleLogout = () => {
    Alert.alert('Logout', 'Are you sure you want to log out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Logout', style: 'destructive', onPress: logout },
    ]);
  };

  const handleResetInventory = () => {
    Alert.alert(
      'Reset Inventory',
      'Are you sure you want to reset all inventory quantities to zero? Product definitions and prices will be preserved.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: async () => {
            if (!businessId || !user) return;
            setResettingInventory(true);
            try {
              const now = new Date().toISOString();
              const variants = query<{
                variant_id: string; product_id: string; label: string; quantity: number;
              }>(
                'SELECT variant_id, product_id, label, quantity FROM product_variants WHERE business_id = ? AND quantity != 0',
                [businessId]
              );

              const movements: Array<{
                movementId: string; productId: string; variantId: string; variantLabel: string; qtyDelta: number;
              }> = [];

              for (const v of variants) {
                const movementId = generateUUID();
                movements.push({
                  movementId,
                  productId: v.product_id,
                  variantId: v.variant_id,
                  variantLabel: v.label,
                  qtyDelta: -v.quantity,
                });
                run(
                  `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
                   VALUES (?, ?, 'reset', ?, ?, 0, ?, '', 'Inventory reset', ?, ?)`,
                  [movementId, v.product_id, Math.abs(v.quantity), v.quantity, user.id, v.variant_id, now]
                );
              }

              run('UPDATE product_variants SET quantity = 0, updated_at = ? WHERE business_id = ?', [now, businessId]);
              run('UPDATE products SET quantity = 0, updated_at = ? WHERE business_id = ?', [now, businessId]);

              emitInventoryResetApplied({
                businessId,
                performedByUserId: user.id,
                resetAt: now,
                movements,
              });

              Alert.alert('Success', 'Inventory has been reset to zero.');
            } catch (e: any) {
              Alert.alert('Error', e?.message || 'Failed to reset inventory.');
            } finally {
              setResettingInventory(false);
            }
          },
        },
      ]
    );
  };

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={[styles.container, isTablet && styles.containerTablet]}>
      <View style={styles.profileCard}>
        <View style={styles.avatarLarge}>
          <Text style={styles.avatarText}>{(user?.full_name || 'U')[0].toUpperCase()}</Text>
        </View>
        <Text style={styles.profileName}>{user?.full_name || '-'}</Text>
        <View style={styles.roleBadge}>
          <Text style={styles.roleText}>{user?.role === 'owner' ? 'Owner' : 'Employee'}</Text>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>ACCOUNT</Text>
        <View style={styles.card}>
          <SettingRow label="Email" value={user?.email || 'Not set'} />
          <SettingRow label="Phone" value={user?.phone || 'Not set'} />
          <SettingRow label="Business" value={localBusinessName} />
          <SettingRow label="Status" value={isOffline ? 'Offline' : 'Online'} isLast />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>SERVER</Text>
        <View style={styles.card}>
          <SettingRow label="API Base URL" value={getApiUrl()} isLast />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>SYNC DIAGNOSTICS</Text>
        <View style={styles.card}>
          <View style={styles.syncStats}>
            <View style={styles.syncStatItem}>
              <Text style={[styles.syncStatValue, syncStatus.pendingCount > 0 && { color: '#f59e0b' }]}>{syncStatus.pendingCount}</Text>
              <Text style={styles.syncStatLabel}>Pending</Text>
            </View>
            <View style={styles.syncStatDivider} />
            <View style={styles.syncStatItem}>
              <Text style={[styles.syncStatValue, syncStatus.failedCount > 0 && { color: '#ef4444' }]}>{syncStatus.failedCount}</Text>
              <Text style={styles.syncStatLabel}>Failed</Text>
            </View>
            <View style={styles.syncStatDivider} />
            <View style={styles.syncStatItem}>
              <Text style={styles.syncStatValue}>
                {syncStatus.lastSyncAt
                  ? new Date(syncStatus.lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  : '-'}
              </Text>
              <Text style={styles.syncStatLabel}>Last Sync</Text>
            </View>
          </View>

          <TouchableOpacity
            style={[styles.syncBtn, syncing && { opacity: 0.7 }]}
            onPress={handleSync}
            disabled={syncing}
            activeOpacity={0.7}
          >
            <Text style={styles.syncBtnText}>{syncing ? 'Syncing...' : 'Sync Now'}</Text>
          </TouchableOpacity>
        </View>
      </View>

      {isOwner && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>MANAGEMENT</Text>
          <View style={styles.card}>
            <NavRow label="Engine Types" onPress={() => navigation.navigate('EngineTypes')} />
            <NavRow label="Sets" onPress={() => navigation.navigate('Sets')} />
            <NavRow label="Reports" onPress={() => navigation.navigate('Reports')} />
            <NavRow label="Reconciliation" onPress={() => navigation.navigate('Reconciliation')} />
            <NavRow label="Business Settings" onPress={() => navigation.navigate('BusinessSettings')} />
            <NavRow label="Variant Labels" onPress={() => navigation.navigate('VariantLabels')} />
            <NavRow label="Employees" onPress={() => navigation.navigate('Employees')} />
            <TouchableOpacity
              style={[styles.row]}
              onPress={handleResetInventory}
              disabled={resettingInventory}
              activeOpacity={0.6}
            >
              <Text style={[styles.rowLabel, { color: '#ef4444', fontWeight: '500' }]}>
                {resettingInventory ? 'Resetting...' : 'Reset Inventory'}
              </Text>
              <Text style={{ fontSize: 14, color: '#9ca3af' }}>{'>'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout} activeOpacity={0.7}>
        <Text style={styles.logoutText}>Log Out</Text>
      </TouchableOpacity>

      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

function SettingRow({ label, value, isLast }: { label: string; value: string; isLast?: boolean }) {
  return (
    <View style={[styles.row, !isLast && styles.rowBorder]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue} numberOfLines={1}>{value}</Text>
    </View>
  );
}

function NavRow({ label, onPress, isLast }: { label: string; onPress: () => void; isLast?: boolean }) {
  return (
    <TouchableOpacity style={[styles.row, !isLast && styles.rowBorder]} onPress={onPress} activeOpacity={0.6}>
      <Text style={[styles.rowLabel, { color: '#0c1220', fontWeight: '500' }]}>{label}</Text>
      <Text style={{ fontSize: 14, color: '#9ca3af' }}>{'>'}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#f0f4fa' },
  container: { padding: 16 },
  containerTablet: { paddingHorizontal: 40, maxWidth: 600, alignSelf: 'center', width: '100%' },
  profileCard: {
    backgroundColor: '#fff', borderRadius: 20, padding: 24, alignItems: 'center',
    shadowColor: '#0b6ef9', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 12, elevation: 2,
  },
  avatarLarge: {
    width: 72, height: 72, borderRadius: 22, backgroundColor: '#eef4ff',
    justifyContent: 'center', alignItems: 'center', marginBottom: 12,
  },
  avatarText: { fontSize: 28, fontWeight: '800', color: '#0b6ef9' },
  profileName: { fontSize: 22, fontWeight: '800', color: '#0c1220' },
  roleBadge: { backgroundColor: '#f0f4fa', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 5, marginTop: 8 },
  roleText: { fontSize: 13, fontWeight: '600', color: '#374151' },
  section: { marginTop: 20 },
  sectionTitle: { fontSize: 11, fontWeight: '700', color: '#6b7280', letterSpacing: 1.2, marginBottom: 8, marginLeft: 4 },
  card: {
    backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  rowLabel: { fontSize: 14, color: '#6b7280', flex: 1 },
  rowValue: { fontSize: 14, fontWeight: '600', color: '#0c1220', maxWidth: '65%', textAlign: 'right' },
  syncStats: { flexDirection: 'row', padding: 16 },
  syncStatItem: { flex: 1, alignItems: 'center' },
  syncStatDivider: { width: 1, backgroundColor: '#f3f4f6' },
  syncStatValue: { fontSize: 18, fontWeight: '800', color: '#0c1220' },
  syncStatLabel: { fontSize: 11, color: '#6b7280', marginTop: 2 },
  syncBtn: {
    backgroundColor: '#0b6ef9', borderRadius: 12, paddingVertical: 14,
    alignItems: 'center', margin: 14, marginTop: 4,
    shadowColor: '#0b6ef9', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 3,
  },
  syncBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  logoutBtn: {
    backgroundColor: '#fff', borderRadius: 16, paddingVertical: 16, alignItems: 'center',
    marginTop: 20, borderWidth: 1.5, borderColor: '#fecaca',
  },
  logoutText: { color: '#ef4444', fontWeight: '700', fontSize: 16 },
});
