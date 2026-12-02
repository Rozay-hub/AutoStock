import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useRoute } from '@react-navigation/native';
import { emitSaleReturned, emitSaleVoided } from '../lib/sync-events';
import { generateUUID, getOne, query, transact } from '../lib/db';
import { getCustomerBalance } from '../lib/read-model';
import { formatNaira } from '../lib/currency';
import { shareReceipt, printReceipt } from '../lib/invoice';
import { useAuth } from '../context/AuthContext';

interface SaleDetail {
  id: string;
  business_id: string;
  customer_id: string | null;
  customer_name: string | null;
  subtotal: number;
  total: number;
  payment_method: string | null;
  created_by_name: string;
  created_at: string;
  invoice_number: number | null;
  status?: string | null;
}

interface SaleItem {
  id: string;
  item_name: string;
  product_id: string | null;
  set_id: string | null;
  variant_id: string | null;
  quantity: number;
  unit_price: number;
  subtotal: number;
  cost_total: number;
}

interface BusinessInfo {
  name: string;
  address_street: string | null;
  address_city: string | null;
  address_state: string | null;
  phone: string | null;
}

interface SaleReturnRow {
  id: string;
  return_type: 'refund' | 'void' | string;
  note: string | null;
  created_at: string;
  total_refund: number;
}

function getVariantLabelFromItemName(itemName: string | null | undefined): string | null {
  const match = String(itemName || '').match(/\(([^()]+)\)\s*$/);
  const label = match?.[1]?.trim();
  return label || null;
}

