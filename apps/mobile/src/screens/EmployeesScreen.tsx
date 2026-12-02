import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, Alert, Modal,
  useWindowDimensions, TextInput, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { query, run } from '../lib/db';
import { apiPost } from '../lib/api';
import { getAccessToken } from '../lib/sync-engine';
import { emitEmployeeDeactivated, emitEmployeeReactivated } from '../lib/sync-events';
import { PasswordInput } from '../components/PasswordInput';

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

  // Invite modal
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [inviteExpiry, setInviteExpiry] = useState<string | null>(null);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [generating, setGenerating] = useState(false);

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<Employee | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [resetting, setResetting] = useState(false);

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
    await Clipboard.setStringAsync(inviteCode);
    Alert.alert('Copied', 'Invite code copied to clipboard.');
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

  const openResetPassword = (employee: Employee) => {
    setResetTarget(employee);
    setNewPassword('');
    setConfirmPassword('');
    setShowNewPw(false);
    setShowConfirmPw(false);
  };

  const handleResetPassword = async () => {
    if (!resetTarget) return;

    const pw = newPassword.trim();
    if (pw.length < 6) {
      Alert.alert('Error', 'Password must be at least 6 characters');
      return;
    }
    if (pw !== confirmPassword.trim()) {
      Alert.alert('Error', 'Passwords do not match');
      return;
    }

    const token = await getAccessToken();
    if (!token) {
      Alert.alert('Error', 'Not authenticated. Please log in online first.');
      return;
    }

    setResetting(true);
    try {
      await apiPost(
        '/auth/admin-reset-employee-password',
        { user_id: resetTarget.id, new_password: pw },
        token
      );
      setResetTarget(null);
      Alert.alert(
        'Password reset',
        `${resetTarget.full_name}'s password has been updated. They will need to log in again with the new password.`
      );
    } catch (e: any) {
      Alert.alert('Failed', e.message || 'Could not reset password. Are you online?');
    } finally {
      setResetting(false);
    }
  };

  const formatExpiry = (d: string) => {
    try {
      return new Date(d).toLocaleDateString('en-NG', {
        day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
      });
    } catch { return d; }
  };

  return (
    <View style={styles.container}>
      <View style={styles.headerArea}>
        <TouchableOpacity
          style={[styles.inviteBtn, generating && { opacity: 0.7 }]}
          onPress={handleGenerateInvite}
          disabled={generating}
          activeOpacity={0.7}
        >
          <Ionicons name="link-outline" size={18} color="#fff" />
          <Text style={styles.inviteBtnText}>{generating ? 'Generating...' : 'Generate Invite Code'}</Text>
        </TouchableOpacity>
      </View>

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
                  <View style={[styles.statusDot, { backgroundColor: item.is_active ? '#2F6529' : '#B23A24' }]} />
                  <Text style={styles.statusText}>{item.is_active ? 'Active' : 'Inactive'}</Text>
                </View>
              </View>
            </View>

            <View style={styles.cardDetails}>
              {item.email ? (
                <View style={styles.detailRow}>
                  <Ionicons name="mail-outline" size={14} color="#75726C" />
                  <Text style={styles.detailValue} numberOfLines={1}>{item.email}</Text>
                </View>
              ) : null}
              {item.phone ? (
                <View style={styles.detailRow}>
                  <Ionicons name="call-outline" size={14} color="#75726C" />
                  <Text style={styles.detailValue}>{item.phone}</Text>
                </View>
              ) : null}
              {!item.email && !item.phone ? (
                <Text style={styles.noContact}>No contact info</Text>
              ) : null}

              {user?.role === 'owner' && (
                <View style={styles.actionsRow}>
                  <TouchableOpacity
                    style={[styles.actionBtn, item.is_active ? styles.deactivateBtn : styles.activateBtn]}
                    onPress={() => handleToggleEmployee(item)}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.actionBtnText, item.is_active ? styles.deactivateText : styles.activateText]}>
                      {item.is_active ? 'Deactivate' : 'Activate'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.actionBtn, styles.resetBtn]}
                    onPress={() => openResetPassword(item)}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="key-outline" size={13} color="#151513" />
                    <Text style={[styles.actionBtnText, styles.resetText]}>Reset password</Text>
                  </TouchableOpacity>
                </View>
              )}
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
      <Modal visible={showInviteModal} transparent animationType="fade" onRequestClose={() => setShowInviteModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Invite code</Text>
            <Text style={styles.modalSub}>Share this code with your employee to join your business</Text>
            <View style={styles.codeBox}>
              <Text style={styles.codeText}>{inviteCode}</Text>
            </View>
            {inviteExpiry && <Text style={styles.expiryText}>Expires: {formatExpiry(inviteExpiry)}</Text>}
            <TouchableOpacity style={styles.copyBtn} onPress={handleCopyCode} activeOpacity={0.7}>
              <Text style={styles.copyBtnText}>📋 Copy Code</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.closeBtn} onPress={() => setShowInviteModal(false)} activeOpacity={0.7}>
              <Text style={styles.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        visible={!!resetTarget}
        transparent
        animationType="slide"
        onRequestClose={() => setResetTarget(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { paddingBottom: 28 }]}>
            <View style={styles.resetHeader}>
              <View style={styles.resetIconShell}>
                <Ionicons name="key-outline" size={22} color="#151513" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>Reset password</Text>
                <Text style={styles.resetSubtitle}>{resetTarget?.full_name}</Text>
              </View>
              <TouchableOpacity onPress={() => setResetTarget(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="close" size={22} color="#A3A09A" />
              </TouchableOpacity>
            </View>

            <Text style={styles.resetInfo}>
              The employee will be logged out of all devices and must sign in again with this new password.
            </Text>

            <View style={styles.pwGroup}>
              <Text style={styles.pwLabel}>New password</Text>
              <PasswordInput
                  style={styles.pwInput}
                  value={newPassword}
                  onChangeText={setNewPassword}
                  placeholder="Min. 6 characters"
                  placeholderTextColor="#A3A09A"
                />
            </View>

            <View style={styles.pwGroup}>
              <Text style={styles.pwLabel}>Confirm password</Text>
              <PasswordInput
                  style={styles.pwInput}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder="Re-enter password"
                  placeholderTextColor="#A3A09A"
                />
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelActionBtn} onPress={() => setResetTarget(null)}>
                <Text style={styles.cancelActionText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmResetBtn, resetting && { opacity: 0.6 }]}
                onPress={handleResetPassword}
                disabled={resetting}
              >
                {resetting
                  ? <ActivityIndicator color="#fff" size="small" />
                  : <Text style={styles.confirmResetText}>Reset password</Text>
                }
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F2F1EE' },
  headerArea: { padding: 16, paddingBottom: 8 },
  inviteBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: '#151513', borderRadius: 6, paddingVertical: 14,
    shadowColor: '#151513', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 3,
  },
  inviteBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },

  // Employee card
  card: {
    backgroundColor: '#fff', borderRadius: 6, overflow: 'hidden',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, paddingBottom: 12 },
  avatarBg: {
    width: 44, height: 44, borderRadius: 6, backgroundColor: '#F2F1EE',
    justifyContent: 'center', alignItems: 'center',
  },
  avatarText: { fontSize: 18, fontWeight: '800', color: '#151513' },
  empName: { fontSize: 16, fontWeight: '700', color: '#151513' },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  roleBadge: { backgroundColor: '#F2F1EE', borderRadius: 4, paddingHorizontal: 8, paddingVertical: 3 },
  roleBadgeOwner: { backgroundColor: '#FDF5E6' },
  roleText: { fontSize: 11, fontWeight: '600', color: '#75726C' },
  roleTextOwner: { color: '#8F5207' },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { fontSize: 11, color: '#75726C', fontWeight: '500' },
  cardDetails: {
    paddingHorizontal: 16, paddingBottom: 14, paddingTop: 8,
    borderTopWidth: 1, borderTopColor: '#F2F1EE',
  },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  detailValue: { fontSize: 13, color: '#3D3B37', flex: 1 },
  noContact: { fontSize: 12, color: '#A3A09A', fontStyle: 'italic', marginBottom: 6 },

  // Action buttons
  actionsRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  actionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 5, borderRadius: 5, paddingVertical: 8,
  },
  deactivateBtn: { backgroundColor: '#FBEFEC', borderWidth: 1, borderColor: '#EBB2A5' },
  activateBtn: { backgroundColor: '#EDF4EC', borderWidth: 1, borderColor: '#AFCFA9' },
  resetBtn: { backgroundColor: '#F2F1EE', borderWidth: 1, borderColor: '#e9d5ff' },
  actionBtnText: { fontSize: 12, fontWeight: '700' },
  deactivateText: { color: '#97301D' },
  activateText: { color: '#166534' },
  resetText: { color: '#151513' },

  // Empty state
  emptyContainer: { alignItems: 'center', padding: 48 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#151513' },
  emptySub: { fontSize: 13, color: '#75726C', marginTop: 4, textAlign: 'center' },

  // Shared modal
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(21,21,19,0.4)',
    justifyContent: 'center', alignItems: 'center', padding: 24,
  },
  modalContent: {
    backgroundColor: '#fff', borderRadius: 10, padding: 28,
    width: '100%', maxWidth: 480, alignSelf: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.15, shadowRadius: 24, elevation: 8,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#151513' },
  modalSub: { fontSize: 13, color: '#75726C', textAlign: 'center', lineHeight: 18, marginBottom: 20 },

  // Invite modal
  codeBox: {
    backgroundColor: '#F2F1EE', borderRadius: 6, paddingVertical: 18, paddingHorizontal: 32,
    borderWidth: 2, borderColor: '#151513', borderStyle: 'dashed', alignItems: 'center', marginBottom: 4,
  },
  codeText: { fontSize: 32, fontWeight: '800', color: '#151513', letterSpacing: 4 },
  expiryText: { fontSize: 12, color: '#A3A09A', marginTop: 8, textAlign: 'center' },
  copyBtn: {
    backgroundColor: '#151513', borderRadius: 6, paddingVertical: 14, paddingHorizontal: 32,
    marginTop: 20, width: '100%', alignItems: 'center',
  },
  copyBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  closeBtn: { marginTop: 12, paddingVertical: 10, width: '100%', alignItems: 'center' },
  closeBtnText: { color: '#75726C', fontWeight: '600', fontSize: 14 },

  // Reset password modal
  resetHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  resetIconShell: {
    width: 44, height: 44, borderRadius: 6, backgroundColor: '#F2F1EE',
    alignItems: 'center', justifyContent: 'center',
  },
  resetSubtitle: { fontSize: 13, color: '#75726C', marginTop: 2 },
  resetInfo: {
    fontSize: 13, color: '#75726C', lineHeight: 19,
    backgroundColor: '#F2F1EE', borderRadius: 5, padding: 12, marginBottom: 16,
  },
  pwGroup: { marginBottom: 12 },
  pwLabel: { fontSize: 13, fontWeight: '600', color: '#3D3B37', marginBottom: 6 },
  pwRow: {
    flexDirection: 'row', alignItems: 'center',
    borderWidth: 1.5, borderColor: '#E1DFDA', borderRadius: 6,
    backgroundColor: '#F2F1EE', paddingHorizontal: 14,
  },
  pwInput: { flex: 1, paddingVertical: 12, fontSize: 15, color: '#151513' },
  eyeBtn: { padding: 6 },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 20 },
  cancelActionBtn: {
    flex: 1, borderWidth: 1.5, borderColor: '#E1DFDA', borderRadius: 6,
    paddingVertical: 13, alignItems: 'center',
  },
  cancelActionText: { fontSize: 14, fontWeight: '600', color: '#75726C' },
  confirmResetBtn: {
    flex: 1, backgroundColor: '#151513', borderRadius: 6,
    paddingVertical: 13, alignItems: 'center',
  },
  confirmResetText: { fontSize: 14, fontWeight: '700', color: '#fff' },
});
