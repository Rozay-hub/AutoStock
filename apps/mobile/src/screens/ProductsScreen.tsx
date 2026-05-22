import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, Alert, Modal, ScrollView, Pressable,
  RefreshControl, useWindowDimensions,
} from 'react-native';
import { CatalogLookupModal, type CatalogSelection } from '../components/CatalogLookupModal';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { query, run, generateUUID } from '../lib/db';
import { formatNaira } from '../lib/currency';
import { emitProductCreated, emitProductUpdated, emitInventoryMovement, emitProductVariantCreated, emitProductVariantUpdated } from '../lib/sync-events';
import { syncNow } from '../lib/sync-engine';

interface Product {
  id: string; name: string; type: string; price: number; cost_price: number;
  quantity: number; engine_type_id: string | null; engine_name: string | null;
  updated_at?: string | null; is_active?: number;
}
interface VariantRow {
  variant_id: string;
  label: string;
  quantity: number;
  numeric_value: number | null;
  price_override: number | null;
}

const DEFAULT_VARIANT_LABELS: Array<{ label: string; numeric: number | null }> = [
  { label: 'STD', numeric: null },
  { label: '0.25', numeric: 0.25 },
  { label: '0.50', numeric: 0.5 },
  { label: '0.75', numeric: 0.75 },
  { label: '1.00', numeric: 1.0 },
];

const VARIANT_ORDER = ['STD', '0.25', '0.50', '0.75', '1.00'];
const sortVariantLabels = (a: string, b: string) => {
  const ai = VARIANT_ORDER.indexOf(a);
  const bi = VARIANT_ORDER.indexOf(b);
  return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi) || a.localeCompare(b);
};

