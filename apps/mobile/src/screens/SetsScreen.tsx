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
import { parseSizePrices, priceRange, sizePricesFromDrafts } from '../lib/set-prices';
import { SizePriceBoxes } from '../components/SizePriceBoxes';

interface SetRow {
  id: string;
  name: string;
  price: number;
  size_prices?: string | null;
  is_active: number;
  engine_type_id: string | null;
  engine_name: string | null;
  item_count: number;
}

const TYPE_NAME: Record<string, string> = {
  main: 'Main', conrod: 'Conrod', thrust_washer: 'Thrust', piston_ring: 'Rings', cylinder_liner: 'Liner', other: 'Other',
};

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
  const [newSizePrices, setNewSizePrices] = useState<Record<string, string>>({});
  const [editSizePrices, setEditSizePrices] = useState<Record<string, string>>({});
  const [sizeLabels, setSizeLabels] = useState<string[]>([]);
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
    const labels = query<{ label: string }>(
      `SELECT label FROM business_variant_labels
       WHERE business_id = ? AND COALESCE(is_active, 1) = 1
       ORDER BY CASE label WHEN 'STD' THEN -1 ELSE COALESCE(numeric_value, 0) END, label`,
      [businessId]
    );
    setSizeLabels(labels.length ? labels.map((l) => l.label) : ['STD', '0.25', '0.50', '0.75', '1.00']);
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
      Alert.alert('Something’s missing', 'Please provide a set name and select an engine type.');
      return;
    }

    const setId = generateUUID();
    const price = parseFloat(newPrice) || 0;
    const sizePrices = sizePricesFromDrafts(newSizePrices);
    const now = new Date().toISOString();

    // All products in the set: locked (main/conrod) + additional
    const allProducts = [
      ...lockedProducts.map((p) => p.id),
      ...Array.from(selectedAdditional),
    ];

    // Insert set
    run(
      `INSERT INTO sets (id, business_id, engine_type_id, name, price, size_prices, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
      [setId, businessId, selectedEngine.id, trimmed, price, Object.keys(sizePrices).length ? JSON.stringify(sizePrices) : null, now]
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
      name: trimmed, price, sizePrices, items: setItemsPayload, createdAt: now,
    });

    setShowCreate(false);
    loadSets();
    Alert.alert('Set saved', `"${trimmed}" created with ${allProducts.length} product${allProducts.length !== 1 ? 's' : ''}.`);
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
    setEditSizePrices(Object.fromEntries(Object.entries(parseSizePrices(showDetail.size_prices)).map(([l, p]) => [l, String(p)])));
    setIsEditingDetail(true);
  };

  const handleSaveSetEdit = () => {
    if (!showDetail || !businessId) return;
    const trimmed = editDetailName.trim();
    if (!trimmed) {
      Alert.alert('Something’s missing', 'Set name cannot be empty.');
      return;
    }
    const nextPrice = parseFloat(editDetailPrice) || 0;
    const nextSizePrices = sizePricesFromDrafts(editSizePrices);

    run(
      'UPDATE sets SET name = ?, price = ?, size_prices = ?, updated_at = ? WHERE id = ?',
      [trimmed, nextPrice, Object.keys(nextSizePrices).length ? JSON.stringify(nextSizePrices) : null, new Date().toISOString(), showDetail.id]
    );

    emitSetUpdated({
      setId: showDetail.id,
      businessId,
      engineTypeId: showDetail.engine_type_id,
      name: trimmed,
      price: nextPrice,
      sizePrices: nextSizePrices,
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
        <Text style={styles.headerNote}>
          Parts sold together as one item. Selling a set takes each part out of stock.
        </Text>
        <View style={styles.titleRow}>
          <Text style={styles.countLabel}>
            {sets.length} {sets.length === 1 ? 'set' : 'sets'}
          </Text>
          {isOwner && (
            <TouchableOpacity style={styles.addBtn} onPress={openCreate} activeOpacity={0.8}>
              <Text style={styles.addBtnText}>New set</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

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
                <Text style={styles.price}>{(() => { const r = priceRange(item.price, item.size_prices); return r.min === r.max ? formatNaira(r.min) : `${formatNaira(r.min)} – ${formatNaira(r.max)}`; })()}</Text>
              </View>
            </View>
            {!item.is_active ? (
              <View style={styles.statusArea}>
                <Text style={styles.hiddenText}>Hidden</Text>
              </View>
            ) : null}
          </TouchableOpacity>
        )}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyTitle}>No sets yet</Text>
            <Text style={styles.emptySub}>
              {isOwner ? 'Tap New set to sell parts together as one item.' : 'No sets yet.'}
            </Text>
          </View>
        }
      />

      {/* Create Set Modal */}
      <Modal visible={showCreate} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, isTablet && styles.modalTablet]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Create set</Text>
              <TouchableOpacity onPress={() => setShowCreate(false)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false}>
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Set name</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="e.g. Toyota 2AZ-FE Bearing Set"
                  placeholderTextColor="#A3A09A"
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
                  <Text style={[styles.pickerBtnText, !selectedEngine && { color: '#A3A09A' }]}>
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
                          <Text style={[styles.pickerOptionText, selectedEngine?.id === et.id && { color: '#151513', fontWeight: '700' }]}>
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
                      
                      <Text style={styles.lockedName} numberOfLines={1}>{p.name}</Text>
                      <View style={styles.typeBadge}>
                        <Text style={styles.typeBadgeText}>{TYPE_NAME[p.type] || p.type}</Text>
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
                        <Text style={[styles.additionalName, isSelected && { color: '#151513' }]} numberOfLines={1}>
                          {p.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Set price (₦)</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="0"
                  placeholderTextColor="#A3A09A"
                  value={newPrice}
                  onChangeText={setNewPrice}
                  keyboardType="numeric"
                />
              </View>
              <SizePriceBoxes labels={sizeLabels} basePrice={parseFloat(newPrice) || 0} values={newSizePrices} onChange={setNewSizePrices} />
            </ScrollView>

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowCreate(false)}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmBtn} onPress={handleCreateSet} activeOpacity={0.8}>
                <Text style={styles.confirmBtnText}>Create set</Text>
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
                <Text style={styles.inputLabel}>Set name</Text>
                <TextInput
                  style={styles.modalInput}
                  value={editDetailName}
                  onChangeText={setEditDetailName}
                />
                <Text style={[styles.inputLabel, { marginTop: 12 }]}>Set price (₦)</Text>
                <TextInput
                  style={styles.modalInput}
                  value={editDetailPrice}
                  onChangeText={setEditDetailPrice}
                  keyboardType="numeric"
                />
                <View style={{ height: 12 }} />
                <SizePriceBoxes labels={sizeLabels} basePrice={parseFloat(editDetailPrice) || 0} values={editSizePrices} onChange={setEditSizePrices} />
              </View>
            ) : (
            <View style={styles.detailInfo}>
              <View style={styles.detailInfoRow}>
                <View style={styles.detailInfoItem}>
                  <Text style={styles.detailInfoValue}>{(() => { const r = priceRange(showDetail?.price ?? 0, showDetail?.size_prices); return r.min === r.max ? formatNaira(r.min) : `${formatNaira(r.min)} – ${formatNaira(r.max)}`; })()}</Text>
                  <Text style={styles.detailInfoLabel}>Set price</Text>
                </View>
                {showDetail?.engine_name && (
                  <View style={styles.detailInfoItem}>
                    <Text style={styles.detailInfoValue}>{showDetail.engine_name}</Text>
                    <Text style={styles.detailInfoLabel}>Engine type</Text>
                  </View>
                )}
                <View style={styles.detailInfoItem}>
                  <View style={[styles.statusBadge, showDetail?.is_active ? styles.activeBadge : styles.inactiveBadge]}>
                    <Text style={[styles.statusText, showDetail?.is_active ? styles.activeText : styles.inactiveText]}>
                      {showDetail?.is_active ? 'On sale' : 'Hidden'}
                    </Text>
                  </View>
                  <Text style={styles.detailInfoLabel}>Status</Text>
                </View>
              </View>
            </View>
            )}

            <Text style={styles.detailSectionTitle}>
              In this set ({detailItems.length})
            </Text>

            <ScrollView style={styles.detailScroll}>
              {detailItems.map((item, idx) => (
                <View key={item.product_id} style={[styles.detailItem, idx < detailItems.length - 1 && styles.detailItemBorder]}>
                  <View style={styles.detailItemLeft}>
                    
                    <Text style={styles.detailItemName} numberOfLines={1}>{item.product_name}</Text>
                  </View>
                  <View style={styles.detailItemRight}>
                    <View style={styles.typeBadge}>
                      <Text style={styles.typeBadgeText}>{TYPE_NAME[item.type] || item.type}</Text>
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
                    <Text style={styles.confirmBtnText}>Save changes</Text>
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
  container: { flex: 1, backgroundColor: '#F2F1EE' },
  header: { backgroundColor: '#fff', paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#E1DFDA', marginBottom: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  headerIcon: { fontSize: 22 },
  headerTitle: { fontSize: 20, fontWeight: '800', color: '#151513' },
  headerNote: { fontSize: 13, color: '#75726C', marginBottom: 10 },
  hiddenText: { fontSize: 12, fontWeight: '600', color: '#A3A09A' },
  addBtn: { backgroundColor: '#151513', borderRadius: 5, paddingHorizontal: 14, minHeight: 38, justifyContent: 'center' },
  addBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  countLabel: { fontSize: 13, color: '#151513', fontWeight: '600' },
  card: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#fff', borderRadius: 6, padding: 14,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  cardLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 12 },
  iconBg: {
    width: 44, height: 44, borderRadius: 6, backgroundColor: '#F2F1EE',
    justifyContent: 'center', alignItems: 'center',
  },
  icon: { fontSize: 20 },
  name: { fontSize: 15, fontWeight: '700', color: '#151513' },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' },
  engineBadge: {
    backgroundColor: '#F2F1EE', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2,
  },
  engineText: { fontSize: 11, color: '#75726C', fontWeight: '500' },
  itemCountBadge: {
    backgroundColor: '#F2F1EE', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2,
  },
  itemCountText: { fontSize: 11, color: '#151513', fontWeight: '500' },
  price: { fontSize: 14, fontWeight: '700', color: '#151513', marginTop: 4 },
  statusArea: { alignItems: 'center', paddingLeft: 12, minWidth: 70 },
  statusBadge: { borderRadius: 4, paddingHorizontal: 10, paddingVertical: 4 },
  activeBadge: { backgroundColor: '#EDF4EC' },
  inactiveBadge: { backgroundColor: '#FBEFEC' },
  statusText: { fontSize: 12, fontWeight: '700' },
  activeText: { color: '#2F6529' },
  inactiveText: { color: '#B23A24' },
  emptyContainer: { alignItems: 'center', padding: 48 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#151513' },
  emptySub: { fontSize: 13, color: '#75726C', marginTop: 4, textAlign: 'center' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(21,21,19,0.4)', justifyContent: 'center', padding: 20 },
  modalContent: { backgroundColor: '#fff', borderRadius: 8, padding: 24, maxHeight: '85%' },
  modalTablet: { alignSelf: 'center', width: '92%', maxWidth: 540 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  modalTitle: { fontSize: 20, fontWeight: '800', color: '#151513', flex: 1 },
  modalClose: { fontSize: 20, color: '#A3A09A', padding: 4 },
  editLink: { fontSize: 14, fontWeight: '700', color: '#151513' },
  modalScroll: { flexGrow: 0 },
  inputGroup: { marginBottom: 14 },
  inputLabel: { fontSize: 13, fontWeight: '600', color: '#3D3B37', marginBottom: 6 },
  modalInput: {
    borderWidth: 1.5, borderColor: '#E1DFDA', backgroundColor: '#F2F1EE',
    borderRadius: 6, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: '#151513',
  },
  pickerBtn: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    borderWidth: 1.5, borderColor: '#E1DFDA', backgroundColor: '#F2F1EE',
    borderRadius: 6, paddingHorizontal: 14, paddingVertical: 12,
  },
  pickerBtnText: { fontSize: 15, color: '#151513' },
  pickerArrow: { fontSize: 12, color: '#A3A09A' },
  pickerDropdown: {
    backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#E1DFDA', borderRadius: 6,
    marginTop: 6, overflow: 'hidden',
  },
  pickerEmpty: { padding: 14, color: '#A3A09A', fontSize: 13, textAlign: 'center' },
  pickerOption: { paddingVertical: 12, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: '#F2F1EE' },
  pickerOptionSelected: { backgroundColor: '#F2F1EE' },
  pickerOptionText: { fontSize: 14, color: '#151513' },
  sectionBlock: { marginBottom: 16 },
  sectionLabel: { fontSize: 13, fontWeight: '700', color: '#3D3B37', marginBottom: 8 },
  lockedItem: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#F2F1EE', borderRadius: 5, padding: 10, marginBottom: 6,
  },
  lockedIcon: { fontSize: 16 },
  lockedName: { flex: 1, fontSize: 13, fontWeight: '600', color: '#151513' },
  typeBadge: {
    backgroundColor: '#F2F1EE', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2,
  },
  typeBadgeText: { fontSize: 11, fontWeight: '600', color: '#57544F' },
  additionalItem: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 10, paddingHorizontal: 10, borderRadius: 5, marginBottom: 4,
  },
  additionalItemSelected: { backgroundColor: '#F2F1EE' },
  checkbox: {
    width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: '#CBC8C1',
    justifyContent: 'center', alignItems: 'center',
  },
  checkboxChecked: { backgroundColor: '#151513', borderColor: '#151513' },
  checkmark: { color: '#fff', fontSize: 13, fontWeight: '800' },
  additionalName: { flex: 1, fontSize: 13, fontWeight: '500', color: '#151513' },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12, marginTop: 8 },
  cancelBtn: {
    borderWidth: 1.5, borderColor: '#E1DFDA', borderRadius: 6,
    paddingVertical: 12, paddingHorizontal: 20,
  },
  cancelBtnText: { color: '#75726C', fontWeight: '600', fontSize: 14 },
  confirmBtn: {
    backgroundColor: '#151513', borderRadius: 6, paddingVertical: 12, paddingHorizontal: 24,
    shadowColor: '#151513', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 3,
  },
  confirmBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  detailInfo: {
    backgroundColor: '#F2F1EE', borderRadius: 6, padding: 16, marginBottom: 16,
  },
  detailInfoRow: { flexDirection: 'row', gap: 12 },
  detailInfoItem: { flex: 1, alignItems: 'center' },
  detailInfoValue: { fontSize: 15, fontWeight: '700', color: '#151513' },
  detailInfoLabel: { fontSize: 11, color: '#75726C', marginTop: 2 },
  detailSectionTitle: { fontSize: 14, fontWeight: '700', color: '#151513', marginBottom: 10 },
  detailScroll: { maxHeight: 260 },
  detailItem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10 },
  detailItemBorder: { borderBottomWidth: 1, borderBottomColor: '#F2F1EE' },
  detailItemLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 8 },
  detailItemIcon: { fontSize: 14 },
  detailItemName: { fontSize: 13, fontWeight: '600', color: '#151513', flex: 1 },
  detailItemRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  detailQty: { fontSize: 13, fontWeight: '700', color: '#75726C' },
  noItems: { textAlign: 'center', color: '#A3A09A', fontSize: 13, padding: 20 },
});
