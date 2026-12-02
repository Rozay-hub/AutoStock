import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Alert, ScrollView, ActivityIndicator,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import { useAuth } from '../context/AuthContext';
import { getDatabase, getActiveBusinessId, closeActiveDatabase, reopenActiveDatabase } from '../lib/db';

interface BackupInfo {
  size: string;
  lastModified: string;
  tableCount: number;
}

export function BackupRestoreScreen() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [dbInfo, setDbInfo] = useState<BackupInfo | null>(null);
  const [loading, setLoading] = useState(false);

  const getDbPath = () => {
    const businessId = getActiveBusinessId();
    const dbFile = businessId ? `autostock_${businessId}.db` : 'autostock.db';
    return `${FileSystem.documentDirectory}SQLite/${dbFile}`;
  };

  const loadDbInfo = useCallback(async () => {
    try {
      const db = getDatabase();
      const dbPath = getDbPath();

      // Get file size
      const fileInfo = await FileSystem.getInfoAsync(dbPath);
      const sizeInBytes = (fileInfo as any).size || 0;
      const sizeInMB = (sizeInBytes / (1024 * 1024)).toFixed(2);

      // Get table count
      const tables = db.getAllSync<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
      );

      setDbInfo({
        size: `${sizeInMB} MB`,
        lastModified: fileInfo.exists
          ? new Date((fileInfo as any).modificationTime * 1000).toLocaleString('en-NG')
          : 'Unknown',
        tableCount: tables.length,
      });
    } catch (error: any) {
      console.error('[Backup] Failed to load DB info:', error);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void loadDbInfo();
  }, [loadDbInfo]));

  const handleBackup = async () => {
    if (!isOwner) {
      Alert.alert('Only the owner can do this', 'Only business owners can create backups.');
      return;
    }

    try {
      setLoading(true);
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
      const backupFileName = `autostock-backup-${timestamp}.db`;
      const dbPath = getDbPath();
      const backupPath = `${FileSystem.cacheDirectory}${backupFileName}`;

      // Copy database to cache
      await FileSystem.copyAsync({
        from: dbPath,
        to: backupPath,
      });

      // Share the backup file
      const sharingAvailable = await Sharing.isAvailableAsync();
      if (!sharingAvailable) {
        Alert.alert('Error', 'Sharing is not available on this device.');
        setLoading(false);
        return;
      }

      await Sharing.shareAsync(backupPath, {
        dialogTitle: 'Save AutoStock Backup',
        mimeType: 'application/x-sqlite3',
      });

      Alert.alert(
        'Backup saved',
        `Database backup created successfully.\n\nFile: ${backupFileName}\n\nSave this file securely. You can restore from it later.`
      );
    } catch (error: any) {
      console.error('[Backup] Backup failed:', error);
      Alert.alert('Backup didn’t save', error?.message || 'Failed to create backup. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleRestore = async () => {
    if (!isOwner) {
      Alert.alert('Only the owner can do this', 'Only business owners can restore backups.');
      return;
    }

    Alert.alert(
      'Warning',
      'Restoring a backup will REPLACE all current data with the backup data. This action cannot be undone.\n\nMake sure you have a recent backup before proceeding.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          style: 'destructive',
          onPress: async () => {
            try {
              setLoading(true);

              // Pick backup file
              const result = await DocumentPicker.getDocumentAsync({
                type: 'application/x-sqlite3',
                copyToCacheDirectory: true,
              });

              if (result.canceled) {
                setLoading(false);
                return;
              }

              const pickedFile = result.assets[0];
              const dbPath = getDbPath();

              // Verify file is a valid SQLite database
              const fileInfo = await FileSystem.getInfoAsync(pickedFile.uri);
              if (!fileInfo.exists) {
                throw new Error('Selected file does not exist');
              }

              const expectedBusinessId = getActiveBusinessId();
              const safetyPath = `${FileSystem.cacheDirectory}pre-restore-safety.db`;

              Alert.alert(
                'Restore this backup?',
                `You selected: ${pickedFile.name}\n\nReplace current database with this backup?`,
                [
                  { text: 'Cancel', style: 'cancel', onPress: () => setLoading(false) },
                  {
                    text: 'Restore',
                    style: 'destructive',
                    onPress: async () => {
                      try {
                        // Keep a copy of the current (live) database so we can roll back
                        // automatically if the picked file turns out not to be a valid backup.
                        await FileSystem.copyAsync({ from: dbPath, to: safetyPath });

                        // Close the live handle before touching the file on disk — overwriting
                        // an open (possibly WAL-mode) SQLite file in place is undefined behavior.
                        closeActiveDatabase();

                        await FileSystem.copyAsync({
                          from: pickedFile.uri,
                          to: dbPath,
                        });

                        const restored = reopenActiveDatabase();

                        if (!restored.businessId) {
                          throw new Error('Selected file is not a valid AutoStock backup (no business data found).');
                        }
                        if (expectedBusinessId && restored.businessId !== expectedBusinessId) {
                          throw new Error(
                            `This backup belongs to a different business ("${restored.businessName}"). Restore cancelled to avoid mixing data between businesses.`
                          );
                        }

                        Alert.alert(
                          'Restore finished',
                          'Database restored successfully. Please restart the app to apply changes.'
                        );
                      } catch (restoreError: any) {
                        console.error('[Backup] Restore failed:', restoreError);
                        // Roll back to the pre-restore copy so a bad/wrong-business file
                        // can't leave the app pointed at invalid or mismatched data.
                        try {
                          closeActiveDatabase();
                          const safetyInfo = await FileSystem.getInfoAsync(safetyPath);
                          if (safetyInfo.exists) {
                            await FileSystem.copyAsync({ from: safetyPath, to: dbPath });
                          }
                          reopenActiveDatabase();
                        } catch (rollbackError) {
                          console.error('[Backup] Rollback after failed restore also failed:', rollbackError);
                        }
                        Alert.alert(
                          'Restore didn’t finish',
                          (restoreError?.message || 'Failed to restore backup.') + ' Your original data is intact.'
                        );
                      } finally {
                        try {
                          await FileSystem.deleteAsync(safetyPath, { idempotent: true });
                        } catch {}
                        setLoading(false);
                      }
                    },
                  },
                ]
              );
            } catch (error: any) {
              console.error('[Backup] Restore selection failed:', error);
              Alert.alert('Error', error?.message || 'Failed to select backup file.');
              setLoading(false);
            }
          },
        },
      ]
    );
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Ionicons name="save-outline" size={40} color="#151513" />
        <Text style={styles.title}>Backup and restore</Text>
        <Text style={styles.subtitle}>
          Protect your business data by creating regular backups
        </Text>
      </View>

      {dbInfo && (
        <View style={styles.infoCard}>
          <Text style={styles.infoCardTitle}>Database status</Text>
          <View style={styles.infoRow}>
            <Ionicons name="server-outline" size={20} color="#75726C" />
            <Text style={styles.infoLabel}>Database size</Text>
            <Text style={styles.infoValue}>{dbInfo.size}</Text>
          </View>
          <View style={styles.infoRow}>
            <Ionicons name="time-outline" size={20} color="#75726C" />
            <Text style={styles.infoLabel}>Last modified</Text>
            <Text style={styles.infoValue}>{dbInfo.lastModified}</Text>
          </View>
          <View style={styles.infoRow}>
            <Ionicons name="grid-outline" size={20} color="#75726C" />
            <Text style={styles.infoLabel}>Tables</Text>
            <Text style={styles.infoValue}>{dbInfo.tableCount}</Text>
          </View>
        </View>
      )}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Backup options</Text>

        <TouchableOpacity
          style={[styles.actionCard, !isOwner && styles.actionCardDisabled]}
          onPress={handleBackup}
          disabled={loading || !isOwner}
          activeOpacity={0.7}
        >
          <View style={styles.actionCardLeft}>
            <View style={[styles.iconCircle, styles.iconCircleBlue]}>
              <Ionicons name="cloud-upload-outline" size={28} color="#151513" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.actionCardTitle}>Create backup</Text>
              <Text style={styles.actionCardDesc}>
                Export your complete database to a file
              </Text>
            </View>
          </View>
          {loading ? (
            <ActivityIndicator size="small" color="#151513" />
          ) : (
            <Ionicons name="chevron-forward" size={24} color="#A3A09A" />
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.actionCard, !isOwner && styles.actionCardDisabled]}
          onPress={handleRestore}
          disabled={loading || !isOwner}
          activeOpacity={0.7}
        >
          <View style={styles.actionCardLeft}>
            <View style={[styles.iconCircle, styles.iconCircleOrange]}>
              <Ionicons name="cloud-download-outline" size={28} color="#D97F06" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.actionCardTitle}>Restore from a backup</Text>
              <Text style={styles.actionCardDesc}>
                Replace current data with a backup file
              </Text>
            </View>
          </View>
          {loading ? (
            <ActivityIndicator size="small" color="#D97F06" />
          ) : (
            <Ionicons name="chevron-forward" size={24} color="#A3A09A" />
          )}
        </TouchableOpacity>
      </View>

      <View style={styles.warningCard}>
        <Ionicons name="information-circle" size={24} color="#D97F06" />
        <View style={{ flex: 1 }}>
          <Text style={styles.warningTitle}>Important notes</Text>
          <Text style={styles.warningText}>
            • Create backups regularly to protect against data loss{'\n'}
            • Store backups securely (cloud storage, external drive){'\n'}
            • Test restores periodically to ensure backups work{'\n'}
            • Restoring will replace ALL current data{'\n'}
            • Only owners can create or restore backups
          </Text>
        </View>
      </View>

      {!isOwner && (
        <View style={styles.permissionBanner}>
          <Ionicons name="lock-closed" size={20} color="#75726C" />
          <Text style={styles.permissionText}>
            You need owner permissions to manage backups
          </Text>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F2F1EE' },
  content: { padding: 20 },
  header: { alignItems: 'center', marginBottom: 24 },
  title: { fontSize: 24, fontWeight: '700', color: '#151513', marginTop: 12 },
  subtitle: { fontSize: 14, color: '#75726C', textAlign: 'center', marginTop: 6, maxWidth: '85%', alignSelf: 'center' },
  infoCard: {
    backgroundColor: '#fff',
    borderRadius: 6,
    padding: 20,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: '#E1DFDA',
  },
  infoCardTitle: { fontSize: 16, fontWeight: '700', color: '#151513', marginBottom: 16 },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#F2F1EE',
    gap: 12,
  },
  infoLabel: { flex: 1, fontSize: 14, color: '#75726C', fontWeight: '500' },
  infoValue: { fontSize: 14, color: '#151513', fontWeight: '600' },
  section: { marginBottom: 24 },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#151513',
    marginBottom: 16,
  },
  actionCard: {
    backgroundColor: '#fff',
    borderRadius: 6,
    padding: 18,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#E1DFDA',
  },
  actionCardDisabled: { opacity: 0.5 },
  actionCardLeft: { flexDirection: 'row', alignItems: 'center', gap: 16, flex: 1 },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconCircleBlue: { backgroundColor: '#F2F1EE' },
  iconCircleOrange: { backgroundColor: '#fff7ed' },
  actionCardTitle: { fontSize: 16, fontWeight: '600', color: '#151513', marginBottom: 4 },
  actionCardDesc: { fontSize: 13, color: '#75726C' },
  warningCard: {
    backgroundColor: '#FDF5E6',
    borderRadius: 6,
    padding: 16,
    flexDirection: 'row',
    gap: 12,
    borderWidth: 1,
    borderColor: '#FDF5E6',
    marginBottom: 20,
  },
  warningTitle: { fontSize: 14, fontWeight: '700', color: '#8F5207', marginBottom: 6 },
  warningText: { fontSize: 13, color: '#8F5207', lineHeight: 20 },
  permissionBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 16,
    backgroundColor: '#F2F1EE',
    borderRadius: 6,
    marginTop: 8,
  },
  permissionText: { fontSize: 13, fontWeight: '600', color: '#75726C' },
});
