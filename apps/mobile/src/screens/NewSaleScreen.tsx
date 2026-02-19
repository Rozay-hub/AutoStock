import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, Alert, ScrollView, Modal,
  useWindowDimensions, KeyboardAvoidingView, Platform,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { query, transact, generateUUID, ensureProductVariantsForProduct } from '../lib/db';
import { formatNaira } from '../lib/currency';
import { emitSaleCreated, emitInventoryMovement } from '../lib/sync-events';

interface Product {
  id: string;
  name: string;
  price: number;
  cost_price: number;
  quantity: number;
}

interface ProductVariant {
  variant_id: string;
  product_id: string;
  label: string;
  price_override: number | null;
  quantity: number;
}

interface SetComponent {
  product_id: string;
  qty_required: number;
  product_name: string;
}

interface SetRow {
  id: string;
  name: string;
  price: number;
  items: SetComponent[];
}

interface SetVariantOption {
  label: string;
  available: number;
  variantsByProduct: Record<string, ProductVariant>;
}

interface CartItem {
  id: string;
  type: 'product' | 'set';
  productId?: string;
  setId?: string;
  name: string;
  variantLabel: string;
  variantId?: string | null;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  setItems?: SetComponent[];
  setVariantMap?: Record<string, ProductVariant>;
}

type PickerMode = 'product' | 'set';