export function SaleDetailScreen() {
  const route = useRoute<any>();
  const saleId: string = route.params?.saleId;
  const { user } = useAuth();

  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [items, setItems] = useState<SaleItem[]>([]);
  const [business, setBusiness] = useState<BusinessInfo | null>(null);
  const [saleReturns, setSaleReturns] = useState<SaleReturnRow[]>([]);
  const [returnedQtyBySaleItemId, setReturnedQtyBySaleItemId] = useState<Record<string, number>>({});
  const [returnedSubtotalBySaleItemId, setReturnedSubtotalBySaleItemId] = useState<Record<string, number>>({});
  const [sharing, setSharing] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [returnQtyDraft, setReturnQtyDraft] = useState<Record<string, string>>({});
  const [returnNote, setReturnNote] = useState('');
  const [actionLoading, setActionLoading] = useState<'return' | 'void' | null>(null);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const loadSaleDetails = useCallback(() => {
    if (!saleId) return;

    const saleRow = getOne<SaleDetail>(
      `SELECT s.*, i.invoice_number
       FROM sales s
       LEFT JOIN invoices i ON i.sale_id = s.id
       WHERE s.id = ?`,
      [saleId],
    );

    if (!saleRow) {
      setSale(null);
      setItems([]);
      setBusiness(null);
      setSaleReturns([]);
      setReturnedQtyBySaleItemId({});
      setReturnedSubtotalBySaleItemId({});
      return;
    }

    const itemRows = query<SaleItem>(
      `SELECT id, item_name, product_id, set_id, variant_id, quantity, unit_price, subtotal, COALESCE(cost_total, 0) as cost_total
       FROM sale_items
       WHERE sale_id = ?
       ORDER BY created_at`,
      [saleId],
    );

    const biz = getOne<BusinessInfo>(
      'SELECT name, address_street, address_city, address_state, phone FROM businesses WHERE id = ?',
      [saleRow.business_id],
    );

    const returnRows = query<SaleReturnRow>(
      `SELECT id, return_type, note, created_at, COALESCE(total_refund, 0) as total_refund
       FROM sale_returns
       WHERE sale_id = ?
       ORDER BY created_at DESC`,
      [saleId],
    );

    const returnedRows = query<{ sale_item_id: string; returned_qty: number; returned_subtotal: number }>(
      `SELECT sri.sale_item_id,
              COALESCE(SUM(sri.quantity), 0) as returned_qty,
              COALESCE(SUM(sri.subtotal), 0) as returned_subtotal
       FROM sale_return_items sri
       JOIN sale_returns sr ON sr.id = sri.return_id
       WHERE sr.sale_id = ? AND sri.sale_item_id IS NOT NULL
       GROUP BY sri.sale_item_id`,
      [saleId],
    );

    const qtyMap: Record<string, number> = {};
    const subtotalMap: Record<string, number> = {};
    for (const row of returnedRows) {
      if (!row.sale_item_id) continue;
      qtyMap[row.sale_item_id] = Number(row.returned_qty || 0);
      subtotalMap[row.sale_item_id] = Number(row.returned_subtotal || 0);
    }

    setSale(saleRow);
    setItems(itemRows);
    setBusiness(biz);
    setSaleReturns(returnRows);
    setReturnedQtyBySaleItemId(qtyMap);
    setReturnedSubtotalBySaleItemId(subtotalMap);
  }, [saleId]);

  useEffect(() => {
    loadSaleDetails();
  }, [loadSaleDetails]);

  const getReturnedQtyForItem = useCallback((saleItemId: string) => Number(returnedQtyBySaleItemId[saleItemId] || 0), [returnedQtyBySaleItemId]);
  const getReturnedSubtotalForItem = useCallback((saleItemId: string) => Number(returnedSubtotalBySaleItemId[saleItemId] || 0), [returnedSubtotalBySaleItemId]);
  const getRemainingQtyForItem = useCallback((item: SaleItem) => {
    const soldQty = Math.max(0, Number(item.quantity || 0));
    return Math.max(0, soldQty - getReturnedQtyForItem(item.id));
  }, [getReturnedQtyForItem]);

  const isSaleVoided = useMemo(() => {
    const statusVoid = String(sale?.status || '').toUpperCase() === 'VOID';
    const returnVoid = saleReturns.some((row) => String(row.return_type).toLowerCase() === 'void');
    return statusVoid || returnVoid;
  }, [sale?.status, saleReturns]);

  const invoiceItems = useMemo(() => {
    return items
      .map((item) => {
        const remainingQty = getRemainingQtyForItem(item);
        const remainingSubtotal = Math.max(0, Number(item.subtotal || 0) - getReturnedSubtotalForItem(item.id));
        if (remainingQty <= 0 || remainingSubtotal <= 0) return null;
        return { ...item, quantity: remainingQty, subtotal: remainingSubtotal };
      })
      .filter((item): item is SaleItem => item !== null);
  }, [items, getRemainingQtyForItem, getReturnedSubtotalForItem]);

  const returnedItems = useMemo(() => {
    return items
      .map((item) => {
        const returnedQty = getReturnedQtyForItem(item.id);
        const returnedSubtotal = getReturnedSubtotalForItem(item.id);
        if (returnedQty <= 0 || returnedSubtotal <= 0) return null;
        return {
          item_name: item.item_name || 'Unknown',
          quantity: returnedQty,
          subtotal: returnedSubtotal,
        };
      })
      .filter((item): item is { item_name: string; quantity: number; subtotal: number } => item !== null);
  }, [items, getReturnedQtyForItem, getReturnedSubtotalForItem]);

  const totalRefundAmount = useMemo(() => saleReturns.reduce((sum, row) => sum + Number(row.total_refund || 0), 0), [saleReturns]);
  const netSubtotal = useMemo(() => invoiceItems.reduce((sum, item) => sum + Number(item.subtotal || 0), 0), [invoiceItems]);
  const netTotal = Math.max(0, Number(sale?.total || 0) - totalRefundAmount);

  const invoiceLabel = sale?.invoice_number
    ? `Invoice #${String(sale.invoice_number).padStart(6, '0')}`
    : 'Sale Receipt';

  const formatDate = (d: string) => {
    try {
      const date = new Date(d);
      return date.toLocaleDateString('en-NG', { year: 'numeric', month: 'long', day: 'numeric' });
    } catch {
      return d;
    }
  };

  const formatTime = (d: string) => {
    try {
      const date = new Date(d);
      return date.toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };
  const getPaymentIcon = (method: string | null) => {
    switch (method) {
      case 'Transfer': return 'BANK';
      case 'POS': return 'POS';
      case 'Other': return 'OTHER';
      default: return 'CASH';
    }
  };

  const handleShare = async () => {
    if (sharing) return;
    console.log('[RECEIPT] handleShare called, saleId=', saleId);
    setSharing(true);
    try {
      await shareReceipt(saleId);
      console.log('[RECEIPT] shareReceipt completed successfully');
    } catch (e: any) {
      console.error('[RECEIPT] Share failed:', e?.message, e);
      Alert.alert('Share failed', e instanceof Error ? e.message : 'Unable to share receipt.');
    } finally {
      setSharing(false);
    }
  };

  const handlePrint = async () => {
    if (printing) return;
    console.log('[RECEIPT] handlePrint called, saleId=', saleId);
    setPrinting(true);
    try {
      await printReceipt(saleId);
      console.log('[RECEIPT] printReceipt completed successfully');
    } catch (e: any) {
      console.error('[RECEIPT] Print failed:', e?.message, e);
      Alert.alert('Print failed', e instanceof Error ? e.message : 'Unable to open print dialog.');
    } finally {
      setPrinting(false);
    }
  };

  const executeSaleReversal = async (
    mode: 'refund' | 'void',
    requestedLines: Array<{ item: SaleItem; qty: number }>,
    noteInput: string | null
  ) => {
    if (!sale || !user) return;
    if (isSaleVoided) {
      Alert.alert('Already voided', 'This sale is already voided.');
      return;
    }

    const normalizedLines = requestedLines
      .map(({ item, qty }) => {
        const soldQty = Math.max(0, Number(item.quantity || 0));
        const remainingQty = getRemainingQtyForItem(item);
        const normalizedQty = Math.min(Math.max(0, Math.round(Number(qty || 0))), remainingQty);
        if (normalizedQty <= 0) return null;

        const ratio = soldQty > 0 ? normalizedQty / soldQty : 0;
        const lineTotal = soldQty > 0 ? Number(item.subtotal || 0) * ratio : Number(item.unit_price || 0) * normalizedQty;
        const lineCostTotal = soldQty > 0 ? Number(item.cost_total || 0) * ratio : 0;

        return {
          item,
          qty: normalizedQty,
          lineTotal,
          lineCostTotal,
          variantLabel: getVariantLabelFromItemName(item.item_name),
        };
      })
      .filter((line): line is { item: SaleItem; qty: number; lineTotal: number; lineCostTotal: number; variantLabel: string | null } => line !== null);

    if (mode === 'refund' && normalizedLines.length === 0) {
      Alert.alert('No items selected', 'Select at least one item quantity to return.');
      return;
    }

    setActionLoading(mode === 'void' ? 'void' : 'return');
    try {
      const now = new Date().toISOString();
      const reversalId = generateUUID();
      const createdByName = user.full_name || 'Unknown user';
      const reversalNote = String(noteInput || '').trim() || null;
      const totalRefund = normalizedLines.reduce((sum, line) => sum + Number(line.lineTotal || 0), 0);
      const reversalLabel = `${mode === 'void' ? 'Sale void' : 'Sale return'} #${sale.id.slice(0, 8)}`;
      const queries: Array<{ sql: string; params?: any[] }> = [];

      const resolveVariantIdForProduct = (productId: string, preferredVariantId: string | null, preferredVariantLabel: string | null) => {
        if (preferredVariantId) {
          const byId = query<{ variant_id: string }>('SELECT variant_id FROM product_variants WHERE variant_id = ? AND product_id = ? LIMIT 1', [preferredVariantId, productId]);
          if (byId[0]?.variant_id) return byId[0].variant_id;
        }
        if (preferredVariantLabel) {
          const byLabel = query<{ variant_id: string }>(
            'SELECT variant_id FROM product_variants WHERE product_id = ? AND business_id = ? AND label = ? LIMIT 1',
            [productId, sale.business_id, preferredVariantLabel]
          );
          if (byLabel[0]?.variant_id) return byLabel[0].variant_id;
        }
        const std = query<{ variant_id: string }>(
          'SELECT variant_id FROM product_variants WHERE product_id = ? AND business_id = ? AND label = ? LIMIT 1',
          [productId, sale.business_id, 'STD']
        );
        return std[0]?.variant_id || null;
      };

      const appendInventoryRestoreQueries = (
        productId: string,
        qty: number,
        preferredVariantId: string | null,
        preferredVariantLabel: string | null,
        perUnitCost: number | null
      ) => {
        if (qty <= 0) return;

        const prevQty = query<{ quantity: number }>('SELECT COALESCE(quantity, 0) as quantity FROM products WHERE id = ?', [productId])[0]?.quantity ?? 0;
        const resolvedVariantId = resolveVariantIdForProduct(productId, preferredVariantId, preferredVariantLabel);

        if (resolvedVariantId) {
          queries.push({
            sql: 'UPDATE product_variants SET quantity = COALESCE(quantity, 0) + ?, updated_at = ? WHERE variant_id = ?',
            params: [qty, now, resolvedVariantId],
          });
          queries.push({
            sql: `UPDATE products SET quantity = COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), quantity), updated_at = ? WHERE id = ?`,
            params: [productId, now, productId],
          });
        } else {
          queries.push({ sql: 'UPDATE products SET quantity = COALESCE(quantity, 0) + ?, updated_at = ? WHERE id = ?', params: [qty, now, productId] });
        }

        queries.push({
          sql: `INSERT INTO inventory_logs
                (id, product_id, action, quantity, previous_quantity, new_quantity, performed_by, performed_by_name, note, variant_id, created_at)
                VALUES (?, ?, 'added', ?, ?, COALESCE((SELECT SUM(quantity) FROM product_variants WHERE product_id = ? AND is_active = 1), ? + ?), ?, ?, ?, ?, ?)`,
          params: [
            generateUUID(),
            productId,
            qty,
            Number(prevQty || 0),
            productId,
            Number(prevQty || 0),
            qty,
            user.id,
            createdByName,
            reversalLabel,
            resolvedVariantId,
            now,
          ],
        });

        const fallbackCost = query<{ cost_price: number }>('SELECT COALESCE(cost_price, 0) as cost_price FROM products WHERE id = ? LIMIT 1', [productId])[0]?.cost_price ?? 0;
        const resolvedUnitCost = Number.isFinite(Number(perUnitCost)) ? Number(perUnitCost) : Number(fallbackCost || 0);
        queries.push({
          sql: `INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          params: [generateUUID(), sale.business_id, productId, qty, qty, Math.max(0, resolvedUnitCost), now],
        });
      };

      queries.push({
        sql: `INSERT INTO sale_returns
              (id, business_id, sale_id, customer_id, return_type, total_refund, note, created_by, created_by_name, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [reversalId, sale.business_id, sale.id, sale.customer_id || null, mode, totalRefund, reversalNote, user.id, createdByName, now],
      });

      for (const line of normalizedLines) {
        const unitPrice = Number(line.item.unit_price || 0);
        const perUnitCost = line.qty > 0 ? Number(line.lineCostTotal || 0) / line.qty : 0;
        queries.push({
          sql: `INSERT INTO sale_return_items
                (id, return_id, sale_item_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, item_name, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            generateUUID(), reversalId, line.item.id, line.item.product_id || null, line.item.set_id || null, line.item.variant_id || null,
            line.qty, unitPrice, line.lineTotal, line.lineCostTotal, line.item.item_name || 'Returned Item', now,
          ],
        });

        if (line.item.product_id) {
          appendInventoryRestoreQueries(line.item.product_id, line.qty, line.item.variant_id || null, line.variantLabel, perUnitCost);
          continue;
        }

        if (line.item.set_id) {
          const components = query<{ product_id: string; qty_required: number }>('SELECT product_id, qty_required FROM set_items WHERE set_id = ?', [line.item.set_id]);
          for (const component of components) {
            const componentQty = line.qty * Math.max(1, Number(component.qty_required || 1));
            appendInventoryRestoreQueries(component.product_id, componentQty, null, line.variantLabel, null);
          }
        }
      }

      if (mode === 'void') {
        const hasStatusColumn = query<{ name: string }>('PRAGMA table_info(sales)').some((col) => String(col.name) === 'status');
        if (hasStatusColumn) {
          queries.push({ sql: 'UPDATE sales SET status = ? WHERE id = ? AND business_id = ?', params: ['VOID', sale.id, sale.business_id] });
        }
      }

      if (sale.customer_id && totalRefund > 0) {
        const currentBalance = getCustomerBalance(String(sale.customer_id || ''));
        const nextBalance = Math.max(0, currentBalance - totalRefund);
        const delta = nextBalance - currentBalance;
        queries.push({ sql: 'UPDATE customers SET credit_balance = ?, updated_at = ? WHERE id = ? AND business_id = ?', params: [nextBalance, now, sale.customer_id, sale.business_id] });
        queries.push({
          sql: `INSERT INTO customer_ledger
                (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
                VALUES (?, ?, ?, 'return', ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [generateUUID(), sale.business_id, sale.customer_id, totalRefund, delta, nextBalance, mode, reversalId, reversalNote || (mode === 'void' ? 'Sale void' : 'Sale return'), user.id, now],
        });
      }

      queries.push({
        sql: `INSERT INTO audit_logs
              (id, business_id, event_type, entity_type, entity_id, payload_json, created_by, created_by_name, created_at)
              VALUES (?, ?, ?, 'sale', ?, ?, ?, ?, ?)`,
        params: [
          reversalId, sale.business_id, mode === 'void' ? 'SALE_VOIDED' : 'SALE_RETURNED', sale.id,
          JSON.stringify({ sale_id: sale.id, return_type: mode, total_refund: totalRefund, note: reversalNote, item_count: normalizedLines.length }),
          user.id, createdByName, now,
        ],
      });

      transact(queries);

      const eventItems = normalizedLines.map((line) => ({
        saleItemId: line.item.id,
        productId: line.item.product_id || null,
        setId: line.item.set_id || null,
        variantId: line.item.variant_id || null,
        variantLabel: line.variantLabel,
        name: line.item.item_name,
        qty: line.qty,
        unitPrice: Number(line.item.unit_price || 0),
        lineTotal: Number(line.lineTotal || 0),
        costTotal: Number(line.lineCostTotal || 0),
      }));

      if (mode === 'void') {
        emitSaleVoided({
          voidId: reversalId,
          businessId: sale.business_id,
          saleId: sale.id,
          customerId: sale.customer_id,
          customerName: sale.customer_name,
          reason: reversalNote,
          createdByUserId: user.id,
          createdByName,
          createdAt: now,
          items: eventItems,
        });
      } else {
        emitSaleReturned({
          returnId: reversalId,
          businessId: sale.business_id,
          saleId: sale.id,
          customerId: sale.customer_id,
          customerName: sale.customer_name,
          returnType: 'refund',
          note: reversalNote,
          createdByUserId: user.id,
          createdByName,
          createdAt: now,
          totalRefund,
          items: eventItems,
        });
      }

      setShowReturnModal(false);
      setReturnNote('');
      loadSaleDetails();
      Alert.alert(mode === 'void' ? 'Sale voided' : 'Return recorded', mode === 'void' ? 'Sale void completed.' : 'Sale return saved.');
    } catch (error: any) {
      console.error(`Failed to ${mode} sale:`, error);
      Alert.alert('Action failed', error?.message || `Failed to ${mode} sale.`);
    } finally {
      setActionLoading(null);
    }
  };

  const handleOpenReturnModal = () => {
    if (isSaleVoided) {
      Alert.alert('Not allowed', 'This sale is already voided.');
      return;
    }
    const draft: Record<string, string> = {};
    let hasReturnable = false;
    for (const item of items) {
      const remaining = getRemainingQtyForItem(item);
      if (remaining > 0) {
        draft[item.id] = '0';
        hasReturnable = true;
      }
    }
    if (!hasReturnable) {
      Alert.alert('Nothing to return', 'All item quantities are already fully returned.');
      return;
    }
    setReturnQtyDraft(draft);
    setReturnNote('');
    setShowReturnModal(true);
  };

  const handleConfirmReturn = async () => {
    const selectedLines = items
      .map((item) => ({ item, qty: Math.max(0, Math.round(Number(returnQtyDraft[item.id] || 0))) }))
      .filter((line) => line.qty > 0);
    await executeSaleReversal('refund', selectedLines, String(returnNote || '').trim() || null);
  };

  const closeReturnModal = () => {
    Keyboard.dismiss();
    setShowReturnModal(false);
  };

  const handleVoidSale = () => {
    if (!sale) return;
    if (isSaleVoided) {
      Alert.alert('Already voided', 'This sale is already voided.');
      return;
    }
    Alert.alert('Void this sale?', 'Void this sale? This reverses remaining quantities and marks this sale as void.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Void',
        style: 'destructive',
        onPress: () => {
          const selectedLines = items.map((item) => ({ item, qty: getRemainingQtyForItem(item) })).filter((line) => line.qty > 0);
          void executeSaleReversal('void', selectedLines, 'Void from mobile');
        },
      },
    ]);
  };
  if (!sale) {
    return (
      <View style={styles.container}>
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyTitle}>Sale not found</Text>
          <Text style={styles.emptySub}>This sale may have been deleted.</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={[styles.scrollContent, isTablet && { maxWidth: 640, alignSelf: 'center', width: '100%' }]}
        keyboardShouldPersistTaps="handled"
      >
        {business && (
          <View style={styles.businessHeader}>
            <Text style={styles.businessName}>{business.name}</Text>
            {(business.address_street || business.address_city) && (
              <Text style={styles.businessAddress}>{[business.address_street, business.address_city, business.address_state].filter(Boolean).join(', ')}</Text>
            )}
            {business.phone && <Text style={styles.businessPhone}>Tel: {business.phone}</Text>}
          </View>
        )}

        <View style={styles.card}>
          <View style={styles.invoiceHeader}>
            <View>
              <Text style={styles.invoiceTitle}>{invoiceLabel}</Text>
              <Text style={styles.invoiceDate}>{formatDate(sale.created_at)} at {formatTime(sale.created_at)}</Text>
            </View>
            <View style={[styles.paymentBadge, { backgroundColor: sale.payment_method === 'Transfer' ? '#F2F1EE' : sale.payment_method === 'POS' ? '#EDF4EC' : '#FDF5E6' }]}>
              <Text style={styles.paymentBadgeText}>{getPaymentIcon(sale.payment_method)} {sale.payment_method || 'Cash'}</Text>
            </View>
          </View>

          {isSaleVoided ? (
            <Text style={styles.voidText}>Status: VOID</Text>
          ) : saleReturns.length > 0 ? (
            <Text style={styles.returnInfoText}>Returns recorded: {saleReturns.filter((row) => String(row.return_type).toLowerCase() === 'refund').length}</Text>
          ) : null}

          <View style={styles.customerRow}>
            <View style={styles.avatarBg}><Text style={styles.avatarText}>{(sale.customer_name || 'W')[0].toUpperCase()}</Text></View>
            <View>
              <Text style={styles.customerLabel}>Customer</Text>
              <Text style={styles.customerName}>{sale.customer_name || 'Walk-in Customer'}</Text>
            </View>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Items ({invoiceItems.length})</Text>
          <View style={styles.itemsHeader}>
            <Text style={[styles.itemHeaderText, { flex: 1 }]}>Item</Text>
            <Text style={[styles.itemHeaderText, { width: 48, textAlign: 'center' }]}>Qty</Text>
            <Text style={[styles.itemHeaderText, { width: 84, textAlign: 'right' }]}>Price</Text>
            <Text style={[styles.itemHeaderText, { width: 96, textAlign: 'right' }]}>Subtotal</Text>
          </View>
          {invoiceItems.map((item) => (
            <View key={item.id} style={styles.itemRow}>
              <Text style={[styles.itemName, { flex: 1 }]} numberOfLines={2}>{item.item_name}</Text>
              <Text style={[styles.itemQty, { width: 48, textAlign: 'center' }]}>{item.quantity}</Text>
              <Text style={[styles.itemPrice, { width: 84, textAlign: 'right' }]}>{formatNaira(item.unit_price)}</Text>
              <Text style={[styles.itemSubtotal, { width: 96, textAlign: 'right' }]}>{formatNaira(item.subtotal)}</Text>
            </View>
          ))}
          {invoiceItems.length === 0 && <View style={styles.emptySection}><Text style={styles.emptySub}>All quantities for this sale were returned.</Text></View>}
        </View>

        <View style={styles.card}>
          <View style={styles.totalRow}><Text style={styles.totalLabel}>Subtotal</Text><Text style={styles.totalValue}>{formatNaira(netSubtotal)}</Text></View>
          {totalRefundAmount > 0 && returnedItems.length > 0 && (
            <View style={{ marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#E1DFDA' }}>
              <Text style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.8, color: '#A3A09A', marginBottom: 8, fontWeight: '600' }}>
                Returned items
              </Text>
              {returnedItems.map((item, idx) => (
                <View key={idx} style={styles.returnItemRow}>
                  <Text style={styles.returnItemSummaryName}>{item.item_name} (x{item.quantity})</Text>
                  <Text style={styles.returnItemValue}>-{formatNaira(item.subtotal)}</Text>
                </View>
              ))}
              <View style={styles.totalRow}>
                <Text style={[styles.totalLabel, { fontWeight: '600', color: '#B23A24' }]}>Total returns</Text>
                <Text style={styles.returnValue}>-{formatNaira(totalRefundAmount)}</Text>
              </View>
            </View>
          )}
          <View style={styles.divider} />
          <View style={styles.totalRow}><Text style={styles.grandTotalLabel}>Total</Text><Text style={styles.grandTotalValue}>{formatNaira(netTotal)}</Text></View>
        </View>

        <View style={styles.card}><Text style={styles.soldByLabel}>Sold by</Text><Text style={styles.soldByName}>{sale.created_by_name}</Text></View>

        {user?.role === 'owner' && (
          <View style={styles.actionsContainer}>
            <TouchableOpacity style={[styles.secondaryActionBtn, (isSaleVoided || actionLoading !== null) && styles.disabledBtn]} onPress={handleOpenReturnModal} disabled={isSaleVoided || actionLoading !== null}>
              <Text style={styles.secondaryActionBtnText}>{actionLoading === 'return' ? 'Processing...' : 'Return Items'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.dangerActionBtn, (isSaleVoided || actionLoading !== null) && styles.disabledBtn]} onPress={handleVoidSale} disabled={isSaleVoided || actionLoading !== null}>
              <Text style={styles.dangerActionBtnText}>{actionLoading === 'void' ? 'Voiding...' : 'Void this sale?'}</Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.actionsContainer}>
          <TouchableOpacity style={styles.shareBtn} onPress={handleShare} disabled={sharing}><Text style={styles.shareBtnText}>{sharing ? 'Sharing...' : 'Share Receipt'}</Text></TouchableOpacity>
          <TouchableOpacity style={styles.printBtn} onPress={handlePrint} disabled={printing}><Text style={styles.printBtnText}>{printing ? 'Printing...' : 'Print Receipt'}</Text></TouchableOpacity>
        </View>
      </ScrollView>

      <Modal visible={showReturnModal} transparent animationType="slide" onRequestClose={closeReturnModal}>
        <View style={styles.modalBackdrop}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            keyboardVerticalOffset={Platform.OS === 'ios' ? 20 : 0}
            style={styles.modalKeyboardWrap}
          >
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>Return items</Text>
              <Text style={styles.modalSubtitle}>Enter quantity to return per item (up to remaining).</Text>
              <ScrollView
                style={styles.returnList}
                contentContainerStyle={styles.returnListContent}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
              >
              {items.map((item) => {
                const remaining = getRemainingQtyForItem(item);
                if (remaining <= 0) return null;
                const sold = Math.max(0, Number(item.quantity || 0));
                const returned = getReturnedQtyForItem(item.id);
                return (
                  <View key={item.id} style={styles.returnRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.returnItemName}>{item.item_name}</Text>
                      <Text style={styles.returnItemMeta}>Sold {sold} | Returned {returned} | Remaining {remaining}</Text>
                    </View>
                    <TextInput
                      value={returnQtyDraft[item.id] ?? '0'}
                      onChangeText={(txt) => {
                        const parsed = Math.max(0, Math.round(Number(txt.replace(/[^0-9]/g, '') || 0)));
                        const capped = Math.min(remaining, Number.isFinite(parsed) ? parsed : 0);
                        setReturnQtyDraft((prev) => ({ ...prev, [item.id]: String(capped) }));
                      }}
                      keyboardType="numeric"
                      style={styles.returnQtyInput}
                    />
                  </View>
                );
              })}
              </ScrollView>
              <TextInput
                value={returnNote}
                onChangeText={setReturnNote}
                placeholder="Optional return note"
                style={styles.noteInput}
                returnKeyType="done"
                blurOnSubmit
                onSubmitEditing={() => Keyboard.dismiss()}
              />
              <View style={styles.modalActions}>
                <TouchableOpacity style={styles.modalCancelBtn} onPress={closeReturnModal} disabled={actionLoading !== null}><Text style={styles.modalCancelBtnText}>Cancel</Text></TouchableOpacity>
                <TouchableOpacity style={styles.modalConfirmBtn} onPress={() => void handleConfirmReturn()} disabled={actionLoading !== null}><Text style={styles.modalConfirmBtnText}>{actionLoading === 'return' ? 'Saving...' : 'Confirm Return'}</Text></TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F2F1EE' },
  scrollContent: { padding: 14, paddingBottom: 32 },
  businessHeader: { alignItems: 'center', marginBottom: 16, paddingVertical: 8 },
  businessName: { fontSize: 20, fontWeight: '800', color: '#151513' },
  businessAddress: { fontSize: 12, color: '#75726C', marginTop: 2 },
  businessPhone: { fontSize: 12, color: '#75726C', marginTop: 1 },
  card: { backgroundColor: '#fff', borderRadius: 6, padding: 16, marginBottom: 12, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1 },
  invoiceHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14 },
  invoiceTitle: { fontSize: 18, fontWeight: '800', color: '#151513' },
  invoiceDate: { fontSize: 13, color: '#75726C', marginTop: 3 },
  paymentBadge: { borderRadius: 5, paddingHorizontal: 10, paddingVertical: 5 },
  paymentBadgeText: { fontSize: 12, fontWeight: '600', color: '#151513' },
  customerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 },
  avatarBg: { width: 40, height: 40, borderRadius: 6, backgroundColor: '#F2F1EE', justifyContent: 'center', alignItems: 'center' },
  avatarText: { fontSize: 16, fontWeight: '800', color: '#151513' },
  customerLabel: { fontSize: 11, color: '#75726C', fontWeight: '500' },
  customerName: { fontSize: 15, fontWeight: '700', color: '#151513' },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#151513', marginBottom: 12 },
  itemsHeader: { flexDirection: 'row', paddingBottom: 8, marginBottom: 4, borderBottomWidth: 1, borderBottomColor: '#F2F1EE' },
  itemHeaderText: { fontSize: 11, fontWeight: '600', color: '#A3A09A', textTransform: 'uppercase' },
  itemRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F2F1EE' },
  itemName: { fontSize: 14, fontWeight: '600', color: '#151513' },
  itemQty: { fontSize: 14, color: '#75726C', fontWeight: '500' },
  itemPrice: { fontSize: 13, color: '#75726C' },
  itemSubtotal: { fontSize: 14, fontWeight: '700', color: '#151513' },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 },
  totalLabel: { fontSize: 14, color: '#75726C', fontWeight: '500' },
  totalValue: { fontSize: 15, fontWeight: '600', color: '#151513' },
  divider: { height: 1, backgroundColor: '#F2F1EE', marginVertical: 4 },
  grandTotalLabel: { fontSize: 17, fontWeight: '800', color: '#151513' },
  grandTotalValue: { fontSize: 19, fontWeight: '800', color: '#2F6529' },
  returnValue: { fontSize: 15, fontWeight: '700', color: '#B23A24' },
  returnItemRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  returnItemSummaryName: { fontSize: 12, color: '#75726C', flex: 1 },
  returnItemValue: { fontSize: 12, fontWeight: '600', color: '#75726C' },
  soldByLabel: { fontSize: 11, color: '#75726C', fontWeight: '500' },
  soldByName: { fontSize: 15, fontWeight: '700', color: '#151513' },
  actionsContainer: { flexDirection: 'row', gap: 12, marginTop: 4 },
  shareBtn: { flex: 1, backgroundColor: '#151513', borderRadius: 6, paddingVertical: 14, alignItems: 'center' },
  shareBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  printBtn: { flex: 1, borderWidth: 1.5, borderColor: '#151513', borderRadius: 6, paddingVertical: 14, alignItems: 'center', backgroundColor: '#fff' },
  printBtnText: { color: '#151513', fontWeight: '700', fontSize: 15 },
  secondaryActionBtn: { flex: 1, borderWidth: 1.5, borderColor: '#151513', borderRadius: 6, paddingVertical: 14, alignItems: 'center', backgroundColor: '#fff' },
  secondaryActionBtnText: { color: '#151513', fontWeight: '700', fontSize: 15 },
  dangerActionBtn: { flex: 1, borderRadius: 6, paddingVertical: 14, alignItems: 'center', backgroundColor: '#B23A24' },
  dangerActionBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  disabledBtn: { opacity: 0.55 },
  voidText: { color: '#97301D', fontSize: 13, fontWeight: '700', marginTop: -2, marginBottom: 10 },
  returnInfoText: { color: '#8F5207', fontSize: 13, fontWeight: '700', marginTop: -2, marginBottom: 10 },
  emptyContainer: { alignItems: 'center', padding: 48, flex: 1, justifyContent: 'center' },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#151513' },
  emptySub: { fontSize: 13, color: '#75726C', marginTop: 4 },
  emptySection: { alignItems: 'center', paddingVertical: 12 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(21,21,19,0.4)', justifyContent: 'flex-end' },
  modalKeyboardWrap: { flex: 1, width: '100%', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: '#fff', borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, paddingBottom: 20, maxHeight: '85%', width: '100%', maxWidth: 640, alignSelf: 'center' },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#151513' },
  modalSubtitle: { fontSize: 12, color: '#75726C', marginTop: 4, marginBottom: 10 },
  returnList: { maxHeight: 320 },
  returnListContent: { paddingBottom: 6 },
  returnRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderBottomColor: '#F2F1EE', paddingVertical: 10 },
  returnItemName: { fontSize: 13, fontWeight: '600', color: '#151513' },
  returnItemMeta: { fontSize: 12, color: '#75726C', marginTop: 2 },
  returnQtyInput: { width: 72, borderWidth: 1, borderColor: '#CBC8C1', borderRadius: 5, paddingHorizontal: 10, paddingVertical: 8, textAlign: 'center', fontSize: 14, color: '#151513' },
  noteInput: { marginTop: 12, borderWidth: 1, borderColor: '#CBC8C1', borderRadius: 5, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#151513' },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  modalCancelBtn: { flex: 1, borderWidth: 1, borderColor: '#CBC8C1', borderRadius: 6, paddingVertical: 12, alignItems: 'center' },
  modalCancelBtnText: { color: '#3D3B37', fontWeight: '700' },
  modalConfirmBtn: { flex: 1, backgroundColor: '#151513', borderRadius: 6, paddingVertical: 12, alignItems: 'center' },
  modalConfirmBtnText: { color: '#fff', fontWeight: '700' },
});
