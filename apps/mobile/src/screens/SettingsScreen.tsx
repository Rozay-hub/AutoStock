import React, { useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Alert, ScrollView, useWindowDimensions,
} from 'react-native';
import { useAuth } from '../context/AuthContext';
import { getSyncStatus, syncNow } from '../lib/sync-engine';
import { getApiUrl } from '../lib/api';

export function SettingsScreen({ navigation }: any) {
  const { user, businessName, isOffline, logout } = useAuth();
  const isOwner = user?.role === 'owner';
  const syncStatus = getSyncStatus();
  const [syncing, setSyncing] = useState(false);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const handleSync = async () => {
    setSyncing(true);
    const result = await syncNow();
    setSyncing(false);
    if (result.success) {
      Alert.alert('Sync Complete', 'All data synced successfully');
    } else {
      Alert.alert('Sync Failed', result.error || 'Unknown error');
    }
  };

  const handleLogout = () => {
    Alert.alert('Logout', 'Are you sure you want to log out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Logout', style: 'destructive', onPress: logout },
    ]);
  };

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={[styles.container, isTablet && styles.containerTablet]}>
      {/* Profile Card */}
      <View style={styles.profileCard}>
        <View style={styles.avatarLarge}>
          <Text style={styles.avatarText}>{(user?.full_name || 'U')[0].toUpperCase()}</Text>
        </View>
        <Text style={styles.profileName}>{user?.full_name || '-'}</Text>
        <View style={styles.roleBadge}>
          <Text style={styles.roleText}>{user?.role === 'owner' ? '👑 Owner' : '👤 Employee'}</Text>
        </View>
      </View>

      {/* Account Section */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>ACCOUNT</Text>
        <View style={styles.card}>
          <SettingRow icon="📧" label="Email" value={user?.email || 'Not set'} />
          <SettingRow icon="📱" label="Phone" value={user?.phone || 'Not set'} />
          <SettingRow icon="🏪" label="Business" value={businessName || '-'} />
          <SettingRow icon="🌐" label="Status" value={isOffline ? '🔴 Offline' : '🟢 Online'} isLast />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>SERVER</Text>
        <View style={styles.card}>
          <View style={styles.serverRow}>
            <Text style={styles.rowIcon}>🔗</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowLabel}>API Base URL</Text>
              <Text style={styles.serverValue}>{getApiUrl()}</Text>
            </View>
          </View>
        </View>
      </View>

      {/* Sync Section */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>SYNC</Text>
        <View style={styles.card}>
          <View style={styles.syncStats}>
            <View style={styles.syncStatItem}>
              <Text style={[
                styles.syncStatValue,
                syncStatus.pendingCount > 0 && { color: '#f59e0b' },
              ]}>{syncStatus.pendingCount}</Text>
              <Text style={styles.syncStatLabel}>Pending</Text>
            </View>
            <View style={styles.syncStatDivider} />
            <View style={styles.syncStatItem}>
              <Text style={[
                styles.syncStatValue,
                syncStatus.failedCount > 0 && { color: '#ef4444' },
              ]}>{syncStatus.failedCount}</Text>
              <Text style={styles.syncStatLabel}>Failed</Text>
            </View>
            <View style={styles.syncStatDivider} />
            <View style={styles.syncStatItem}>
              <Text style={styles.syncStatValue}>
                {syncStatus.lastSyncAt
                  ? new Date(syncStatus.lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  : '—'}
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
            <Text style={styles.syncBtnText}>{syncing ? 'Syncing...' : '🔄 Sync Now'}</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Management */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>MANAGEMENT</Text>
        <View style={styles.card}>
          <NavRow icon="🔧" label="Engine Types" onPress={() => navigation.navigate('EngineTypes')} />
          <NavRow icon="📋" label="Sets" onPress={() => navigation.navigate('Sets')} />
          <NavRow icon="📊" label="Reports" onPress={() => navigation.navigate('Reports')} />
          {isOwner && <NavRow icon="🔴" label="Reconciliation" onPress={() => navigation.navigate('Reconciliation')} />}
          {isOwner && <NavRow icon="🏪" label="Business Settings" onPress={() => navigation.navigate('BusinessSettings')} />}
          {isOwner && <NavRow icon="👥" label="Employees" onPress={() => navigation.navigate('Employees')} isLast />}
          {!isOwner && <NavRow icon="🏪" label="Business Settings" onPress={() => navigation.navigate('BusinessSettings')} isLast />}
        </View>
      </View>

      {/* About */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>ABOUT</Text>
        <View style={styles.card}>
          <SettingRow icon="📊" label="App" value="AutoStock Mobile" />
          <SettingRow icon="🏷️" label="Version" value="1.0.0" isLast />
        </View>
      </View>

      {/* Logout */}
      <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout} activeOpacity={0.7}>
        <Text style={styles.logoutText}>Log Out</Text>
      </TouchableOpacity>

      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

function SettingRow({ icon, label, value, isLast }: { icon: string; label: string; value: string; isLast?: boolean }) {
  return (
    <View style={[styles.row, !isLast && styles.rowBorder]}>
      <Text style={styles.rowIcon}>{icon}</Text>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue} numberOfLines={1}>{value}</Text>
    </View>
  );
}

function NavRow({ icon, label, onPress, isLast }: { icon: string; label: string; onPress: () => void; isLast?: boolean }) {
  return (
    <TouchableOpacity style={[styles.row, !isLast && styles.rowBorder]} onPress={onPress} activeOpacity={0.6}>
      <Text style={styles.rowIcon}>{icon}</Text>
      <Text style={[styles.rowLabel, { color: '#0c1220', fontWeight: '500' }]}>{label}</Text>
      <Text style={{ fontSize: 14, color: '#9ca3af' }}>›</Text>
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
  roleBadge: {
    backgroundColor: '#f0f4fa', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 5, marginTop: 8,
  },
  roleText: { fontSize: 13, fontWeight: '600', color: '#374151' },
  section: { marginTop: 20 },
  sectionTitle: {
    fontSize: 11, fontWeight: '700', color: '#6b7280', letterSpacing: 1.2,
    marginBottom: 8, marginLeft: 4,
  },
  card: {
    backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  row: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  rowIcon: { fontSize: 16, marginRight: 12, width: 24 },
  rowLabel: { fontSize: 14, color: '#6b7280', flex: 1 },
  rowValue: { fontSize: 14, fontWeight: '600', color: '#0c1220', maxWidth: '50%', textAlign: 'right' },
  serverRow: {
    flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 14, paddingHorizontal: 16,
  },
  serverValue: { fontSize: 12, fontWeight: '600', color: '#0c1220', marginTop: 4 },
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
