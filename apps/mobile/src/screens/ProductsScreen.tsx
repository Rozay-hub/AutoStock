import React, { useState, useCallback, useEffect } from 'react';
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
import { brandFromName, matchEngine, partName, type PartBrand, type PartType } from '../lib/part-kinds';
import { emitEngineTypeCreated, emitProductCreated, emitProductUpdated, emitInventoryMovement, emitProductVariantCreated, emitProductVariantUpdated } from '../lib/sync-events';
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

type TypeFilter = 'all' | 'main' | 'conrod' | 'piston_ring' | 'cylinder_liner' | 'thrust_washer' | 'other';
type StockFilter = 'any' | 'low' | 'out';
interface SizeStock { label: string; qty: number }

const TYPE_FILTERS: Array<{ value: TypeFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'main', label: 'Mains' },
  { value: 'conrod', label: 'Conrods' },
  { value: 'thrust_washer', label: 'Thrust' },
  { value: 'piston_ring', label: 'Rings' },
  { value: 'cylinder_liner', label: 'Liners' },
  { value: 'other', label: 'Other' },
];
const STOCK_FILTERS: Array<{ value: StockFilter; label: string }> = [
  { value: 'any', label: 'Any stock' },
  { value: 'low', label: 'Low' },
  { value: 'out', label: 'Sold out' },
];
const TYPE_LABEL: Record<string, string> = {
  main: 'Main bearing',
  conrod: 'Conrod bearing',
  thrust_washer: 'Thrust washer',
  piston_ring: 'Piston rings',
  cylinder_liner: 'Cylinder liner',
};

