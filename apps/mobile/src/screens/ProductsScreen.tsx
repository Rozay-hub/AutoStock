import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, Alert, Modal,
  RefreshControl, useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { query, run, generateUUID } from '../lib/db';
import { formatNaira } from '../lib/currency';
import { emitProductCreated, emitProductUpdated, emitInventoryMovement } from '../lib/sync-events';
import { syncNow } from '../lib/sync-engine';

interface Product {
  id: string; name: string; type: string; price: number; cost_price: number;
  quantity: number; engine_type_id: string | null; engine_name: string | null;
}

export function ProductsScreen() {
  const { businessId, user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [showStock, setShowStock] = useState<Product | null>(null);
  const [stockQty, setStockQty] = useState('');
  const [stockCost, setStockCost] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editCostPrice, setEditCostPrice] = useState('');
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newCost, setNewCost] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const loadProducts = useCallback(() => {
    if (!businessId) return;
    const data = query<Product>(
      `SELECT p.*, e.name as engine_name FROM products p
       LEFT JOIN engine_types e ON p.engine_type_id = e.id
       WHERE p.business_id = ? AND p.is_active = 1 ORDER BY p.name`,
      [businessId]
    );
    setProducts(data);
  }, [businessId]);

  useFocusEffect(useCallback(() => { loadProducts(); }, [loadProducts]));

  const filtered = products.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()));

  const handleAddProduct = () => {
    if (!newName.trim() || !businessId || !user) return;
    const id = generateUUID();
    const price = parseFloat(newPrice) || 0;
    const cost = parseFloat(newCost) || 0;
    const now = new Date().toISOString();

    run(`INSERT INTO products (id, business_id, name, type, price, cost_price, quantity, is_active, created_at)
         VALUES (?, ?, ?, 'other', ?, ?, 0, 1, ?)`, [id, businessId, newName.trim(), price, cost, now]);

    emitProductCreated({
      productId: id, businessId, engineTypeId: null, name: newName.trim(),
      type: 'other', price, costPrice: cost, quantity: 0, isActive: true, createdAt: now,
    });

    setNewName(''); setNewPrice(''); setNewCost('');
    setShowAdd(false);
    loadProducts();
  };

  const handleSaveProduct = () => {
    if (!showStock || !businessId || !user) return;
    const qty = parseInt(stockQty) || 0;
    const cost = parseFloat(stockCost) || showStock.cost_price;
    const newSellingPrice = parseFloat(editPrice) || showStock.price;
    const newCostPrice = parseFloat(editCostPrice) || showStock.cost_price;
    const now = new Date().toISOString();

    // Always update prices
    const priceChanged = newSellingPrice !== showStock.price || newCostPrice !== showStock.cost_price;
    if (priceChanged) {
      run('UPDATE products SET price = ?, cost_price = ?, updated_at = ? WHERE id = ?',
        [newSellingPrice, newCostPrice, now, showStock.id]);
      emitProductUpdated({
        productId: showStock.id, businessId,
        name: showStock.name, price: newSellingPrice, costPrice: newCostPrice,
        isActive: true, updatedAt: now,
      });
    }

    // Add stock if quantity entered
    if (qty > 0) {
      const prevQty = showStock.quantity;
      const newQty = prevQty + qty;
      const logId = generateUUID();
      const batchId = generateUUID();

      run('UPDATE products SET quantity = ?, cost_price = ? WHERE id = ?', [newQty, cost, showStock.id]);
      run(`INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, created_at)
           VALUES (?, ?, 'added', ?, ?, ?, ?, ?, 'Stock added', ?)`,
        [logId, showStock.id, qty, prevQty, newQty, user.id, user.full_name, now]);
      run(`INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`, [batchId, businessId, showStock.id, qty, qty, cost, now]);

      emitInventoryMovement({
        businessId,
        movementId: logId, productId: showStock.id, qtyDelta: qty,
        reason: 'stock_in', note: 'Stock added', performedByUserId: user.id, createdAt: now,
      });
    }

    setStockQty(''); setStockCost(''); setEditPrice(''); setEditCostPrice('');
    setShowStock(null);
    loadProducts();

    const msgs: string[] = [];
    if (priceChanged) msgs.push('Prices updated');
    if (qty > 0) msgs.push(`${qty} units added`);
    if (msgs.length > 0) Alert.alert('Product Updated', msgs.join('. ') + '.');
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await syncNow().catch(() => {});
    loadProducts();
    setRefreshing(false);
  };

  const getStockColor = (qty: number) => {
    if (qty < 0) return '#ef4444';
    if (qty === 0) return '#6b7280';
    if (qty <= 5) return '#f59e0b';
    return '#22c55e';
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.searchRow}>
          <Text style={styles.searchIcon}>🔍</Text>
          <TextInput
            style={styles.searchInput}
            placeholder="Search products..."
            placeholderTextColor="#9ca3af"
            value={search}
            onChangeText={setSearch}
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch('')}>
              <Text style={styles.clearBtn}>✕</Text>
            </TouchableOpacity>
          )}
        </View>
        {isOwner && (
          <TouchableOpacity style={styles.addBtn} onPress={() => setShowAdd(true)} activeOpacity={0.7}>
            <Text style={styles.addBtnText}>+ New Product</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={styles.countLabel}>{filtered.length} product{filtered.length !== 1 ? 's' : ''}</Text>

      {/* Product List */}
      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        numColumns={isTablet ? 2 : 1}
        key={isTablet ? 'tablet' : 'phone'}
        columnWrapperStyle={isTablet ? { gap: 12 } : undefined}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#0b6ef9']} />}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={[styles.card, isTablet && { flex: 1 }]}
            onPress={() => {
              if (!isOwner) return;
              setShowStock(item);
              setEditPrice(String(item.price));
              setEditCostPrice(String(item.cost_price));
            }}
            activeOpacity={0.7}
          >
            <View style={styles.cardLeft}>
              <View style={styles.productIconBg}>
                <Text style={styles.productIcon}>🔧</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                {item.engine_name && (
                  <View style={styles.engineBadge}>
                    <Text style={styles.engineText}>{item.engine_name}</Text>
                  </View>
                )}
                <View style={styles.priceRow}>
                  <Text style={styles.price}>{formatNaira(item.price)}</Text>
                  {isOwner && <Text style={styles.costPrice}>Cost: {formatNaira(item.cost_price)}</Text>}
                </View>
              </View>
            </View>
            <View style={styles.stockArea}>
              <Text style={[styles.stockQty, { color: getStockColor(item.quantity) }]}>{item.quantity}</Text>
              <Text style={styles.stockLabel}>in stock</Text>
              {item.quantity <= 5 && item.quantity >= 0 && (
                <View style={styles.lowBadge}>
                  <Text style={styles.lowBadgeText}>LOW</Text>
                </View>
              )}
              {item.quantity < 0 && (
                <View style={[styles.lowBadge, { backgroundColor: '#fef2f2' }]}>
                  <Text style={[styles.lowBadgeText, { color: '#ef4444' }]}>NEG</Text>
                </View>
              )}
            </View>
          </TouchableOpacity>
        )}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyIcon}>📦</Text>
            <Text style={styles.emptyTitle}>No products found</Text>
            <Text style={styles.emptySub}>
              {search ? 'Try a different search term' : isOwner ? 'Tap "+ New Product" to add your first product' : 'Search by product name to check stock and price'}
            </Text>
          </View>
        }
      />

      {/* Add Product Modal */}
      <Modal visible={showAdd} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, isTablet && styles.modalTablet]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>New Product</Text>
              <TouchableOpacity onPress={() => setShowAdd(false)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Product Name *</Text>
              <TextInput style={styles.modalInput} placeholder="e.g. Brake Pad Toyota Camry" placeholderTextColor="#9ca3af" value={newName} onChangeText={setNewName} />
            </View>
            <View style={isTablet ? styles.modalRow : undefined}>
              <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                <Text style={styles.inputLabel}>Selling Price (₦)</Text>
                <TextInput style={styles.modalInput} placeholder="0.00" placeholderTextColor="#9ca3af" value={newPrice} onChangeText={setNewPrice} keyboardType="numeric" />
              </View>
              <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                <Text style={styles.inputLabel}>Cost Price (₦)</Text>
                <TextInput style={styles.modalInput} placeholder="0.00" placeholderTextColor="#9ca3af" value={newCost} onChangeText={setNewCost} keyboardType="numeric" />
              </View>
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowAdd(false)}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmBtn} onPress={handleAddProduct} activeOpacity={0.8}>
                <Text style={styles.confirmBtnText}>Add Product</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Add Stock Modal */}
      <Modal visible={!!showStock} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, isTablet && styles.modalTablet]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Edit Product</Text>
              <TouchableOpacity onPress={() => setShowStock(null)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.stockInfo}>
              <Text style={styles.stockInfoName}>{showStock?.name}</Text>
              <Text style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>
                Current stock: {showStock?.quantity} units
              </Text>
            </View>

            <View style={isTablet ? styles.modalRow : undefined}>
              <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                <Text style={styles.inputLabel}>Selling Price (₦)</Text>
                <TextInput style={styles.modalInput} placeholder="0.00" placeholderTextColor="#9ca3af" value={editPrice} onChangeText={setEditPrice} keyboardType="numeric" />
              </View>
              <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                <Text style={styles.inputLabel}>Cost Price (₦)</Text>
                <TextInput style={styles.modalInput} placeholder="0.00" placeholderTextColor="#9ca3af" value={editCostPrice} onChangeText={setEditCostPrice} keyboardType="numeric" />
              </View>
            </View>

            <View style={{ height: 1, backgroundColor: '#e5e7eb', marginVertical: 8 }} />
            <Text style={{ fontSize: 14, fontWeight: '700', color: '#0c1220', marginBottom: 10 }}>Add Stock (optional)</Text>

            <View style={isTablet ? styles.modalRow : undefined}>
              <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                <Text style={styles.inputLabel}>Quantity to Add</Text>
                <TextInput style={styles.modalInput} placeholder="e.g. 10" placeholderTextColor="#9ca3af" value={stockQty} onChangeText={setStockQty} keyboardType="numeric" />
              </View>
              <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                <Text style={styles.inputLabel}>Unit Cost (₦)</Text>
                <TextInput style={styles.modalInput} placeholder={String(showStock?.cost_price ?? '0')} placeholderTextColor="#9ca3af" value={stockCost} onChangeText={setStockCost} keyboardType="numeric" />
              </View>
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowStock(null)}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.confirmBtn, { backgroundColor: '#059669' }]} onPress={handleSaveProduct} activeOpacity={0.8}>
                <Text style={styles.confirmBtnText}>Save Changes</Text>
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
  searchRow: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#f5f7fb', borderRadius: 12, paddingHorizontal: 12, marginBottom: 10,
  },
  searchIcon: { fontSize: 16, marginRight: 8 },
  searchInput: { flex: 1, paddingVertical: 10, fontSize: 15, color: '#0c1220' },
  clearBtn: { fontSize: 16, color: '#9ca3af', padding: 4 },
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
  productIconBg: {
    width: 44, height: 44, borderRadius: 12, backgroundColor: '#f0f4fa',
    justifyContent: 'center', alignItems: 'center',
  },
  productIcon: { fontSize: 20 },
  name: { fontSize: 15, fontWeight: '700', color: '#0c1220' },
  engineBadge: {
    backgroundColor: '#f0f4fa', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2,
    alignSelf: 'flex-start', marginTop: 3,
  },
  engineText: { fontSize: 11, color: '#6b7280', fontWeight: '500' },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  price: { fontSize: 14, fontWeight: '700', color: '#0b6ef9' },
  costPrice: { fontSize: 11, color: '#9ca3af' },
  stockArea: { alignItems: 'center', paddingLeft: 12, minWidth: 60 },
  stockQty: { fontSize: 22, fontWeight: '800' },
  stockLabel: { fontSize: 10, color: '#6b7280', fontWeight: '500' },
  lowBadge: {
    backgroundColor: '#fffbeb', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1, marginTop: 3,
  },
  lowBadgeText: { fontSize: 9, fontWeight: '800', color: '#f59e0b' },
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
  modalRow: { flexDirection: 'row', gap: 12 },
  inputGroup: { marginBottom: 14 },
  inputLabel: { fontSize: 13, fontWeight: '600', color: '#374151', marginBottom: 6 },
  modalInput: {
    borderWidth: 1.5, borderColor: '#e5e7eb', backgroundColor: '#f9fafb',
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: '#0c1220',
  },
  stockInfo: {
    backgroundColor: '#f0f4fa', borderRadius: 14, padding: 16, marginBottom: 16,
  },
  stockInfoName: { fontSize: 16, fontWeight: '700', color: '#0c1220', marginBottom: 12 },
  stockInfoRow: { flexDirection: 'row', gap: 12 },
  stockInfoItem: { flex: 1, alignItems: 'center' },
  stockInfoValue: { fontSize: 16, fontWeight: '700', color: '#0c1220' },
  stockInfoLabel: { fontSize: 11, color: '#6b7280', marginTop: 2 },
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
