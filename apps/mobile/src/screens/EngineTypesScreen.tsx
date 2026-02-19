import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, Alert, Modal,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { query, run, generateUUID, ensureDefaultVariantLabelsForBusiness, ensureProductVariantsForProduct } from '../lib/db';
import { emitEngineTypeCreated, emitEngineTypeDeactivated, emitProductCreated, emitProductVariantCreated } from '../lib/sync-events';

interface EngineType {
  id: string;
  name: string;
  is_active: number;
  business_id: string;
  created_at: string;
  product_count: number;
}

export function EngineTypesScreen() {
  const { businessId, user } = useAuth();
  const [engineTypes, setEngineTypes] = useState<EngineType[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState('');
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const loadEngineTypes = useCallback(() => {
    if (!businessId) return;
    const data = query<EngineType>(
      `SELECT e.*, COALESCE(pc.cnt, 0) AS product_count
       FROM engine_types e
       LEFT JOIN (SELECT engine_type_id, COUNT(*) AS cnt FROM products GROUP BY engine_type_id) pc
         ON pc.engine_type_id = e.id
       WHERE e.business_id = ?
       ORDER BY e.name`,
      [businessId]
    );
    setEngineTypes(data);
  }, [businessId]);

  useFocusEffect(useCallback(() => { loadEngineTypes(); }, [loadEngineTypes]));

  const handleAddEngineType = () => {
    const trimmed = newName.trim();
    if (!trimmed || !businessId || !user) return;

    const engineId = generateUUID();
    const mainId = generateUUID();
    const conrodId = generateUUID();
    const now = new Date().toISOString();
    const normalizedName = trimmed.toUpperCase();
    ensureDefaultVariantLabelsForBusiness(businessId);

    // Insert engine type
    run(
      `INSERT INTO engine_types (id, business_id, name, is_active, created_at) VALUES (?, ?, ?, 1, ?)`,
      [engineId, businessId, normalizedName, now]
    );

    // Auto-create Main Bearing product
    run(
      `INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity, is_active, created_at)
       VALUES (?, ?, ?, ?, 'main', 0, 0, 0, 1, ?)`,
      [mainId, businessId, engineId, `${normalizedName} Main Bearing`, now]
    );

    // Auto-create Conrod Bearing product
    run(
      `INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity, is_active, created_at)
       VALUES (?, ?, ?, ?, 'conrod', 0, 0, 0, 1, ?)`,
      [conrodId, businessId, engineId, `${normalizedName} Conrod Bearing`, now]
    );

    const mainVariants = ensureProductVariantsForProduct(businessId, mainId, 0);
    const conrodVariants = ensureProductVariantsForProduct(businessId, conrodId, 0);

    // Emit sync events
    emitEngineTypeCreated({ engineTypeId: engineId, businessId, name: normalizedName, createdAt: now });
    emitProductCreated({
      productId: mainId, businessId, engineTypeId: engineId,
      name: `${normalizedName} Main Bearing`, type: 'main', price: 0, costPrice: 0, quantity: 0, isActive: true, createdAt: now,
    });
    emitProductCreated({
      productId: conrodId, businessId, engineTypeId: engineId,
      name: `${normalizedName} Conrod Bearing`, type: 'conrod', price: 0, costPrice: 0, quantity: 0, isActive: true, createdAt: now,
    });
    for (const variant of mainVariants.filter((v) => v.created)) {
      emitProductVariantCreated({
        variantId: variant.variant_id,
        businessId,
        productId: mainId,
        label: variant.label,
        numericValue: variant.numeric_value,
        priceOverride: variant.price_override,
        quantity: variant.quantity,
        isActive: true,
        createdAt: now,
      });
    }
    for (const variant of conrodVariants.filter((v) => v.created)) {
      emitProductVariantCreated({
        variantId: variant.variant_id,
        businessId,
        productId: conrodId,
        label: variant.label,
        numericValue: variant.numeric_value,
        priceOverride: variant.price_override,
        quantity: variant.quantity,
        isActive: true,
        createdAt: now,
      });
    }

    setNewName('');
    setShowAdd(false);
    loadEngineTypes();
    Alert.alert('Engine Type Created', `"${normalizedName}" added with Main & Conrod bearing products.`);
  };

  const handleToggleActive = (item: EngineType) => {
    if (user?.role !== 'owner') return;
    const action = item.is_active ? 'deactivate' : 'reactivate';
    Alert.alert(
      `${action.charAt(0).toUpperCase() + action.slice(1)} Engine Type`,
      `Are you sure you want to ${action} "${item.name}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: action.charAt(0).toUpperCase() + action.slice(1),
          style: item.is_active ? 'destructive' : 'default',
          onPress: () => {
            const newActive = item.is_active ? 0 : 1;
            run('UPDATE engine_types SET is_active = ?, updated_at = ? WHERE id = ?', [newActive, new Date().toISOString(), item.id]);
            if (item.is_active) {
              emitEngineTypeDeactivated({ engineTypeId: item.id, businessId: item.business_id });
            }
            loadEngineTypes();
          },
        },
      ]
    );
  };

  const isOwner = user?.role === 'owner';

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text style={styles.headerIcon}>🏭</Text>
          <Text style={styles.headerTitle}>Engine Types</Text>
        </View>
        {isOwner && (
          <TouchableOpacity style={styles.addBtn} onPress={() => setShowAdd(true)} activeOpacity={0.7}>
            <Text style={styles.addBtnText}>+ Add Engine Type</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={styles.countLabel}>
        {engineTypes.length} engine type{engineTypes.length !== 1 ? 's' : ''}
      </Text>

      {/* Engine Types List */}
      <FlatList
        data={engineTypes}
        keyExtractor={(item) => item.id}
        numColumns={isTablet ? 2 : 1}
        key={isTablet ? 'tablet' : 'phone'}
        columnWrapperStyle={isTablet ? { gap: 12 } : undefined}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={[styles.card, isTablet && { flex: 1 }]}
            onLongPress={() => handleToggleActive(item)}
            activeOpacity={0.7}
          >
            <View style={styles.cardLeft}>
              <View style={styles.iconBg}>
                <Text style={styles.icon}>⚙️</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                <View style={styles.metaRow}>
                  <View style={styles.productCountBadge}>
                    <Text style={styles.productCountText}>🔧 {item.product_count} product{item.product_count !== 1 ? 's' : ''}</Text>
                  </View>
                </View>
              </View>
            </View>
            <View style={styles.statusArea}>
              <View style={[styles.statusBadge, item.is_active ? styles.activeBadge : styles.inactiveBadge]}>
                <Text style={[styles.statusText, item.is_active ? styles.activeText : styles.inactiveText]}>
                  {item.is_active ? 'Active' : 'Inactive'}
                </Text>
              </View>
              {isOwner && (
                <Text style={styles.longPressHint}>Hold to toggle</Text>
              )}
            </View>
          </TouchableOpacity>
        )}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyIcon}>🏭</Text>
            <Text style={styles.emptyTitle}>No engine types yet</Text>
            <Text style={styles.emptySub}>
              {isOwner ? 'Tap "+ Add Engine Type" to create your first engine type' : 'No engine types have been created yet'}
            </Text>
          </View>
        }
      />

      {/* Add Engine Type Modal */}
      <Modal visible={showAdd} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, isTablet && styles.modalTablet]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>New Engine Type</Text>
              <TouchableOpacity onPress={() => setShowAdd(false)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.infoBox}>
              <Text style={styles.infoIcon}>💡</Text>
              <Text style={styles.infoText}>
                Creating an engine type will automatically add Main Bearing and Conrod Bearing products for it.
              </Text>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Engine Type Name *</Text>
              <TextInput
                style={styles.modalInput}
                placeholder="e.g. Toyota 2AZ-FE"
                placeholderTextColor="#9ca3af"
                value={newName}
                onChangeText={setNewName}
                autoFocus
              />
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => { setNewName(''); setShowAdd(false); }}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmBtn} onPress={handleAddEngineType} activeOpacity={0.8}>
                <Text style={styles.confirmBtnText}>Create</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f4fa' },
  header: { backgroundColor: '#fff', padding: 12, borderBottomWidth: 1, borderBottomColor: '#e5e7eb' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  headerIcon: { fontSize: 22 },
  headerTitle: { fontSize: 20, fontWeight: '800', color: '#0c1220' },
  addBtn: {
    backgroundColor: '#0b6ef9', borderRadius: 12, paddingVertical: 12, alignItems: 'center',
    shadowColor: '#0b6ef9', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 3,
  },
  addBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  countLabel: { fontSize: 12, color: '#6b7280', paddingHorizontal: 14, paddingTop: 10, fontWeight: '500' },
  card: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#fff', borderRadius: 14, padding: 14,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  cardLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 12 },
  iconBg: {
    width: 44, height: 44, borderRadius: 12, backgroundColor: '#f0f4fa',
    justifyContent: 'center', alignItems: 'center',
  },
  icon: { fontSize: 20 },
  name: { fontSize: 15, fontWeight: '700', color: '#0c1220' },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  productCountBadge: {
    backgroundColor: '#f0f4fa', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3,
  },
  productCountText: { fontSize: 11, color: '#6b7280', fontWeight: '500' },
  statusArea: { alignItems: 'center', paddingLeft: 12, minWidth: 70 },
  statusBadge: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 },
  activeBadge: { backgroundColor: '#f0fdf4' },
  inactiveBadge: { backgroundColor: '#fef2f2' },
  statusText: { fontSize: 12, fontWeight: '700' },
  activeText: { color: '#22c55e' },
  inactiveText: { color: '#ef4444' },
  longPressHint: { fontSize: 9, color: '#9ca3af', marginTop: 4 },
  emptyContainer: { alignItems: 'center', padding: 48 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#0c1220' },
  emptySub: { fontSize: 13, color: '#6b7280', marginTop: 4, textAlign: 'center' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 20 },
  modalContent: { backgroundColor: '#fff', borderRadius: 20, padding: 24 },
  modalTablet: { alignSelf: 'center', width: 500 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  modalTitle: { fontSize: 20, fontWeight: '800', color: '#0c1220' },
  modalClose: { fontSize: 20, color: '#9ca3af', padding: 4 },
  infoBox: {
    flexDirection: 'row', backgroundColor: '#eff6ff', borderRadius: 12, padding: 14, gap: 10,
    marginBottom: 16, alignItems: 'flex-start',
  },
  infoIcon: { fontSize: 16 },
  infoText: { fontSize: 13, color: '#1e40af', flex: 1, lineHeight: 18 },
  inputGroup: { marginBottom: 14 },
  inputLabel: { fontSize: 13, fontWeight: '600', color: '#374151', marginBottom: 6 },
  modalInput: {
    borderWidth: 1.5, borderColor: '#e5e7eb', backgroundColor: '#f9fafb',
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: '#0c1220',
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12, marginTop: 8 },
  cancelBtn: {
    borderWidth: 1.5, borderColor: '#e5e7eb', borderRadius: 12,
    paddingVertical: 12, paddingHorizontal: 20,
  },
  cancelBtnText: { color: '#6b7280', fontWeight: '600', fontSize: 14 },
  confirmBtn: {
    backgroundColor: '#0b6ef9', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 24,
    shadowColor: '#0b6ef9', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 3,
  },
  confirmBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
});
