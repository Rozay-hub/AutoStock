import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, Alert, ScrollView, Modal,
  useWindowDimensions, KeyboardAvoidingView, Platform, Keyboard, Vibration,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import * as SecureStore from 'expo-secure-store';
import { useAuth } from '../context/AuthContext';
import { query, transact, generateUUID, ensureProductVariantsForProduct, getLowStockThreshold } from '../lib/db';
import { getCustomerBalance, getStockOnHand } from '../lib/read-model';
import { formatNaira } from '../lib/currency';
import { setPriceFor, priceRange, parseSizePrices } from '../lib/set-prices';
import { emitSaleCreated, emitInventoryMovement, emitCustomerCreated } from '../lib/sync-events';
import { getSyncStatus } from '../lib/sync-engine';
import { colorTokens, typographyTokens } from '../theme/tokens';
import { PasswordInput } from '../components/PasswordInput';

interface Product {
  id: string;
  name: string;
  price: number;
  cost_price: number;
  quantity: number;
  type?: string | null;
  engine_name?: string | null;
}

type CatalogTab = 'bearings' | 'rings' | 'liners' | 'other' | 'sets';
type PartGroup = Exclude<CatalogTab, 'sets'>;

/** Bearings and thrust washers sell together off one shelf; rings and liners are their own. */
function partGroup(type: string | null | undefined): PartGroup {
  if (type === 'main' || type === 'conrod' || type === 'thrust_washer') return 'bearings';
  if (type === 'piston_ring') return 'rings';
  if (type === 'cylinder_liner') return 'liners';
  return 'other';
}

const TAB_LABEL: Record<CatalogTab, string> = { bearings: 'Bearings', rings: 'Rings', liners: 'Liners', other: 'Other', sets: 'Sets' };
const EMPTY_NAME: Record<PartGroup, string> = { bearings: 'bearings', rings: 'rings', liners: 'liners', other: 'other parts' };

interface Customer {
  id: string;
  name: string;
  phone?: string | null;
  business_name?: string | null;
  address?: string | null;
  is_blocked?: number;
  credit_limit?: number;
  credit_balance?: number;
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
  size_prices?: string | null;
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
  availableStock?: number;
  setItems?: SetComponent[];
  setVariantMap?: Record<string, ProductVariant>;
}

type PickerMode = 'product' | 'set';

