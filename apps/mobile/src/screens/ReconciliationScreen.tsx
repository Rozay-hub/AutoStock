import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, Alert, Modal,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { query, run, generateUUID } from '../lib/db';
import { formatNaira } from '../lib/currency';
import { emitCorrectionRecorded, emitInventoryMovement } from '../lib/sync-events';
import { colorTokens } from '../theme/tokens';

interface NegativeProduct {
  product_id: string;
  variant_id: string;
  variant_label: string;
  name: string;
  quantity: number;
  price: number;
  cost_price: number;
  engine_type_id: string | null;
  engine_name: string | null;
}

type AdjustMode = 'set_actual' | 'adjust';

interface StockConflict {
  product_id: string;
  product_name: string;
  product_qty: number;
  variant_qty: number;
  qty_diff: number;
}

export function ReconciliationScreen() {
  const { businessId, user } = useAuth();
  const insets = useSafeAreaInsets();
  const [products, setProducts] = useState<NegativeProduct[]>([]);
  const [selected, setSelected] = useState<NegativeProduct | null>(null);
  const [adjustMode, setAdjustMode] = useState<AdjustMode>('set_actual');
  const [inputValue, setInputValue] = useState('');
  const [conflicts, setConflicts] = useState<StockConflict[]>([]);
  const [selectedConflict, setSelectedConflict] = useState<StockConflict | null>(null);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const loadProducts = useCallback(() => {
    if (!businessId) return;
    const data = query<NegativeProduct>(
      `SELECT
         pv.product_id,
         pv.variant_id,
         pv.label as variant_label,
         p.name,
         pv.quantity,
         COALESCE(pv.price_override, p.price) as price,
         p.cost_price,
         p.engine_type_id,
         e.name as engine_name
       FROM product_variants pv
       JOIN products p ON p.id = pv.product_id
       LEFT JOIN engine_types e ON p.engine_type_id = e.id
       WHERE pv.business_id = ?
         AND p.is_active = 1
         AND pv.is_active = 1
         AND pv.quantity < 0
       ORDER BY pv.quantity ASC, p.name ASC`,
      [businessId],
    );
    setProducts(data);

    const conflictRows = query<StockConflict>(
      `SELECT
         p.id as product_id,
         p.name as product_name,
         COALESCE(p.quantity, 0) as product_qty,
         COALESCE(SUM(CASE WHEN pv.is_active = 1 THEN pv.quantity ELSE 0 END), 0) as variant_qty,
         COALESCE(p.quantity, 0) - COALESCE(SUM(CASE WHEN pv.is_active = 1 THEN pv.quantity ELSE 0 END), 0) as qty_diff
       FROM products p
       LEFT JOIN product_variants pv ON pv.product_id = p.id
       WHERE p.business_id = ? AND p.is_active = 1
       GROUP BY p.id, p.name, p.quantity
       HAVING qty_diff <> 0
       ORDER BY ABS(qty_diff) DESC, p.name ASC`,
      [businessId],
    );
    setConflicts(conflictRows);
  }, [businessId]);

  useFocusEffect(useCallback(() => { loadProducts(); }, [loadProducts]));

  const openModal = (product: NegativeProduct, mode: AdjustMode) => {
    setSelected(product);
    setAdjustMode(mode);
    setInputValue('');
  };

  const closeModal = () => {
    setSelected(null);
    setInputValue('');
  };

  const handleConfirm = () => {
    if (!selected || !user || !businessId) return;

    const value = parseInt(inputValue);
    if (isNaN(value)) {
      Alert.alert('Invalid Input', 'Please enter a valid number.');
      return;
    }

    const prevQty = selected.quantity;
    let newQty: number;
    let delta: number;
    let reason: string;
    let action: string;
    let note: string;

    if (adjustMode === 'set_actual') {
      if (value < 0) {
        Alert.alert('Invalid Count', 'Actual count cannot be negative.');
        return;
      }
      newQty = value;
      delta = value - prevQty;
      reason = 'stock_count';
      action = 'reset';
      note = `Stock count: set from ${prevQty} to ${value}`;
    } else {
      // adjust mode
      newQty = prevQty + value;
      delta = value;
      reason = 'adjustment';
      action = delta >= 0 ? 'added' : 'removed';
      note = `Manual adjustment: ${value >= 0 ? '+' : ''}${value}`;
    }

    const logId = generateUUID();
    const now = new Date().toISOString();

    run('UPDATE product_variants SET quantity = ?, updated_at = ? WHERE variant_id = ?', [newQty, now, selected.variant_id]);
    run(
      `UPDATE products
       SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
           updated_at = ?
       WHERE id = ?`,
      [selected.product_id, now, selected.product_id]
    );

    run(
      `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [logId, selected.product_id, action, Math.abs(delta), prevQty, newQty, user.id, user.full_name, note, selected.variant_id, now],
    );

    emitInventoryMovement({
      businessId,
      movementId: logId,
      productId: selected.product_id,
      variantId: selected.variant_id,
      variantLabel: selected.variant_label,
      qtyDelta: delta,
      reason,
      note,
      performedByUserId: user.id,
      createdAt: now,
    });

    closeModal();
    loadProducts();

    Alert.alert(
      'Stock Updated',
      `${selected.name}\n${prevQty} -> ${newQty}`,
    );
  };

  const stockQtyTone = (qty: number) => (qty < 0 ? styles.stockQtyDanger : styles.stockQtyNeutral);
  const tabletColumnWrapperStyle = isTablet ? styles.tabletColumnWrap : undefined;
  const tabletCardStyle = isTablet ? styles.cardTablet : undefined;

  const resolveConflict = (choice: 'product' | 'variants') => {
    if (!selectedConflict || !businessId || !user) return;
    const now = new Date().toISOString();
    let appliedValue = selectedConflict.product_qty;
    let rejectedValue = selectedConflict.variant_qty;

    if (choice === 'variants') {
      appliedValue = selectedConflict.variant_qty;
      rejectedValue = selectedConflict.product_qty;
      run('UPDATE products SET quantity = ?, updated_at = ? WHERE id = ?', [appliedValue, now, selectedConflict.product_id]);
    } else {
      const delta = selectedConflict.product_qty - selectedConflict.variant_qty;
      if (delta !== 0) {
        const variant = query<{ variant_id: string; label: string }>(
          `SELECT variant_id, label
           FROM product_variants
           WHERE product_id = ? AND is_active = 1
           ORDER BY CASE WHEN label = 'STD' THEN 0 ELSE 1 END, label
           LIMIT 1`,
          [selectedConflict.product_id]
        )[0];
        if (variant?.variant_id) {
          run('UPDATE product_variants SET quantity = quantity + ?, updated_at = ? WHERE variant_id = ?', [delta, now, variant.variant_id]);
          run(
            `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              generateUUID(),
              selectedConflict.product_id,
              delta >= 0 ? 'added' : 'removed',
              Math.abs(delta),
              selectedConflict.variant_qty,
              selectedConflict.product_qty,
              user.id,
              user.full_name,
              'Conflict resolution alignment',
              variant.variant_id,
              now,
            ]
          );
          emitInventoryMovement({
            businessId,
            movementId: generateUUID(),
            productId: selectedConflict.product_id,
            variantId: variant.variant_id,
            variantLabel: variant.label,
            qtyDelta: delta,
            reason: 'adjustment',
            note: 'Conflict resolution alignment',
            performedByUserId: user.id,
            createdAt: now,
          });
        }
      }
      run('UPDATE products SET quantity = ?, updated_at = ? WHERE id = ?', [selectedConflict.product_qty, now, selectedConflict.product_id]);
    }

    const payload = {
      productId: selectedConflict.product_id,
      productName: selectedConflict.product_name,
      appliedSource: choice,
      appliedValue,
      rejectedValue,
      resolvedAt: now,
    };
    run(
      `INSERT OR IGNORE INTO audit_logs
        (id, business_id, event_type, entity_type, entity_id, payload_json, created_by, created_by_name, created_at)
       VALUES (?, ?, 'CONFLICT_RESOLUTION_ARCHIVED', 'product', ?, ?, ?, ?, ?)`,
      [generateUUID(), businessId, selectedConflict.product_id, JSON.stringify(payload), user.id, user.full_name, now]
    );
    emitCorrectionRecorded({
      correctionId: generateUUID(),
      businessId,
      entityType: 'product',
      entityId: selectedConflict.product_id,
      correctionType: 'conflict_resolution',
      note: `Resolved product/variant quantity split for ${selectedConflict.product_name}`,
      dataJson: payload,
      createdByUserId: user.id,
      createdByName: user.full_name,
      createdAt: now,
    });

    setSelectedConflict(null);
    loadProducts();
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: 12 }]}>
        <Text style={styles.headerIcon}>STK</Text>
        <View style={styles.flex1}>
          <Text style={styles.headerTitle}>Stock Reconciliation</Text>
          <Text style={styles.headerSub}>Fix negative variant stock items</Text>
        </View>
        <View style={styles.countBadge}>
          <Text style={styles.countBadgeText}>{products.length}</Text>
        </View>
      </View>

      {conflicts.length > 0 && (
        <View style={styles.conflictBox}>
          <Text style={styles.conflictTitle}>Conflicts ({conflicts.length})</Text>
          <Text style={styles.conflictMeta}>Tap a SKU to choose the correct value</Text>
          {conflicts.slice(0, 4).map((conflict) => (
            <TouchableOpacity key={conflict.product_id} style={styles.conflictRow} onPress={() => setSelectedConflict(conflict)}>
              <Text style={styles.conflictName}>{conflict.product_name}</Text>
              <Text style={styles.conflictValues}>{conflict.product_qty} vs {conflict.variant_qty}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      <FlatList
        data={products}
        keyExtractor={(item) => `${item.product_id}:${item.variant_id}`}
        numColumns={isTablet ? 2 : 1}
        key={isTablet ? 'tablet' : 'phone'}
        columnWrapperStyle={tabletColumnWrapperStyle}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={[styles.card, tabletCardStyle]}
            onPress={() => openModal(item, 'set_actual')}
            activeOpacity={0.7}
          >
            <View style={styles.cardTop}>
              <View style={styles.cardLeft}>
                <View style={styles.productIconBg}>
                  <Text style={styles.productIcon}>SKU</Text>
                </View>
                <View style={styles.flex1}>
                  <Text style={styles.productName} numberOfLines={1}>{item.name} ({item.variant_label})</Text>
                  {item.engine_name && (
                    <View style={styles.engineBadge}>
                      <Text style={styles.engineText}>{item.engine_name}</Text>
                    </View>
                  )}
                  <View style={styles.priceRow}>
                    <Text style={styles.price}>{formatNaira(item.price)}</Text>
                    <Text style={styles.costPrice}>Cost: {formatNaira(item.cost_price)}</Text>
                  </View>
                </View>
              </View>
              <View style={styles.stockArea}>
                <Text style={[styles.stockQty, stockQtyTone(item.quantity)]}>
                  {item.quantity}
                </Text>
                <Text style={styles.stockLabel}>in stock</Text>
                {item.quantity < 0 && (
                  <View style={styles.negBadge}>
                    <Text style={styles.negBadgeText}>NEG</Text>
                  </View>
                )}
                {item.quantity === 0 && (
                  <View style={styles.zeroBadge}>
                    <Text style={styles.zeroBadgeText}>ZERO</Text>
                  </View>
                )}
              </View>
            </View>

            <View style={styles.cardBottom}>
              <TouchableOpacity
                style={styles.actionChip}
                onPress={() => openModal(item, 'set_actual')}
                activeOpacity={0.7}
              >
                <Text style={styles.actionChipText}>Set Count</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.actionChip}
                onPress={() => openModal(item, 'adjust')}
                activeOpacity={0.7}
              >
                <Text style={styles.actionChipText}>Adjust</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        )}
        contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 12, paddingBottom: insets.bottom + 20, gap: 10 }}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyIcon}>OK</Text>
            <Text style={styles.emptyTitle}>All stock levels are healthy!</Text>
            <Text style={styles.emptySub}>No products with negative or zero stock</Text>
          </View>
        }
      />

      {/* Adjustment Modal */}
      <Modal visible={!!selected} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, isTablet && styles.modalTablet]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {adjustMode === 'set_actual' ? 'Set Actual Count' : 'Adjust Stock'}
              </Text>
              <TouchableOpacity onPress={closeModal}>
                <Text style={styles.modalClose}>X</Text>
              </TouchableOpacity>
            </View>

            {/* Product info */}
            <View style={styles.stockInfo}>
              <Text style={styles.stockInfoName}>{selected?.name} ({selected?.variant_label})</Text>
              {selected?.engine_name && (
                <View style={styles.engineBadgeWithGap}>
                  <Text style={styles.engineText}>{selected.engine_name}</Text>
                </View>
              )}
              <View style={styles.stockInfoRow}>
                <View style={styles.stockInfoItem}>
                  <Text style={[styles.stockInfoValue, stockQtyTone(selected?.quantity ?? 0)]}>
                    {selected?.quantity}
                  </Text>
                  <Text style={styles.stockInfoLabel}>Current Stock</Text>
                </View>
                <View style={styles.stockInfoItem}>
                  <Text style={styles.stockInfoValue}>{formatNaira(selected?.cost_price ?? 0)}</Text>
                  <Text style={styles.stockInfoLabel}>Cost Price</Text>
                </View>
                <View style={styles.stockInfoItem}>
                  <Text style={styles.stockInfoValue}>{formatNaira(selected?.price ?? 0)}</Text>
                  <Text style={styles.stockInfoLabel}>Sell Price</Text>
                </View>
              </View>
            </View>

            {/* Mode toggle */}
            <View style={styles.modeToggle}>
              <TouchableOpacity
                style={[styles.modeBtn, adjustMode === 'set_actual' && styles.modeBtnActive]}
                onPress={() => { setAdjustMode('set_actual'); setInputValue(''); }}
                activeOpacity={0.7}
              >
                <Text style={[styles.modeBtnText, adjustMode === 'set_actual' && styles.modeBtnTextActive]}>
                  Set Actual Count
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modeBtn, adjustMode === 'adjust' && styles.modeBtnActive]}
                onPress={() => { setAdjustMode('adjust'); setInputValue(''); }}
                activeOpacity={0.7}
              >
                <Text style={[styles.modeBtnText, adjustMode === 'adjust' && styles.modeBtnTextActive]}>
                  Adjust (+/-)
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>
                {adjustMode === 'set_actual'
                  ? 'Actual stock count on hand'
                  : 'Adjustment amount (use negative to subtract)'}
              </Text>
              <TextInput
                style={styles.modalInput}
                placeholder={adjustMode === 'set_actual' ? 'e.g. 10' : 'e.g. 5 or -3'}
                placeholderTextColor="#9ca3af"
                value={inputValue}
                onChangeText={setInputValue}
                keyboardType={adjustMode === 'set_actual' ? 'numeric' : 'numbers-and-punctuation'}
                autoFocus
              />
              {inputValue !== '' && selected && (
                <View style={styles.previewRow}>
                  <Text style={styles.previewLabel}>Result:</Text>
                  <Text style={styles.previewValue}>
                    {selected.quantity}{' -> '}{adjustMode === 'set_actual'
                      ? (parseInt(inputValue) || 0)
                      : selected.quantity + (parseInt(inputValue) || 0)}
                  </Text>
                </View>
              )}
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={closeModal}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.confirmBtn}
                onPress={handleConfirm}
                activeOpacity={0.8}
              >
                <Text style={styles.confirmBtnText}>
                  {adjustMode === 'set_actual' ? 'Set Count' : 'Apply Adjustment'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={!!selectedConflict} transparent animationType="fade" onRequestClose={() => setSelectedConflict(null)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, isTablet && styles.modalTablet]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Conflict Resolution</Text>
              <TouchableOpacity onPress={() => setSelectedConflict(null)}>
                <Text style={styles.modalClose}>X</Text>
              </TouchableOpacity>
            </View>
            {selectedConflict && (
              <>
                <Text style={styles.stockInfoName}>{selectedConflict.product_name}</Text>
                <View style={styles.conflictSplit}>
                  <View style={styles.conflictPane}>
                    <Text style={styles.conflictPaneLabel}>Device A Value</Text>
                    <Text style={styles.conflictPaneMeta}>Product quantity ledger</Text>
                    <Text style={styles.conflictPaneValue}>{selectedConflict.product_qty}</Text>
                  </View>
                  <View style={styles.conflictPane}>
                    <Text style={styles.conflictPaneLabel}>Device B Value</Text>
                    <Text style={styles.conflictPaneMeta}>Variant totals ledger</Text>
                    <Text style={styles.conflictPaneValue}>{selectedConflict.variant_qty}</Text>
                  </View>
                </View>
                <Text style={styles.conflictMeta}>Choose the correct value. Rejected value is archived and synced as a correction.</Text>
                <View style={styles.modalActions}>
                  <TouchableOpacity style={styles.cancelBtn} onPress={() => setSelectedConflict(null)}>
                    <Text style={styles.cancelBtnText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.confirmBtn} onPress={() => resolveConflict('product')}>
                    <Text style={styles.confirmBtnText}>Keep Device A</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.confirmBtn} onPress={() => resolveConflict('variants')}>
                    <Text style={styles.confirmBtnText}>Keep Device B</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colorTokens.surfaceBase },
  flex1: { flex: 1 },
  tabletColumnWrap: { gap: 12 },
  cardTablet: { flex: 1 },
  stockQtyDanger: { color: '#ef4444' },
  stockQtyNeutral: { color: '#6b7280' },

  // Header
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#fff', paddingHorizontal: 24, paddingBottom: 16,
    borderBottomWidth: 1, borderBottomColor: '#e5e7eb',
  },
  headerIcon: { fontSize: 28 },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#0c1220' },
  headerSub: { fontSize: 12, color: '#6b7280', marginTop: 1 },
  countBadge: {
    backgroundColor: '#fef2f2', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4,
  },
  countBadgeText: { fontSize: 16, fontWeight: '800', color: '#ef4444' },
  conflictBox: {
    marginHorizontal: 12,
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#fde68a',
    backgroundColor: '#fffbeb',
    gap: 6,
  },
  conflictTitle: { fontSize: 14, fontWeight: '700', color: '#92400e' },
  conflictMeta: { fontSize: 12, color: '#b45309' },
  conflictRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#ffffff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#fde68a',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  conflictName: { flex: 1, fontSize: 13, fontWeight: '600', color: '#0c1220', marginRight: 8 },
  conflictValues: { fontSize: 12, color: '#6b7280', fontWeight: '600' },

  // Cards
  card: {
    backgroundColor: '#fff', borderRadius: 14, overflow: 'hidden',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  cardTop: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14,
  },
  cardLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 12 },
  productIconBg: {
    width: 44, height: 44, borderRadius: 12, backgroundColor: '#f0f4fa',
    justifyContent: 'center', alignItems: 'center',
  },
  productIcon: { fontSize: 20 },
  productName: { fontSize: 15, fontWeight: '700', color: '#0c1220' },
  engineBadge: {
    backgroundColor: '#f0f4fa', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2,
    alignSelf: 'flex-start', marginTop: 3,
  },
  engineBadgeWithGap: {
    backgroundColor: '#f0f4fa', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2,
    alignSelf: 'flex-start', marginTop: 3, marginBottom: 10,
  },
  engineText: { fontSize: 11, color: '#6b7280', fontWeight: '500' },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  price: { fontSize: 14, fontWeight: '700', color: '#0b6ef9' },
  costPrice: { fontSize: 11, color: '#9ca3af' },

  // Stock area
  stockArea: { alignItems: 'center', paddingLeft: 12, minWidth: 60 },
  stockQty: { fontSize: 22, fontWeight: '800' },
  stockLabel: { fontSize: 10, color: '#6b7280', fontWeight: '500' },
  negBadge: {
    backgroundColor: '#fef2f2', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1, marginTop: 3,
  },
  negBadgeText: { fontSize: 9, fontWeight: '800', color: '#ef4444' },
  zeroBadge: {
    backgroundColor: '#f3f4f6', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1, marginTop: 3,
  },
  zeroBadgeText: { fontSize: 9, fontWeight: '800', color: '#6b7280' },

  // Card bottom actions
  cardBottom: {
    flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingVertical: 10,
    backgroundColor: '#f9fafb', borderTopWidth: 1, borderTopColor: '#f3f4f6',
  },
  actionChip: {
    backgroundColor: '#fff', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5,
    borderWidth: 1, borderColor: '#e5e7eb',
    minHeight: 44,
    justifyContent: 'center',
  },
  actionChipText: { fontSize: 12, color: '#0c1220', fontWeight: '600' },

  // Empty state
  emptyContainer: { alignItems: 'center', padding: 48 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#0c1220' },
  emptySub: { fontSize: 13, color: '#6b7280', marginTop: 4 },

  // Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 20 },
  modalContent: { backgroundColor: '#fff', borderRadius: 20, padding: 24 },
  modalTablet: { alignSelf: 'center', width: '92%', maxWidth: 500 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  modalTitle: { fontSize: 20, fontWeight: '800', color: '#0c1220' },
  modalClose: { fontSize: 20, color: '#9ca3af', padding: 4 },

  // Stock info in modal
  stockInfo: {
    backgroundColor: '#f0f4fa', borderRadius: 14, padding: 16, marginBottom: 16,
  },
  stockInfoName: { fontSize: 16, fontWeight: '700', color: '#0c1220', marginBottom: 8 },
  stockInfoRow: { flexDirection: 'row', gap: 12 },
  stockInfoItem: { flex: 1, alignItems: 'center' },
  stockInfoValue: { fontSize: 16, fontWeight: '700', color: '#0c1220' },
  stockInfoLabel: { fontSize: 11, color: '#6b7280', marginTop: 2 },

  // Mode toggle
  modeToggle: { flexDirection: 'row', gap: 8, marginBottom: 16 },
  modeBtn: {
    flex: 1, borderWidth: 1.5, borderColor: '#e5e7eb', borderRadius: 12,
    paddingVertical: 10, alignItems: 'center', backgroundColor: '#f9fafb',
  },
  modeBtnActive: { borderColor: '#0b6ef9', backgroundColor: '#eef4ff' },
  modeBtnText: { fontSize: 13, fontWeight: '600', color: '#6b7280' },
  modeBtnTextActive: { color: '#0b6ef9' },

  // Input
  inputGroup: { marginBottom: 14 },
  inputLabel: { fontSize: 13, fontWeight: '600', color: '#374151', marginBottom: 6 },
  modalInput: {
    borderWidth: 1.5, borderColor: '#e5e7eb', backgroundColor: '#f9fafb',
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: '#0c1220',
  },
  previewRow: {
    flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8,
    backgroundColor: '#f0fdf4', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6,
  },
  previewLabel: { fontSize: 12, color: '#6b7280', fontWeight: '500' },
  previewValue: { fontSize: 14, fontWeight: '700', color: '#059669' },
  conflictSplit: { flexDirection: 'row', gap: 10, marginTop: 10, marginBottom: 10 },
  conflictPane: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 10,
    backgroundColor: '#f9fafb',
    alignItems: 'center',
  },
  conflictPaneLabel: { fontSize: 11, color: '#6b7280', fontWeight: '600' },
  conflictPaneMeta: { fontSize: 11, color: '#94a3b8', marginTop: 2 },
  conflictPaneValue: { fontSize: 18, fontWeight: '800', color: '#0c1220', marginTop: 2 },

  // Modal actions
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12, marginTop: 8 },
  cancelBtn: {
    borderWidth: 1.5, borderColor: '#e5e7eb', borderRadius: 12,
    paddingVertical: 12, paddingHorizontal: 20,
  },
  cancelBtnText: { color: '#6b7280', fontWeight: '600', fontSize: 14 },
  confirmBtn: {
    backgroundColor: '#059669', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 24,
    shadowColor: '#059669', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 3,
  },
  confirmBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
});