const NEW_PART_TYPES: Array<{ value: PartType; label: string }> = [
  { value: 'main', label: 'Main bearing' },
  { value: 'conrod', label: 'Conrod bearing' },
  { value: 'thrust_washer', label: 'Thrust washer' },
  { value: 'piston_ring', label: 'Piston rings' },
  { value: 'cylinder_liner', label: 'Cylinder liner' },
  { value: 'other', label: 'Other' },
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
  const [newBrand, setNewBrand] = useState<'' | PartBrand>('');
  const [nameTouched, setNameTouched] = useState(false);
  // A catalogue part for an engine the shop hasn't added yet; created when the part is saved.
  const [pendingEngineName, setPendingEngineName] = useState('');
  const [newProductType, setNewProductType] = useState<PartType>('other');
  const [showCatalog, setShowCatalog] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [engineTypes, setEngineTypes] = useState<Array<{ id: string; name: string }>>([]);

  // Name the part from its engine, kind and brand until the owner types their own name.
  useEffect(() => {
    if (nameTouched || !newEngineTypeId || newProductType === 'other') return;
    const engine = engineTypes.find((e) => e.id === newEngineTypeId);
    if (!engine) return;
    const branded = newProductType === 'piston_ring' || newProductType === 'cylinder_liner';
    setNewName(partName(engine.name, { type: newProductType, brand: branded && newBrand ? newBrand : undefined }));
  }, [newEngineTypeId, newProductType, newBrand, nameTouched, engineTypes]);
  const [refreshing, setRefreshing] = useState(false);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [stockFilter, setStockFilter] = useState<StockFilter>('any');
  const [sizesByProduct, setSizesByProduct] = useState<Record<string, SizeStock[]>>({});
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
    const sizeRows = query<{ product_id: string; label: string; numeric_value: number | null; quantity: number }>(
      `SELECT product_id, label, numeric_value, COALESCE(quantity, 0) AS quantity
       FROM product_variants
       WHERE business_id = ? AND COALESCE(is_active, 1) = 1
       ORDER BY CASE label WHEN 'STD' THEN -1 ELSE COALESCE(numeric_value, 0) END, label`,
      [businessId]
    );
    const map: Record<string, SizeStock[]> = {};
    for (const row of sizeRows) {
      (map[row.product_id] ||= []).push({ label: row.label, qty: Number(row.quantity || 0) });
    }
    setSizesByProduct(map);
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

  const sizesOf = (p: Product): SizeStock[] => sizesByProduct[p.id] || [];
  const activeProducts = products.filter((p) => p.is_active);
  const totalPieces = activeProducts.reduce((sum, p) => sum + sizesOf(p).reduce((n, sz) => n + Math.max(0, sz.qty), 0), 0);
  const soldOutSizes = activeProducts.reduce((sum, p) => sum + sizesOf(p).filter((sz) => sz.qty <= 0).length, 0);

  const filtered = products.filter((p) => {
    if (!showInactive && !p.is_active) return false;
    if (typeFilter !== 'all' && p.type !== typeFilter) return false;
    const sizes = sizesOf(p);
    if (stockFilter === 'low' && !sizes.some((sz) => sz.qty >= 1 && sz.qty <= lowStockThreshold)) return false;
    if (stockFilter === 'out' && !sizes.some((sz) => sz.qty <= 0)) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return p.name.toLowerCase().includes(q) || (p.engine_name || '').toLowerCase().includes(q);
  });

  const handleToggleProductActive = (product: Product) => {
    const newActive = product.is_active ? 0 : 1;
    run('UPDATE products SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [newActive, product.id]);
    emitProductUpdated({
      productId: product.id, businessId: businessId!, engineTypeId: product.engine_type_id || null,
      name: product.name, type: product.type as 'main' | 'conrod' | 'other' | 'piston_ring' | 'cylinder_liner' | 'thrust_washer',
      price: product.price, costPrice: product.cost_price || 0, isActive: newActive === 1,
    });
    loadProducts();
  };

  const handleAddProduct = () => {
    if (!newName.trim() || !businessId || !user) return;
    let engineTypeIdVal: string | null = newEngineTypeId || null;
    if (engineTypeIdVal === '__new_engine__') {
      const engineName = pendingEngineName.trim().toUpperCase();
      const existing = query<{ id: string }>(
        'SELECT id FROM engine_types WHERE business_id = ? AND UPPER(TRIM(name)) = ? LIMIT 1',
        [businessId, engineName]
      );
      if (existing.length) {
        engineTypeIdVal = existing[0].id;
      } else {
        engineTypeIdVal = generateUUID();
        const createdAt = new Date().toISOString();
        run('INSERT INTO engine_types (id, business_id, name, is_active, created_at) VALUES (?, ?, ?, 1, ?)', [engineTypeIdVal, businessId, engineName, createdAt]);
        emitEngineTypeCreated({ engineTypeId: engineTypeIdVal, businessId, name: engineName, createdAt });
      }
    }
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
      Alert.alert('That part is already here', 'A product with this name/type already exists for this engine. Edit the existing product and adjust stock instead.');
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
    setNewEngineTypeId(''); setNewProductType('other'); setNewBrand(''); setNameTouched(false); setPendingEngineName('');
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
    if (msgs.length > 0) Alert.alert('Part saved', msgs.join('. ') + '.');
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

  const openPart = (item: Product) => {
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
  };

  const confirmToggle = (item: Product) => {
    if (!isOwner) return;
    Alert.alert(
      item.is_active ? 'Hide this part?' : 'Show this part again?',
      item.is_active
        ? `${item.name} will be hidden from the parts list and the sale screen. Its sales history stays.`
        : `${item.name} will be back in the parts list and on the sale screen.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: item.is_active ? 'Hide' : 'Show', style: item.is_active ? 'destructive' : 'default', onPress: () => handleToggleProductActive(item) },
      ]
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.searchRow}>
          <Ionicons name="search" size={17} color="#75726C" />
          <TextInput
            style={styles.searchInput}
            placeholder="Find a part or engine"
            placeholderTextColor="#A3A09A"
            value={search}
            onChangeText={setSearch}
            autoCorrect={false}
            returnKeyType="search"
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch('')} hitSlop={10} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color="#A3A09A" />
            </TouchableOpacity>
          )}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
          {TYPE_FILTERS.map((f) => (
            <TouchableOpacity
              key={f.value}
              onPress={() => setTypeFilter(f.value)}
              style={[styles.filterChip, typeFilter === f.value && styles.filterChipOn]}
            >
              <Text style={[styles.filterText, typeFilter === f.value && styles.filterTextOn]}>{f.label}</Text>
            </TouchableOpacity>
          ))}
          <View style={styles.filterDivider} />
          {STOCK_FILTERS.map((f) => (
            <TouchableOpacity
              key={f.value}
              onPress={() => setStockFilter(f.value)}
              style={[styles.filterChip, stockFilter === f.value && styles.filterChipOn]}
            >
              <Text style={[styles.filterText, stockFilter === f.value && styles.filterTextOn]}>
                {f.value === 'low' ? `Low (${lowStockThreshold === 1 ? '1 left' : `${lowStockThreshold} or fewer`})` : f.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <View style={styles.summaryRow}>
          <Text style={styles.summaryText}>
            <Text style={styles.summaryStrong}>{activeProducts.length}</Text> parts ·{' '}
            <Text style={styles.summaryStrong}>{totalPieces.toLocaleString('en-NG')}</Text> pieces
            {soldOutSizes > 0 ? <Text style={styles.summarySignal}>{` · ${soldOutSizes} sizes sold out`}</Text> : null}
          </Text>
          {isOwner && (
            <TouchableOpacity style={styles.addBtn} onPress={() => { loadVariantRowsForAdd(); setShowAdd(true); }} activeOpacity={0.8}>
              <Ionicons name="add" size={16} color="#fff" />
              <Text style={styles.addBtnText}>Add part</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        numColumns={isTablet ? 2 : 1}
        key={isTablet ? 'tablet' : 'phone'}
        columnWrapperStyle={isTablet ? { gap: 12 } : undefined}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#151513']} />}
        renderItem={({ item }) => {
          const sizes = sizesOf(item);
          const total = sizes.length ? sizes.reduce((n, sz) => n + sz.qty, 0) : item.quantity;
          return (
            <TouchableOpacity
              style={[styles.row, isTablet && { flex: 1 }, !item.is_active && { opacity: 0.5 }]}
              onPress={() => openPart(item)}
              onLongPress={() => confirmToggle(item)}
              activeOpacity={0.7}
              accessibilityHint={isOwner ? 'Opens the part to change prices or stock. Long-press to hide it.' : undefined}
            >
              <View style={styles.rowTop}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.name} numberOfLines={1}>
                    {item.name}
                    {!item.is_active ? <Text style={styles.hiddenTag}>  hidden</Text> : null}
                  </Text>
                  <Text style={styles.engineText} numberOfLines={1}>
                    {[item.engine_name, TYPE_LABEL[item.type] || null].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <View style={styles.rowRight}>
                  <Text style={[styles.total, total < 0 && { color: '#B23A24' }, total === 0 && { color: '#A3A09A' }]}>
                    {total.toLocaleString('en-NG')}
                  </Text>
                  <Text style={styles.price}>{item.price > 0 ? formatNaira(item.price) : 'No price'}</Text>
                </View>
              </View>
              {sizes.length > 0 && (
                <View style={styles.sizeStrip}>
                  {sizes.map((sz) => {
                    const low = sz.qty >= 1 && sz.qty <= lowStockThreshold;
                    const out = sz.qty === 0;
                    const neg = sz.qty < 0;
                    return (
                      <View key={sz.label} style={[styles.sizeCell, out && styles.sizeCellOut]}>
                        <Text style={styles.sizeLabel}>{sz.label}</Text>
                        <Text style={[styles.sizeQty, low && { color: '#B86A04' }, out && { color: '#A3A09A' }, neg && { color: '#B23A24' }]}>
                          {out ? '–' : sz.qty}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              )}
            </TouchableOpacity>
          );
        }}
        contentContainerStyle={{ paddingBottom: 24 }}
        ListFooterComponent={
          isOwner && products.some((p) => !p.is_active) ? (
            <TouchableOpacity onPress={() => setShowInactive(!showInactive)} style={styles.footerLink}>
              <Text style={styles.footerLinkText}>{showInactive ? 'Hide hidden parts' : 'Show hidden parts'}</Text>
            </TouchableOpacity>
          ) : null
        }
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyTitle}>{search || typeFilter !== 'all' || stockFilter !== 'any' ? 'No parts match' : 'No parts yet'}</Text>
            <Text style={styles.emptySub}>
              {search || typeFilter !== 'all' || stockFilter !== 'any'
                ? 'Try another name or clear the filters.'
                : isOwner
                  ? 'Add your engines in More, or tap Add part.'
                  : 'Parts appear here once the owner adds them.'}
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
              <Text style={styles.modalTitle}>Add a part</Text>
              <TouchableOpacity onPress={() => setShowAdd(false)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Engine</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>
                <TouchableOpacity
                  style={[styles.typeChip, newEngineTypeId === '' && styles.typeChipActive]}
                  onPress={() => { setNewEngineTypeId(''); setNewProductType('other'); }}
                >
                  <Text style={[styles.typeChipText, newEngineTypeId === '' && styles.typeChipTextActive]}>No engine</Text>
                </TouchableOpacity>
                {pendingEngineName !== '' && (
                  <TouchableOpacity
                    style={[styles.typeChip, newEngineTypeId === '__new_engine__' && styles.typeChipActive]}
                    onPress={() => setNewEngineTypeId('__new_engine__')}
                  >
                    <Text style={[styles.typeChipText, newEngineTypeId === '__new_engine__' && styles.typeChipTextActive]}>{pendingEngineName} · new</Text>
                  </TouchableOpacity>
                )}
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
              {newEngineTypeId === '__new_engine__' && (
                <Text style={styles.engineNote}>
                  {pendingEngineName} isn’t in your engines yet. It’s added when you save this part.
                </Text>
              )}
            </View>

            {newEngineTypeId !== '' && (
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Part type</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                  {NEW_PART_TYPES.map((option) => (
                    <TouchableOpacity
                      key={option.value}
                      style={[styles.typeChip, newProductType === option.value && styles.typeChipActive]}
                      onPress={() => setNewProductType(option.value)}
                    >
                      <Text style={[styles.typeChipText, newProductType === option.value && styles.typeChipTextActive]}>{option.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}

            {newEngineTypeId !== '' && (newProductType === 'piston_ring' || newProductType === 'cylinder_liner') && (
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Brand</Text>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                  {(['NPR', 'TP', ''] as const).map((brand) => (
                    <TouchableOpacity
                      key={brand || 'other'}
                      style={[styles.typeChip, newBrand === brand && styles.typeChipActive]}
                      onPress={() => setNewBrand(brand)}
                    >
                      <Text style={[styles.typeChipText, newBrand === brand && styles.typeChipTextActive]}>{brand || 'Other'}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}

            <View style={styles.inputGroup}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <Text style={styles.inputLabel}>Part name or number</Text>
                <TouchableOpacity
                  onPress={() => setShowCatalog(true)}
                  style={{ backgroundColor: '#F2F1EE', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3, borderWidth: 1, borderColor: '#CBC8C1' }}
                >
                  <Text style={{ fontSize: 11, color: '#151513', fontWeight: '700' }}>Catalogue</Text>
                </TouchableOpacity>
              </View>
              <TextInput style={styles.modalInput} placeholder="Part name, or look it up in the catalogue" placeholderTextColor="#A3A09A" value={newName} onChangeText={(text) => { setNameTouched(true); setNewName(text); }} />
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
                setNameTouched(true);
                setNewName(selection.productName);
                const pt =
                  selection.kind === 'bearing'
                    ? (selection.bearingType === 'main' ? 'main'
                      : selection.bearingType === 'conrod' ? 'conrod'
                      : selection.bearingType === 'thrust' ? 'thrust_washer'
                      : 'other')
                    : selection.kind;
                setNewProductType(pt);
                if (selection.kind !== 'bearing') setNewBrand(brandFromName(selection.productName) || '');
                // The part's engine: one the shop has (codes in combined names count), or a new one.
                const match = matchEngine(engineTypes, selection.engineModel);
                if (match) {
                  setPendingEngineName('');
                  setNewEngineTypeId(match.id);
                } else if (selection.engineModel.trim()) {
                  setPendingEngineName(selection.engineModel.trim().toUpperCase());
                  setNewEngineTypeId('__new_engine__');
                }
              }}
            />
            <View style={isTablet ? styles.modalRow : undefined}>
              <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                <Text style={styles.inputLabel}>Price (₦)</Text>
                <TextInput style={styles.modalInput} placeholder="0.00" placeholderTextColor="#A3A09A" value={newPrice} onChangeText={setNewPrice} keyboardType="numeric" />
              </View>
              <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                <Text style={styles.inputLabel}>Cost price (₦)</Text>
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
  header: { backgroundColor: '#fff', paddingTop: 10, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: '#E1DFDA', gap: 10 },
  searchRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 14,
    backgroundColor: '#F2F1EE', borderRadius: 6, paddingHorizontal: 12, minHeight: 44,
  },
  searchInput: { flex: 1, paddingVertical: 10, fontSize: 15, color: '#151513' },
  filterRow: { paddingHorizontal: 14, gap: 6, alignItems: 'center' },
  filterChip: {
    paddingHorizontal: 12, minHeight: 34, justifyContent: 'center', borderRadius: 5,
    borderWidth: 1, borderColor: '#E1DFDA', backgroundColor: '#fff',
  },
  filterChipOn: { backgroundColor: '#151513', borderColor: '#151513' },
  filterText: { fontSize: 13, fontWeight: '600', color: '#57544F' },
  filterTextOn: { color: '#fff' },
  filterDivider: { width: 1, height: 20, backgroundColor: '#E1DFDA', marginHorizontal: 4 },
  summaryRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, gap: 10 },
  summaryText: { flex: 1, fontSize: 13, color: '#75726C', fontVariant: ['tabular-nums'] },
  summaryStrong: { color: '#151513', fontWeight: '700' },
  summarySignal: { color: '#B86A04' },
  addBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#151513', borderRadius: 5, paddingHorizontal: 14, minHeight: 40,
  },
  addBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  row: {
    backgroundColor: '#fff', paddingHorizontal: 14, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: '#E1DFDA', gap: 10,
  },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  rowRight: { alignItems: 'flex-end' },
  name: { fontSize: 15, fontWeight: '700', color: '#151513' },
  hiddenTag: { fontSize: 12, fontWeight: '500', color: '#A3A09A' },
  engineText: { fontSize: 12, color: '#75726C', marginTop: 2 },
  total: { fontSize: 20, fontWeight: '700', color: '#151513', fontVariant: ['tabular-nums'], letterSpacing: -0.3 },
  price: { fontSize: 12, color: '#75726C', marginTop: 1, fontVariant: ['tabular-nums'] },
  sizeStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  sizeCell: {
    flexDirection: 'row', alignItems: 'baseline', gap: 5,
    borderWidth: 1, borderColor: '#E1DFDA', borderRadius: 4, paddingHorizontal: 7, paddingVertical: 4,
  },
  sizeCellOut: { borderStyle: 'dashed', borderColor: '#CBC8C1' },
  sizeLabel: { fontSize: 11, color: '#75726C', fontVariant: ['tabular-nums'] },
  sizeQty: { fontSize: 13, fontWeight: '700', color: '#151513', fontVariant: ['tabular-nums'] },
  footerLink: { alignItems: 'center', paddingVertical: 18 },
  footerLinkText: { fontSize: 13, color: '#57544F', fontWeight: '600', textDecorationLine: 'underline' },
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
  engineNote: { fontSize: 12.5, color: '#75726C', marginTop: 8 },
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

