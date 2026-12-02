import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, Alert, Modal, ScrollView, Pressable,
  RefreshControl, useWindowDimensions,
} from 'react-native';
import { CatalogLookupModal, type CatalogSelection } from '../components/CatalogLookupModal';
import { VariantMatrix, type VariantMatrixRow } from '../components/VariantMatrix';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { query, run, generateUUID, getLowStockThreshold } from '../lib/db';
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
  updated_at?: string | null;
}

const DEFAULT_VARIANT_LABELS: Array<{ label: string; numeric: number | null }> = [
  { label: 'STD', numeric: null },
  { label: '0.25', numeric: 0.25 },
  { label: '0.50', numeric: 0.5 },
  { label: '0.75', numeric: 0.75 },
  { label: '1.00', numeric: 1.0 },
];

export function ProductsScreen() {
  const { businessId, user } = useAuth();
  const lowStockThreshold = getLowStockThreshold(businessId);
  const isOwner = user?.role === 'owner';
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [showStock, setShowStock] = useState<Product | null>(null);
  const [editPrice, setEditPrice] = useState('');
  const [editCostPrice, setEditCostPrice] = useState('');
  const [variantRows, setVariantRows] = useState<VariantMatrixRow[]>([]);
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newCost, setNewCost] = useState('');
  const [newEngineTypeId, setNewEngineTypeId] = useState('');
  const [newProductType, setNewProductType] = useState<'main' | 'conrod' | 'other' | 'piston_ring' | 'cylinder_liner'>('other');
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
      name: product.name, type: product.type as 'main' | 'conrod' | 'other' | 'piston_ring' | 'cylinder_liner',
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
    const totalInitialQty = variantRows.reduce((sum, row) => sum + (parseInt(row.stockDeltaDraft, 10) || 0), 0);

    run(`INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`, [id, businessId, engineTypeIdVal, newName.trim(), productTypeVal, price, cost, totalInitialQty, now]);

    const createdVariants: Array<{ variantId: string; label: string; numericValue: number | null; quantity: number; priceOverride: number | null }> = [];
    for (const row of variantRows) {
      const variantId = generateUUID();
      const qty = parseInt(row.stockDeltaDraft, 10) || 0;
      const priceOverride = row.priceOverrideDraft.trim() === '' ? null : (parseFloat(row.priceOverrideDraft) || 0);
      run(
        `INSERT INTO product_variants
          (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [variantId, businessId, id, row.label, row.numericValue ?? null, priceOverride, qty, now, now]
      );
      createdVariants.push({ variantId, label: row.label, numericValue: row.numericValue ?? null, quantity: qty, priceOverride });
    }

    if (totalInitialQty > 0) {
      const batchId = generateUUID();
      run(
        `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [batchId, businessId, id, totalInitialQty, totalInitialQty, cost, now]
      );
    }

    emitProductCreated({
      productId: id, businessId, engineTypeId: engineTypeIdVal, name: newName.trim(),
      type: productTypeVal, price, costPrice: cost, quantity: totalInitialQty, isActive: true, createdAt: now,
    });
    for (const variant of createdVariants) {
      emitProductVariantCreated({
        variantId: variant.variantId,
        businessId,
        productId: id,
        label: variant.label,
        numericValue: variant.numericValue,
        quantity: variant.quantity,
        priceOverride: variant.priceOverride,
        isActive: true,
        createdAt: now,
      });
    }

    if (totalInitialQty > 0) {
      const movementId = generateUUID();
      run(
        `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, created_at)
         VALUES (?, ?, 'added', ?, 0, ?, ?, ?, 'Opening stock', ?)`,
        [movementId, id, totalInitialQty, totalInitialQty, user.id, user.full_name, now]
      );
      emitInventoryMovement({
        businessId,
        movementId, productId: id, qtyDelta: totalInitialQty,
        unitCost: cost,
        reason: 'stock_in', note: 'Opening stock', performedByUserId: user.id, createdAt: now,
      });
    }

    setNewName(''); setNewPrice(''); setNewCost('');
    setNewEngineTypeId(''); setNewProductType('other');
    setVariantRows([]);
    setShowAdd(false);
    loadProducts();
  };

  const handleSaveProduct = () => {
    if (!showStock || !businessId || !user) return;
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

    let totalStockAdded = 0;
    for (const variant of variantRows) {
      const override = variant.priceOverrideDraft.trim() === '' ? null : (parseFloat(variant.priceOverrideDraft) || 0);
      run('UPDATE product_variants SET price_override = ?, updated_at = ? WHERE variant_id = ?', [
        override,
        now,
        variant.variantId,
      ]);
      emitProductVariantUpdated({
        variantId: variant.variantId as string,
        businessId,
        productId: showStock.id,
        label: variant.label,
        numericValue: variant.numericValue,
        priceOverride: override,
        isActive: true,
        updatedAt: now,
        clientLastSeenUpdatedAt: variant.updatedAt || null,
      });

      const delta = parseInt(variant.stockDeltaDraft, 10) || 0;
      if (delta !== 0) {
        const movementId = generateUUID();
        const newQuantity = variant.currentQuantity + delta;
        run('UPDATE product_variants SET quantity = ?, updated_at = ? WHERE variant_id = ?', [newQuantity, now, variant.variantId]);
        run(
          `UPDATE products
           SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity),
               updated_at = ?
           WHERE id = ?`,
          [showStock.id, now, showStock.id]
        );
        run(
          `INSERT INTO inventory_logs (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            generateUUID(), showStock.id, delta >= 0 ? 'added' : 'removed', Math.abs(delta),
            variant.currentQuantity, newQuantity, user.id, user.full_name, 'Variant matrix stock adjustment', variant.variantId, now,
          ]
        );
        emitInventoryMovement({
          businessId,
          movementId, productId: showStock.id, variantId: variant.variantId, qtyDelta: delta,
          variantLabel: variant.label,
          reason: 'adjustment', note: 'Variant matrix stock adjustment', performedByUserId: user.id, createdAt: now,
        });
        totalStockAdded += delta;
      }
    }

    setEditPrice(''); setEditCostPrice('');
    setShowStock(null);
    loadProducts();

    const msgs: string[] = [];
    if (priceChanged) msgs.push('Prices updated');
    if (totalStockAdded !== 0) msgs.push(`Stock adjusted by ${totalStockAdded}`);
    if (msgs.length > 0) Alert.alert('Product Updated', msgs.join('. ') + '.');
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await syncNow({ reason: 'manual', forcePull: true }).catch(() => {});
    loadProducts();
    setRefreshing(false);
  };

  const getStockColor = (qty: number) => {
    if (qty < 0) return '#B23A24';
    if (qty === 0) return '#75726C';
    if (qty <= lowStockThreshold) return '#D97F06';
    return '#2F6529';
  };

  const loadVariantRowsForAdd = () => {
    if (!businessId) return;
    const now = new Date().toISOString();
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
    setVariantRows(
      activeLabels.map((row) => ({
        variantId: null,
        label: row.label,
        numericValue: row.numeric_value,
        currentQuantity: 0,
        currentPriceOverride: null,
        isActive: true,
        priceOverrideDraft: '',
        stockDeltaDraft: '',
      }))
    );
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
            placeholderTextColor="#A3A09A"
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
              style={[styles.addBtn, { backgroundColor: showInactive ? '#75726C' : '#F2F1EE', paddingHorizontal: 12 }]}
              onPress={() => setShowInactive(!showInactive)}
              activeOpacity={0.7}
            >
              <Text style={[styles.addBtnText, { color: showInactive ? '#fff' : '#75726C', fontSize: 12 }]}>
                {showInactive ? 'Hide disabled' : 'Show disabled'}
              </Text>
            </TouchableOpacity>
          )}
          {isOwner && (
            <TouchableOpacity style={styles.addBtn} onPress={() => { loadVariantRowsForAdd(); setShowAdd(true); }} activeOpacity={0.7}>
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
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#151513']} />}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={[styles.card, isTablet && { flex: 1 }, !item.is_active && { opacity: 0.5 }]}
            onPress={() => {
              if (!isOwner) return;
              setShowStock(item);
              setEditPrice(String(item.price));
              setEditCostPrice(String(item.cost_price));
              const variants = query<VariantRow>(
                `SELECT variant_id, label, quantity, numeric_value, price_override, updated_at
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
              setVariantRows(
                variants.map((row) => ({
                  variantId: row.variant_id,
                  label: row.label,
                  numericValue: row.numeric_value,
                  currentQuantity: row.quantity,
                  currentPriceOverride: row.price_override,
                  isActive: true,
                  updatedAt: row.updated_at,
                  priceOverrideDraft: row.price_override != null ? String(row.price_override) : '',
                  stockDeltaDraft: '',
                }))
              );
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
                <Ionicons name="disc-outline" size={20} color="#75726C" />
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                  {!item.is_active && (
                    <View style={{ backgroundColor: '#F2F1EE', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 }}>
                      <Text style={{ fontSize: 9, color: '#75726C', fontWeight: '700' }}>OFF</Text>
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
              {item.quantity > 0 && item.quantity <= lowStockThreshold && (
                <View style={styles.lowBadge}>
                  <Text style={styles.lowBadgeText}>LOW</Text>
                </View>
              )}
              {item.quantity < 0 && (
                <View style={[styles.lowBadge, { backgroundColor: '#FBEFEC' }]}>
                  <Text style={[styles.lowBadgeText, { color: '#B23A24' }]}>NEG</Text>
                </View>
              )}
            </View>
          </TouchableOpacity>
        )}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyTitle}>No parts found</Text>
            <Text style={styles.emptySub}>
              {search ? 'Try a different search term' : isOwner ? 'Tap "+ New part" to add your first part' : 'Search by engine or part to check stock and price'}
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
              <Text style={styles.modalTitle}>New product</Text>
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
                <Text style={styles.inputLabel}>Product type</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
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
                      style={[styles.typeChip, newProductType === 'piston_ring' && styles.typeChipActive]}
                      onPress={() => setNewProductType('piston_ring')}
                    >
                      <Text style={[styles.typeChipText, newProductType === 'piston_ring' && styles.typeChipTextActive]}>Piston Ring Set</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.typeChip, newProductType === 'cylinder_liner' && styles.typeChipActive]}
                      onPress={() => setNewProductType('cylinder_liner')}
                    >
                      <Text style={[styles.typeChipText, newProductType === 'cylinder_liner' && styles.typeChipTextActive]}>Cylinder Liner</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.typeChip, newProductType === 'other' && styles.typeChipActive]}
                      onPress={() => setNewProductType('other')}
                    >
                      <Text style={[styles.typeChipText, newProductType === 'other' && styles.typeChipTextActive]}>Other</Text>
                    </TouchableOpacity>
                  </View>
                </ScrollView>
              </View>
            )}

            <View style={styles.inputGroup}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <Text style={styles.inputLabel}>Product Name / Part No. *</Text>
                <TouchableOpacity
                  onPress={() => setShowCatalog(true)}
                  style={{ backgroundColor: '#F2F1EE', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3, borderWidth: 1, borderColor: '#CBC8C1' }}
                >
                  <Text style={{ fontSize: 11, color: '#151513', fontWeight: '700' }}>Catalogue</Text>
                </TouchableOpacity>
              </View>
              <TextInput style={styles.modalInput} placeholder="Enter name or use Catalog to look up" placeholderTextColor="#A3A09A" value={newName} onChangeText={setNewName} />
            </View>

            <CatalogLookupModal
              isOpen={showCatalog}
              onClose={() => setShowCatalog(false)}
              initialCategory={
                newProductType === 'piston_ring' ? 'piston_ring'
                  : newProductType === 'cylinder_liner' ? 'cylinder_liner'
                  : 'bearing'
              }
              onSelect={(selection: CatalogSelection) => {
                setNewName(selection.productName);
                const pt =
                  selection.kind === 'bearing'
                    ? (selection.bearingType === 'main' ? 'main' : selection.bearingType === 'conrod' ? 'conrod' : 'other')
                    : selection.kind;
                setNewProductType(pt);
              }}
            />
            <View style={isTablet ? styles.modalRow : undefined}>
              <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                <Text style={styles.inputLabel}>Selling Price (₦)</Text>
                <TextInput style={styles.modalInput} placeholder="0.00" placeholderTextColor="#A3A09A" value={newPrice} onChangeText={setNewPrice} keyboardType="numeric" />
              </View>
              <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                <Text style={styles.inputLabel}>Cost Price (₦)</Text>
                <TextInput style={styles.modalInput} placeholder="0.00" placeholderTextColor="#A3A09A" value={newCost} onChangeText={setNewCost} keyboardType="numeric" />
              </View>
            </View>
            {variantRows.length > 0 && (
              <VariantMatrix
                rows={variantRows}
                mode="create"
                onChangeRow={(index, patch) =>
                  setVariantRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)))
                }
              />
            )}

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowAdd(false)}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmBtn} onPress={handleAddProduct} activeOpacity={0.8}>
                <Text style={styles.confirmBtnText}>Add part</Text>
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
              <Text style={styles.modalTitle}>Edit product</Text>
              <TouchableOpacity onPress={() => setShowStock(null)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.stockInfo}>
              <Text style={styles.stockInfoName}>{showStock?.name}</Text>
              <Text style={{ fontSize: 12, color: '#75726C', marginTop: 2 }}>
                Current stock: {showStock?.quantity} units
              </Text>
            </View>

            <View style={isTablet ? styles.modalRow : undefined}>
              <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                <Text style={styles.inputLabel}>Selling Price (₦)</Text>
                <TextInput style={styles.modalInput} placeholder="0.00" placeholderTextColor="#A3A09A" value={editPrice} onChangeText={setEditPrice} keyboardType="numeric" />
              </View>
              <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                <Text style={styles.inputLabel}>Cost Price (₦)</Text>
                <TextInput style={styles.modalInput} placeholder="0.00" placeholderTextColor="#A3A09A" value={editCostPrice} onChangeText={setEditCostPrice} keyboardType="numeric" />
              </View>
            </View>
            {variantRows.length > 0 && (
              <VariantMatrix
                rows={variantRows}
                mode="edit"
                onChangeRow={(index, patch) =>
                  setVariantRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)))
                }
              />
            )}

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowStock(null)}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.confirmBtn, { backgroundColor: '#2F6529' }]} onPress={handleSaveProduct} activeOpacity={0.8}>
                <Text style={styles.confirmBtnText}>Save changes</Text>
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
  container: { flex: 1, backgroundColor: '#F2F1EE' },
  header: { backgroundColor: '#fff', padding: 12, borderBottomWidth: 1, borderBottomColor: '#E1DFDA' },
  searchRow: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#f5f7fb', borderRadius: 6, paddingHorizontal: 12, marginBottom: 10,
  },
  searchIcon: { fontSize: 16, marginRight: 8 },
  searchInput: { flex: 1, paddingVertical: 10, fontSize: 15, color: '#151513' },
  clearBtn: { fontSize: 16, color: '#A3A09A', padding: 4 },
  addBtn: {
    backgroundColor: '#151513', borderRadius: 6, paddingVertical: 12, alignItems: 'center',
    shadowColor: '#151513', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 3,
  },
  addBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  countLabel: { fontSize: 12, color: '#75726C', paddingHorizontal: 14, paddingTop: 10, fontWeight: '500' },
  card: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#fff', borderRadius: 6, padding: 14,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  cardLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 12 },
  productIconBg: {
    width: 44, height: 44, borderRadius: 6, backgroundColor: '#F2F1EE',
    justifyContent: 'center', alignItems: 'center',
  },
  productIcon: { fontSize: 20 },
  name: { fontSize: 15, fontWeight: '700', color: '#151513' },
  engineBadge: {
    backgroundColor: '#F2F1EE', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2,
    alignSelf: 'flex-start', marginTop: 3,
  },
  engineText: { fontSize: 11, color: '#75726C', fontWeight: '500' },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  price: { fontSize: 14, fontWeight: '700', color: '#151513' },
  costPrice: { fontSize: 11, color: '#A3A09A' },
  stockArea: { alignItems: 'center', paddingLeft: 12, minWidth: 60 },
  stockQty: { fontSize: 22, fontWeight: '800' },
  stockLabel: { fontSize: 10, color: '#75726C', fontWeight: '500' },
  lowBadge: {
    backgroundColor: '#FDF5E6', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1, marginTop: 3,
  },
  lowBadgeText: { fontSize: 9, fontWeight: '800', color: '#D97F06' },
  emptyContainer: { alignItems: 'center', padding: 48 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#151513' },
  emptySub: { fontSize: 13, color: '#75726C', marginTop: 4, textAlign: 'center' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(21,21,19,0.4)', justifyContent: 'center', padding: 16 },
  modalContent: { width: '100%', backgroundColor: '#fff', borderRadius: 8, padding: 20, maxHeight: '86%' },
  modalScroll: { maxHeight: '100%' },
  modalScrollContent: { paddingBottom: 12 },
  modalTablet: { alignSelf: 'center', width: '92%', maxWidth: 500 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  modalTitle: { fontSize: 20, fontWeight: '800', color: '#151513' },
  modalClose: { fontSize: 20, color: '#A3A09A', padding: 4 },
  modalRow: { flexDirection: 'row', gap: 12 },
  inputGroup: { marginBottom: 14 },
  inputLabel: { fontSize: 13, fontWeight: '600', color: '#3D3B37', marginBottom: 6 },
  modalInput: {
    borderWidth: 1.5, borderColor: '#E1DFDA', backgroundColor: '#F2F1EE',
    borderRadius: 6, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: '#151513',
  },
  stockInfo: {
    backgroundColor: '#F2F1EE', borderRadius: 6, padding: 16, marginBottom: 16,
  },
  stockInfoName: { fontSize: 16, fontWeight: '700', color: '#151513', marginBottom: 12 },
  stockInfoRow: { flexDirection: 'row', gap: 12 },
  stockInfoItem: { flex: 1, alignItems: 'center' },
  stockInfoValue: { fontSize: 16, fontWeight: '700', color: '#151513' },
  stockInfoLabel: { fontSize: 11, color: '#75726C', marginTop: 2 },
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
  typeChip: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#F2F1EE',
    borderWidth: 1.5,
    borderColor: '#E1DFDA',
    marginRight: 8,
  },
  typeChipActive: {
    backgroundColor: '#F2F1EE',
    borderColor: '#151513',
  },
  typeChipText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#75726C',
  },
  typeChipTextActive: {
    color: '#151513',
  },
});