export function NewSaleScreen({ navigation }: any) {
  const { businessId, user } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [sets, setSets] = useState<SetRow[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [completing, setCompleting] = useState(false);
  const [search, setSearch] = useState('');
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<PickerMode>('product');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectedSet, setSelectedSet] = useState<SetRow | null>(null);
  const [productVariantOptions, setProductVariantOptions] = useState<ProductVariant[]>([]);
  const [setVariantOptions, setSetVariantOptions] = useState<SetVariantOption[]>([]);
  const [selectedVariantLabel, setSelectedVariantLabel] = useState<string>('');
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [pickerQty, setPickerQty] = useState(1);
  const [pickerQtyText, setPickerQtyText] = useState('1');
  const [editingCartQty, setEditingCartQty] = useState<Record<string, string>>({});
  const [activeQtyInputId, setActiveQtyInputId] = useState<string | null>(null);

  const loadData = useCallback(() => {
    if (!businessId) return;
    const prods = query<Product>(
      `SELECT id, name, price, cost_price, quantity
       FROM products
       WHERE business_id = ? AND is_active = 1
       ORDER BY name`,
      [businessId]
    );
    const allProds = query<Product & { is_active: number }>('SELECT id, name, price, cost_price, quantity, is_active FROM products WHERE business_id = ?', [businessId]);
    console.log(`[DIAG] loadData businessId=${businessId} active=${prods.length} total=${allProds.length}`, allProds.map(p => `${p.name}(qty=${p.quantity},active=${p.is_active})`));
    setProducts(prods);

    const setsRaw = query<{ id: string; name: string; price: number }>(
      `SELECT id, name, price
       FROM sets
       WHERE business_id = ? AND is_active = 1
       ORDER BY name`,
      [businessId]
    );

    const hydratedSets: SetRow[] = setsRaw.map((s) => {
      const items = query<SetComponent>(
        `SELECT si.product_id, si.qty_required, p.name as product_name
         FROM set_items si
         JOIN products p ON p.id = si.product_id
         WHERE si.set_id = ?`,
        [s.id]
      );
      return { ...s, items };
    });
    setSets(hydratedSets);
  }, [businessId]);

  useFocusEffect(useCallback(() => { loadData(); }, [loadData]));

  const filteredProducts = products.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()));
  const filteredSets = sets.filter((s) => s.name.toLowerCase().includes(search.toLowerCase()));

  const openProductPicker = (product: Product) => {
    if (!businessId) return;
    const options = ensureProductVariantsForProduct(businessId, product.id, product.quantity)
      .map((row) => ({
        variant_id: row.variant_id,
        product_id: product.id,
        label: row.label,
        price_override: row.price_override,
        quantity: row.quantity,
      }));

    setPickerMode('product');
    setSelectedProduct(product);
    setSelectedSet(null);
    setProductVariantOptions(options);
    setSetVariantOptions([]);
    setSelectedVariantLabel(options[0].label);
    setSelectedVariantId(options[0].variant_id);
    setPickerQty(1);
    setPickerQtyText('1');
    setPickerOpen(true);
  };

  const openSetPicker = (setRow: SetRow) => {
    if (!businessId) return;
    if (!setRow.items.length) {
      Alert.alert('Set Incomplete', 'This set has no components.');
      return;
    }

    const variantMaps = setRow.items.map((component) =>
      ensureProductVariantsForProduct(businessId, component.product_id, 0).map((row) => ({
        variant_id: row.variant_id,
        product_id: component.product_id,
        label: row.label,
        price_override: row.price_override,
        quantity: row.quantity,
      } as ProductVariant))
    );

    // Set sale requires one shared size across all components.
    const labelIntersection = variantMaps.reduce<string[]>((acc, rows, idx) => {
      const labels = rows.map((row) => row.label);
      if (idx === 0) return labels;
      return acc.filter((label) => labels.includes(label));
    }, []);

    const options: SetVariantOption[] = [];
    labelIntersection.forEach((label) => {
      let minAvailable = Number.MAX_SAFE_INTEGER;
      const variantsByProduct: Record<string, ProductVariant> = {};
      for (let idx = 0; idx < setRow.items.length; idx += 1) {
        const component = setRow.items[idx];
        const rows = variantMaps[idx];
        const variant = rows.find((r) => r.label === label);
        if (!variant) {
          minAvailable = 0;
          break;
        }
        variantsByProduct[component.product_id] = variant;
        const available = Math.floor((variant.quantity || 0) / Math.max(1, component.qty_required || 1));
        minAvailable = Math.min(minAvailable, available);
      }
      options.push({
        label,
        available: minAvailable === Number.MAX_SAFE_INTEGER ? 0 : minAvailable,
        variantsByProduct,
      });
    });

    if (!options.length) {
      Alert.alert('No Variants', 'No active variants found for this set.');
      return;
    }

    options.sort((a, b) => variantOrder(a.label) - variantOrder(b.label));
    setPickerMode('set');
    setSelectedSet(setRow);
    setSelectedProduct(null);
    setProductVariantOptions([]);
    setSetVariantOptions(options);
    setSelectedVariantLabel(options[0].label);
    setSelectedVariantId(null);
    setPickerQty(1);
    setPickerQtyText('1');
    setPickerOpen(true);
  };

  const addPickedItem = () => {
    if (pickerMode === 'product' && selectedProduct) {
      const variant = productVariantOptions.find((v) => v.label === selectedVariantLabel);
      if (!variant) return;
      const unitPrice = variant.price_override ?? selectedProduct.price;
      const existing = cart.find(
        (c) => c.type === 'product' && c.productId === selectedProduct.id && c.variantId === variant.variant_id
      );
      if (existing) {
        setCart((prev) =>
          prev.map((c) =>
            c.id === existing.id
              ? { ...c, quantity: c.quantity + pickerQty, subtotal: (c.quantity + pickerQty) * c.unitPrice }
              : c
          )
        );
      } else {
        setCart((prev) => [
          ...prev,
          {
            id: generateUUID(),
            type: 'product',
            productId: selectedProduct.id,
            name: selectedProduct.name,
            variantLabel: variant.label,
            variantId: variant.variant_id,
            quantity: pickerQty,
            unitPrice: unitPrice,
            subtotal: unitPrice * pickerQty,
          },
        ]);
      }
      setPickerOpen(false);
      return;
    }

    if (pickerMode === 'set' && selectedSet) {
      const selected = setVariantOptions.find((v) => v.label === selectedVariantLabel);
      if (!selected) return;
      const lineName = `${selectedSet.name} (${selected.label})`;
      const existing = cart.find(
        (c) => c.type === 'set' && c.setId === selectedSet.id && c.variantLabel === selected.label
      );
      if (existing) {
        setCart((prev) =>
          prev.map((c) =>
            c.id === existing.id
              ? { ...c, quantity: c.quantity + pickerQty, subtotal: (c.quantity + pickerQty) * c.unitPrice }
              : c
          )
        );
      } else {
        setCart((prev) => [
          ...prev,
          {
            id: generateUUID(),
            type: 'set',
            setId: selectedSet.id,
            name: lineName,
            variantLabel: selected.label,
            variantId: Object.values(selected.variantsByProduct)[0]?.variant_id ?? null,
            quantity: pickerQty,
            unitPrice: selectedSet.price,
            subtotal: selectedSet.price * pickerQty,
            setItems: selectedSet.items,
            setVariantMap: selected.variantsByProduct,
          },
        ]);
      }
      setPickerOpen(false);
    }
  };

  const updateQty = (cartId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => (item.id === cartId ? { ...item, quantity: item.quantity + delta } : item))
        .filter((item) => item.quantity > 0)
        .map((item) => ({ ...item, subtotal: item.quantity * item.unitPrice }))
    );
  };

  const setQtyDirect = (cartId: string, qty: number) => {
    const q = Math.max(1, Math.round(qty));
    setCart((prev) =>
      prev.map((item) =>
        item.id === cartId
          ? { ...item, quantity: q, subtotal: q * item.unitPrice }
          : item
      )
    );
    setEditingCartQty((prev) => {
      const { [cartId]: _, ...rest } = prev;
      return rest;
    });
  };

  const commitCartQtyInput = (cartId: string) => {
    const raw = editingCartQty[cartId];
    if (raw === undefined) {
      setActiveQtyInputId((prev) => (prev === cartId ? null : prev));
      return;
    }
    const val = parseInt(raw, 10);
    setQtyDirect(cartId, isNaN(val) || val < 1 ? 1 : val);
    setActiveQtyInputId((prev) => (prev === cartId ? null : prev));
  };

  const completeSale = async () => {
    if (!cart.length || !businessId || !user) return;
    setCompleting(true);
    try {
      const saleId = generateUUID();
      const now = new Date().toISOString();
      const total = cart.reduce((sum, item) => sum + item.subtotal, 0);
      const queries: { sql: string; params?: any[] }[] = [];

      queries.push({
        sql: `INSERT INTO sales
          (id, business_id, customer_name, subtotal, total, payment_method, created_by, created_by_name, created_by_role, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [saleId, businessId, customerName.trim() || null, total, total, paymentMethod, user.id, user.full_name, user.role, now],
      });

      const inventoryDeductions: Array<{
        productId: string;
        variantId: string | null;
        variantLabel: string | null;
        qty: number;
      }> = [];

      const emittedItems: Array<{
        productId?: string;
        setId?: string;
        variantId?: string | null;
        variantLabel?: string | null;
        name: string;
        qty: number;
        unitPrice: number;
        lineTotal: number;
        costTotal?: number;
        profitTotal?: number;
        type: string;
      }> = [];

      for (const item of cart) {
        if (item.type === 'product' && item.productId) {
          const product = products.find((p) => p.id === item.productId);
          const cost = (product?.cost_price ?? 0) * item.quantity;
          const profit = item.subtotal - cost;
          queries.push({
            sql: `INSERT INTO sale_items
              (id, sale_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name, created_at)
              VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
            params: [
              generateUUID(),
              saleId,
              item.productId,
              item.variantId ?? null,
              item.quantity,
              item.unitPrice,
              item.subtotal,
              cost,
              profit,
              `${item.name} (${item.variantLabel})`,
              now,
            ],
          });
          inventoryDeductions.push({
            productId: item.productId,
            variantId: item.variantId ?? null,
            variantLabel: item.variantLabel ?? 'STD',
            qty: item.quantity
          });
          emittedItems.push({
            productId: item.productId,
            variantId: item.variantId ?? null,
            variantLabel: item.variantLabel,
            name: `${item.name} (${item.variantLabel})`,
            qty: item.quantity,
            unitPrice: item.unitPrice,
            lineTotal: item.subtotal,
            costTotal: cost,
            profitTotal: profit,
            type: 'product',
          });
          continue;
        }

        if (item.type === 'set' && item.setId && item.setItems?.length) {
          const totalUnits = item.setItems.reduce((sum, si) => sum + (si.qty_required || 1), 0) || 1;
          for (const component of item.setItems) {
            const variant = item.setVariantMap?.[component.product_id];
            const qty = item.quantity * (component.qty_required || 1);
            const share = (component.qty_required || 1) / totalUnits;
            const lineTotal = Number((item.subtotal * share).toFixed(2));
            const product = products.find((p) => p.id === component.product_id);
            const cost = (product?.cost_price ?? 0) * qty;
            const profit = lineTotal - cost;

            queries.push({
              sql: `INSERT INTO sale_items
                (id, sale_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              params: [
                generateUUID(),
                saleId,
                component.product_id,
                item.setId,
                variant?.variant_id ?? null,
                qty,
                Number((item.unitPrice * share).toFixed(2)),
                lineTotal,
                cost,
                profit,
                `${item.name}`,
                now,
              ],
            });

            inventoryDeductions.push({
              productId: component.product_id,
              variantId: variant?.variant_id ?? null,
              variantLabel: item.variantLabel ?? variant?.label ?? 'STD',
              qty,
            });
            emittedItems.push({
              productId: component.product_id,
              setId: item.setId,
              variantId: variant?.variant_id ?? null,
              variantLabel: item.variantLabel,
              name: `${item.name}`,
              qty,
              unitPrice: Number((item.unitPrice * share).toFixed(2)),
              lineTotal,
              costTotal: cost,
              profitTotal: profit,
              type: 'set',
            });
          }
        }
      }

      const groupedDeductions = new Map<string, { productId: string; variantId: string | null; variantLabel: string | null; qty: number }>();
      for (const deduction of inventoryDeductions) {
        const key = `${deduction.productId}::${deduction.variantId || ''}`;
        const existing = groupedDeductions.get(key);
        if (existing) {
          existing.qty += deduction.qty;
        } else {
          groupedDeductions.set(key, { ...deduction });
        }
      }

      // Check oversell policy
      const bizRow = query<{ allow_oversell: number }>('SELECT allow_oversell FROM businesses WHERE id = ?', [businessId]);
      const allowOversell = bizRow[0]?.allow_oversell === 1;

      if (!allowOversell) {
        for (const [, deduction] of groupedDeductions) {
          if (deduction.variantId) {
            const variantRow = query<{ quantity: number }>('SELECT quantity FROM product_variants WHERE variant_id = ?', [deduction.variantId]);
            const available = variantRow[0]?.quantity ?? 0;
            if (available < deduction.qty) {
              const pName = products.find((p) => p.id === deduction.productId)?.name ?? 'Unknown';
              Alert.alert('Insufficient Stock', `"${pName}" (${deduction.variantLabel ?? 'STD'}): need ${deduction.qty}, have ${available}. Enable oversell in Settings to allow negative stock.`);
              setCompleting(false);
              return;
            }
          } else {
            const productRow = query<{ quantity: number }>('SELECT quantity FROM products WHERE id = ?', [deduction.productId]);
            const available = productRow[0]?.quantity ?? 0;
            if (available < deduction.qty) {
              const pName = products.find((p) => p.id === deduction.productId)?.name ?? 'Unknown';
              Alert.alert('Insufficient Stock', `"${pName}": need ${deduction.qty}, have ${available}. Enable oversell in Settings to allow negative stock.`);
              setCompleting(false);
              return;
            }
          }
        }
      }

      for (const [, deduction] of groupedDeductions) {
        if (deduction.variantId) {
          queries.push({
            sql: 'UPDATE product_variants SET quantity = quantity - ?, updated_at = ? WHERE variant_id = ?',
            params: [deduction.qty, now, deduction.variantId],
          });
        }
        const prevQty = query<{ quantity: number }>('SELECT quantity FROM products WHERE id = ?', [deduction.productId])[0]?.quantity ?? 0;
        queries.push({
          sql: `UPDATE products
                SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity)
                WHERE id = ?`,
          params: [deduction.productId, deduction.productId],
        });
        queries.push({
          sql: `INSERT INTO inventory_logs
            (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
            VALUES (?, ?, 'sold', ?, ?, COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), ? - ?), ?, ?, ?, ?, ?)`,
          params: [
            generateUUID(),
            deduction.productId,
            deduction.qty,
            prevQty,
            deduction.productId,
            prevQty,
            deduction.qty,
            user.id,
            user.full_name,
            `Sale #${saleId.slice(0, 8)}`,
            deduction.variantId,
            now,
          ],
        });
      }

      queries.push({
        sql: `INSERT INTO invoices (id, business_id, sale_id, invoice_number)
              SELECT ?, ?, ?, COALESCE(MAX(invoice_number), 0) + 1 FROM invoices WHERE business_id = ?`,
        params: [generateUUID(), businessId, saleId, businessId],
      });

      transact(queries);

      emitSaleCreated({
        saleId,
        businessId,
        soldByUserId: user.id,
        soldByRole: user.role,
        soldByName: user.full_name || 'Unknown user',
        customerName: customerName.trim() || null,
        createdAt: now,
        paymentMethod,
        subtotal: total,
        discount: 0,
        total,
        items: emittedItems,
      });

      for (const [, deduction] of groupedDeductions) {
        emitInventoryMovement({
          businessId,
          movementId: generateUUID(),
          productId: deduction.productId,
          variantId: deduction.variantId,
          variantLabel: deduction.variantLabel,
          qtyDelta: -deduction.qty,
          reason: 'stock_out_sale',
          note: `Sale #${saleId.slice(0, 8)}`,
          performedByUserId: user.id,
          createdAt: now,
        });
      }

      setCart([]);
      setCustomerName('');
      setSearch('');
      setEditingCartQty({});
      loadData();

      Alert.alert('Sale Complete', `Total: ${formatNaira(total)}`, [
        { text: 'Receipt', onPress: () => navigation.navigate('SaleDetail', { saleId }) },
        { text: 'OK' },
      ]);
    } catch (error: any) {
      Alert.alert('Error', error?.message || 'Failed to complete sale');
    } finally {
      setCompleting(false);
    }
  };

  const total = cart.reduce((sum, item) => sum + item.subtotal, 0);

  const selectedSetVariant = setVariantOptions.find((v) => v.label === selectedVariantLabel);

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 72 : 0}
    >
      <View style={styles.topBar}>
        <View style={styles.searchRow}>
          <Text style={styles.searchIcon}>Search</Text>
          <TextInput
            style={styles.searchInput}
            placeholder="Find product or set"
            placeholderTextColor="#9ca3af"
            value={search}
            onChangeText={setSearch}
          />
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.sectionTitle}>STEP 1: TAP PRODUCT</Text>
        <View style={styles.grid}>
          {filteredProducts.map((product) => (
            <TouchableOpacity key={product.id} style={styles.card} onPress={() => openProductPicker(product)}>
              <Text style={styles.cardName}>{product.name}</Text>
              <Text style={styles.cardPrice}>{formatNaira(product.price)}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={[styles.sectionTitle, { marginTop: 16 }]}>SETS</Text>
        <View style={styles.grid}>
          {filteredSets.map((setItem) => (
            <TouchableOpacity key={setItem.id} style={styles.card} onPress={() => openSetPicker(setItem)}>
              <Text style={styles.cardName}>{setItem.name}</Text>
              <Text style={styles.cardPrice}>{formatNaira(setItem.price)}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>

      <View style={styles.cart}>
        <Text style={styles.cartTitle}>Current Sale ({cart.length})</Text>
        <ScrollView style={{ maxHeight: 160 }} keyboardShouldPersistTaps="handled">
          {cart.map((item) => (
            <View key={item.id} style={styles.cartRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cartItemName}>{item.name}</Text>
                <Text style={styles.cartItemMeta}>{formatNaira(item.unitPrice)} x {item.quantity}</Text>
              </View>
              <View style={styles.qtyRow}>
                <TouchableOpacity style={styles.qtyBtn} onPress={() => { setEditingCartQty((prev) => { const { [item.id]: _, ...rest } = prev; return rest; }); updateQty(item.id, -1); }}><Text>-</Text></TouchableOpacity>
                <TextInput
                  style={[styles.qtyInput, activeQtyInputId === item.id && styles.qtyInputActive]}
                  keyboardType="numeric"
                  selectTextOnFocus
                  value={editingCartQty[item.id] !== undefined ? editingCartQty[item.id] : String(item.quantity)}
                  onFocus={() => {
                    setActiveQtyInputId(item.id);
                    setEditingCartQty((prev) =>
                      prev[item.id] !== undefined ? prev : { ...prev, [item.id]: String(item.quantity) }
                    );
                  }}
                  onChangeText={(text) => {
                    const cleaned = text.replace(/[^0-9]/g, '');
                    setEditingCartQty((prev) => ({ ...prev, [item.id]: cleaned }));
                  }}
                  returnKeyType="done"
                  blurOnSubmit
                  onSubmitEditing={() => commitCartQtyInput(item.id)}
                  onBlur={() => commitCartQtyInput(item.id)}
                />
                <TouchableOpacity style={styles.qtyBtn} onPress={() => { setEditingCartQty((prev) => { const { [item.id]: _, ...rest } = prev; return rest; }); updateQty(item.id, 1); }}><Text>+</Text></TouchableOpacity>
              </View>
            </View>
          ))}
        </ScrollView>

        <TextInput
          style={styles.customerInput}
          placeholder="Customer name (optional)"
          placeholderTextColor="#9ca3af"
          value={customerName}
          onChangeText={setCustomerName}
        />
        <View style={styles.footer}>
          <View>
            <Text style={styles.totalLabel}>Total</Text>
            <Text style={styles.totalValue}>{formatNaira(total)}</Text>
          </View>
          <TouchableOpacity style={styles.completeBtn} onPress={completeSale} disabled={completing || cart.length === 0}>
            <Text style={styles.completeBtnText}>{completing ? 'Processing...' : 'Complete Sale'}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <Modal visible={pickerOpen} transparent animationType="slide" onRequestClose={() => setPickerOpen(false)}>
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={Platform.OS === 'ios' ? 24 : 0}
        >
          <View style={[styles.modalBody, isTablet && { width: 560 }]}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
            <Text style={styles.modalTitle}>
              {pickerMode === 'product' ? selectedProduct?.name : selectedSet?.name}
            </Text>
            <Text style={styles.modalSubtitle}>STEP 2: QUICK SIZE SELECT</Text>

            <View style={styles.pillsWrap}>
              {(pickerMode === 'product' ? productVariantOptions : setVariantOptions).map((option: any) => {
                const label = option.label;
                const stock = pickerMode === 'product' ? option.quantity : option.available;
                const active = selectedVariantLabel === label;
                return (
                  <TouchableOpacity
                    key={label}
                    onPress={() => {
                      setSelectedVariantLabel(label);
                      if (pickerMode === 'product') setSelectedVariantId(option.variant_id);
                    }}
                    style={[styles.pill, active && styles.pillActive, stock <= 0 && styles.pillMuted]}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>{label} ({stock})</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {pickerMode === 'set' && selectedSetVariant && selectedSet?.items?.length ? (
              <View style={styles.setSummary}>
                {selectedSet.items.map((component) => {
                  const variant = selectedSetVariant.variantsByProduct[component.product_id];
                  return (
                    <Text key={component.product_id} style={styles.setSummaryRow}>
                      {component.product_name} ({selectedSetVariant.label}): {variant?.quantity ?? 0}
                    </Text>
                  );
                })}
                {selectedSetVariant.available <= 0 && (
                  <Text style={styles.warningText}>Warning: insufficient stock (oversell allowed).</Text>
                )}
              </View>
            ) : null}

            <Text style={styles.modalSubtitle}>STEP 3: QUANTITY</Text>
            <View style={styles.qtyPicker}>
              <TouchableOpacity style={styles.qtyPill} onPress={() => {
                setPickerQty((q) => {
                  const newQ = Math.max(1, q - 1);
                  setPickerQtyText(String(newQ));
                  return newQ;
                });
              }}>
                <Text style={styles.qtyPillText}>-</Text>
              </TouchableOpacity>
              <TextInput
                style={styles.qtyValueInput}
                keyboardType="numeric"
                selectTextOnFocus
                value={pickerQtyText}
                onChangeText={(text) => {
                  const cleaned = text.replace(/[^0-9]/g, '');
                  setPickerQtyText(cleaned);
                }}
                onBlur={() => {
                  const val = parseInt(pickerQtyText, 10);
                  const qty = isNaN(val) || val < 1 ? 1 : val;
                  setPickerQty(qty);
                  setPickerQtyText(String(qty));
                }}
                returnKeyType="done"
                blurOnSubmit
                onSubmitEditing={() => {
                  const val = parseInt(pickerQtyText, 10);
                  const qty = isNaN(val) || val < 1 ? 1 : val;
                  setPickerQty(qty);
                  setPickerQtyText(String(qty));
                }}
              />
              <TouchableOpacity style={styles.qtyPill} onPress={() => {
                setPickerQty((q) => {
                  const newQ = q + 1;
                  setPickerQtyText(String(newQ));
                  return newQ;
                });
              }}>
                <Text style={styles.qtyPillText}>+</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalCancel} onPress={() => setPickerOpen(false)}>
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalAdd} onPress={addPickedItem}>
                <Text style={styles.modalAddText}>Add To Sale</Text>
              </TouchableOpacity>
            </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </KeyboardAvoidingView>
  );
}

function variantOrder(label: string): number {
  if (label === 'STD') return 0;
  const numeric = Number(label);
  return Number.isFinite(numeric) ? numeric : 999;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#eef3fb' },
  topBar: { backgroundColor: '#fff', padding: 12, borderBottomWidth: 1, borderBottomColor: '#e5e7eb' },
  searchRow: { borderWidth: 1, borderColor: '#dbe3ef', borderRadius: 12, paddingHorizontal: 12, backgroundColor: '#f9fbff' },
  searchIcon: { fontSize: 12, color: '#6b7280', marginTop: 8 },
  searchInput: { paddingVertical: 8, fontSize: 15, color: '#0f172a' },
  content: { padding: 12, paddingBottom: 180 },
  sectionTitle: { fontSize: 12, fontWeight: '800', color: '#0b6ef9', letterSpacing: 0.8, marginBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: {
    width: '48%',
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
  },
  cardName: { fontSize: 14, fontWeight: '700', color: '#0f172a' },
  cardPrice: { marginTop: 6, fontSize: 13, color: '#0b6ef9', fontWeight: '700' },
  cart: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#dbe3ef',
    padding: 12,
  },
  cartTitle: { fontSize: 14, fontWeight: '800', color: '#0f172a', marginBottom: 8 },
  cartRow: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: '#f1f5f9', paddingVertical: 8 },
  cartItemName: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  cartItemMeta: { fontSize: 12, color: '#64748b' },
  qtyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qtyBtn: { width: 26, height: 26, borderRadius: 8, borderWidth: 1, borderColor: '#cbd5e1', alignItems: 'center', justifyContent: 'center' },
  qtyInput: { width: 52, textAlign: 'center', fontSize: 14, fontWeight: '700', color: '#0f172a', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingVertical: 4, paddingHorizontal: 6, backgroundColor: '#fff' },
  qtyInputActive: { borderColor: '#0b6ef9', backgroundColor: '#eff6ff' },
  customerInput: { borderWidth: 1, borderColor: '#dbe3ef', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, marginTop: 8 },
  footer: { marginTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  totalLabel: { fontSize: 11, color: '#64748b' },
  totalValue: { fontSize: 22, fontWeight: '800', color: '#0f172a' },
  completeBtn: { backgroundColor: '#0b6ef9', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 18 },
  completeBtnText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  modalOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(2,6,23,0.45)' },
  modalBody: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 16,
    alignSelf: 'center',
    width: '100%',
    maxWidth: 640,
  },
  modalContent: { paddingBottom: 12 },
  modalTitle: { fontSize: 20, fontWeight: '800', color: '#0f172a' },
  modalSubtitle: { marginTop: 10, fontSize: 11, color: '#475569', fontWeight: '700', letterSpacing: 0.8 },
  pillsWrap: { marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999, borderWidth: 1, borderColor: '#cbd5e1', backgroundColor: '#f8fafc' },
  pillActive: { borderColor: '#0b6ef9', backgroundColor: '#eaf2ff' },
  pillMuted: { opacity: 0.55 },
  pillText: { fontSize: 14, color: '#334155', fontWeight: '700' },
  pillTextActive: { color: '#0b6ef9' },
  setSummary: { marginTop: 10, borderRadius: 12, backgroundColor: '#f8fafc', padding: 10 },
  setSummaryRow: { fontSize: 13, color: '#334155', marginBottom: 4 },
  warningText: { marginTop: 4, color: '#b45309', fontSize: 12, fontWeight: '700' },
  qtyPicker: { marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 14 },
  qtyPill: { width: 44, height: 44, borderRadius: 14, backgroundColor: '#edf2ff', alignItems: 'center', justifyContent: 'center' },
  qtyPillText: { fontSize: 22, fontWeight: '700', color: '#0b6ef9' },
  qtyValue: { fontSize: 24, fontWeight: '800', color: '#0f172a' },
  qtyValueInput: { fontSize: 24, fontWeight: '800', color: '#0f172a', textAlign: 'center', minWidth: 50, borderBottomWidth: 2, borderBottomColor: '#0b6ef9', paddingVertical: 2 },
  modalActions: { marginTop: 16, flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  modalCancel: { flex: 1, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 12, alignItems: 'center', paddingVertical: 12 },
  modalCancelText: { color: '#475569', fontWeight: '700' },
  modalAdd: { flex: 1, backgroundColor: '#0b6ef9', borderRadius: 12, alignItems: 'center', paddingVertical: 12 },
  modalAddText: { color: '#fff', fontWeight: '800' },
});
