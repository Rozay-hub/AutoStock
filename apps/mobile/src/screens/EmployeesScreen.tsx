import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, Alert, Modal, useWindowDimensions,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { query, run, generateUUID, getOne } from '../lib/db';
import { apiPost } from '../lib/api';
import { getAccessToken } from '../lib/sync-engine';
import { emitEmployeeDeactivated, emitEmployeeReactivated } from '../lib/sync-events';

interface Employee {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  role: string;
  is_active: number;
}

export function EmployeesScreen() {
  const { businessId, user } = useAuth();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [inviteExpiry, setInviteExpiry] = useState<string | null>(null);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [generating, setGenerating] = useState(false);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const loadEmployees = useCallback(() => {
    if (!businessId || !user) return;
    const data = query<Employee>(
      "SELECT * FROM users WHERE business_id = ? AND id != ? AND LOWER(role) = 'employee' ORDER BY is_active DESC, full_name",
      [businessId, user.id]
    );
    setEmployees(data);
  }, [businessId, user]);

  useFocusEffect(useCallback(() => { loadEmployees(); }, [loadEmployees]));

  const handleGenerateInvite = async () => {
    if (!businessId) return;

    const token = await getAccessToken();
    if (!token) {
      Alert.alert('Error', 'Not authenticated. Please log in online first.');
      return;
    }

    setGenerating(true);
    try {
      const res = await apiPost<{ code: string; expires_at: string }>(
        '/invites/generate',
        { business_id: businessId },
        token
      );
      setInviteCode(res.code);
      setInviteExpiry(res.expires_at);
      setShowInviteModal(true);
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Failed to generate invite code. Are you online?');
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyCode = async () => {
    if (!inviteCode) return;
    try {
      console.log('[AutoStock Mobile] Invite copy pressed');
      await Clipboard.setStringAsync(inviteCode);
      Alert.alert('Copied', 'Invite code copied to clipboard.');
    } catch (e: any) {
      Alert.alert('Copy Failed', e?.message || 'Unable to copy invite code.');
    }
  };

  const handleToggleEmployee = (employee: Employee) => {
    if (!businessId || user?.role !== 'owner') return;
    const nextActive = employee.is_active ? 0 : 1;
    run('UPDATE users SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [nextActive, employee.id]);
    if (nextActive === 0) {
      emitEmployeeDeactivated({ businessId, userId: employee.id });
    } else {
      emitEmployeeReactivated({ businessId, userId: employee.id });
    }
    loadEmployees();
  };

  const formatExpiry = (d: string) => {
    try {
      return new Date(d).toLocaleDateString('en-NG', {
        day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
      });
    } catch {
      return d;
    }
  };

  return (
    <View style={styles.container}>
      {/* Generate Invite Button */}
      <View style={styles.headerArea}>
        <TouchableOpacity
          style={[styles.inviteBtn, generating && { opacity: 0.7 }]}
          onPress={handleGenerateInvite}
          disabled={generating}
          activeOpacity={0.7}
        >
          <Text style={styles.inviteBtnText}>{generating ? 'Generating...' : '🔗 Generate Invite Code'}</Text>
        </TouchableOpacity>
      </View>

      {/* Employee List */}
      <FlatList
        data={employees}
        keyExtractor={(item) => item.id}
        numColumns={isTablet ? 2 : 1}
        key={isTablet ? 'tablet' : 'phone'}
        columnWrapperStyle={isTablet ? { gap: 12 } : undefined}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 10 }}
        renderItem={({ item }) => (
          <View style={[styles.card, isTablet && { flex: 1 }]}>
            <View style={styles.cardHeader}>
              <View style={styles.avatarBg}>
                <Text style={styles.avatarText}>{(item.full_name || '?')[0].toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.empName}>{item.full_name}</Text>
                <View style={styles.badgeRow}>
                  <View style={[styles.roleBadge, item.role === 'owner' && styles.roleBadgeOwner]}>
                    <Text style={[styles.roleText, item.role === 'owner' && styles.roleTextOwner]}>
                      {item.role === 'owner' ? '👑 Owner' : '👤 Employee'}
                    </Text>
                  </View>
                  <View style={[styles.statusDot, { backgroundColor: item.is_active ? '#22c55e' : '#ef4444' }]} />
                  <Text style={styles.statusText}>{item.is_active ? 'Active' : 'Inactive'}</Text>
                </View>
              </View>
            </View>
            <View style={styles.cardDetails}>
              {item.email ? (
                <View style={styles.detailRow}>
                  <Text style={styles.detailIcon}>📧</Text>
                  <Text style={styles.detailValue} numberOfLines={1}>{item.email}</Text>
                </View>
              ) : null}
              {item.phone ? (
                <View style={styles.detailRow}>
                  <Text style={styles.detailIcon}>📱</Text>
                  <Text style={styles.detailValue}>{item.phone}</Text>
                </View>
              ) : null}
              {!item.email && !item.phone ? (
                <Text style={styles.noContact}>No contact info</Text>
              ) : null}
              {user?.role === 'owner' ? (
                <TouchableOpacity
                  style={[styles.actionBtn, item.is_active ? styles.deactivateBtn : styles.activateBtn]}
                  onPress={() => handleToggleEmployee(item)}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.actionBtnText, item.is_active ? styles.deactivateText : styles.activateText]}>
                    {item.is_active ? 'Deactivate' : 'Activate'}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        )}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyIcon}>👥</Text>
            <Text style={styles.emptyTitle}>No employees yet</Text>
            <Text style={styles.emptySub}>Generate an invite code to add team members</Text>
          </View>
        }
      />

      {/* Invite Code Modal */}
      <Modal
        visible={showInviteModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowInviteModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>🎉 Invite Code Generated</Text>
            <Text style={styles.modalSub}>Share this code with your employee to join your business</Text>

            <View style={styles.codeBox}>
              <Text style={styles.codeText}>{inviteCode}</Text>
            </View>

            {inviteExpiry && (
              <Text style={styles.expiryText}>Expires: {formatExpiry(inviteExpiry)}</Text>
            )}

            <TouchableOpacity style={styles.copyBtn} onPress={handleCopyCode} activeOpacity={0.7}>
              <Text style={styles.copyBtnText}>📋 Copy Code</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.closeBtn}
              onPress={() => setShowInviteModal(false)}
              activeOpacity={0.7}
            >
              <Text style={styles.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f4fa' },
  headerArea: { padding: 16, paddingBottom: 8 },
  inviteBtn: {
    backgroundColor: '#0b6ef9', borderRadius: 14, paddingVertical: 14, alignItems: 'center',
    shadowColor: '#0b6ef9', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 3,
  },
  inviteBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  card: {
    backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  cardHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, paddingBottom: 12,
  },
  avatarBg: {
    width: 44, height: 44, borderRadius: 14, backgroundColor: '#eef4ff',
    justifyContent: 'center', alignItems: 'center',
  },
  avatarText: { fontSize: 18, fontWeight: '800', color: '#0b6ef9' },
  empName: { fontSize: 16, fontWeight: '700', color: '#0c1220' },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  roleBadge: {
    backgroundColor: '#f0f4fa', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3,
  },
  roleBadgeOwner: { backgroundColor: '#fef3c7' },
  roleText: { fontSize: 11, fontWeight: '600', color: '#6b7280' },
  roleTextOwner: { color: '#92400e' },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { fontSize: 11, color: '#6b7280', fontWeight: '500' },
  cardDetails: {
    paddingHorizontal: 16, paddingBottom: 14, paddingTop: 4,
    borderTopWidth: 1, borderTopColor: '#f3f4f6',
  },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  detailIcon: { fontSize: 14, width: 22 },
  detailValue: { fontSize: 13, color: '#374151', flex: 1 },
  noContact: { fontSize: 12, color: '#9ca3af', fontStyle: 'italic', marginTop: 6 },
  emptyContainer: { alignItems: 'center', padding: 48 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#0c1220' },
  emptySub: { fontSize: 13, color: '#6b7280', marginTop: 4, textAlign: 'center' },
  // Modal styles
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center', alignItems: 'center', padding: 24,
  },
  modalContent: {
    backgroundColor: '#fff', borderRadius: 24, padding: 28, width: '100%', maxWidth: 480,
    alignSelf: 'center', alignItems: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.15, shadowRadius: 24, elevation: 8,
  },
  modalTitle: { fontSize: 20, fontWeight: '800', color: '#0c1220', marginBottom: 8 },
  modalSub: { fontSize: 13, color: '#6b7280', textAlign: 'center', lineHeight: 18, marginBottom: 20 },
  codeBox: {
    backgroundColor: '#f0f4fa', borderRadius: 16, paddingVertical: 18, paddingHorizontal: 32,
    borderWidth: 2, borderColor: '#0b6ef9', borderStyle: 'dashed',
  },
  codeText: { fontSize: 32, fontWeight: '800', color: '#0b6ef9', letterSpacing: 4 },
  expiryText: { fontSize: 12, color: '#9ca3af', marginTop: 12 },
  copyBtn: {
    backgroundColor: '#0b6ef9', borderRadius: 12, paddingVertical: 14, paddingHorizontal: 32,
    marginTop: 20, width: '100%', alignItems: 'center',
    shadowColor: '#0b6ef9', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 3,
  },
  copyBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  closeBtn: {
    marginTop: 12, paddingVertical: 10, width: '100%', alignItems: 'center',
  },
  closeBtnText: { color: '#6b7280', fontWeight: '600', fontSize: 14 },
  actionBtn: {
    marginTop: 10,
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: 'center',
  },
  deactivateBtn: { backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca' },
  activateBtn: { backgroundColor: '#ecfdf5', borderWidth: 1, borderColor: '#bbf7d0' },
  actionBtnText: { fontSize: 12, fontWeight: '700' },
  deactivateText: { color: '#b91c1c' },
  activateText: { color: '#166534' },
});
