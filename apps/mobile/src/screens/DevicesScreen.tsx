import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, Alert, RefreshControl,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { query, run, getOne } from '../lib/db';
import { syncNow } from '../lib/sync-engine';

interface DeviceRow {
  device_id: string;
  device_name: string | null;
  last_seen_at: string | null;
  is_revoked: number;
  created_at: string;
}

interface CurrentDeviceInfo {
  device_id: string;
}

export function DevicesScreen() {
  const { businessId, user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [currentDeviceId, setCurrentDeviceId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadDevices = useCallback(() => {
    if (!businessId) return;

    // Get current device ID
    const currentDevice = getOne<CurrentDeviceInfo>(
      'SELECT device_id FROM sync_state WHERE id = 1'
    );
    if (currentDevice) {
      setCurrentDeviceId(currentDevice.device_id);
    }

    // Load all devices for this business
    const data = query<DeviceRow>(
      `SELECT device_id, device_name, last_seen_at, is_revoked, created_at
       FROM device_registry_local
       WHERE business_id = ?
       ORDER BY is_revoked ASC, last_seen_at DESC NULLS LAST, created_at DESC`,
      [businessId]
    );
    setDevices(data);
  }, [businessId]);

  useFocusEffect(useCallback(() => {
    loadDevices();
  }, [loadDevices]));

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await syncNow();
    loadDevices();
    setRefreshing(false);
  }, [loadDevices]);

  const handleRevokeDevice = (device: DeviceRow) => {
    if (!isOwner) {
      Alert.alert('Permission Denied', 'Only business owners can revoke devices.');
      return;
    }

    if (device.device_id === currentDeviceId) {
      Alert.alert('Cannot Revoke', 'You cannot revoke the current device.');
      return;
    }

    Alert.alert(
      'Revoke Device',
      `Are you sure you want to revoke this device?\n\nDevice: ${device.device_name || device.device_id.slice(0, 8)}\n\nThe device will no longer be able to sync until it's re-authorized.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Revoke',
          style: 'destructive',
          onPress: () => {
            const now = new Date().toISOString();
            run(
              `UPDATE device_registry_local
               SET is_revoked = 1, revoked_at = ?, revoked_by = ?
               WHERE device_id = ?`,
              [now, user?.id || null, device.device_id]
            );

            // Note: In a full implementation, this would also emit a sync event
            // to propagate the revocation to the server
            void syncNow();
            loadDevices();
            Alert.alert('Device Revoked', 'The device has been revoked successfully.');
          },
        },
      ]
    );
  };

  const handleUnrevokeDevice = (device: DeviceRow) => {
    if (!isOwner) {
      Alert.alert('Permission Denied', 'Only business owners can restore devices.');
      return;
    }

    Alert.alert(
      'Restore Device',
      `Restore access for this device?\n\nDevice: ${device.device_name || device.device_id.slice(0, 8)}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore',
          onPress: () => {
            run(
              `UPDATE device_registry_local
               SET is_revoked = 0, revoked_at = NULL, revoked_by = NULL
               WHERE device_id = ?`,
              [device.device_id]
            );

            void syncNow();
            loadDevices();
            Alert.alert('Device Restored', 'The device has been restored successfully.');
          },
        },
      ]
    );
  };

  const formatDate = (dateStr: string | null): string => {
    if (!dateStr) return 'Never';
    try {
      const date = new Date(dateStr);
      const now = new Date();
      const diffMs = now.getTime() - date.getTime();
      const diffMins = Math.floor(diffMs / 60000);
      const diffHours = Math.floor(diffMs / 3600000);
      const diffDays = Math.floor(diffMs / 86400000);

      if (diffMins < 1) return 'Just now';
      if (diffMins < 60) return `${diffMins}m ago`;
      if (diffHours < 24) return `${diffHours}h ago`;
      if (diffDays < 7) return `${diffDays}d ago`;
      return date.toLocaleDateString('en-NG');
    } catch {
      return 'Unknown';
    }
  };

  const renderDevice = ({ item }: { item: DeviceRow }) => {
    const isCurrentDevice = item.device_id === currentDeviceId;
    const isRevoked = item.is_revoked === 1;

    return (
      <View
        style={[
          styles.deviceCard,
          isCurrentDevice && styles.currentDeviceCard,
          isRevoked && styles.revokedDeviceCard,
        ]}
      >
        <View style={styles.deviceHeader}>
          <View style={styles.deviceIcon}>
            <Ionicons
              name={isCurrentDevice ? 'phone-portrait' : 'tablet-portrait-outline'}
              size={24}
              color={isRevoked ? '#94a3b8' : '#0b6ef9'}
            />
          </View>
          <View style={styles.deviceInfo}>
            <View style={styles.deviceTitleRow}>
              <Text style={[styles.deviceName, isRevoked && styles.revokedText]}>
                {item.device_name || `Device ${item.device_id.slice(0, 8)}`}
              </Text>
              {isCurrentDevice && (
                <View style={styles.currentBadge}>
                  <Text style={styles.currentBadgeText}>This Device</Text>
                </View>
              )}
              {isRevoked && (
                <View style={styles.revokedBadge}>
                  <Text style={styles.revokedBadgeText}>Revoked</Text>
                </View>
              )}
            </View>
            <Text style={styles.deviceId}>ID: {item.device_id.slice(0, 16)}...</Text>
          </View>
        </View>

        <View style={styles.deviceMeta}>
          <View style={styles.metaItem}>
            <Ionicons name="time-outline" size={16} color="#64748b" />
            <Text style={styles.metaLabel}>Last Seen</Text>
            <Text style={styles.metaValue}>{formatDate(item.last_seen_at)}</Text>
          </View>
          <View style={styles.metaItem}>
            <Ionicons name="calendar-outline" size={16} color="#64748b" />
            <Text style={styles.metaLabel}>Registered</Text>
            <Text style={styles.metaValue}>{formatDate(item.created_at)}</Text>
          </View>
        </View>

        {isOwner && !isCurrentDevice && (
          <View style={styles.deviceActions}>
            {isRevoked ? (
              <TouchableOpacity
                style={[styles.actionButton, styles.restoreButton]}
                onPress={() => handleUnrevokeDevice(item)}
              >
                <Ionicons name="checkmark-circle-outline" size={18} color="#22c55e" />
                <Text style={styles.restoreButtonText}>Restore Access</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.actionButton, styles.revokeButton]}
                onPress={() => handleRevokeDevice(item)}
              >
                <Ionicons name="ban-outline" size={18} color="#ef4444" />
                <Text style={styles.revokeButtonText}>Revoke Access</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Ionicons name="hardware-chip-outline" size={40} color="#0b6ef9" />
        <Text style={styles.title}>Registered Devices</Text>
        <Text style={styles.subtitle}>
          Manage devices that can access your business data
        </Text>
      </View>

      <View style={styles.statsCard}>
        <View style={styles.statItem}>
          <Text style={styles.statValue}>{devices.length}</Text>
          <Text style={styles.statLabel}>Total Devices</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.statItem}>
          <Text style={styles.statValue}>
            {devices.filter((d) => d.is_revoked === 0).length}
          </Text>
          <Text style={styles.statLabel}>Active</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.statItem}>
          <Text style={styles.statValue}>
            {devices.filter((d) => d.is_revoked === 1).length}
          </Text>
          <Text style={styles.statLabel}>Revoked</Text>
        </View>
      </View>

      <FlatList
        data={devices}
        keyExtractor={(item) => item.device_id}
        renderItem={renderDevice}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Ionicons name="hardware-chip-outline" size={64} color="#cbd5e1" />
            <Text style={styles.emptyText}>No devices registered</Text>
          </View>
        }
      />

      {!isOwner && (
        <View style={styles.permissionBanner}>
          <Ionicons name="information-circle" size={20} color="#64748b" />
          <Text style={styles.permissionText}>
            Only owners can revoke or restore device access
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  header: {
    alignItems: 'center',
    padding: 20,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  title: { fontSize: 24, fontWeight: '700', color: '#0f172a', marginTop: 12 },
  subtitle: { fontSize: 14, color: '#64748b', textAlign: 'center', marginTop: 6, maxWidth: 280 },
  statsCard: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    marginHorizontal: 16,
    marginTop: 16,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  statItem: { flex: 1, alignItems: 'center' },
  statValue: { fontSize: 28, fontWeight: '700', color: '#0f172a' },
  statLabel: { fontSize: 12, color: '#64748b', marginTop: 4, fontWeight: '500' },
  statDivider: { width: 1, backgroundColor: '#e2e8f0', marginHorizontal: 8 },
  list: { padding: 16, paddingTop: 8 },
  deviceCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  currentDeviceCard: { borderColor: '#0b6ef9', borderWidth: 2, backgroundColor: '#eff6ff' },
  revokedDeviceCard: { opacity: 0.7, borderColor: '#cbd5e1' },
  deviceHeader: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  deviceIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#f1f5f9',
    justifyContent: 'center',
    alignItems: 'center',
  },
  deviceInfo: { flex: 1 },
  deviceTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  deviceName: { fontSize: 16, fontWeight: '600', color: '#0f172a' },
  revokedText: { color: '#94a3b8' },
  currentBadge: { backgroundColor: '#0b6ef9', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  currentBadgeText: { fontSize: 11, fontWeight: '700', color: '#fff', textTransform: 'uppercase' },
  revokedBadge: { backgroundColor: '#fee2e2', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  revokedBadgeText: { fontSize: 11, fontWeight: '700', color: '#991b1b', textTransform: 'uppercase' },
  deviceId: { fontSize: 12, color: '#64748b', fontFamily: 'monospace' },
  deviceMeta: { gap: 8, marginBottom: 12 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  metaLabel: { flex: 1, fontSize: 13, color: '#64748b', fontWeight: '500' },
  metaValue: { fontSize: 13, color: '#0f172a', fontWeight: '600' },
  deviceActions: { borderTopWidth: 1, borderTopColor: '#f1f5f9', paddingTop: 12 },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 10,
  },
  revokeButton: { backgroundColor: '#fee2e2' },
  revokeButtonText: { fontSize: 14, fontWeight: '600', color: '#ef4444' },
  restoreButton: { backgroundColor: '#dcfce7' },
  restoreButtonText: { fontSize: 14, fontWeight: '600', color: '#22c55e' },
  emptyContainer: { alignItems: 'center', padding: 48 },
  emptyText: { fontSize: 16, color: '#94a3b8', marginTop: 12 },
  permissionBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 16,
    backgroundColor: '#f1f5f9',
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 12,
  },
  permissionText: { fontSize: 13, fontWeight: '600', color: '#64748b' },
});