export function NewSaleScreen({ navigation }: any) {
  const { businessId, user, isOffline } = useAuth();
  const lowStockThreshold = getLowStockThreshold(businessId);
  const isOwner = user?.role === 'owner';
  const [products, setProducts] = useState<Product[]>([]);
  const [sets, setSets] = useState<SetRow[]>([]);
  const [catalogTab, setCatalogTab] = useState<CatalogTab>('bearings');
  const [setSold, setSetSold] = useState<Record<string, number>>({});
  const [showShortSets, setShowShortSets] = useState(false);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [completing, setCompleting] = useState(false);
  const [search, setSearch] = useState('');
  const { width, height } = useWindowDimensions();
  const isTablet = width >= 768;
  // Tablet held sideways: parts on the left, the ticket as a full-height panel on the right.
  const wide = width >= 900 && width > height;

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
  const [editingCartPrice, setEditingCartPrice] = useState<Record<string, string>>({});
  const [activePriceInputId, setActivePriceInputId] = useState<string | null>(null);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [creditPinModalVisible, setCreditPinModalVisible] = useState(false);
  const [creditPinInput, setCreditPinInput] = useState('');
  const [creditOverrideGrantedFor, setCreditOverrideGrantedFor] = useState<string | null>(null);
  const cartLiftStyle = useMemo(() => ({ bottom: keyboardOffset }), [keyboardOffset]);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const onShow = Keyboard.addListener(showEvent, (event: any) => {
      setKeyboardOffset(event?.endCoordinates?.height ?? 0);
    });
    const onHide = Keyboard.addListener(hideEvent, () => {
      setKeyboardOffset(0);
    });

    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, []);

  const loadData = useCallback(() => {
    if (!businessId) return;
    const prods = query<Product>(
      `SELECT p.id, p.name, p.price, p.cost_price, p.quantity, p.type, e.name AS engine_name
       FROM products p
       LEFT JOIN engine_types e ON e.id = p.engine_type_id
       WHERE p.business_id = ? AND p.is_active = 1
       ORDER BY p.name`,
      [businessId]
    );
    const allProds = query<Product & { is_active: number }>('SELECT id, name, price, cost_price, quantity, is_active FROM products WHERE business_id = ?', [businessId]);
    console.log(`[DIAG] loadData businessId=${businessId} active=${prods.length} total=${allProds.length}`, allProds.map(p => `${p.name}(qty=${p.quantity},active=${p.is_active})`));
    setProducts(prods);

    const setsRaw = query<{ id: string; name: string; price: number; size_prices: string | null }>(
      `SELECT id, name, price, size_prices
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
    // Sets sold in the last 60 days, so the ones the counter sells most sit at the top.
    const soldRows = query<{ set_id: string; sold: number }>(
      `SELECT si.set_id, SUM(si.quantity) AS sold
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       WHERE si.set_id IS NOT NULL
         AND s.business_id = ?
         AND COALESCE(s.status, 'COMPLETED') <> 'VOID'
         AND julianday(s.created_at) >= julianday('now', '-60 days')
       GROUP BY si.set_id`,
      [businessId]
    );
    setSetSold(Object.fromEntries(soldRows.map((row) => [row.set_id, Number(row.sold || 0)])));

    const customerRows = query<Customer>(
      `SELECT id, name, phone, business_name, address, is_blocked, credit_limit, credit_balance
       FROM customers
       WHERE business_id = ? AND is_active = 1
       ORDER BY name`,
      [businessId]
    );
    setCustomers(customerRows);
  }, [businessId]);

  useFocusEffect(useCallback(() => { loadData(); }, [loadData]));

  useEffect(() => {
    if (!businessId) return;
    let active = true;
    const key = `autostock:new-sale-ui:${businessId}`;
    SecureStore.getItemAsync(key).then((raw) => {
      if (!active || !raw) return;
      try {
        const parsed = JSON.parse(raw) as {
          cart?: CartItem[];
          customerName?: string;
          paymentMethod?: string;
          search?: string;
        };
        if (Array.isArray(parsed.cart)) setCart(parsed.cart);
        if (typeof parsed.customerName === 'string') setCustomerName(parsed.customerName);
        if (typeof parsed.paymentMethod === 'string') setPaymentMethod(parsed.paymentMethod);
        if (typeof parsed.search === 'string') setSearch(parsed.search);
      } catch {}
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [businessId]);

  useEffect(() => {
    if (!businessId) return;
    const key = `autostock:new-sale-ui:${businessId}`;
    SecureStore.setItemAsync(
      key,
      JSON.stringify({
        cart,
        customerName,
        paymentMethod,
        search,
      })
    ).catch(() => {});
  }, [businessId, cart, customerName, paymentMethod, search]);

  // Every word typed must appear in the name: "1kz main" finds "Toyota 1KZ-TE main bearing".
  const searchTokens = search.toLowerCase().replace(/[-_/]/g, '').split(/\s+/).filter(Boolean);
  // Each typed word must start a word in the part or engine name, so "ring" finds piston rings
  // but not bea-ring-s. Engine-code fragments with a digit ("kz1") may sit anywhere in a word.
  const matchesSearch = (text: string) => {
    const words = text.toLowerCase().split(/[\s/,()]+/).map((word) => word.replace(/[-_.]/g, '')).filter(Boolean);
    return searchTokens.every((token) => words.some((word) => word.startsWith(token) || (/\d/.test(token) && word.includes(token))));
  };
  const filteredProducts = products.filter((p) => matchesSearch(`${p.name} ${(p as any).engine_name || ''}`));
  const filteredSets = sets.filter((s) => matchesSearch(`${s.name} ${(s as any).engine_name || ''}`));
  const groupCounts: Record<PartGroup, number> = { bearings: 0, rings: 0, liners: 0, other: 0 };
  for (const product of filteredProducts) groupCounts[partGroup(product.type)] += 1;
  const hasOtherParts = products.some((product) => partGroup(product.type) === 'other');
  const visibleTabs: CatalogTab[] = ['bearings', 'rings', 'liners', ...(hasOtherParts ? (['other'] as CatalogTab[]) : []), 'sets'];
  const tabProducts = catalogTab === 'sets' ? [] : filteredProducts.filter((product) => partGroup(product.type) === catalogTab);
  const tabCount = (tab: CatalogTab) => (tab === 'sets' ? filteredSets.length : groupCounts[tab]);
  // Searching "4jb1 ring" while on Bearings opens Rings: when the open tab has nothing for the
  // search but another does, switch to the first one that does.
  useEffect(() => {
    if (!search.trim()) return;
    if (tabCount(catalogTab) > 0) return;
    const next = visibleTabs.find((tab) => tabCount(tab) > 0);
    if (next && next !== catalogTab) setCatalogTab(next);
  }, [search, groupCounts.bearings, groupCounts.rings, groupCounts.liners, groupCounts.other, filteredSets.length]);
  const customerSuggestions = useMemo(() => {
    const q = customerName.trim().toLowerCase();
    if (!q) return [] as Customer[];
    return customers
      .filter((c) => c.is_blocked !== 1 && c.name.toLowerCase().includes(q))
      .slice(0, 5);
  }, [customerName, customers]);
  const total = cart.reduce((sum, item) => sum + item.subtotal, 0);
  const selectedCustomer = customerName.trim()
    ? customers.find((c) => c.name.toLowerCase() === customerName.trim().toLowerCase()) || null
    : null;
  const isCreditPayment = paymentMethod.toLowerCase() === 'credit';
  const customerDebt = Number(selectedCustomer?.credit_balance ?? 0);
  const customerLimit = Number(selectedCustomer?.credit_limit ?? 0);
  const projectedDebt = customerDebt + total;
  const exceedsCreditThreshold = isCreditPayment && !!selectedCustomer && customerLimit > 0 && projectedDebt > customerLimit;
  const creditGuardKey = `${selectedCustomer?.id || 'none'}:${total.toFixed(2)}:${paymentMethod.toLowerCase()}`;
  const creditOverrideGranted = creditOverrideGrantedFor === creditGuardKey;
  const requiresCreditOverride = exceedsCreditThreshold && !creditOverrideGranted;
  // A credit sale with no customer is money nobody owes: never allow it.
  const creditNeedsCustomer = isCreditPayment && !customerName.trim();

  useEffect(() => {
    setCreditOverrideGrantedFor(null);
  }, [customerName, paymentMethod, total]);

  const resolveAdminPin = () => {
    const owner = query<{ phone: string | null }>(
      `SELECT phone
       FROM users
       WHERE business_id = ? AND role = 'owner'
       ORDER BY created_at ASC
       LIMIT 1`,
      [businessId]
    )[0];
    const digits = String(owner?.phone || '').replace(/[^0-9]/g, '');
    return digits.length >= 4 ? digits.slice(-4) : '0000';
  };

  const confirmCreditOverride = () => {
    const expected = resolveAdminPin();
    if (creditPinInput !== expected) {
      Alert.alert('Wrong PIN', 'Admin PIN is incorrect.');
      return;
    }
    setCreditOverrideGrantedFor(creditGuardKey);
    setCreditPinInput('');
    setCreditPinModalVisible(false);
  };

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
      Alert.alert('Set is missing parts', 'This set has no components.');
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
      Alert.alert('No sizes for this part', 'No active variants found for this set.');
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
      if ((variant.quantity || 0) <= 0) {
        Alert.alert('Sold out', 'This variant is currently out of stock.');
        return;
      }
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
            availableStock: variant.quantity,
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
            unitPrice: setPriceFor(selectedSet.price, selectedSet.size_prices, selected.label),
            subtotal: setPriceFor(selectedSet.price, selectedSet.size_prices, selected.label) * pickerQty,
            availableStock: selected.available,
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

  const updateUnitPrice = (cartId: string, unitPrice: number) => {
    if (unitPrice < 0) return;
    setCart((prev) =>
      prev.map((item) =>
        item.id === cartId
          ? { ...item, unitPrice, subtotal: unitPrice * item.quantity }
          : item
      )
    );
    setEditingCartPrice((prev) => {
      const { [cartId]: _, ...rest } = prev;
      return rest;
    });
  };

  const commitCartPriceInput = (cartId: string) => {
    const raw = editingCartPrice[cartId];
    if (raw === undefined) {
      setActivePriceInputId((prev) => (prev === cartId ? null : prev));
      return;
    }
    const val = parseFloat(raw);
    updateUnitPrice(cartId, isNaN(val) || val < 0 ? 0 : val);
    setActivePriceInputId((prev) => (prev === cartId ? null : prev));
  };

  const completeSale = async () => {
    if (!cart.length || !businessId || !user) return;
    if (paymentMethod.toLowerCase() === 'credit' && !customerName.trim()) {
      Alert.alert('Who is this credit for?', "Add the customer's name before selling on credit, so the debt is recorded against them.");
      return;
    }
    setCompleting(true);
    try {
      const saleId = generateUUID();
      const now = new Date().toISOString();
      const total = cart.reduce((sum, item) => sum + item.subtotal, 0);
      const queries: { sql: string; params?: any[] }[] = [];
      const trimmedCustomerName = customerName.trim();
      const isCreditSale = paymentMethod.toLowerCase() === 'credit';
      let customerId: string | null = null;
      let customerBalanceBefore = 0;
      let createdCustomerForSync: {
        customerId: string;
        name: string;
        phone?: string | null;
        businessName?: string | null;
        address?: string | null;
        createdAt: string;
      } | null = null;

      if (trimmedCustomerName) {
        const existing = query<Customer>(
          `SELECT id, name, phone, business_name, address, is_blocked, credit_limit, credit_balance
           FROM customers
           WHERE business_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))
           ORDER BY created_at ASC
           LIMIT 1`,
          [businessId, trimmedCustomerName]
        )[0];

        if (existing) {
          if (existing.is_blocked === 1) {
            Alert.alert('This customer is blocked', `${existing.name} is blocked and cannot be used for sales.`);
            setCompleting(false);
            return;
          }
          customerId = existing.id;
          customerBalanceBefore = getCustomerBalance(existing.id);
          if (isCreditSale) {
            const limit = Number(existing.credit_limit ?? 0);
            const projected = customerBalanceBefore + total;
            if (limit > 0 && projected - limit > 0.0001) {
              const existingGuardKey = `${existing.id}:${total.toFixed(2)}:credit`;
              if (creditOverrideGrantedFor !== existingGuardKey) {
                Alert.alert(
                  'Over this customer’s credit limit',
                  `${existing.name} credit limit is ${formatNaira(limit)}. Admin PIN override is required.`
                );
                setCreditPinModalVisible(true);
                setCompleting(false);
                return;
              }
              setCreditOverrideGrantedFor(existingGuardKey);
            }
          }
        } else {
          customerId = generateUUID();
          queries.push({
            sql: `INSERT INTO customers
              (id, business_id, name, phone, business_name, address, is_active, is_blocked, credit_limit, credit_balance, created_at, updated_at)
              VALUES (?, ?, ?, NULL, NULL, NULL, 1, 0, 0, 0, ?, ?)`,
            params: [customerId, businessId, trimmedCustomerName, now, now],
          });
          createdCustomerForSync = {
            customerId,
            name: trimmedCustomerName,
            createdAt: now,
          };
        }
      }

      if (requiresCreditOverride) {
        Alert.alert('Owner PIN needed', 'This credit sale requires admin PIN override.');
        setCreditPinModalVisible(true);
        setCompleting(false);
        return;
      }

      queries.push({
        sql: `INSERT INTO sales
          (id, business_id, customer_id, customer_name, subtotal, total, payment_method, created_by, created_by_name, created_by_role, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [saleId, businessId, customerId, trimmedCustomerName || null, total, total, paymentMethod, user.id, user.full_name, user.role, now],
      });

      const inventoryDeductions: Array<{
        productId: string;
        variantId: string | null;
        variantLabel: string | null;
        qty: number;
      }> = [];

      const pendingSaleItems: Array<{
        lineKey: string;
        productId: string;
        setId: string | null;
        variantId: string | null;
        variantLabel: string | null;
        name: string;
        qty: number;
        unitPrice: number;
        lineTotal: number;
        type: 'product' | 'set';
      }> = [];

      for (const item of cart) {
        if (item.type === 'product' && item.productId) {
          const lineName = `${item.name} (${item.variantLabel ?? 'STD'})`;
          pendingSaleItems.push({
            lineKey: generateUUID(),
            productId: item.productId,
            setId: null,
            variantId: item.variantId ?? null,
            variantLabel: item.variantLabel ?? 'STD',
            name: lineName,
            qty: item.quantity,
            unitPrice: item.unitPrice,
            lineTotal: item.subtotal,
            type: 'product',
          });
          inventoryDeductions.push({
            productId: item.productId,
            variantId: item.variantId ?? null,
            variantLabel: item.variantLabel ?? 'STD',
            qty: item.quantity,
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
            const lineUnitPrice = Number((item.unitPrice * share).toFixed(2));
            pendingSaleItems.push({
              lineKey: generateUUID(),
              productId: component.product_id,
              setId: item.setId,
              variantId: variant?.variant_id ?? null,
              variantLabel: item.variantLabel ?? variant?.label ?? 'STD',
              name: `${item.name}`,
              qty,
              unitPrice: lineUnitPrice,
              lineTotal,
              type: 'set',
            });

            inventoryDeductions.push({
              productId: component.product_id,
              variantId: variant?.variant_id ?? null,
              variantLabel: item.variantLabel ?? variant?.label ?? 'STD',
              qty,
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
            const available = getStockOnHand(deduction.variantId);
            if (available < deduction.qty) {
              const pName = products.find((p) => p.id === deduction.productId)?.name ?? 'Unknown';
              Alert.alert('Not enough stock', `"${pName}" (${deduction.variantLabel ?? 'STD'}): need ${deduction.qty}, have ${available}. Enable oversell in Settings to allow negative stock.`);
              setCompleting(false);
              return;
            }
          } else {
            const productRow = query<{ quantity: number }>('SELECT quantity FROM products WHERE id = ?', [deduction.productId]);
            const available = productRow[0]?.quantity ?? 0;
            if (available < deduction.qty) {
              const pName = products.find((p) => p.id === deduction.productId)?.name ?? 'Unknown';
              Alert.alert('Not enough stock', `"${pName}": need ${deduction.qty}, have ${available}. Enable oversell in Settings to allow negative stock.`);
              setCompleting(false);
              return;
            }
          }
        }
      }

      const productCostById = new Map(products.map((product) => [product.id, Number(product.cost_price ?? 0)]));
      const costByLine = new Map<string, number>();
      const batchUpdates = new Map<string, number>();
      const consumptionRequests = new Map<string, Array<{ lineKey: string; qty: number }>>();

      for (const line of pendingSaleItems) {
        const existing = consumptionRequests.get(line.productId);
        if (existing) {
          existing.push({ lineKey: line.lineKey, qty: line.qty });
        } else {
          consumptionRequests.set(line.productId, [{ lineKey: line.lineKey, qty: line.qty }]);
        }
      }

      for (const [productId, requests] of consumptionRequests.entries()) {
        const batches = query<{ id: string; qty_remaining: number; unit_cost: number }>(
          `SELECT id, qty_remaining, unit_cost
           FROM inventory_batches
           WHERE product_id = ? AND qty_remaining > 0
           ORDER BY created_at ASC, id ASC`,
          [productId]
        );
        let batchIndex = 0;

        for (const request of requests) {
          let remainingQty = request.qty;
          let lineCost = 0;

          while (remainingQty > 0 && batchIndex < batches.length) {
            const batch = batches[batchIndex];
            const batchRemaining = Number(batch.qty_remaining || 0);
            if (batchRemaining <= 0) {
              batchIndex += 1;
              continue;
            }
            const takeQty = Math.min(remainingQty, batchRemaining);
            lineCost += takeQty * Number(batch.unit_cost || 0);
            const nextRemaining = batchRemaining - takeQty;
            batch.qty_remaining = nextRemaining;
            batchUpdates.set(batch.id, nextRemaining);
            remainingQty -= takeQty;
            if (nextRemaining <= 0) {
              batchIndex += 1;
            }
          }

          if (remainingQty > 0) {
            lineCost += remainingQty * (productCostById.get(productId) ?? 0);
          }

          const currentLineCost = costByLine.get(request.lineKey) ?? 0;
          costByLine.set(request.lineKey, currentLineCost + lineCost);
        }
      }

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

      for (const line of pendingSaleItems) {
        const lineCost = costByLine.get(line.lineKey) ?? 0;
        const lineProfit = line.lineTotal - lineCost;
        queries.push({
          sql: `INSERT INTO sale_items
            (id, sale_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            generateUUID(),
            saleId,
            line.productId,
            line.setId,
            line.variantId,
            line.qty,
            line.unitPrice,
            line.lineTotal,
            lineCost,
            lineProfit,
            line.name,
            now,
          ],
        });
        emittedItems.push({
          productId: line.productId,
          setId: line.setId ?? undefined,
          variantId: line.variantId,
          variantLabel: line.variantLabel,
          name: line.name,
          qty: line.qty,
          unitPrice: line.unitPrice,
          lineTotal: line.lineTotal,
          costTotal: lineCost,
          profitTotal: lineProfit,
          type: line.type,
        });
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

      for (const [batchId, qtyRemaining] of batchUpdates.entries()) {
        queries.push({
          sql: 'UPDATE inventory_batches SET qty_remaining = ? WHERE id = ?',
          params: [qtyRemaining, batchId],
        });
      }

      if (customerId) {
        const debtDelta = isCreditSale ? total : 0;
        const nextBalance = customerBalanceBefore + debtDelta;
        queries.push({
          sql: 'UPDATE customers SET credit_balance = ?, updated_at = ? WHERE id = ?',
          params: [nextBalance, now, customerId],
        });
        queries.push({
          sql: `INSERT INTO customer_ledger
            (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
            VALUES (?, ?, ?, 'purchase', ?, ?, ?, 'sale', ?, ?, ?, ?)`,
          params: [
            generateUUID(),
            businessId,
            customerId,
            total,
            debtDelta,
            nextBalance,
            saleId,
            `Sale #${saleId.slice(0, 8)}`,
            user.id,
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

      let syncEmitError: string | null = null;
      try {
        if (createdCustomerForSync) {
          emitCustomerCreated({
            businessId,
            customerId: createdCustomerForSync.customerId,
            name: createdCustomerForSync.name,
            phone: createdCustomerForSync.phone ?? null,
            businessName: createdCustomerForSync.businessName ?? null,
            address: createdCustomerForSync.address ?? null,
            createdAt: createdCustomerForSync.createdAt,
            updatedAt: createdCustomerForSync.createdAt,
          });
        }

        emitSaleCreated({
          saleId,
          businessId,
          soldByUserId: user.id,
          soldByRole: user.role,
          soldByName: user.full_name || 'Unknown user',
          customerId,
          customerName: trimmedCustomerName || null,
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
      } catch (emitErr: any) {
        console.warn('Sale saved locally but sync event emission failed:', emitErr);
        syncEmitError = emitErr?.message || 'Sync event emission failed';
      }

      setCart([]);
      setCustomerName('');
      setSearch('');
      setEditingCartQty({});
      setEditingCartPrice({});
      setActiveQtyInputId(null);
      setActivePriceInputId(null);
      setCreditPinInput('');
      setCreditPinModalVisible(false);
      setCreditOverrideGrantedFor(null);
      loadData();

      Alert.alert('Sale saved', `Total: ${formatNaira(total)}`, [
        { text: 'Receipt', onPress: () => navigation.navigate('SaleDetail', { saleId }) },
        { text: 'OK' },
      ]);
      const syncStatus = getSyncStatus();
      if (syncEmitError || syncStatus.isOnline === false || isOffline) {
        Vibration.vibrate(20);
      }
      if (syncEmitError) {
        Alert.alert('Waiting to sync', `Sale was saved locally. Sync will retry automatically. (${syncEmitError})`);
      }
    } catch (error: any) {
      Alert.alert('Error', error?.message || 'Failed to complete sale');
    } finally {
      setCompleting(false);
    }
  };

  const selectedSetVariant = setVariantOptions.find((v) => v.label === selectedVariantLabel);
  const syncStatus = getSyncStatus();
  const saveOffline = isOffline || syncStatus.isOnline === false;

  return (
    <KeyboardAvoidingView
      style={[styles.container, wide && styles.containerWide]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 72 : 0}
    >
      <View style={styles.flex1}>
      <View style={styles.topBar}>
        <View style={styles.searchRow}>
          <Ionicons name="search-outline" size={18} color={colorTokens.textMuted} style={styles.searchIconEl} />
          <TextInput
            style={styles.searchInput}
            placeholder="Find a part or engine, e.g. 1kz main"
            placeholderTextColor={colorTokens.textDim}
            value={search}
            onChangeText={setSearch}
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="close-circle" size={18} color={colorTokens.textMuted} />
            </TouchableOpacity>
          )}
        </View>
        <View style={styles.tabs}>
          {visibleTabs.map((tab) => {
            const active = catalogTab === tab;
            return (
              <TouchableOpacity key={tab} style={[styles.tab, active && styles.tabActive]} onPress={() => setCatalogTab(tab)}>
                <Text style={[styles.tabText, active && styles.tabTextActive]} numberOfLines={1}>
                  {TAB_LABEL[tab]} <Text style={[styles.tabCount, active && styles.tabTextActive]}>{tabCount(tab)}</Text>
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <ScrollView contentContainerStyle={[styles.content, wide && styles.contentWide]} keyboardShouldPersistTaps="handled">
        {catalogTab !== 'sets' && (
        <View style={styles.grid}>
          {tabProducts.length === 0 && (
            <View style={styles.emptyGrid}>
              <Text style={styles.emptyGridText}>
                {search ? `No ${EMPTY_NAME[catalogTab]} match. Try fewer words.` : `No ${EMPTY_NAME[catalogTab]} yet.`}
              </Text>
            </View>
          )}
          {tabProducts.map((product) => {
            const isZeroStock = product.quantity <= 0;
            const isLowStock = product.quantity > 0 && product.quantity <= lowStockThreshold;
            return (
              <TouchableOpacity
                key={product.id}
                style={[styles.card, isLowStock && styles.cardLowStock, isZeroStock && styles.cardDisabled]}
                onPress={() => openProductPicker(product)}
                disabled={isZeroStock}
              >
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <Text style={styles.cardName} numberOfLines={2}>{product.name}</Text>
                  <Text style={[styles.cardMeta, isLowStock && { color: '#8F5207', fontWeight: '700' }]}>
                    {isZeroStock ? 'Sold out' : `${product.quantity} in stock`}
                  </Text>
                </View>
                <Text style={styles.cardPrice}>{formatNaira(product.price)}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        )}

        {catalogTab === 'sets' && (() => {
          const rows = filteredSets.map((setItem) => {
            const canMake = setItem.items.length
              ? Math.min(
                  ...setItem.items.map((component) => {
                    const prod = products.find((p) => p.id === component.product_id);
                    return Math.floor((prod?.quantity || 0) / Math.max(1, component.qty_required || 1));
                  })
                )
              : 0;
            return { setItem, canMake: Number.isFinite(canMake) ? canMake : 0, sold: setSold[setItem.id] || 0 };
          });
          const bySales = (a: typeof rows[number], b: typeof rows[number]) =>
            b.sold - a.sold || a.setItem.name.localeCompare(b.setItem.name);
          const ready = rows.filter((row) => row.canMake > 0).sort(bySales);
          const short = rows.filter((row) => row.canMake <= 0).sort(bySales);
          // A search already narrows the list, so nothing gets folded away then.
          const narrowed = search.trim().length > 0;
          const showShort = narrowed || showShortSets;
          const renderSet = ({ setItem, canMake }: typeof rows[number]) => {
            const isZeroStock = canMake <= 0;
            const isLowStock = canMake > 0 && canMake <= lowStockThreshold;
            return (
              <TouchableOpacity
                key={setItem.id}
                style={[styles.card, styles.cardSet, isLowStock && styles.cardLowStock, isZeroStock && styles.cardDisabled]}
                onPress={() => openSetPicker(setItem)}
                disabled={isZeroStock}
              >
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <Text style={styles.cardName} numberOfLines={2}>{setItem.name}</Text>
                  <Text style={[styles.cardMeta, isLowStock && { color: '#8F5207', fontWeight: '700' }]}>
                    {isZeroStock ? 'Short of parts' : `Can make ${canMake}`}
                  </Text>
                </View>
                <Text style={styles.cardPrice}>{(() => { const r = priceRange(setItem.price, setItem.size_prices); return r.min === r.max ? formatNaira(r.min) : `from ${formatNaira(r.min)}`; })()}</Text>
              </TouchableOpacity>
            );
          };
          return (
            <>
              {rows.length > 0 && <Text style={styles.sortNote}>Most sold first</Text>}
              <View style={styles.grid}>
                {rows.length === 0 && (
                  <View style={styles.emptyGrid}>
                    <Text style={styles.emptyGridText}>{search ? 'No set matches. Try fewer words.' : 'No sets yet.'}</Text>
                  </View>
                )}
                {ready.map(renderSet)}
                {short.length > 0 && !narrowed && (
                  <TouchableOpacity style={styles.foldRow} onPress={() => setShowShortSets((open) => !open)}>
                    <Text style={styles.foldText}>
                      <Text style={styles.foldCount}>{short.length}</Text> {short.length === 1 ? 'set is' : 'sets are'} short of a part
                    </Text>
                    <Text style={styles.foldAction}>{showShortSets ? 'Hide' : 'Show'}</Text>
                  </TouchableOpacity>
                )}
                {showShort && short.map(renderSet)}
              </View>
            </>
          );
        })()}
      </ScrollView>
      </View>

      <View style={[styles.cart, wide ? styles.cartWide : keyboardOffset > 0 && cartLiftStyle]}>
        <View style={styles.cartTitleRow}>
          <Text style={styles.cartTitle}>Ticket</Text>
          {cart.length > 0 && (
            <View style={styles.cartBadge}>
              <Text style={styles.cartBadgeText}>{cart.length}</Text>
            </View>
          )}
        </View>
        {cart.length === 0 && (
          <Text style={styles.cartEmpty}>Find a part, then tap it to pick the size</Text>
        )}
        <ScrollView style={[styles.cartList, wide && styles.cartListWide, cart.length === 0 && !wide && { maxHeight: 0 }]} keyboardShouldPersistTaps="handled">
          {cart.map((item) => (
            <View
              key={item.id}
              style={[styles.cartRow, (item.availableStock ?? 0) >= 0 && item.quantity > (item.availableStock ?? 0) && styles.cartRowOversell]}
            >
              <View style={styles.flex1}>
                <Text style={styles.cartItemName}>
                  {item.name}{item.type === 'product' && item.variantLabel ? ` (${item.variantLabel})` : ''}
                </Text>
                {isOwner ? (
                  <View style={styles.priceQtyRow}>
                    <View style={styles.priceInputGroup}>
                      <Text style={styles.priceLabel}>₦</Text>
                      <TextInput
                        style={[styles.priceInput, activePriceInputId === item.id && styles.priceInputActive]}
                        keyboardType="numeric"
                        selectTextOnFocus
                        value={editingCartPrice[item.id] !== undefined ? editingCartPrice[item.id] : String(item.unitPrice)}
                        onFocus={() => {
                          setActivePriceInputId(item.id);
                          setEditingCartPrice((prev) =>
                            prev[item.id] !== undefined ? prev : { ...prev, [item.id]: String(item.unitPrice) }
                          );
                        }}
                        onChangeText={(text) => {
                          const cleaned = text.replace(/[^0-9.]/g, '');
                          setEditingCartPrice((prev) => ({ ...prev, [item.id]: cleaned }));
                        }}
                        returnKeyType="done"
                        blurOnSubmit
                        onSubmitEditing={() => commitCartPriceInput(item.id)}
                        onBlur={() => commitCartPriceInput(item.id)}
                      />
                      <Text style={styles.priceQtyX}>x</Text>
                      <Text style={styles.priceQtyValue}>{item.quantity}</Text>
                    </View>
                  </View>
                ) : (
                  <Text style={styles.cartItemMeta}>{formatNaira(item.unitPrice)} x {item.quantity}</Text>
                )}
                {(item.availableStock ?? 0) >= 0 && item.quantity > (item.availableStock ?? 0) && (
                  <Text style={styles.oversellText}>Oversell quantity in cart</Text>
                )}
              </View>
              <View style={styles.qtyRow}>
                <TouchableOpacity style={styles.qtyBtn} hitSlop={{ top: 2, bottom: 2 }} accessibilityRole="button" onPress={() => { setEditingCartQty((prev) => { const { [item.id]: _, ...rest } = prev; return rest; }); updateQty(item.id, -1); }} accessibilityLabel="One less"><Text style={{ fontSize: 18 }}>−</Text></TouchableOpacity>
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
                <TouchableOpacity style={styles.qtyBtn} hitSlop={{ top: 2, bottom: 2 }} accessibilityRole="button" onPress={() => { setEditingCartQty((prev) => { const { [item.id]: _, ...rest } = prev; return rest; }); updateQty(item.id, 1); }} accessibilityLabel="One more"><Text style={{ fontSize: 18 }}>+</Text></TouchableOpacity>
              </View>
            </View>
          ))}
        </ScrollView>

        <TextInput
          style={styles.customerInput}
          placeholder={isCreditPayment ? "Customer name (needed for credit)" : "Customer name (optional)"}
          placeholderTextColor={colorTokens.textDim}
          value={customerName}
          onChangeText={setCustomerName}
        />
        {customerSuggestions.length > 0 && (
          <View style={styles.customerSuggestions}>
            {customerSuggestions.map((customer) => (
              <TouchableOpacity
                key={customer.id}
                style={styles.customerSuggestionItem}
                onPress={() => setCustomerName(customer.name)}
              >
                <Text style={styles.customerSuggestionName}>{customer.name}</Text>
                {(customer.phone || customer.business_name) && (
                  <Text style={styles.customerSuggestionMeta}>
                    {[customer.phone, customer.business_name].filter(Boolean).join(' | ')}
                  </Text>
                )}
              </TouchableOpacity>
            ))}
          </View>
        )}
        <View style={styles.paymentMethodsRow}>
          {(['Cash', 'Transfer', 'POS', 'Credit', 'Other'] as const).map((method) => (
            <TouchableOpacity
              key={method}
              style={[styles.paymentMethodChip, paymentMethod === method && styles.paymentMethodChipActive]}
              onPress={() => setPaymentMethod(method)}
            >
              <Text style={[styles.paymentMethodChipText, paymentMethod === method && styles.paymentMethodChipTextActive]}>
                {method}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        {creditNeedsCustomer && cart.length > 0 && (
          <Text style={styles.creditNeedsName}>Add the customer's name above. A credit sale can't go through without one.</Text>
        )}

        {exceedsCreditThreshold && (
          <View style={styles.creditWarningBox}>
            <Text style={styles.creditWarningTitle}>Over this customer's credit limit</Text>
            <Text style={styles.creditWarningMeta}>
              Limit {formatNaira(customerLimit)} | Debt {formatNaira(customerDebt)} | Projected {formatNaira(projectedDebt)}
            </Text>
            {!creditOverrideGranted && (
              <TouchableOpacity style={styles.creditOverrideBtn} onPress={() => setCreditPinModalVisible(true)}>
                <Text style={styles.creditOverrideBtnText}>Owner PIN to allow</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
        <View style={[styles.footer, wide && styles.footerWide]}>
          <View style={wide ? styles.totalRowWide : undefined}>
            <Text style={styles.totalLabel}>Total</Text>
            <Text style={[styles.totalValue, requiresCreditOverride && styles.totalValueDanger]}>{formatNaira(total)}</Text>
          </View>
          <TouchableOpacity
            style={[styles.completeBtn, wide && styles.completeBtnWide, (requiresCreditOverride || creditNeedsCustomer) && styles.completeBtnDisabled]}
            onPress={completeSale}
            disabled={completing || cart.length === 0 || requiresCreditOverride || creditNeedsCustomer}
          >
            <Text style={styles.completeBtnText}>
              {completing ? 'Saving…' : creditNeedsCustomer ? 'Add customer name' : requiresCreditOverride ? 'Owner PIN needed' : saveOffline ? 'Save on this phone' : 'Complete sale'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <Modal visible={creditPinModalVisible} transparent animationType="fade" onRequestClose={() => setCreditPinModalVisible(false)}>
        <View style={styles.pinModalOverlay}>
          <View style={[styles.pinModalBody, isTablet && styles.pinModalBodyTablet]}>
            <Text style={styles.pinModalTitle}>Owner PIN to allow</Text>
            <Text style={styles.pinModalMeta}>
              Enter admin PIN to continue this credit sale.
            </Text>
            <PasswordInput
              style={styles.pinInput}
              value={creditPinInput}
              onChangeText={(text) => setCreditPinInput(text.replace(/[^0-9]/g, '').slice(0, 4))}
              placeholder="4-digit PIN"
              placeholderTextColor={colorTokens.textDim}
              keyboardType="numeric"
              maxLength={4}
            />
            <View style={styles.pinActions}>
              <TouchableOpacity style={styles.pinCancel} onPress={() => setCreditPinModalVisible(false)}>
                <Text style={styles.pinCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.pinConfirm, creditPinInput.length < 4 && styles.pinConfirmDisabled]}
                disabled={creditPinInput.length < 4}
                onPress={confirmCreditOverride}
              >
                <Text style={styles.pinConfirmText}>Confirm</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={pickerOpen} transparent animationType="slide" onRequestClose={() => setPickerOpen(false)}>
        <KeyboardAvoidingView
          style={[styles.modalOverlay, isTablet && styles.modalOverlayCentered]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={Platform.OS === 'ios' ? 24 : 0}
        >
          <View style={[styles.modalBody, isTablet && styles.modalBodyTablet]}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
            <Text style={styles.modalTitle}>
              {pickerMode === 'product' ? selectedProduct?.name : selectedSet?.name}
            </Text>
            <Text style={styles.modalSubtitle}>Size</Text>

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
                    disabled={stock <= 0}
                  >
                    {active && <Ionicons name="checkmark" size={14} color={colorTokens.brandPrimary} style={{ marginBottom: 2 }} />}
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>{label}</Text>
                    <Text style={[styles.pillStock, active && styles.pillStockActive]}>
                      {stock <= 0 ? 'Out' : `${stock} left`}
                    </Text>
                    {pickerMode === 'set' && selectedSet && Object.keys(parseSizePrices(selectedSet.size_prices)).length > 0 ? (
                      <Text style={[styles.pillStock, active && styles.pillStockActive]}>
                        {formatNaira(setPriceFor(selectedSet.price, selectedSet.size_prices, label))}
                      </Text>
                    ) : null}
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
                  <Text style={styles.warningText}>Not enough of every part in stock. The sale will still go through.</Text>
                )}
              </View>
            ) : null}

            <Text style={styles.modalSubtitle}>Quantity</Text>
            <View style={styles.qtyPicker}>
              <TouchableOpacity style={styles.qtyPill} onPress={() => {
                setPickerQty((q) => {
                  const newQ = Math.max(1, q - 1);
                  setPickerQtyText(String(newQ));
                  return newQ;
                });
              }}>
                <Text style={styles.qtyPillText}>−</Text>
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
                <Text style={styles.modalAddText}>Add to ticket</Text>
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
  container: { flex: 1, backgroundColor: colorTokens.surfaceBg },
  topBar: {
    backgroundColor: colorTokens.panelSurface,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colorTokens.borderSubtle,
  },
  searchRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1, borderColor: '#E1DFDA', borderRadius: 6,
    paddingHorizontal: 12, backgroundColor: '#f9fbff',
  },
  searchIconEl: { marginTop: 1 },
  searchInput: { flex: 1, paddingVertical: 10, fontSize: typographyTokens.body, color: colorTokens.textPrimary },
  content: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 500 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  tabs: {
    flexDirection: 'row', marginTop: 10, padding: 3, gap: 2,
    borderWidth: 1, borderColor: '#E1DFDA', borderRadius: 6, backgroundColor: colorTokens.panelSurface,
  },
  tab: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 8, borderRadius: 4 },
  tabActive: { backgroundColor: colorTokens.textPrimary },
  tabText: { fontSize: 14, fontWeight: '600', color: colorTokens.textMuted },
  tabTextActive: { color: '#FFFFFF' },
  tabCount: { fontSize: 11, fontWeight: '600', color: colorTokens.textMuted },
  sortNote: { fontSize: 12, color: colorTokens.textMuted, marginBottom: 8 },
  foldRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 14, paddingVertical: 14,
    borderTopWidth: 1, borderTopColor: colorTokens.borderSubtle,
  },
  foldText: { fontSize: typographyTokens.body, color: colorTokens.textMuted },
  foldCount: { fontWeight: '700', color: '#8F5207' },
  foldAction: { fontSize: typographyTokens.body, fontWeight: '700', color: colorTokens.textPrimary },
  sectionHeaderSpaced: { marginTop: 20 },
  sectionTitle: { fontSize: typographyTokens.heading, fontWeight: '700', color: colorTokens.textPrimary, flex: 1 },
  sectionCount: {
    fontSize: 12, fontWeight: '700', color: colorTokens.textMuted,
    backgroundColor: colorTokens.panelSurface, borderWidth: 1, borderColor: colorTokens.borderSubtle,
    paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999,
  },
  grid: {
    backgroundColor: colorTokens.panelSurface,
    borderRadius: 6, borderWidth: 1, borderColor: colorTokens.borderSubtle,
    marginBottom: 4, overflow: 'hidden',
  },
  emptyGrid: { width: '100%', paddingVertical: 20, alignItems: 'center' },
  emptyGridText: { fontSize: typographyTokens.body, color: colorTokens.textMuted, fontStyle: 'italic' },
  card: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 14, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: colorTokens.borderSubtle,
    minHeight: 60,
  },
  cardSet: {},
  cardHeaderRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 2 },
  cardName: { fontSize: typographyTokens.body, fontWeight: '600', color: colorTokens.textPrimary },
  cardMeta: { marginTop: 3, fontSize: typographyTokens.meta, color: colorTokens.textMuted, fontVariant: ['tabular-nums'] },
  cardPrice: { fontSize: 15, color: colorTokens.textPrimary, fontWeight: '700', fontVariant: ['tabular-nums'] },
  lowStockBadge: {
    borderRadius: 999, backgroundColor: '#FDF5E6', color: colorTokens.warning,
    paddingHorizontal: 6, paddingVertical: 2,
    fontSize: 10, fontWeight: '700',
  },
  cardLowStock: {},
  cardDisabled: { opacity: 0.45 },
  cart: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    backgroundColor: colorTokens.panelSurface,
    borderTopWidth: 1.5, borderTopColor: colorTokens.borderDefault,
    paddingHorizontal: 14, paddingTop: 12, paddingBottom: 8,
  },
  cartTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  cartTitle: { fontSize: typographyTokens.heading, fontWeight: '700', color: colorTokens.textPrimary },
  cartBadge: {
    backgroundColor: colorTokens.brandPrimary, borderRadius: 999,
    minWidth: 22, height: 22, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6,
  },
  cartBadgeText: { fontSize: 11, fontWeight: '800', color: '#fff' },
  cartEmpty: { fontSize: typographyTokens.meta, color: colorTokens.textDim, marginBottom: 8 },
  cartList: { maxHeight: 160 },
  containerWide: { flexDirection: 'row' },
  contentWide: { paddingBottom: 32 },
  cartWide: {
    position: 'relative', left: undefined, right: undefined, bottom: undefined,
    width: 380, borderTopWidth: 0, borderLeftWidth: 1, borderLeftColor: colorTokens.borderDefault,
    paddingHorizontal: 18, paddingTop: 16,
  },
  cartListWide: { maxHeight: 100000, flex: 1 },
  cartRow: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: '#F2F1EE', paddingVertical: 8, borderRadius: 4 },
  cartRowOversell: { backgroundColor: '#FDF5E6', borderWidth: 1, borderColor: '#EFB451', paddingHorizontal: 6 },
  flex1: { flex: 1 },
  cartItemName: { fontSize: 13, fontWeight: '700', color: colorTokens.textPrimary },
  cartItemMeta: { fontSize: typographyTokens.meta, color: colorTokens.textMuted },
  priceQtyRow: { marginTop: 4, flexDirection: 'row', alignItems: 'center' },
  priceInputGroup: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  priceLabel: { fontSize: 12, fontWeight: '600', color: colorTokens.textMuted },
  priceInput: {
    width: 96,
    textAlign: 'right',
    fontSize: 12,
    fontWeight: '700',
    color: colorTokens.textPrimary,
    borderWidth: 1,
    borderColor: '#E1DFDA',
    borderRadius: 6,
    paddingVertical: 2,
    paddingHorizontal: 6,
    backgroundColor: colorTokens.panelSurface
  },
  priceInputActive: { borderColor: colorTokens.brandPrimary, backgroundColor: '#F2F1EE' },
  priceQtyX: { fontSize: 11, color: colorTokens.textMuted, fontWeight: '600' },
  priceQtyValue: { fontSize: 12, fontWeight: '700', color: colorTokens.textPrimary },
  oversellText: { marginTop: 2, fontSize: typographyTokens.meta, color: '#8F5207', fontWeight: '700' },
  qtyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qtyBtn: { width: 40, height: 40, borderRadius: 4, borderWidth: 1, borderColor: '#CBC8C1', alignItems: 'center', justifyContent: 'center' },
  qtyInput: { width: 52, textAlign: 'center', fontSize: typographyTokens.body, fontWeight: '700', color: colorTokens.textPrimary, borderWidth: 1, borderColor: '#CBC8C1', borderRadius: 4, paddingVertical: 4, paddingHorizontal: 6, backgroundColor: colorTokens.panelSurface },
  qtyInputActive: { borderColor: colorTokens.brandPrimary, backgroundColor: '#F2F1EE' },
  customerInput: { borderWidth: 1, borderColor: '#E1DFDA', borderRadius: 5, paddingHorizontal: 10, paddingVertical: 8, marginTop: 8 },
  customerSuggestions: { marginTop: 6, borderWidth: 1, borderColor: '#E1DFDA', borderRadius: 5, backgroundColor: colorTokens.panelSurface, overflow: 'hidden' },
  customerSuggestionItem: { paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#F2F1EE' },
  customerSuggestionName: { fontSize: 13, fontWeight: '700', color: colorTokens.textPrimary },
  customerSuggestionMeta: { fontSize: 11, color: colorTokens.textMuted, marginTop: 2 },
  paymentMethodsRow: { marginTop: 8, marginBottom: 8, flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  paymentMethodChip: { borderWidth: 1, borderColor: '#E1DFDA', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: colorTokens.panelSurface },
  paymentMethodChipActive: { borderColor: colorTokens.brandPrimary, backgroundColor: '#F2F1EE' },
  paymentMethodChipText: { fontSize: 12, color: '#57544F', fontWeight: '600' },
  paymentMethodChipTextActive: { color: colorTokens.brandPrimary },
  creditNeedsName: { marginBottom: 6, fontSize: typographyTokens.meta, fontWeight: '600', color: colorTokens.danger },
  creditWarningBox: { marginBottom: 6, borderWidth: 1, borderColor: colorTokens.danger, backgroundColor: '#FBEFEC', borderRadius: 5, padding: 10 },
  creditWarningTitle: { fontSize: typographyTokens.body, fontWeight: '700', color: colorTokens.danger },
  creditWarningMeta: { fontSize: 12, color: '#97301D', marginTop: 3 },
  creditOverrideBtn: { marginTop: 8, backgroundColor: colorTokens.danger, borderRadius: 4, paddingVertical: 8, alignItems: 'center' },
  creditOverrideBtnText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  footer: { marginTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  footerWide: { flexDirection: 'column', alignItems: 'stretch', gap: 10 },
  totalRowWide: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  completeBtnWide: { alignItems: 'center', minHeight: 52, justifyContent: 'center' },
  totalLabel: { fontSize: typographyTokens.meta, color: colorTokens.textMuted },
  totalValue: { fontSize: typographyTokens.displayTotal, fontWeight: '800', color: colorTokens.textPrimary },
  totalValueDanger: { color: colorTokens.danger },
  completeBtn: { backgroundColor: colorTokens.brandPrimary, borderRadius: 6, minHeight: 44, paddingVertical: 12, paddingHorizontal: 18 },
  completeBtnDisabled: { backgroundColor: '#A3A09A' },
  completeBtnText: { color: '#fff', fontSize: typographyTokens.body, fontWeight: '800' },
  pinModalOverlay: { flex: 1, backgroundColor: 'rgba(21,21,19,0.5)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  pinModalBody: { width: '100%', borderRadius: 6, backgroundColor: colorTokens.panelSurface, padding: 16 },
  pinModalBodyTablet: { maxWidth: 520 },
  pinModalTitle: { fontSize: typographyTokens.heading, fontWeight: '700', color: colorTokens.textPrimary },
  pinModalMeta: { fontSize: typographyTokens.meta, color: colorTokens.textMuted, marginTop: 6 },
  pinInput: { marginTop: 12, borderWidth: 1, borderColor: '#CBC8C1', borderRadius: 5, paddingHorizontal: 12, paddingVertical: 10, fontSize: typographyTokens.body, color: colorTokens.textPrimary },
  pinActions: { marginTop: 14, flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  pinCancel: { borderWidth: 1, borderColor: '#CBC8C1', borderRadius: 4, paddingHorizontal: 12, paddingVertical: 8 },
  pinCancelText: { fontSize: 12, fontWeight: '700', color: '#57544F' },
  pinConfirm: { backgroundColor: colorTokens.brandPrimary, borderRadius: 4, paddingHorizontal: 12, paddingVertical: 8 },
  pinConfirmDisabled: { opacity: 0.5 },
  pinConfirmText: { fontSize: 12, fontWeight: '700', color: '#fff' },
  modalOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(21,21,19,0.45)' },
  modalBody: {
    backgroundColor: colorTokens.panelSurface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 16,
    alignSelf: 'center',
    width: '100%',
    maxWidth: 640,
  },
  modalBodyTablet: { maxWidth: 560, width: '100%', alignSelf: 'center', borderRadius: 10 },
  modalOverlayCentered: { justifyContent: 'center', padding: 24 },
  modalContent: { paddingBottom: 12 },
  modalTitle: { fontSize: 20, fontWeight: '800', color: colorTokens.textPrimary },
  modalSubtitle: { marginTop: 10, fontSize: 11, color: '#57544F', fontWeight: '700', letterSpacing: 0.8 },
  pillsWrap: { marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: {
    minHeight: 60,
    minWidth: 120,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBC8C1',
    backgroundColor: '#F2F1EE',
    justifyContent: 'center',
    alignItems: 'center',
  },
  pillActive: { borderWidth: 2, borderColor: colorTokens.brandPrimary, backgroundColor: '#F2F1EE' },
  pillMuted: { opacity: 0.55 },
  pillText: { fontSize: 14, color: '#3D3B37', fontWeight: '700' },
  pillTextActive: { color: colorTokens.brandPrimary },
  pillStock: { fontSize: 11, color: colorTokens.textMuted, fontWeight: '500', marginTop: 2 },
  pillStockActive: { color: colorTokens.brandPrimary },
  setSummary: { marginTop: 10, borderRadius: 6, backgroundColor: '#F2F1EE', padding: 10 },
  setSummaryRow: { fontSize: 13, color: '#3D3B37', marginBottom: 4 },
  warningText: { marginTop: 4, color: '#8F5207', fontSize: 12, fontWeight: '700' },
  qtyPicker: { marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 14 },
  qtyPill: { width: 48, height: 48, borderRadius: 6, backgroundColor: '#fff', borderWidth: 1, borderColor: colorTokens.borderStrong, alignItems: 'center', justifyContent: 'center' },
  qtyPillText: { fontSize: 22, fontWeight: '700', color: colorTokens.brandPrimary },
  qtyValue: { fontSize: typographyTokens.displayTotal, fontWeight: '800', color: colorTokens.textPrimary },
  qtyValueInput: { fontSize: typographyTokens.displayTotal, fontWeight: '800', color: colorTokens.textPrimary, textAlign: 'center', minWidth: 50, borderBottomWidth: 2, borderBottomColor: colorTokens.brandPrimary, paddingVertical: 2 },
  modalActions: { marginTop: 16, flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  modalCancel: { flex: 1, borderWidth: 1, borderColor: '#CBC8C1', borderRadius: 6, alignItems: 'center', paddingVertical: 12 },
  modalCancelText: { color: '#57544F', fontWeight: '700' },
  modalAdd: { flex: 1, backgroundColor: colorTokens.brandPrimary, borderRadius: 6, alignItems: 'center', paddingVertical: 12 },
  modalAddText: { color: '#fff', fontWeight: '800' },
});
