import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, Alert, Modal,
  ScrollView, useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { query, run, generateUUID } from '../lib/db';
import { formatNaira } from '../lib/currency';
import { emitSetCreated, emitSetUpdated } from '../lib/sync-events';

interface SetRow {
  id: string;
  name: string;
  price: number;
  is_active: number;
  engine_type_id: string | null;
  engine_name: string | null;
  item_count: number;
}

interface EngineType {
  id: string;
  name: string;
}

interface ProductRow {
  id: string;
  name: string;
  type: string;
  engine_type_id: string | null;
}

interface SetItemDetail {
  product_id: string;
  product_name: string;
  qty_required: number;
  type: string;
}

export function SetsScreen() {
  const { businessId, user } = useAuth();
  const [sets, setSets] = useState<SetRow[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [showDetail, setShowDetail] = useState<SetRow | null>(null);
  const [detailItems, setDetailItems] = useState<SetItemDetail[]>([]);
  const [isEditingDetail, setIsEditingDetail] = useState(false);
  const [editDetailName, setEditDetailName] = useState('');
  const [editDetailPrice, setEditDetailPrice] = useState('');

  // Create modal state
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [selectedEngine, setSelectedEngine] = useState<EngineType | null>(null);
  const [showEnginePicker, setShowEnginePicker] = useState(false);
  const [engineTypes, setEngineTypes] = useState<EngineType[]>([]);
  const [availableProducts, setAvailableProducts] = useState<ProductRow[]>([]);
  const [lockedProducts, setLockedProducts] = useState<ProductRow[]>([]);
  const [selectedAdditional, setSelectedAdditional] = useState<Set<string>>(new Set());

  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const loadSets = useCallback(() => {
    if (!businessId) return;
    const data = query<SetRow>(
      `SELECT s.*, e.name AS engine_name, COALESCE(si.cnt, 0) AS item_count
       FROM sets s
       LEFT JOIN engine_types e ON s.engine_type_id = e.id
       LEFT JOIN (SELECT set_id, COUNT(*) AS cnt FROM set_items GROUP BY set_id) si ON si.set_id = s.id
       WHERE s.business_id = ?
       ORDER BY s.name`,
      [businessId]
    );
    setSets(data);
  }, [businessId]);

  useFocusEffect(useCallback(() => { loadSets(); }, [loadSets]));

  const openCreate = () => {
    if (!businessId) return;
    const engines = query<EngineType>(
      'SELECT id, name FROM engine_types WHERE business_id = ? AND is_active = 1 ORDER BY name',
      [businessId]
    );
    setEngineTypes(engines);
    setSelectedEngine(null);
    setLockedProducts([]);
    setAvailableProducts([]);
    setSelectedAdditional(new Set());
    setNewName('');
    setNewPrice('');
    setShowCreate(true);
  };

  const handleSelectEngine = (engine: EngineType) => {
    if (!businessId) return;
    setSelectedEngine(engine);
    setShowEnginePicker(false);

    // Auto-add Main + Conrod products for this engine type
    const locked = query<ProductRow>(
      `SELECT id, name, type, engine_type_id FROM products
       WHERE business_id = ? AND engine_type_id = ? AND type IN ('main', 'conrod') AND is_active = 1
       ORDER BY type`,
      [businessId, engine.id]
    );
    setLockedProducts(locked);

    // Load other available products for the business
    const lockedIds = locked.map((p) => p.id);
    const others = query<ProductRow>(
      `SELECT id, name, type, engine_type_id FROM products
       WHERE business_id = ? AND is_active = 1
       ORDER BY name`,
      [businessId]
    );
    setAvailableProducts(others.filter((p) => !lockedIds.includes(p.id)));
    setSelectedAdditional(new Set());
  };

  const toggleAdditional = (productId: string) => {
    setSelectedAdditional((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }
      return next;
    });
  };

  const handleCreateSet = () => {
    const trimmed = newName.trim();
    if (!trimmed || !businessId || !user || !selectedEngine) {
      Alert.alert('Missing Info', 'Please provide a set name and select an engine type.');
      return;
    }

    const setId = generateUUID();
    const price = parseFloat(newPrice) || 0;
    const now = new Date().toISOString();

    // All products in the set: locked (main/conrod) + additional
    const allProducts = [
      ...lockedProducts.map((p) => p.id),
      ...Array.from(selectedAdditional),
    ];

    // Insert set
    run(
      `INSERT INTO sets (id, business_id, engine_type_id, name, price, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
      [setId, businessId, selectedEngine.id, trimmed, price, now]
    );

    // Insert set_items
    const setItemsPayload: Array<{ productId: string; qtyRequired: number }> = [];
    for (const productId of allProducts) {
      const itemId = generateUUID();
      run(
        `INSERT INTO set_items (id, set_id, product_id, qty_required, created_at) VALUES (?, ?, ?, 1, ?)`,
        [itemId, setId, productId, now]
      );
      setItemsPayload.push({ productId, qtyRequired: 1 });
    }

    // Emit sync event
    emitSetCreated({
      setId, businessId, engineTypeId: selectedEngine.id,
      name: trimmed, price, items: setItemsPayload, createdAt: now,
    });

    setShowCreate(false);
    loadSets();
    Alert.alert('Set Created', `"${trimmed}" created with ${allProducts.length} product${allProducts.length !== 1 ? 's' : ''}.`);
  };

  const openDetail = (item: SetRow) => {
    const items = query<SetItemDetail>(
      `SELECT si.product_id, p.name AS product_name, si.qty_required, p.type
       FROM set_items si
       JOIN products p ON si.product_id = p.id
       WHERE si.set_id = ?
       ORDER BY p.type, p.name`,
      [item.id]
    );
    setDetailItems(items);
    setShowDetail(item);
    setIsEditingDetail(false);
  };

  const startEditDetail = () => {
    if (!showDetail) return;
    setEditDetailName(showDetail.name);
    setEditDetailPrice(String(showDetail.price));
    setIsEditingDetail(true);
  };

  const handleSaveSetEdit = () => {
    if (!showDetail || !businessId) return;
    const trimmed = editDetailName.trim();
    if (!trimmed) {
      Alert.alert('Missing Info', 'Set name cannot be empty.');
      return;
    }
    const nextPrice = parseFloat(editDetailPrice) || 0;

    run(
      'UPDATE sets SET name = ?, price = ?, updated_at = ? WHERE id = ?',
      [trimmed, nextPrice, new Date().toISOString(), showDetail.id]
    );

    emitSetUpdated({
      setId: showDetail.id,
      businessId,
      engineTypeId: showDetail.engine_type_id,
      name: trimmed,
      price: nextPrice,
      isActive: !!showDetail.is_active,
      items: detailItems.map((item) => ({
        productId: item.product_id,
        qtyRequired: item.qty_required,
      })),
    });

    setIsEditingDetail(false);
    setShowDetail(null);
    loadSets();
  };

  const isOwner = user?.role === 'owner';

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text style={styles.headerIcon}>📦</Text>
          <Text style={styles.headerTitle}>Bearing Sets</Text>
        </View>
        {isOwner && (
          <TouchableOpacity style={styles.addBtn} onPress={openCreate} activeOpacity={0.7}>
            <Text style={styles.addBtnText}>+ Create Set</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={styles.countLabel}>
        {sets.length} set{sets.length !== 1 ? 's' : ''}
      </Text>

      {/* Sets List */}
      <FlatList
        data={sets}
        keyExtractor={(item) => item.id}
        numColumns={isTablet ? 2 : 1}
        key={isTablet ? 'tablet' : 'phone'}
        columnWrapperStyle={isTablet ? { gap: 12 } : undefined}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={[styles.card, isTablet && { flex: 1 }]}
            onPress={() => openDetail(item)}
            activeOpacity={0.7}
          >
            <View style={styles.cardLeft}>
              <View style={styles.iconBg}>
                <Text style={styles.icon}>📦</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                <View style={styles.metaRow}>
                  {item.engine_name && (
                    <View style={styles.engineBadge}>
                      <Text style={styles.engineText}>{item.engine_name}</Text>
                    </View>
                  )}
                  <View style={styles.itemCountBadge}>
                    <Text style={styles.itemCountText}>{item.item_count} item{item.item_count !== 1 ? 's' : ''}</Text>
                  </View>
                </View>
                <Text style={styles.price}>{formatNaira(item.price)}</Text>
              </View>
            </View>
            <View style={styles.statusArea}>
              <View style={[styles.statusBadge, item.is_active ? styles.activeBadge : styles.inactiveBadge]}>
                <Text style={[styles.statusText, item.is_active ? styles.activeText : styles.inactiveText]}>
                  {item.is_active ? 'Active' : 'Inactive'}
                </Text>
              </View>
            </View>
          </TouchableOpacity>
        )}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyIcon}>📦</Text>
            <Text style={styles.emptyTitle}>No sets yet</Text>
            <Text style={styles.emptySub}>
              {isOwner ? 'Tap "+ Create Set" to bundle products together' : 'No sets have been created yet'}
            </Text>
          </View>
        }
      />

      {/* Create Set Modal */}
      <Modal visible={showCreate} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, isTablet && styles.modalTablet]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Create Set</Text>
              <TouchableOpacity onPress={() => setShowCreate(false)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false}>
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Set Name *</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="e.g. Toyota 2AZ-FE Bearing Set"
                  placeholderTextColor="#9ca3af"
                  value={newName}
                  onChangeText={setNewName}
                />
              </View>

              {/* Engine Type Picker */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Engine Type *</Text>
                <TouchableOpacity
                  style={styles.pickerBtn}
                  onPress={() => setShowEnginePicker(!showEnginePicker)}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.pickerBtnText, !selectedEngine && { color: '#9ca3af' }]}>
                    {selectedEngine ? `⚙️ ${selectedEngine.name}` : 'Select engine type...'}
                  </Text>
                  <Text style={styles.pickerArrow}>{showEnginePicker ? '▲' : '▼'}</Text>
                </TouchableOpacity>
                {showEnginePicker && (
                  <View style={styles.pickerDropdown}>
                    {engineTypes.length === 0 ? (
                      <Text style={styles.pickerEmpty}>No active engine types found</Text>
                    ) : (
                      engineTypes.map((et) => (
                        <TouchableOpacity
                          key={et.id}
                          style={[styles.pickerOption, selectedEngine?.id === et.id && styles.pickerOptionSelected]}
                          onPress={() => handleSelectEngine(et)}
                        >
                          <Text style={[styles.pickerOptionText, selectedEngine?.id === et.id && { color: '#0b6ef9', fontWeight: '700' }]}>
                            {et.name}
                          </Text>
                        </TouchableOpacity>
                      ))
                    )}
                  </View>
                )}
              </View>

              {/* Locked Products (Main + Conrod) */}
              {lockedProducts.length > 0 && (
                <View style={styles.sectionBlock}>
                  <Text style={styles.sectionLabel}>🔒 Auto-included Products</Text>
                  {lockedProducts.map((p) => (
                    <View key={p.id} style={styles.lockedItem}>
                      <Text style={styles.lockedIcon}>🔧</Text>
                      <Text style={styles.lockedName} numberOfLines={1}>{p.name}</Text>
                      <View style={styles.typeBadge}>
                        <Text style={styles.typeBadgeText}>{p.type}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              )}

              {/* Additional Products Picker */}
              {selectedEngine && availableProducts.length > 0 && (
                <View style={styles.sectionBlock}>
                  <Text style={styles.sectionLabel}>➕ Additional Products</Text>
                  {availableProducts.map((p) => {
                    const isSelected = selectedAdditional.has(p.id);
                    return (
                      <TouchableOpacity
                        key={p.id}
                        style={[styles.additionalItem, isSelected && styles.additionalItemSelected]}
                        onPress={() => toggleAdditional(p.id)}
                        activeOpacity={0.7}
                      >
                        <View style={[styles.checkbox, isSelected && styles.checkboxChecked]}>
                          {isSelected && <Text style={styles.checkmark}>✓</Text>}
                        </View>
                        <Text style={[styles.additionalName, isSelected && { color: '#0b6ef9' }]} numberOfLines={1}>
                          {p.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Set Price (₦) *</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="0.00"
                  placeholderTextColor="#9ca3af"
                  value={newPrice}
                  onChangeText={setNewPrice}
                  keyboardType="numeric"
                />
              </View>
            </ScrollView>

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowCreate(false)}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmBtn} onPress={handleCreateSet} activeOpacity={0.8}>
                <Text style={styles.confirmBtnText}>Create Set</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Set Detail Modal */}
      <Modal visible={!!showDetail} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, isTablet && styles.modalTablet]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{showDetail?.name}</Text>
              {isOwner && !isEditingDetail && (
                <TouchableOpacity onPress={startEditDetail} style={{ marginRight: 12 }}>
                  <Text style={styles.editLink}>Edit</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={() => setShowDetail(null)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            {isEditingDetail ? (
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Set Name *</Text>
                <TextInput
                  style={styles.modalInput}
                  value={editDetailName}
                  onChangeText={setEditDetailName}
                />
                <Text style={[styles.inputLabel, { marginTop: 12 }]}>Set Price (₦) *</Text>
                <TextInput
                  style={styles.modalInput}
                  value={editDetailPrice}
                  onChangeText={setEditDetailPrice}
                  keyboardType="numeric"
                />
              </View>
            ) : (
            <View style={styles.detailInfo}>
              <View style={styles.detailInfoRow}>
                <View style={styles.detailInfoItem}>
                  <Text style={styles.detailInfoValue}>{formatNaira(showDetail?.price ?? 0)}</Text>
                  <Text style={styles.detailInfoLabel}>Set Price</Text>
                </View>
                {showDetail?.engine_name && (
                  <View style={styles.detailInfoItem}>
                    <Text style={styles.detailInfoValue}>⚙️ {showDetail.engine_name}</Text>
                    <Text style={styles.detailInfoLabel}>Engine Type</Text>
                  </View>
                )}
                <View style={styles.detailInfoItem}>
                  <View style={[styles.statusBadge, showDetail?.is_active ? styles.activeBadge : styles.inactiveBadge]}>
                    <Text style={[styles.statusText, showDetail?.is_active ? styles.activeText : styles.inactiveText]}>
                      {showDetail?.is_active ? 'Active' : 'Inactive'}
                    </Text>
                  </View>
                  <Text style={styles.detailInfoLabel}>Status</Text>
                </View>
              </View>
            </View>
            )}

            <Text style={styles.detailSectionTitle}>
              📋 Items ({detailItems.length})
            </Text>

            <ScrollView style={styles.detailScroll}>
              {detailItems.map((item, idx) => (
                <View key={item.product_id} style={[styles.detailItem, idx < detailItems.length - 1 && styles.detailItemBorder]}>
                  <View style={styles.detailItemLeft}>
                    <Text style={styles.detailItemIcon}>🔧</Text>
                    <Text style={styles.detailItemName} numberOfLines={1}>{item.product_name}</Text>
                  </View>
                  <View style={styles.detailItemRight}>
                    <View style={styles.typeBadge}>
                      <Text style={styles.typeBadgeText}>{item.type}</Text>
                    </View>
                    <Text style={styles.detailQty}>x{item.qty_required}</Text>
                  </View>
                </View>
              ))}
              {detailItems.length === 0 && (
                <Text style={styles.noItems}>No items in this set</Text>
              )}
            </ScrollView>

            <View style={[styles.modalActions, { marginTop: 16 }]}>
              {isEditingDetail ? (
                <>
                  <TouchableOpacity style={styles.cancelBtn} onPress={() => setIsEditingDetail(false)}>
                    <Text style={styles.cancelBtnText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.confirmBtn} onPress={handleSaveSetEdit} activeOpacity={0.8}>
                    <Text style={styles.confirmBtnText}>Save Changes</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <TouchableOpacity style={styles.confirmBtn} onPress={() => setShowDetail(null)} activeOpacity={0.8}>
                  <Text style={styles.confirmBtnText}>Close</Text>
                </TouchableOpacity>
              )}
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
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' },
  engineBadge: {
    backgroundColor: '#f0f4fa', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2,
  },
  engineText: { fontSize: 11, color: '#6b7280', fontWeight: '500' },
  itemCountBadge: {
    backgroundColor: '#eff6ff', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2,
  },
  itemCountText: { fontSize: 11, color: '#0b6ef9', fontWeight: '500' },
  price: { fontSize: 14, fontWeight: '700', color: '#0b6ef9', marginTop: 4 },
  statusArea: { alignItems: 'center', paddingLeft: 12, minWidth: 70 },
  statusBadge: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 },
  activeBadge: { backgroundColor: '#f0fdf4' },
  inactiveBadge: { backgroundColor: '#fef2f2' },
  statusText: { fontSize: 12, fontWeight: '700' },
  activeText: { color: '#22c55e' },
  inactiveText: { color: '#ef4444' },
  emptyContainer: { alignItems: 'center', padding: 48 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#0c1220' },
  emptySub: { fontSize: 13, color: '#6b7280', marginTop: 4, textAlign: 'center' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 20 },
  modalContent: { backgroundColor: '#fff', borderRadius: 20, padding: 24, maxHeight: '85%' },
  modalTablet: { alignSelf: 'center', width: '92%', maxWidth: 540 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  modalTitle: { fontSize: 20, fontWeight: '800', color: '#0c1220', flex: 1 },
  modalClose: { fontSize: 20, color: '#9ca3af', padding: 4 },
  editLink: { fontSize: 14, fontWeight: '700', color: '#0b6ef9' },
  modalScroll: { flexGrow: 0 },
  inputGroup: { marginBottom: 14 },
  inputLabel: { fontSize: 13, fontWeight: '600', color: '#374151', marginBottom: 6 },
  modalInput: {
    borderWidth: 1.5, borderColor: '#e5e7eb', backgroundColor: '#f9fafb',
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: '#0c1220',
  },
  pickerBtn: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    borderWidth: 1.5, borderColor: '#e5e7eb', backgroundColor: '#f9fafb',
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12,
  },
  pickerBtnText: { fontSize: 15, color: '#0c1220' },
  pickerArrow: { fontSize: 12, color: '#9ca3af' },
  pickerDropdown: {
    backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#e5e7eb', borderRadius: 12,
    marginTop: 6, overflow: 'hidden',
  },
  pickerEmpty: { padding: 14, color: '#9ca3af', fontSize: 13, textAlign: 'center' },
  pickerOption: { paddingVertical: 12, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  pickerOptionSelected: { backgroundColor: '#eff6ff' },
  pickerOptionText: { fontSize: 14, color: '#0c1220' },
  sectionBlock: { marginBottom: 16 },
  sectionLabel: { fontSize: 13, fontWeight: '700', color: '#374151', marginBottom: 8 },
  lockedItem: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#f0f4fa', borderRadius: 10, padding: 10, marginBottom: 6,
  },
  lockedIcon: { fontSize: 16 },
  lockedName: { flex: 1, fontSize: 13, fontWeight: '600', color: '#0c1220' },
  typeBadge: {
    backgroundColor: '#eff6ff', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2,
  },
  typeBadgeText: { fontSize: 10, fontWeight: '700', color: '#0b6ef9', textTransform: 'uppercase' },
  additionalItem: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 10, paddingHorizontal: 10, borderRadius: 10, marginBottom: 4,
  },
  additionalItemSelected: { backgroundColor: '#eff6ff' },
  checkbox: {
    width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: '#d1d5db',
    justifyContent: 'center', alignItems: 'center',
  },
  checkboxChecked: { backgroundColor: '#0b6ef9', borderColor: '#0b6ef9' },
  checkmark: { color: '#fff', fontSize: 13, fontWeight: '800' },
  additionalName: { flex: 1, fontSize: 13, fontWeight: '500', color: '#0c1220' },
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
  detailInfo: {
    backgroundColor: '#f0f4fa', borderRadius: 14, padding: 16, marginBottom: 16,
  },
  detailInfoRow: { flexDirection: 'row', gap: 12 },
  detailInfoItem: { flex: 1, alignItems: 'center' },
  detailInfoValue: { fontSize: 15, fontWeight: '700', color: '#0c1220' },
  detailInfoLabel: { fontSize: 11, color: '#6b7280', marginTop: 2 },
  detailSectionTitle: { fontSize: 14, fontWeight: '700', color: '#0c1220', marginBottom: 10 },
  detailScroll: { maxHeight: 260 },
  detailItem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10 },
  detailItemBorder: { borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  detailItemLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 8 },
  detailItemIcon: { fontSize: 14 },
  detailItemName: { fontSize: 13, fontWeight: '600', color: '#0c1220', flex: 1 },
  detailItemRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  detailQty: { fontSize: 13, fontWeight: '700', color: '#6b7280' },
  noItems: { textAlign: 'center', color: '#9ca3af', fontSize: 13, padding: 20 },
});
