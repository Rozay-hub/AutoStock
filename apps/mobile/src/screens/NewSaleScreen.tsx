import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, Alert, ScrollView, Modal,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { query, transact, generateUUID } from '../lib/db';
import { formatNaira } from '../lib/currency';
import { emitSaleCreated, emitInventoryMovement } from '../lib/sync-events';

interface Product { id: string; name: string; price: number; cost_price: number; quantity: number }
interface CartItem {
  id: string; type: 'product' | 'set'; productId?: string; setId?: string;
  name: string; quantity: number; unitPrice: number; subtotal: number; availableStock: number;
  setItems?: { product_id: string; qty_required: number }[];
}
interface SetRow { id: string; name: string; price: number; available_stock: number; items: { product_id: string; qty_required: number }[] }

export function NewSaleScreen({ navigation }: any) {
  const { businessId, user } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [sets, setSets] = useState<SetRow[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [showPaymentPicker, setShowPaymentPicker] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [tab, setTab] = useState<'products' | 'sets'>('products');
  const [search, setSearch] = useState('');
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const loadData = useCallback(() => {
    if (!businessId) return;
    const prods = query<Product>(
      'SELECT id, name, price, cost_price, quantity FROM products WHERE business_id = ? AND is_active = 1 AND quantity > 0 ORDER BY name',
      [businessId]
    );
    setProducts(prods);

    const setsRaw = query<{ id: string; name: string; price: number }>(
      'SELECT id, name, price FROM sets WHERE business_id = ? AND is_active = 1 ORDER BY name',
      [businessId]
    );
    const enriched: SetRow[] = setsRaw.map((s) => {
      const items = query<{ product_id: string; qty_required: number; product_quantity: number }>(
        `SELECT si.product_id, si.qty_required, p.quantity as product_quantity
         FROM set_items si JOIN products p ON si.product_id = p.id WHERE si.set_id = ?`, [s.id]
      );
      const avail = items.length > 0
        ? Math.min(...items.map((i) => Math.floor(i.product_quantity / (i.qty_required || 1))))
        : 0;
      return { ...s, available_stock: Math.max(0, avail), items: items.map((i) => ({ product_id: i.product_id, qty_required: i.qty_required })) };
    });
    setSets(enriched);
  }, [businessId]);

  useFocusEffect(useCallback(() => { loadData(); }, [loadData]));

  const addProduct = (p: Product) => {
    const existing = cart.find((c) => c.productId === p.id);
    if (existing) {
      if (existing.quantity >= p.quantity) { Alert.alert('Not enough stock'); return; }
      setCart(cart.map((c) => c.productId === p.id
        ? { ...c, quantity: c.quantity + 1, subtotal: (c.quantity + 1) * c.unitPrice } : c));
    } else {
      setCart([...cart, {
        id: generateUUID(), type: 'product', productId: p.id, name: p.name,
        quantity: 1, unitPrice: p.price, subtotal: p.price, availableStock: p.quantity,
      }]);
    }
  };

  const addSet = (s: SetRow) => {
    if (s.available_stock === 0) { Alert.alert('Not enough stock for this set'); return; }
    const existing = cart.find((c) => c.setId === s.id);
    if (existing) {
      if (existing.quantity >= s.available_stock) { Alert.alert('Not enough stock'); return; }
      setCart(cart.map((c) => c.setId === s.id
        ? { ...c, quantity: c.quantity + 1, subtotal: (c.quantity + 1) * c.unitPrice } : c));
    } else {
      setCart([...cart, {
        id: generateUUID(), type: 'set', setId: s.id, name: s.name,
        quantity: 1, unitPrice: s.price, subtotal: s.price, availableStock: s.available_stock,
        setItems: s.items,
      }]);
    }
  };

  const updateQty = (cartId: string, delta: number) => {
    setCart(cart.map((c) => {
      if (c.id !== cartId) return c;
      const newQty = c.quantity + delta;
      if (newQty < 1) return c;
      if (newQty > c.availableStock) { Alert.alert('Not enough stock'); return c; }
      return { ...c, quantity: newQty, subtotal: newQty * c.unitPrice };
    }).filter((c) => c.quantity > 0));
  };

  const removeItem = (cartId: string) => setCart(cart.filter((c) => c.id !== cartId));

  const total = cart.reduce((s, c) => s + c.subtotal, 0);

  const filteredProducts = products.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()));
  const filteredSets = sets.filter((s) => s.name.toLowerCase().includes(search.toLowerCase()));

  const completeSale = async () => {
    if (!cart.length || !businessId || !user) return;
    setCompleting(true);
    try {
      const saleId = generateUUID();
      const now = new Date().toISOString();
      const queries: { sql: string; params?: any[] }[] = [];
      const costByCartItem = new Map<string, number>();

      const required = new Map<string, number>();
      for (const item of cart) {
        if (item.type === 'product' && item.productId) {
          required.set(item.productId, (required.get(item.productId) || 0) + item.quantity);
        }
        if (item.type === 'set' && item.setItems) {
          for (const si of item.setItems) {
            required.set(si.product_id, (required.get(si.product_id) || 0) + item.quantity * si.qty_required);
          }
        }
      }

      queries.push({
        sql: `INSERT INTO sales (id, business_id, customer_name, subtotal, total, payment_method, created_by, created_by_name, created_by_role, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [saleId, businessId, customerName.trim() || null, total, total, paymentMethod, user.id, user.full_name, user.role, now],
      });

      for (const item of cart) {
        if (item.type === 'product' && item.productId) {
          const product = products.find((p) => p.id === item.productId);
          const cost = (product?.cost_price ?? 0) * item.quantity;
          costByCartItem.set(item.id, cost);
          continue;
        }

        if (item.type === 'set' && item.setItems?.length) {
          let cost = 0;
          for (const setItem of item.setItems) {
            const product = products.find((p) => p.id === setItem.product_id);
            cost += (product?.cost_price ?? 0) * item.quantity * (setItem.qty_required || 1);
          }
          costByCartItem.set(item.id, cost);
        }
      }

      for (const item of cart) {
        const itemCost = costByCartItem.get(item.id) ?? 0;
        const itemProfit = item.subtotal - itemCost;
        queries.push({
          sql: `INSERT INTO sale_items (id, sale_id, product_id, set_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            generateUUID(),
            saleId,
            item.productId || null,
            item.setId || null,
            item.quantity,
            item.unitPrice,
            item.subtotal,
            itemCost,
            itemProfit,
            item.name,
            now,
          ],
        });
      }

      for (const [productId, qty] of required) {
        const p = query<{ quantity: number }>('SELECT quantity FROM products WHERE id = ?', [productId]);
        const prevQty = p[0]?.quantity ?? 0;
        queries.push({ sql: 'UPDATE products SET quantity = quantity - ? WHERE id = ?', params: [qty, productId] });
        queries.push({
          sql: `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, created_at)
                VALUES (?, ?, 'sold', ?, ?, ?, ?, ?, ?, ?)`,
          params: [generateUUID(), productId, qty, prevQty, prevQty - qty, user.id, user.full_name, `Sale #${saleId.slice(0, 8)}`, now],
        });
      }

      queries.push({
        sql: `INSERT INTO invoices (id, business_id, sale_id, invoice_number)
              SELECT ?, ?, ?, COALESCE(MAX(invoice_number), 0) + 1 FROM invoices WHERE business_id = ?`,
        params: [generateUUID(), businessId, saleId, businessId],
      });

      transact(queries);

      const sellerName =
        (user as any).full_name ||
        (user as any).fullName ||
        (() => {
          try {
            const cached = query<{ user_profile_json: string }>('SELECT user_profile_json FROM cached_auth WHERE id = 1')[0];
            if (!cached?.user_profile_json) return '';
            const parsed = JSON.parse(cached.user_profile_json);
            return parsed?.full_name || parsed?.fullName || '';
          } catch {
            return '';
          }
        })() ||
        query<{ full_name: string }>('SELECT full_name FROM users WHERE id = ?', [user.id])[0]?.full_name ||
        'Unknown user';

      emitSaleCreated({
        saleId, businessId, soldByUserId: user.id, soldByRole: user.role,
        soldByName: sellerName,
        customerName: customerName.trim() || null, createdAt: now, paymentMethod,
        subtotal: total, discount: 0, total,
        items: cart.map((i) => ({
          productId: i.productId, setId: i.setId, name: i.name,
          qty: i.quantity,
          unitPrice: i.unitPrice,
          lineTotal: i.subtotal,
          costTotal: costByCartItem.get(i.id) ?? 0,
          profitTotal: i.subtotal - (costByCartItem.get(i.id) ?? 0),
          type: i.type,
        })),
      });
      for (const [productId, qty] of required) {
        emitInventoryMovement({
          businessId,
          movementId: generateUUID(), productId, qtyDelta: -qty,
          reason: 'stock_out_sale', note: `Sale #${saleId.slice(0, 8)}`,
          performedByUserId: user.id, createdAt: now,
        });
      }

      setCart([]);
      setCustomerName('');
      setSearch('');
      loadData();
      Alert.alert('Sale Complete!', `Total: ${formatNaira(total)}`, [
        { text: 'View Receipt', onPress: () => navigation.navigate('SaleDetail', { saleId }) },
        { text: 'OK' },
      ]);
    } catch (e: any) {
      Alert.alert('Error', e.message);
    } finally {
      setCompleting(false);
    }
  };

  const paymentOptions = ['Cash', 'Transfer', 'POS', 'Other'];

  return (
    <View style={styles.container}>
      {/* Search + Tabs */}
      <View style={styles.topBar}>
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
              <Text style={styles.clearSearch}>✕</Text>
            </TouchableOpacity>
          )}
        </View>
        <View style={styles.tabs}>
          <TouchableOpacity
            style={[styles.tab, tab === 'products' && styles.tabActive]}
            onPress={() => setTab('products')}
          >
            <Text style={[styles.tabText, tab === 'products' && styles.tabTextActive]}>
              📦 Products ({filteredProducts.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tab, tab === 'sets' && styles.tabActive]}
            onPress={() => setTab('sets')}
          >
            <Text style={[styles.tabText, tab === 'sets' && styles.tabTextActive]}>
              📋 Sets ({filteredSets.length})
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Product/Set Grid */}
      <FlatList
        data={(tab === 'products' ? filteredProducts : filteredSets) as any[]}
        keyExtractor={(item: any) => item.id}
        numColumns={isTablet ? 4 : 2}
        key={isTablet ? 'tablet' : 'phone'}
        columnWrapperStyle={{ gap: 10 }}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        renderItem={({ item }: { item: any }) => (
          <TouchableOpacity
            style={[styles.productCard, isTablet && styles.productCardTablet]}
            onPress={() => tab === 'products' ? addProduct(item as Product) : addSet(item as SetRow)}
            activeOpacity={0.7}
          >
            <View style={styles.productIconBg}>
              <Text style={styles.productIcon}>{tab === 'products' ? '🔧' : '📋'}</Text>
            </View>
            <Text style={styles.productName} numberOfLines={2}>{item.name}</Text>
            <Text style={styles.productStock}>
              {tab === 'products' ? `${item.quantity} in stock` : `${item.available_stock} available`}
            </Text>
            <Text style={styles.productPrice}>{formatNaira(item.price)}</Text>
          </TouchableOpacity>
        )}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyIcon}>{tab === 'products' ? '📦' : '📋'}</Text>
            <Text style={styles.emptyText}>{tab === 'products' ? 'No products in stock' : 'No sets available'}</Text>
          </View>
        }
        style={{ flex: 1 }}
      />

      {/* Cart Panel */}
      {cart.length > 0 && (
        <View style={styles.cart}>
          <View style={styles.cartHeader}>
            <Text style={styles.cartTitle}>🛒 Cart ({cart.length} items)</Text>
            <TouchableOpacity onPress={() => setCart([])}>
              <Text style={styles.clearCart}>Clear</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={{ maxHeight: 140 }} showsVerticalScrollIndicator={false}>
            {cart.map((item) => (
              <View key={item.id} style={styles.cartItem}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cartName} numberOfLines={1}>{item.name}</Text>
                  <Text style={styles.cartPrice}>{formatNaira(item.unitPrice)} x {item.quantity} = {formatNaira(item.subtotal)}</Text>
                </View>
                <View style={styles.cartQty}>
                  <TouchableOpacity onPress={() => updateQty(item.id, -1)} style={styles.qtyBtn}>
                    <Text style={styles.qtyBtnText}>−</Text>
                  </TouchableOpacity>
                  <Text style={styles.qtyText}>{item.quantity}</Text>
                  <TouchableOpacity onPress={() => updateQty(item.id, 1)} style={styles.qtyBtn}>
                    <Text style={styles.qtyBtnText}>+</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => removeItem(item.id)} style={styles.removeBtn}>
                    <Text style={styles.removeBtnText}>✕</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </ScrollView>

          <View style={styles.cartOptions}>
            <TextInput
              style={styles.customerInput}
              placeholder="Customer name (optional)"
              placeholderTextColor="#9ca3af"
              value={customerName}
              onChangeText={setCustomerName}
            />
            <TouchableOpacity style={styles.paymentSelect} onPress={() => setShowPaymentPicker(true)}>
              <Text style={styles.paymentLabel}>💳 {paymentMethod}</Text>
              <Text style={styles.paymentArrow}>▼</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.cartFooter}>
            <View>
              <Text style={styles.totalLabel}>Total</Text>
              <Text style={styles.totalText}>{formatNaira(total)}</Text>
            </View>
            <TouchableOpacity
              style={[styles.completeBtn, completing && { opacity: 0.7 }]}
              onPress={completeSale}
              disabled={completing}
              activeOpacity={0.8}
            >
              <Text style={styles.completeBtnText}>{completing ? 'Processing...' : 'Complete Sale ✓'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Payment picker modal */}
      <Modal visible={showPaymentPicker} transparent animationType="fade">
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setShowPaymentPicker(false)}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Payment Method</Text>
            {paymentOptions.map((opt) => (
              <TouchableOpacity
                key={opt}
                style={[styles.modalOption, paymentMethod === opt && styles.modalOptionActive]}
                onPress={() => { setPaymentMethod(opt); setShowPaymentPicker(false); }}
              >
                <Text style={[styles.modalOptionText, paymentMethod === opt && styles.modalOptionTextActive]}>{opt}</Text>
                {paymentMethod === opt && <Text>✓</Text>}
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f4fa' },
  topBar: { backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e5e7eb' },
  searchRow: {
    flexDirection: 'row', alignItems: 'center', margin: 12, marginBottom: 8,
    backgroundColor: '#f5f7fb', borderRadius: 12, paddingHorizontal: 12,
  },
  searchIcon: { fontSize: 16, marginRight: 8 },
  searchInput: { flex: 1, paddingVertical: 10, fontSize: 15, color: '#0c1220' },
  clearSearch: { fontSize: 16, color: '#9ca3af', padding: 4 },
  tabs: { flexDirection: 'row' },
  tab: { flex: 1, paddingVertical: 12, alignItems: 'center' },
  tabActive: { borderBottomWidth: 3, borderBottomColor: '#0b6ef9' },
  tabText: { fontSize: 13, color: '#6b7280', fontWeight: '500' },
  tabTextActive: { color: '#0b6ef9', fontWeight: '700' },
  productCard: {
    flex: 1, backgroundColor: '#fff', borderRadius: 14, padding: 14,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  productCardTablet: { maxWidth: '23%' },
  productIconBg: {
    width: 36, height: 36, borderRadius: 10, backgroundColor: '#f0f4fa',
    justifyContent: 'center', alignItems: 'center', marginBottom: 8,
  },
  productIcon: { fontSize: 18 },
  productName: { fontSize: 14, fontWeight: '600', color: '#0c1220', marginBottom: 4 },
  productStock: { fontSize: 12, color: '#6b7280' },
  productPrice: { fontSize: 15, fontWeight: '700', color: '#0b6ef9', marginTop: 6 },
  emptyContainer: { alignItems: 'center', padding: 40 },
  emptyIcon: { fontSize: 40, marginBottom: 8 },
  emptyText: { color: '#9ca3af', fontSize: 15 },
  cart: {
    backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#e5e7eb',
    padding: 14, paddingBottom: 8,
    shadowColor: '#000', shadowOffset: { width: 0, height: -3 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 8,
  },
  cartHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10,
  },
  cartTitle: { fontSize: 15, fontWeight: '700', color: '#0c1220' },
  clearCart: { fontSize: 13, color: '#ef4444', fontWeight: '600' },
  cartItem: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 8,
    borderBottomWidth: 1, borderBottomColor: '#f3f4f6',
  },
  cartName: { fontSize: 14, fontWeight: '600', color: '#0c1220' },
  cartPrice: { fontSize: 12, color: '#6b7280', marginTop: 2 },
  cartQty: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  qtyBtn: {
    width: 30, height: 30, backgroundColor: '#f0f4fa', borderRadius: 8,
    alignItems: 'center', justifyContent: 'center',
  },
  qtyBtnText: { fontSize: 16, fontWeight: '700', color: '#0b6ef9' },
  qtyText: { fontSize: 15, fontWeight: '700', width: 28, textAlign: 'center', color: '#0c1220' },
  removeBtn: {
    width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center',
    marginLeft: 4,
  },
  removeBtnText: { fontSize: 14, color: '#ef4444', fontWeight: '600' },
  cartOptions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  customerInput: {
    flex: 1, borderWidth: 1.5, borderColor: '#e5e7eb', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 8, fontSize: 14, color: '#0c1220',
    backgroundColor: '#f9fafb',
  },
  paymentSelect: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    borderWidth: 1.5, borderColor: '#0b6ef9', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#eef4ff',
  },
  paymentLabel: { fontSize: 13, color: '#0b6ef9', fontWeight: '600' },
  paymentArrow: { fontSize: 10, color: '#0b6ef9' },
  cartFooter: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#e5e7eb',
  },
  totalLabel: { fontSize: 12, color: '#6b7280' },
  totalText: { fontSize: 22, fontWeight: '800', color: '#0c1220', letterSpacing: -0.5 },
  completeBtn: {
    backgroundColor: '#059669', borderRadius: 12, paddingVertical: 14, paddingHorizontal: 24,
    shadowColor: '#059669', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.3, shadowRadius: 6, elevation: 3,
  },
  completeBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', alignItems: 'center' },
  modalContent: { backgroundColor: '#fff', borderRadius: 20, padding: 20, width: '75%', maxWidth: 340 },
  modalTitle: { fontSize: 17, fontWeight: '700', color: '#0c1220', textAlign: 'center', marginBottom: 12 },
  modalOption: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingVertical: 14, paddingHorizontal: 16,
    borderRadius: 12, marginBottom: 4,
  },
  modalOptionActive: { backgroundColor: '#eef4ff' },
  modalOptionText: { fontSize: 16, color: '#374151' },
  modalOptionTextActive: { color: '#0b6ef9', fontWeight: '700' },
});
