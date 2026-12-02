import React, { useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Alert, ScrollView,
  useWindowDimensions, Modal, TextInput, ActivityIndicator,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { getOne, query, run, generateUUID } from '../lib/db';
import { emitInventoryResetApplied, emitUserUpdated } from '../lib/sync-events';

export function SettingsScreen({ navigation }: any) {
  const { user, businessId, businessName, isOffline, logout } = useAuth();
  const isOwner = user?.role === 'owner';
  const [resettingInventory, setResettingInventory] = useState(false);
  const [localBusinessName, setLocalBusinessName] = useState(businessName || '-');
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  // Edit profile modal state
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [saving, setSaving] = useState(false);

  useFocusEffect(
    React.useCallback(() => {
      if (!businessId) return;
      const row = getOne<{ name: string }>('SELECT name FROM businesses WHERE id = ?', [businessId]);
      setLocalBusinessName(row?.name || businessName || '-');
    }, [businessId, businessName])
  );

  const openEditProfile = () => {
    setEditName(user?.full_name || '');
    setEditEmail(user?.email || '');
    setEditPhone(user?.phone || '');
    setEditModalVisible(true);
  };

  const handleSaveProfile = async () => {
    if (!user || !businessId) return;
    const name = editName.trim();
    if (!name) {
      Alert.alert('Error', 'Name cannot be empty');
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const email = editEmail.trim() || null;
      const phone = editPhone.trim() || null;

      run(
        'UPDATE users SET full_name = ?, email = ?, phone = ?, updated_at = ? WHERE id = ? AND business_id = ?',
        [name, email, phone, now, user.id, businessId]
      );

      emitUserUpdated({
        userId: user.id,
        businessId,
        fullName: name,
        email,
        phone,
        updatedAt: now,
      });

      setEditModalVisible(false);
      Alert.alert('Saved', 'Profile updated successfully.');
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Failed to save profile');
    } finally {
      setSaving(false);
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
      'Reset all stock to zero?',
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
    <>
      <ScrollView style={styles.scroll} contentContainerStyle={[styles.container, isTablet && styles.containerTablet]}>
        {/* Profile Card */}
        <View style={styles.profileCard}>
          <View style={styles.avatarLarge}>
            <Text style={styles.avatarText}>{(user?.full_name || 'U')[0].toUpperCase()}</Text>
          </View>
          <Text style={styles.profileName}>{user?.full_name || '-'}</Text>
          <View style={styles.roleBadge}>
            <Text style={styles.roleText}>{isOwner ? 'Owner' : 'Employee'}</Text>
          </View>
          <TouchableOpacity style={styles.editProfileBtn} onPress={openEditProfile} activeOpacity={0.7}>
            <Ionicons name="pencil-outline" size={14} color="#151513" />
            <Text style={styles.editProfileText}>Edit profile</Text>
          </TouchableOpacity>
        </View>

        {/* Account */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>ACCOUNT</Text>
          <View style={styles.card}>
            <SettingRow label="Email" value={user?.email || 'Not set'} />
            <SettingRow label="Phone" value={user?.phone || 'Not set'} />
            <SettingRow label="Business" value={localBusinessName} />
            <SettingRow label="Status" value={isOffline ? 'Offline' : 'Online'} isLast />
          </View>
        </View>

        {/* Reference */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>REFERENCE</Text>
          <View style={styles.card}>
            <NavRow label="Bearing catalogue" onPress={() => navigation.navigate('Catalog')} isLast />
          </View>
        </View>

        {/* Security */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>SECURITY</Text>
          <View style={styles.card}>
            <NavRow label="Change password" onPress={() => navigation.navigate('ChangePassword')} isLast />
          </View>
        </View>

        {/* Owner-only management */}
        {isOwner && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>MANAGEMENT</Text>
            <View style={styles.card}>
              <NavRow label="Engine types" onPress={() => navigation.navigate('EngineTypes')} />
              <NavRow label="Sets" onPress={() => navigation.navigate('Sets')} />
              <NavRow label="Reports" onPress={() => navigation.navigate('Reports')} />
              <NavRow label="Reconciliation" onPress={() => navigation.navigate('Reconciliation')} />
              <NavRow label="Business settings" onPress={() => navigation.navigate('BusinessSettings')} />
              <NavRow label="Variant labels" onPress={() => navigation.navigate('VariantLabels')} />
              <NavRow label="Employees" onPress={() => navigation.navigate('Employees')} />
              <NavRow label="Backup and restore" onPress={() => navigation.navigate('BackupRestore')} />
              <TouchableOpacity
                style={[styles.row]}
                onPress={handleResetInventory}
                disabled={resettingInventory}
                activeOpacity={0.6}
              >
                <Text style={[styles.rowLabel, { color: '#B23A24', fontWeight: '500' }]}>
                  {resettingInventory ? 'Resetting...' : 'Reset all stock to zero?'}
                </Text>
                <Text style={{ fontSize: 14, color: '#A3A09A' }}>{'>'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout} activeOpacity={0.7}>
          <Text style={styles.logoutText}>Log out</Text>
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Edit Profile Modal */}
      <Modal
        visible={editModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setEditModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalBody, isTablet && styles.modalBodyTablet]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Edit profile</Text>
              <TouchableOpacity onPress={() => setEditModalVisible(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="close" size={22} color="#75726C" />
              </TouchableOpacity>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Full Name *</Text>
              <TextInput
                style={styles.fieldInput}
                value={editName}
                onChangeText={setEditName}
                placeholder="Your full name"
                placeholderTextColor="#A3A09A"
                autoCorrect={false}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Email</Text>
              <TextInput
                style={styles.fieldInput}
                value={editEmail}
                onChangeText={setEditEmail}
                placeholder="email@example.com"
                placeholderTextColor="#A3A09A"
                autoCapitalize="none"
                keyboardType="email-address"
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Phone</Text>
              <TextInput
                style={styles.fieldInput}
                value={editPhone}
                onChangeText={setEditPhone}
                placeholder="08012345678"
                placeholderTextColor="#A3A09A"
                keyboardType="phone-pad"
              />
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setEditModalVisible(false)}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.saveBtn, saving && styles.saveBtnDisabled]}
                onPress={handleSaveProfile}
                disabled={saving}
              >
                {saving
                  ? <ActivityIndicator color="#fff" size="small" />
                  : <Text style={styles.saveBtnText}>Save</Text>
                }
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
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
      <Text style={[styles.rowLabel, { color: '#151513', fontWeight: '500' }]}>{label}</Text>
      <Text style={{ fontSize: 14, color: '#A3A09A' }}>{'>'}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#F2F1EE' },
  container: { padding: 16 },
  containerTablet: { paddingHorizontal: 40, maxWidth: 600, alignSelf: 'center', width: '100%' },

  // Profile card
  profileCard: {
    backgroundColor: '#fff', borderRadius: 8, padding: 24, alignItems: 'center',
    shadowColor: '#151513', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 12, elevation: 2,
  },
  avatarLarge: {
    width: 72, height: 72, borderRadius: 8, backgroundColor: '#F2F1EE',
    justifyContent: 'center', alignItems: 'center', marginBottom: 12,
  },
  avatarText: { fontSize: 28, fontWeight: '800', color: '#151513' },
  profileName: { fontSize: 22, fontWeight: '800', color: '#151513' },
  roleBadge: {
    backgroundColor: '#F2F1EE', borderRadius: 8,
    paddingHorizontal: 14, paddingVertical: 5, marginTop: 8,
  },
  roleText: { fontSize: 13, fontWeight: '600', color: '#3D3B37' },
  editProfileBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    marginTop: 14, paddingHorizontal: 14, paddingVertical: 7,
    borderRadius: 8, borderWidth: 1.5, borderColor: '#151513',
  },
  editProfileText: { fontSize: 13, fontWeight: '600', color: '#151513' },

  // Sections
  section: { marginTop: 20 },
  sectionTitle: { fontSize: 11, fontWeight: '700', color: '#75726C', letterSpacing: 1.2, marginBottom: 8, marginLeft: 4 },
  card: {
    backgroundColor: '#fff', borderRadius: 6, overflow: 'hidden',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: '#F2F1EE' },
  rowLabel: { fontSize: 14, color: '#75726C', flex: 1 },
  rowValue: { fontSize: 14, fontWeight: '600', color: '#151513', maxWidth: '65%', textAlign: 'right' },

  // Logout
  logoutBtn: {
    backgroundColor: '#fff', borderRadius: 6, paddingVertical: 16, alignItems: 'center',
    marginTop: 20, borderWidth: 1.5, borderColor: '#EBB2A5',
  },
  logoutText: { color: '#B23A24', fontWeight: '700', fontSize: 16 },

  // Edit modal
  modalOverlay: {
    flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(21,21,19,0.45)',
  },
  modalBody: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    padding: 24, paddingBottom: 36,
  },
  modalBodyTablet: { maxWidth: 520, alignSelf: 'center', width: '100%', borderRadius: 8, marginBottom: 40 },
  modalHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#151513' },
  fieldGroup: { marginBottom: 14 },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: '#3D3B37', marginBottom: 6 },
  fieldInput: {
    borderWidth: 1.5, borderColor: '#E1DFDA', backgroundColor: '#F2F1EE',
    borderRadius: 6, paddingHorizontal: 14, paddingVertical: 12,
    fontSize: 15, color: '#151513',
  },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 20 },
  cancelBtn: {
    flex: 1, borderWidth: 1.5, borderColor: '#E1DFDA', borderRadius: 6,
    paddingVertical: 13, alignItems: 'center',
  },
  cancelBtnText: { fontSize: 15, fontWeight: '600', color: '#75726C' },
  saveBtn: {
    flex: 1, backgroundColor: '#151513', borderRadius: 6,
    paddingVertical: 13, alignItems: 'center',
  },
  saveBtnDisabled: { opacity: 0.6 },
  saveBtnText: { fontSize: 15, fontWeight: '700', color: '#fff' },
});
