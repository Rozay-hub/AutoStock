import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, useWindowDimensions, Alert } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { query, getOne } from '../lib/db';
import { formatNaira } from '../lib/currency';
import { shareReceipt, printReceipt } from '../lib/invoice';

interface SaleDetail {
  id: string;
  customer_name: string | null;
  subtotal: number;
  total: number;
  payment_method: string;
  created_by_name: string;
  created_at: string;
  invoice_number: number | null;
  business_id: string;
}

interface SaleItem {
  id: string;
  item_name: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
}

interface BusinessInfo {
  name: string;
  address_street: string | null;
  address_city: string | null;
  address_state: string | null;
  phone: string | null;
}

export function SaleDetailScreen() {
  const route = useRoute<any>();
  const saleId: string = route.params?.saleId;
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [items, setItems] = useState<SaleItem[]>([]);
  const [business, setBusiness] = useState<BusinessInfo | null>(null);
  const [sharing, setSharing] = useState(false);
  const [printing, setPrinting] = useState(false);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  useEffect(() => {
    if (!saleId) return;

    const saleRow = getOne<SaleDetail>(
      `SELECT s.*, i.invoice_number
       FROM sales s
       LEFT JOIN invoices i ON i.sale_id = s.id
       WHERE s.id = ?`,
      [saleId],
    );
    if (saleRow) {
      setSale(saleRow);

      const itemRows = query<SaleItem>(
        'SELECT id, item_name, quantity, unit_price, subtotal FROM sale_items WHERE sale_id = ? ORDER BY created_at',
        [saleId],
      );
      setItems(itemRows);

      const biz = getOne<BusinessInfo>(
        'SELECT name, address_street, address_city, address_state, phone FROM businesses WHERE id = ?',
        [saleRow.business_id],
      );
      setBusiness(biz);
    }
  }, [saleId]);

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
      case 'Transfer': return '🏦';
      case 'POS': return '💳';
      case 'Other': return '📝';
      default: return '💵';
    }
  };

  const invoiceLabel = sale?.invoice_number
    ? `Invoice #${String(sale.invoice_number).padStart(6, '0')}`
    : 'Sale Receipt';

  const handleShare = async () => {
    if (sharing) return;
    setSharing(true);
    try {
      await shareReceipt(saleId);
    } catch (e) {
      console.error('Share failed', e);
      Alert.alert('Share failed', e instanceof Error ? e.message : 'Unable to share receipt.');
    } finally {
      setSharing(false);
    }
  };

  const handlePrint = async () => {
    if (printing) return;
    setPrinting(true);
    try {
      await printReceipt(saleId);
    } catch (e) {
      console.error('Print failed', e);
      Alert.alert(
        'Print failed',
        e instanceof Error ? e.message : 'Unable to open print dialog. Ensure print service is available on this device.'
      );
    } finally {
      setPrinting(false);
    }
  };

  if (!sale) {
    return (
      <View style={styles.container}>
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyIcon}>🧾</Text>
          <Text style={styles.emptyTitle}>Sale not found</Text>
          <Text style={styles.emptySub}>This sale may have been deleted</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          isTablet && { maxWidth: 600, alignSelf: 'center', width: '100%' },
        ]}
      >
        {/* Business header */}
        {business && (
          <View style={styles.businessHeader}>
            <Text style={styles.businessName}>{business.name}</Text>
            {(business.address_street || business.address_city) && (
              <Text style={styles.businessAddress}>
                {[business.address_street, business.address_city, business.address_state].filter(Boolean).join(', ')}
              </Text>
            )}
            {business.phone && <Text style={styles.businessPhone}>Tel: {business.phone}</Text>}
          </View>
        )}

        {/* Invoice header card */}
        <View style={styles.card}>
          <View style={styles.invoiceHeader}>
            <View>
              <Text style={styles.invoiceTitle}>🧾 {invoiceLabel}</Text>
              <Text style={styles.invoiceDate}>{formatDate(sale.created_at)} at {formatTime(sale.created_at)}</Text>
            </View>
            <View style={[styles.paymentBadge, { backgroundColor: sale.payment_method === 'Transfer' ? '#eef4ff' : sale.payment_method === 'POS' ? '#f0fdf4' : '#fffbeb' }]}>
              <Text style={styles.paymentBadgeText}>
                {getPaymentIcon(sale.payment_method)} {sale.payment_method || 'Cash'}
              </Text>
            </View>
          </View>
          <View style={styles.customerRow}>
            <View style={styles.avatarBg}>
              <Text style={styles.avatarText}>
                {(sale.customer_name || 'W')[0].toUpperCase()}
              </Text>
            </View>
            <View>
              <Text style={styles.customerLabel}>Customer</Text>
              <Text style={styles.customerName}>{sale.customer_name || 'Walk-in Customer'}</Text>
            </View>
          </View>
        </View>

        {/* Items card */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>📦 Items ({items.length})</Text>
          <View style={styles.itemsHeader}>
            <Text style={[styles.itemHeaderText, { flex: 1 }]}>Item</Text>
            <Text style={[styles.itemHeaderText, { width: 40, textAlign: 'center' }]}>Qty</Text>
            <Text style={[styles.itemHeaderText, { width: 80, textAlign: 'right' }]}>Price</Text>
            <Text style={[styles.itemHeaderText, { width: 90, textAlign: 'right' }]}>Subtotal</Text>
          </View>
          {items.map((item) => (
            <View key={item.id} style={styles.itemRow}>
              <Text style={[styles.itemName, { flex: 1 }]} numberOfLines={2}>{item.item_name}</Text>
              <Text style={[styles.itemQty, { width: 40, textAlign: 'center' }]}>{item.quantity}</Text>
              <Text style={[styles.itemPrice, { width: 80, textAlign: 'right' }]}>{formatNaira(item.unit_price)}</Text>
              <Text style={[styles.itemSubtotal, { width: 90, textAlign: 'right' }]}>{formatNaira(item.subtotal)}</Text>
            </View>
          ))}
        </View>

        {/* Totals card */}
        <View style={styles.card}>
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>Subtotal</Text>
            <Text style={styles.totalValue}>{formatNaira(sale.subtotal)}</Text>
          </View>
          <View style={styles.divider} />
          <View style={styles.totalRow}>
            <Text style={styles.grandTotalLabel}>Total</Text>
            <Text style={styles.grandTotalValue}>{formatNaira(sale.total)}</Text>
          </View>
        </View>

        {/* Sold by */}
        <View style={styles.card}>
          <View style={styles.soldByRow}>
            <Text style={styles.soldByIcon}>👤</Text>
            <View>
              <Text style={styles.soldByLabel}>Sold by</Text>
              <Text style={styles.soldByName}>{sale.created_by_name}</Text>
            </View>
          </View>
        </View>

        {/* Action buttons */}
        <View style={styles.actionsContainer}>
          <TouchableOpacity
            style={styles.shareBtn}
            onPress={handleShare}
            activeOpacity={0.8}
            disabled={sharing}
          >
            <Text style={styles.shareBtnText}>{sharing ? 'Sharing...' : '📤 Share Receipt'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.printBtn}
            onPress={handlePrint}
            activeOpacity={0.8}
            disabled={printing}
          >
            <Text style={styles.printBtnText}>{printing ? 'Printing...' : '🖨️ Print Receipt'}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f4fa' },
  scrollContent: { padding: 14, paddingBottom: 32 },

  // Business header
  businessHeader: { alignItems: 'center', marginBottom: 16, paddingVertical: 8 },
  businessName: { fontSize: 20, fontWeight: '800', color: '#0c1220' },
  businessAddress: { fontSize: 12, color: '#6b7280', marginTop: 2 },
  businessPhone: { fontSize: 12, color: '#6b7280', marginTop: 1 },

  // Cards
  card: {
    backgroundColor: '#fff', borderRadius: 14, padding: 16, marginBottom: 12,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },

  // Invoice header
  invoiceHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14 },
  invoiceTitle: { fontSize: 18, fontWeight: '800', color: '#0c1220' },
  invoiceDate: { fontSize: 13, color: '#6b7280', marginTop: 3 },
  paymentBadge: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 },
  paymentBadgeText: { fontSize: 13, fontWeight: '600', color: '#0c1220' },

  // Customer
  customerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatarBg: {
    width: 40, height: 40, borderRadius: 12, backgroundColor: '#eef4ff',
    justifyContent: 'center', alignItems: 'center',
  },
  avatarText: { fontSize: 16, fontWeight: '800', color: '#0b6ef9' },
  customerLabel: { fontSize: 11, color: '#6b7280', fontWeight: '500' },
  customerName: { fontSize: 15, fontWeight: '700', color: '#0c1220' },

  // Items section
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#0c1220', marginBottom: 12 },
  itemsHeader: {
    flexDirection: 'row', paddingBottom: 8, marginBottom: 4,
    borderBottomWidth: 1, borderBottomColor: '#f3f4f6',
  },
  itemHeaderText: { fontSize: 11, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase' },
  itemRow: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: '#f9fafb',
  },
  itemName: { fontSize: 14, fontWeight: '600', color: '#0c1220' },
  itemQty: { fontSize: 14, color: '#6b7280', fontWeight: '500' },
  itemPrice: { fontSize: 13, color: '#6b7280' },
  itemSubtotal: { fontSize: 14, fontWeight: '700', color: '#0c1220' },

  // Totals
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 },
  totalLabel: { fontSize: 14, color: '#6b7280', fontWeight: '500' },
  totalValue: { fontSize: 15, fontWeight: '600', color: '#0c1220' },
  divider: { height: 1, backgroundColor: '#f3f4f6', marginVertical: 4 },
  grandTotalLabel: { fontSize: 17, fontWeight: '800', color: '#0c1220' },
  grandTotalValue: { fontSize: 19, fontWeight: '800', color: '#059669' },

  // Sold by
  soldByRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  soldByIcon: { fontSize: 20 },
  soldByLabel: { fontSize: 11, color: '#6b7280', fontWeight: '500' },
  soldByName: { fontSize: 15, fontWeight: '700', color: '#0c1220' },

  // Action buttons
  actionsContainer: { flexDirection: 'row', gap: 12, marginTop: 4 },
  shareBtn: {
    flex: 1, backgroundColor: '#0b6ef9', borderRadius: 14, paddingVertical: 14, alignItems: 'center',
    shadowColor: '#0b6ef9', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 3,
  },
  shareBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  printBtn: {
    flex: 1, borderWidth: 1.5, borderColor: '#0b6ef9', borderRadius: 14, paddingVertical: 14, alignItems: 'center',
    backgroundColor: '#fff',
  },
  printBtnText: { color: '#0b6ef9', fontWeight: '700', fontSize: 15 },

  // Empty state
  emptyContainer: { alignItems: 'center', padding: 48, flex: 1, justifyContent: 'center' },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#0c1220' },
  emptySub: { fontSize: 13, color: '#6b7280', marginTop: 4 },
});