export function ProductsScreen() {
  const { businessId, user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [showStock, setShowStock] = useState<Product | null>(null);
  const [stockQty, setStockQty] = useState('');
  const [stockCost, setStockCost] = useState('');
  const [stockVariantLabel, setStockVariantLabel] = useState('STD');
  const [editPrice, setEditPrice] = useState('');
  const [editCostPrice, setEditCostPrice] = useState('');
  const [variantPrices, setVariantPrices] = useState<VariantRow[]>([]);
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newCost, setNewCost] = useState('');
  const [newQty, setNewQty] = useState('');
  const [newEngineTypeId, setNewEngineTypeId] = useState('');
  const [newProductType, setNewProductType] = useState<'main' | 'conrod' | 'other'>('other');
  const [showCatalog, setShowCatalog] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [engineTypes, setEngineTypes] = useState<Array<{ id: string; name: string }>>([]);
  const [refreshing, setRefreshing] = useState(false);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const loadProducts = useCallback(() => {
    if (!businessId) return;
    const data = query<Product>(
      `SELECT p.*, e.name as engine_name FROM products p
       LEFT JOIN engine_types e ON p.engine_type_id = e.id
       WHERE p.business_id = ?
       ORDER BY p.is_active DESC, p.name`,
      [businessId]
    );
    setProducts(data);
  }, [businessId]);

  const loadEngineTypes = useCallback(() => {
    if (!businessId) return;
    const types = query<{ id: string; name: string }>(
      `SELECT id, name FROM engine_types WHERE business_id = ? AND is_active = 1 ORDER BY name`,
      [businessId]
    );
    setEngineTypes(types);
  }, [businessId]);

  useFocusEffect(useCallback(() => {
    loadProducts();
    loadEngineTypes();
  }, [loadProducts, loadEngineTypes]));

  const filtered = products.filter((p) => {
    if (!showInactive && !p.is_active) return false;
    return p.name.toLowerCase().includes(search.toLowerCase());
  });

  const handleToggleProductActive = (product: Product) => {
    const newActive = product.is_active ? 0 : 1;
    run('UPDATE products SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [newActive, product.id]);
    emitProductUpdated({
      productId: product.id, businessId: businessId!, engineTypeId: product.engine_type_id || null,
      name: product.name, type: product.type as 'main' | 'conrod' | 'other',
      price: product.price, costPrice: product.cost_price || 0, isActive: newActive === 1,
    });
    loadProducts();
  };

  const handleAddProduct = () => {
    if (!newName.trim() || !businessId || !user) return;
    const engineTypeIdVal = newEngineTypeId || null;
    const productTypeVal = newProductType;
    const duplicate = query<{ id: string }>(
      `SELECT id
       FROM products
       WHERE business_id = ?
         AND COALESCE(is_active, 1) = 1
         AND LOWER(TRIM(name)) = LOWER(TRIM(?))
         AND COALESCE(engine_type_id, '') = COALESCE(?, '')
         AND LOWER(COALESCE(type, 'other')) = LOWER(?)
       LIMIT 1`,
      [businessId, newName.trim(), engineTypeIdVal || '', productTypeVal]
    );
    if (duplicate.length > 0) {
      Alert.alert('Duplicate Product', 'A product with this name/type already exists for this engine. Edit the existing product and adjust stock instead.');
      return;
    }

    const id = generateUUID();
    const price = parseFloat(newPrice) || 0;
    const cost = parseFloat(newCost) || 0;
    const now = new Date().toISOString();

    const initialQty = parseInt(newQty) || 0;
    run(`INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`, [id, businessId, engineTypeIdVal, newName.trim(), productTypeVal, price, cost, initialQty, now]);
    for (const entry of DEFAULT_VARIANT_LABELS) {
      run(
        `INSERT OR IGNORE INTO business_variant_labels
          (id, business_id, label, numeric_value, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
        [generateUUID(), businessId, entry.label, entry.numeric, now, now]
      );
    }
    const labels = query<{ label: string; numeric_value: number | null }>(
      `SELECT label, numeric_value
       FROM business_variant_labels
       WHERE business_id = ? AND is_active = 1
       ORDER BY CASE label
         WHEN 'STD' THEN 0
         WHEN '0.25' THEN 1
         WHEN '0.50' THEN 2
         WHEN '0.75' THEN 3
         WHEN '1.00' THEN 4
         ELSE 10
       END, label`,
      [businessId]
    );
    const activeLabels = labels.length
      ? labels
      : DEFAULT_VARIANT_LABELS.map((entry) => ({ label: entry.label, numeric_value: entry.numeric }));
    const createdVariants: Array<{ variantId: string; label: string; numericValue: number | null; quantity: number }> = [];
    for (const row of activeLabels) {
      const variantId = generateUUID();
      const qty = row.label === 'STD' ? initialQty : 0;
      run(
        `INSERT INTO product_variants
          (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, 1, ?, ?)`,
        [variantId, businessId, id, row.label, row.numeric_value ?? null, qty, now, now]
      );
      createdVariants.push({ variantId, label: row.label, numericValue: row.numeric_value ?? null, quantity: qty });
    }

    if (initialQty > 0) {
      const batchId = generateUUID();
      run(
        `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [batchId, businessId, id, initialQty, initialQty, cost, now]
      );
    }

    emitProductCreated({
      productId: id, businessId, engineTypeId: engineTypeIdVal, name: newName.trim(),
      type: productTypeVal, price, costPrice: cost, quantity: initialQty, isActive: true, createdAt: now,
    });
    for (const variant of createdVariants) {
      emitProductVariantCreated({
        variantId: variant.variantId,
        businessId,
        productId: id,
        label: variant.label,
        numericValue: variant.numericValue,
        quantity: variant.quantity,
        isActive: true,
        createdAt: now,
      });
    }

    if (initialQty > 0) {
      const movementId = generateUUID();
      run(
        `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, created_at)
         VALUES (?, ?, 'added', ?, 0, ?, ?, ?, 'Opening stock', ?)`,
        [movementId, id, initialQty, initialQty, user.id, user.full_name, now]
      );
      emitInventoryMovement({
        businessId,
        movementId, productId: id, qtyDelta: initialQty,
        unitCost: cost,
        reason: 'stock_in', note: 'Opening stock', performedByUserId: user.id, createdAt: now,
      });
    }

    setNewName(''); setNewPrice(''); setNewCost(''); setNewQty('');
    setNewEngineTypeId(''); setNewProductType('other');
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
        clientLastSeenUpdatedAt: showStock.updated_at || null,
      });
    }

    for (const variant of variantPrices) {
      run('UPDATE product_variants SET price_override = ?, updated_at = ? WHERE variant_id = ?', [
        variant.price_override ?? null,
        now,
        variant.variant_id,
      ]);
      emitProductVariantUpdated({
        variantId: variant.variant_id,
        businessId,
        productId: showStock.id,
        label: variant.label,
        numericValue: variant.numeric_value,
        priceOverride: variant.price_override ?? null,
        isActive: true,
        updatedAt: now,
      });
    }

    // Add stock if quantity entered
    if (qty > 0) {
      const prevQty = showStock.quantity;
      const logId = generateUUID();
      const batchId = generateUUID();
      let variant = query<{ variant_id: string; quantity: number; numeric_value: number | null }>(
        'SELECT variant_id, quantity, numeric_value FROM product_variants WHERE product_id = ? AND label = ? LIMIT 1',
        [showStock.id, stockVariantLabel]
      )[0];
      if (!variant) {
        const newVariantId = generateUUID();
        const numericValue = stockVariantLabel === 'STD' ? null : Number(stockVariantLabel);
        run(
          `INSERT INTO product_variants
             (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, NULL, 0, 1, ?, ?)`,
          [newVariantId, businessId, showStock.id, stockVariantLabel, Number.isFinite(numericValue) ? numericValue : null, now, now]
        );
        emitProductVariantCreated({
          variantId: newVariantId,
          businessId,
          productId: showStock.id,
          label: stockVariantLabel,
          numericValue: Number.isFinite(numericValue) ? numericValue : null,
          quantity: 0,
          isActive: true,
          createdAt: now,
        });
        variant = { variant_id: newVariantId, quantity: 0, numeric_value: Number.isFinite(numericValue) ? numericValue : null };
      }

      run('UPDATE product_variants SET quantity = quantity + ?, updated_at = ? WHERE variant_id = ?', [qty, now, variant.variant_id]);
      run(
        `UPDATE products
         SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
             cost_price = ?,
             updated_at = ?
         WHERE id = ?`,
        [showStock.id, cost, now, showStock.id]
      );
      const newQty = query<{ quantity: number }>('SELECT quantity FROM products WHERE id = ?', [showStock.id])[0]?.quantity ?? prevQty;
      run(`INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
           VALUES (?, ?, 'added', ?, ?, ?, ?, ?, 'Stock added', ?, ?)`,
        [logId, showStock.id, qty, prevQty, newQty, user.id, user.full_name, variant.variant_id, now]);
      run(`INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`, [batchId, businessId, showStock.id, qty, qty, cost, now]);

      emitInventoryMovement({
        businessId,
        movementId: logId, productId: showStock.id, variantId: variant.variant_id, qtyDelta: qty,
        variantLabel: stockVariantLabel,
        unitCost: cost,
        reason: 'stock_in', note: 'Stock added', performedByUserId: user.id, createdAt: now,
        clientLastSeenUpdatedAt: showStock.updated_at || null,
      });
    }

    setStockQty(''); setStockCost(''); setStockVariantLabel('STD'); setEditPrice(''); setEditCostPrice('');
    setShowStock(null);
    loadProducts();

    const msgs: string[] = [];
    if (priceChanged) msgs.push('Prices updated');
      if (qty > 0) msgs.push(`${qty} units added (${stockVariantLabel})`);
    if (msgs.length > 0) Alert.alert('Product Updated', msgs.join('. ') + '.');
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await syncNow({ reason: 'manual', forcePull: true }).catch(() => {});
    loadProducts();
    setRefreshing(false);
  };

  const getStockColor = (qty: number) => {
    if (qty < 0) return '#ef4444';
    if (qty === 0) return '#6b7280';
    if (qty <= 5) return '#f59e0b';
    return '#22c55e';
  };

  const stockVariantOptions = Array.from(
    new Set([...DEFAULT_VARIANT_LABELS.map((v) => v.label), ...variantPrices.map((v) => v.label)])
  ).sort(sortVariantLabels);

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
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          {isOwner && (
            <TouchableOpacity
              style={[styles.addBtn, { backgroundColor: showInactive ? '#64748b' : '#f1f5f9', paddingHorizontal: 12 }]}
              onPress={() => setShowInactive(!showInactive)}
              activeOpacity={0.7}
            >
              <Text style={[styles.addBtnText, { color: showInactive ? '#fff' : '#64748b', fontSize: 12 }]}>
                {showInactive ? '👁 Hide inactive' : '👁 Show inactive'}
              </Text>
            </TouchableOpacity>
          )}
          {isOwner && (
            <TouchableOpacity style={styles.addBtn} onPress={() => setShowAdd(true)} activeOpacity={0.7}>
              <Text style={styles.addBtnText}>+ New Product</Text>
            </TouchableOpacity>
          )}
        </View>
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
            style={[styles.card, isTablet && { flex: 1 }, !item.is_active && { opacity: 0.5 }]}
            onPress={() => {
              if (!isOwner) return;
              setShowStock(item);
              setStockVariantLabel('STD');
              setEditPrice(String(item.price));
              setEditCostPrice(String(item.cost_price));
              const variants = query<VariantRow>(
                `SELECT variant_id, label, quantity, numeric_value, price_override
                 FROM product_variants
                 WHERE product_id = ? AND is_active = 1
                 ORDER BY CASE label
                   WHEN 'STD' THEN 0
                   WHEN '0.25' THEN 1
                   WHEN '0.50' THEN 2
                   WHEN '0.75' THEN 3
                   WHEN '1.00' THEN 4
                   ELSE 10
                 END, label`,
                [item.id]
              );
              setVariantPrices(variants);
            }}
            onLongPress={() => {
              if (!isOwner) return;
              Alert.alert(
                item.is_active ? 'Disable Product' : 'Enable Product',
                item.is_active
                  ? `Disable "${item.name}"? It will be hidden from sales until re-enabled.`
                  : `Re-enable "${item.name}"?`,
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: item.is_active ? 'Disable' : 'Enable', style: item.is_active ? 'destructive' : 'default', onPress: () => handleToggleProductActive(item) },
                ]
              );
            }}
            activeOpacity={0.7}
          >
            <View style={styles.cardLeft}>
              <View style={styles.productIconBg}>
                <Ionicons name="disc-outline" size={20} color="#64748b" />
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                  {!item.is_active && (
                    <View style={{ backgroundColor: '#f1f5f9', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 }}>
                      <Text style={{ fontSize: 9, color: '#64748b', fontWeight: '700' }}>OFF</Text>
                    </View>
                  )}
                </View>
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
      <Modal
        visible={showAdd}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setShowAdd(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowAdd(false)} />
          <View style={[styles.modalContent, isTablet && styles.modalTablet]}>
            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={styles.modalScrollContent}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
            >
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>New Product</Text>
              <TouchableOpacity onPress={() => setShowAdd(false)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Engine Type (Optional)</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>
                <TouchableOpacity
                  style={[styles.typeChip, newEngineTypeId === '' && styles.typeChipActive]}
                  onPress={() => { setNewEngineTypeId(''); setNewProductType('other'); }}
                >
                  <Text style={[styles.typeChipText, newEngineTypeId === '' && styles.typeChipTextActive]}>None (General)</Text>
                </TouchableOpacity>
                {engineTypes.map((et) => (
                  <TouchableOpacity
                    key={et.id}
                    style={[styles.typeChip, newEngineTypeId === et.id && styles.typeChipActive]}
                    onPress={() => setNewEngineTypeId(et.id)}
                  >
                    <Text style={[styles.typeChipText, newEngineTypeId === et.id && styles.typeChipTextActive]}>{et.name}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            {newEngineTypeId !== '' && (
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Product Type</Text>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                  <TouchableOpacity
                    style={[styles.typeChip, newProductType === 'main' && styles.typeChipActive]}
                    onPress={() => setNewProductType('main')}
                  >
                    <Text style={[styles.typeChipText, newProductType === 'main' && styles.typeChipTextActive]}>Main Bearing</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.typeChip, newProductType === 'conrod' && styles.typeChipActive]}
                    onPress={() => setNewProductType('conrod')}
                  >
                    <Text style={[styles.typeChipText, newProductType === 'conrod' && styles.typeChipTextActive]}>Conrod Bearing</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.typeChip, newProductType === 'other' && styles.typeChipActive]}
                    onPress={() => setNewProductType('other')}
                  >
                    <Text style={[styles.typeChipText, newProductType === 'other' && styles.typeChipTextActive]}>Other</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            <View style={styles.inputGroup}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <Text style={styles.inputLabel}>Product Name / Part No. *</Text>
                <TouchableOpacity
                  onPress={() => setShowCatalog(true)}
                  style={{ backgroundColor: '#eff6ff', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3, borderWidth: 1, borderColor: '#bfdbfe' }}
                >
                  <Text style={{ fontSize: 11, color: '#2563eb', fontWeight: '700' }}>📖 Catalog</Text>
                </TouchableOpacity>
              </View>
              <TextInput style={styles.modalInput} placeholder="Enter name or use Catalog to look up" placeholderTextColor="#9ca3af" value={newName} onChangeText={setNewName} />
            </View>

            <CatalogLookupModal
              isOpen={showCatalog}
              onClose={() => setShowCatalog(false)}
              onSelect={(selection: CatalogSelection) => {
                setNewName(selection.productName);
                const pt = selection.bearingType === 'main' ? 'main'
                  : selection.bearingType === 'conrod' ? 'conrod'
                  : 'other';
                setNewProductType(pt);
              }}
            />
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
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Initial Stock Quantity</Text>
              <TextInput style={styles.modalInput} placeholder="0" placeholderTextColor="#9ca3af" value={newQty} onChangeText={setNewQty} keyboardType="numeric" />
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowAdd(false)}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmBtn} onPress={handleAddProduct} activeOpacity={0.8}>
                <Text style={styles.confirmBtnText}>Add Product</Text>
              </TouchableOpacity>
            </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Add Stock Modal */}
      <Modal
        visible={!!showStock}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setShowStock(null)}
      >
        <View style={styles.modalOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowStock(null)} />
          <View style={[styles.modalContent, isTablet && styles.modalTablet]}>
            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={styles.modalScrollContent}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
            >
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
            {variantPrices.length > 0 && (
              <View style={styles.variantCard}>
                <Text style={styles.variantTitle}>Per-Variant Price Override</Text>
                <Text style={styles.variantHint}>Leave blank to use base selling price.</Text>
                {variantPrices.map((variant) => (
                  <View key={variant.variant_id} style={styles.variantRow}>
                    <Text style={styles.variantLabel}>{variant.label}</Text>
                    <TextInput
                      style={styles.variantInput}
                      placeholder={`Base ${formatNaira(showStock?.price || 0)}`}
                      placeholderTextColor="#9ca3af"
                      keyboardType="numeric"
                      value={variant.price_override === null ? '' : String(variant.price_override)}
                      onChangeText={(text) => {
                        const clean = text.trim();
                        setVariantPrices((prev) =>
                          prev.map((row) =>
                            row.variant_id === variant.variant_id
                              ? { ...row, price_override: clean === '' ? null : (parseFloat(clean) || 0) }
                              : row
                          )
                        );
                      }}
                    />
                    <Text style={styles.variantStock}>stock {variant.quantity}</Text>
                  </View>
                ))}
              </View>
            )}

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
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Variant Size</Text>
              <View style={styles.variantPickerWrap}>
                {stockVariantOptions.map((label) => {
                  const qty = variantPrices.find((v) => v.label === label)?.quantity ?? 0;
                  const active = stockVariantLabel === label;
                  return (
                    <TouchableOpacity
                      key={label}
                      style={[styles.variantPill, active && styles.variantPillActive]}
                      onPress={() => setStockVariantLabel(label)}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.variantPillText, active && styles.variantPillTextActive]}>
                        {label} ({qty})
                      </Text>
                    </TouchableOpacity>
                  );
                })}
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
            </ScrollView>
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
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 16 },
  modalContent: { width: '100%', backgroundColor: '#fff', borderRadius: 20, padding: 20, maxHeight: '86%' },
  modalScroll: { maxHeight: '100%' },
  modalScrollContent: { paddingBottom: 12 },
  modalTablet: { alignSelf: 'center', width: '92%', maxWidth: 500 },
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
  variantCard: {
    borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12, padding: 12, marginBottom: 8, backgroundColor: '#f9fafb',
  },
  variantTitle: { fontSize: 13, fontWeight: '700', color: '#0c1220' },
  variantHint: { fontSize: 11, color: '#6b7280', marginTop: 2, marginBottom: 8 },
  variantRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 8 },
  variantLabel: { width: 46, fontSize: 13, fontWeight: '700', color: '#374151' },
  variantInput: {
    flex: 1, borderWidth: 1, borderColor: '#d1d5db', backgroundColor: '#fff',
    borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, color: '#0c1220',
  },
  variantStock: { fontSize: 11, color: '#6b7280', width: 56, textAlign: 'right' },
  variantPickerWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  variantPill: {
    borderWidth: 1, borderColor: '#d1d5db', backgroundColor: '#fff',
    borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6,
  },
  variantPillActive: { borderColor: '#0b6ef9', backgroundColor: '#eaf2ff' },
  variantPillText: { fontSize: 12, color: '#374151', fontWeight: '600' },
  variantPillTextActive: { color: '#0b6ef9' },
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
  typeChip: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: '#f3f4f6',
    borderWidth: 1.5,
    borderColor: '#e5e7eb',
    marginRight: 8,
  },
  typeChipActive: {
    backgroundColor: '#eff6ff',
    borderColor: '#0b6ef9',
  },
  typeChipText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#6b7280',
  },
  typeChipTextActive: {
    color: '#0b6ef9',
  },
});

