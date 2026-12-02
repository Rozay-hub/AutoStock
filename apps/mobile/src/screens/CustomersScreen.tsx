import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatNaira } from '../lib/currency';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { generateUUID, query, run } from '../lib/db';
import { getCustomerBalance } from '../lib/read-model';
import { emitCustomerBlocked, emitCustomerCreated, emitCustomerUpdated, emitPaymentRecorded } from '../lib/sync-events';
import { runLocalCustomerProjectionRepair } from '../lib/sync-engine';

type CustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  business_name: string | null;
  address: string | null;
  is_blocked: number;
  credit_limit: number;
  credit_balance: number;
  ledger_entries: number;
  updated_at?: string | null;
};

type LedgerRow = {
  id: string;
  entry_type: string;
  amount: number;
  balance_delta: number;
  balance_after: number;
  reference_type: string | null;
  reference_id: string | null;
  note: string | null;
  created_at: string;
};

type FormState = {
  id: string | null;
  name: string;
  phone: string;
  businessName: string;
  address: string;
  creditLimit: string;
};

const emptyForm: FormState = {
  id: null,
  name: '',
  phone: '',
  businessName: '',
  address: '',
  creditLimit: '0',
};

const LEDGER_LABEL: Record<string, string> = {
  purchase: 'Sale',
  payment: 'Payment',
  return: 'Refund',
  adjustment: 'Correction',
};

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}, ${hh}:${mm}`;
}

export function CustomersScreen({ navigation, route }: any) {
  const { businessId, user } = useAuth();
  const [rows, setRows] = useState<CustomerRow[]>([]);
  const [search, setSearch] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerRows, setLedgerRows] = useState<LedgerRow[]>([]);
  const [ledgerCustomerName, setLedgerCustomerName] = useState('');
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentCustomer, setPaymentCustomer] = useState<CustomerRow | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'Transfer' | 'POS' | 'Other'>('Cash');
  const [paymentNote, setPaymentNote] = useState('');
  const [owingOnly, setOwingOnly] = useState(route?.params?.filter === 'outstanding-credit');
  const outstandingFilterActive = owingOnly;
  const outstandingRows = useMemo(
    () => rows.filter((row) => Number(row.credit_balance || 0) > 0),
    [rows]
  );
  const paymentOutstanding = useMemo(() => {
    if (!paymentCustomer) return 0;
    const latest = rows.find((row) => row.id === paymentCustomer.id) || paymentCustomer;
    return Number(latest.credit_balance || 0);
  }, [paymentCustomer, rows]);

  const loadRows = useCallback(() => {
    if (!businessId) return;
    const data = query<CustomerRow>(
      `SELECT c.id, c.name, c.phone, c.business_name, c.address, c.is_blocked, c.credit_limit, c.credit_balance,
              c.updated_at,
              COALESCE((SELECT COUNT(*) FROM customer_ledger cl WHERE cl.business_id = c.business_id AND cl.customer_id = c.id), 0) AS ledger_entries
       FROM customers c
       WHERE c.business_id = ?
       ORDER BY c.updated_at DESC, c.created_at DESC`,
      [businessId]
    );
    setRows(data);
  }, [businessId]);

  useFocusEffect(
    useCallback(() => {
      runLocalCustomerProjectionRepair();
      loadRows();
    }, [loadRows])
  );

  const totalOwed = outstandingRows.reduce((sum, row) => sum + Number(row.credit_balance || 0), 0);
  // People who owe come first, biggest debt on top; then everyone else by name.
  const sortedRows = useMemo(
    () => [...rows].sort((a, b) => Number(b.credit_balance || 0) - Number(a.credit_balance || 0) || a.name.localeCompare(b.name)),
    [rows]
  );
  const filteredRows = (owingOnly ? sortedRows.filter((r) => Number(r.credit_balance || 0) > 0) : sortedRows).filter((row) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [row.name, row.phone || '', row.business_name || ''].some((v) => v.toLowerCase().includes(q));
  });

  const openCreate = () => {
    setForm(emptyForm);
    setEditOpen(true);
  };

  const openEdit = (row: CustomerRow) => {
    setForm({
      id: row.id,
      name: row.name,
      phone: row.phone || '',
      businessName: row.business_name || '',
      address: row.address || '',
      creditLimit: String(row.credit_limit ?? 0),
    });
    setEditOpen(true);
  };

  const saveCustomer = () => {
    if (!businessId) return;
    const name = form.name.trim();
    if (!name) {
      Alert.alert('Name required', 'Customer name is required.');
      return;
    }
    const now = new Date().toISOString();
    const limit = Number(form.creditLimit || '0');
    const creditLimit = Number.isFinite(limit) && limit >= 0 ? limit : 0;

    if (!form.id) {
      const duplicate = query<{ id: string }>(
        `SELECT id FROM customers
         WHERE business_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))
         LIMIT 1`,
        [businessId, name]
      );
      if (duplicate.length) {
        Alert.alert('Duplicate', 'Customer already exists for this business.');
        return;
      }
      const id = generateUUID();
      run(
        `INSERT INTO customers
          (id, business_id, name, phone, business_name, address, is_active, is_blocked, credit_limit, credit_balance, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, 0, ?, ?)`,
        [id, businessId, name, form.phone.trim() || null, form.businessName.trim() || null, form.address.trim() || null, creditLimit, now, now]
      );
      emitCustomerCreated({
        customerId: id,
        businessId,
        name,
        phone: form.phone.trim() || null,
        businessName: form.businessName.trim() || null,
        address: form.address.trim() || null,
        creditLimit,
        isActive: true,
        isBlocked: false,
        createdAt: now,
        updatedAt: now,
      });
    } else {
      run(
        `UPDATE customers
         SET name = ?, phone = ?, business_name = ?, address = ?, credit_limit = ?, updated_at = ?
         WHERE id = ? AND business_id = ?`,
        [name, form.phone.trim() || null, form.businessName.trim() || null, form.address.trim() || null, creditLimit, now, form.id, businessId]
      );
      const existing = rows.find((r) => r.id === form.id);
      emitCustomerUpdated({
        customerId: form.id,
        businessId,
        name,
        phone: form.phone.trim() || null,
        businessName: form.businessName.trim() || null,
        address: form.address.trim() || null,
        creditLimit,
        isActive: true,
        isBlocked: existing?.is_blocked === 1,
        updatedAt: now,
        clientLastSeenUpdatedAt: existing?.updated_at || null,
      });
    }

    setEditOpen(false);
    loadRows();
  };

  const toggleBlocked = (row: CustomerRow) => {
    if (!businessId) return;
    const nextBlocked = row.is_blocked === 1 ? 0 : 1;
    const now = new Date().toISOString();
    run('UPDATE customers SET is_blocked = ?, updated_at = ? WHERE id = ? AND business_id = ?', [nextBlocked, now, row.id, businessId]);
    emitCustomerBlocked({
      customerId: row.id,
      businessId,
      isBlocked: nextBlocked === 1,
      updatedAt: now,
    });
    loadRows();
  };

  const openLedger = (row: CustomerRow) => {
    if (!businessId) return;
    const entries = query<LedgerRow>(
      `SELECT id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_at
       FROM customer_ledger
       WHERE business_id = ? AND customer_id = ?
       ORDER BY created_at DESC
       LIMIT 200`,
      [businessId, row.id]
    );
    setLedgerCustomerName(row.name);
    setLedgerRows(entries);
    setLedgerOpen(true);
  };

  const openPayment = (row: CustomerRow) => {
    setPaymentCustomer(row);
    setPaymentAmount('');
    setPaymentMethod('Cash');
    setPaymentNote('');
    setPaymentOpen(true);
  };

  const handlePaymentAmountChange = (value: string) => {
    const normalized = value.replace(/[^0-9.]/g, '');
    const firstDot = normalized.indexOf('.');
    const sanitized = firstDot === -1
      ? normalized
      : `${normalized.slice(0, firstDot + 1)}${normalized.slice(firstDot + 1).replace(/\./g, '')}`;
    if (!sanitized) {
      setPaymentAmount('');
      return;
    }
    const numeric = Number(sanitized);
    if (Number.isFinite(numeric) && paymentOutstanding > 0 && numeric > paymentOutstanding) {
      setPaymentAmount(String(paymentOutstanding));
      return;
    }
    setPaymentAmount(sanitized);
  };

  const recordPayment = () => {
    if (!businessId || !user?.id || !paymentCustomer) return;
    const requested = Number(paymentAmount || '0');
    if (!Number.isFinite(requested) || requested <= 0) {
      Alert.alert('Invalid amount', 'Enter a valid payment amount.');
      return;
    }
    const latest = rows.find((r) => r.id === paymentCustomer.id) || paymentCustomer;
    const currentBalance = getCustomerBalance(latest.id);
    if (currentBalance <= 0) {
      Alert.alert('No debt', 'Customer has no outstanding balance.');
      return;
    }
    if (requested > currentBalance) {
      Alert.alert('Invalid amount', `Payment cannot exceed outstanding balance of ₦${currentBalance.toLocaleString()}.`);
      return;
    }

    const appliedAmount = requested;
    const nextBalance = Math.max(0, currentBalance - appliedAmount);
    const now = new Date().toISOString();
    const paymentId = generateUUID();

    try {
      run(
        `INSERT INTO payments (id, business_id, customer_id, amount, payment_method, note, recorded_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [paymentId, businessId, latest.id, appliedAmount, paymentMethod, paymentNote.trim() || null, user.id, now]
      );
      run(
        'UPDATE customers SET credit_balance = ?, updated_at = ? WHERE id = ? AND business_id = ?',
        [nextBalance, now, latest.id, businessId]
      );
      run(
        `INSERT INTO customer_ledger
          (id, business_id, customer_id, entry_type, amount, balance_delta, balance_after, reference_type, reference_id, note, created_by, created_at)
         VALUES (?, ?, ?, 'payment', ?, ?, ?, 'payment', ?, ?, ?, ?)`,
        [generateUUID(), businessId, latest.id, appliedAmount, -appliedAmount, nextBalance, paymentId, paymentNote.trim() || 'Payment received', user.id, now]
      );
      emitPaymentRecorded({
        paymentId,
        businessId,
        customerId: latest.id,
        customerName: latest.name,
        amount: appliedAmount,
        paymentMethod,
        note: paymentNote.trim() || null,
        recordedByUserId: user.id,
        createdAt: now,
      });
      emitCustomerUpdated({
        customerId: latest.id,
        businessId,
        name: latest.name,
        phone: latest.phone,
        businessName: latest.business_name,
        address: latest.address,
        creditLimit: Number(latest.credit_limit || 0),
        creditBalance: nextBalance,
        isActive: true,
        isBlocked: latest.is_blocked === 1,
        updatedAt: now,
        clientLastSeenUpdatedAt: now,
      });

      setPaymentOpen(false);
      loadRows();
    } catch (error: any) {
      console.error('Failed to record payment:', error);
      Alert.alert('Payment failed', error?.message || 'Failed to record payment. Please try again.');
    }
  };

  if (user?.role !== 'owner') {
    return (
      <View style={styles.container}>
        <Text style={styles.title}>Customers</Text>
        <Text style={styles.subtitle}>Only owners can manage customer profiles.</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.topBar}>
        <View style={styles.searchRow}>
          <Ionicons name="search" size={17} color="#75726C" />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder="Name, phone or business"
            placeholderTextColor="#A3A09A"
            autoCorrect={false}
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch('')} hitSlop={10} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color="#A3A09A" />
            </TouchableOpacity>
          )}
        </View>
        <View style={styles.toolbar}>
          <View style={styles.segment}>
            <TouchableOpacity style={[styles.segmentItem, !owingOnly && styles.segmentItemOn]} onPress={() => setOwingOnly(false)}>
              <Text style={[styles.segmentText, !owingOnly && styles.segmentTextOn]}>Everyone</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.segmentItem, owingOnly && styles.segmentItemOn]} onPress={() => setOwingOnly(true)}>
              <Text style={[styles.segmentText, owingOnly && styles.segmentTextOn]}>Owing {outstandingRows.length}</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity style={styles.addBtn} onPress={openCreate} activeOpacity={0.8}>
            <Ionicons name="add" size={16} color="#fff" />
            <Text style={styles.addBtnText}>Add customer</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.summary}>
          <Text style={styles.summaryStrong}>{rows.length}</Text> {rows.length === 1 ? 'customer' : 'customers'}
          {totalOwed > 0 ? (
            <Text> · <Text style={styles.summaryOwed}>{formatNaira(totalOwed)}</Text> owed by {outstandingRows.length}</Text>
          ) : ' · nobody owes you'}
        </Text>
      </View>

      <ScrollView contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
        <View style={styles.list}>
          {filteredRows.map((row) => {
            const owes = Number(row.credit_balance || 0);
            const limit = Number(row.credit_limit || 0);
            const meta = [row.phone, row.business_name].filter((v) => v && String(v).trim()).join(' · ');
            return (
              <TouchableOpacity key={row.id} style={styles.row} onPress={() => openLedger(row)} activeOpacity={0.7}>
                <View style={styles.rowTop}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.customerName} numberOfLines={1}>
                      {row.name}
                      {row.is_blocked === 1 ? <Text style={styles.blockedTag}>  blocked</Text> : null}
                    </Text>
                    {meta ? <Text style={styles.customerMeta} numberOfLines={1}>{meta}</Text> : null}
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    {owes > 0 ? (
                      <Text style={styles.owes}>{formatNaira(owes)}</Text>
                    ) : (
                      <Text style={styles.owesNone}>Owes nothing</Text>
                    )}
                    {limit > 0 ? <Text style={styles.limit}>limit {formatNaira(limit)}</Text> : null}
                  </View>
                </View>
                <View style={styles.rowActions}>
                  {owes > 0 && (
                    <TouchableOpacity onPress={() => openPayment(row)} hitSlop={8} style={styles.rowActionPrimary}>
                      <Text style={styles.rowActionPrimaryText}>Record payment</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity onPress={() => openLedger(row)} hitSlop={8}>
                    <Text style={styles.rowAction}>History</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => openEdit(row)} hitSlop={8}>
                    <Text style={styles.rowAction}>Edit</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => toggleBlocked(row)} hitSlop={8}>
                    <Text style={styles.rowAction}>
                      {row.is_blocked === 1 ? 'Unblock' : 'Block'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>

        {filteredRows.length === 0 && (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{owingOnly ? 'Nobody owes you' : search ? 'No customer by that name' : 'No customers yet'}</Text>
            <Text style={styles.emptyText}>
              {owingOnly ? 'Credit sales show up here until they are paid.' : 'Customers are added when you name them on a sale, or with Add customer.'}
            </Text>
          </View>
        )}
      </ScrollView>

      <Modal visible={editOpen} transparent animationType="slide" onRequestClose={() => setEditOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBody}>
            <Text style={styles.modalTitle}>{form.id ? 'Edit customer' : 'Add a customer'}</Text>
            <TextInput style={styles.input} value={form.name} onChangeText={(v) => setForm((p) => ({ ...p, name: v }))} placeholder="Customer name" />
            <TextInput style={styles.input} value={form.phone} onChangeText={(v) => setForm((p) => ({ ...p, phone: v }))} placeholder="Phone (optional)" keyboardType="phone-pad" />
            <TextInput style={styles.input} value={form.businessName} onChangeText={(v) => setForm((p) => ({ ...p, businessName: v }))} placeholder="Their business (optional)" />
            <TextInput style={styles.input} value={form.address} onChangeText={(v) => setForm((p) => ({ ...p, address: v }))} placeholder="Address (optional)" />
            <TextInput style={styles.input} value={form.creditLimit} onChangeText={(v) => setForm((p) => ({ ...p, creditLimit: v }))} placeholder="Credit limit (0 for none)" keyboardType="numeric" />

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setEditOpen(false)}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={saveCustomer}>
                <Text style={styles.saveBtnText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={ledgerOpen} transparent animationType="slide" onRequestClose={() => setLedgerOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBody, { maxHeight: '80%' }]}>
            <Text style={styles.modalTitle}>{ledgerCustomerName}</Text>
            <Text style={styles.modalSub}>Every sale, payment and refund for this customer</Text>
            <ScrollView>
              {ledgerRows.map((entry) => (
                <TouchableOpacity
                  key={entry.id}
                  style={styles.ledgerItem}
                  activeOpacity={entry.reference_type === 'sale' && entry.reference_id ? 0.7 : 1}
                  onPress={() => {
                    if (entry.reference_type === 'sale' && entry.reference_id) {
                      setLedgerOpen(false);
                      navigation.navigate('SaleDetail', { saleId: entry.reference_id });
                    }
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.ledgerType}>{LEDGER_LABEL[entry.entry_type] || entry.entry_type}</Text>
                    <Text style={styles.ledgerMeta}>{formatWhen(entry.created_at)}{entry.reference_type === 'sale' && entry.reference_id ? ' · open sale' : ''}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[styles.ledgerAmount, Number(entry.balance_delta || 0) < 0 && { color: '#2F6529' }, Number(entry.balance_delta || 0) > 0 && { color: '#97301D' }]}>
                      {Number(entry.balance_delta || 0) > 0 ? '+' : Number(entry.balance_delta || 0) < 0 ? '−' : ''}{formatNaira(Math.abs(Number(entry.balance_delta || 0)) || Number(entry.amount || 0))}
                    </Text>
                    <Text style={styles.ledgerMeta}>owes {formatNaira(Number(entry.balance_after || 0))}</Text>
                  </View>
                  
                </TouchableOpacity>
              ))}
              {ledgerRows.length === 0 ? <Text style={styles.emptyText}>Nothing recorded yet.</Text> : null}
            </ScrollView>
            <TouchableOpacity style={[styles.saveBtn, { marginTop: 12 }]} onPress={() => setLedgerOpen(false)}>
              <Text style={styles.saveBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={paymentOpen} transparent animationType="slide" onRequestClose={() => setPaymentOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBody}>
            <Text style={styles.modalTitle}>{paymentCustomer ? `Payment from ${paymentCustomer.name}` : 'Record a payment'}</Text>
            <Text style={styles.customerMeta}>
              Owes {formatNaira(paymentOutstanding)}
            </Text>
            <TextInput
              style={styles.input}
              value={paymentAmount}
              onChangeText={handlePaymentAmountChange}
              placeholder="Amount paid"
              keyboardType="numeric"
            />
            {paymentOutstanding > 0 && (
              <Text style={styles.paymentHint}>Up to {formatNaira(paymentOutstanding)}</Text>
            )}
            <View style={styles.paymentMethodRow}>
              {(['Cash', 'Transfer', 'POS', 'Other'] as const).map((method) => (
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
            <TextInput
              style={styles.input}
              value={paymentNote}
              onChangeText={setPaymentNote}
              placeholder="Note (optional)"
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setPaymentOpen(false)}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={recordPayment}>
                <Text style={styles.saveBtnText}>Save payment</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F2F1EE' },
  title: { fontSize: 17, fontWeight: '700', color: '#151513', padding: 16 },
  subtitle: { color: '#75726C', paddingHorizontal: 16 },
  topBar: { backgroundColor: '#fff', paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, gap: 10, borderBottomWidth: 1, borderBottomColor: '#E1DFDA' },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F2F1EE', borderRadius: 6, paddingHorizontal: 12, minHeight: 44 },
  searchInput: { flex: 1, paddingVertical: 10, fontSize: 15, color: '#151513' },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  segment: { flexDirection: 'row', borderWidth: 1, borderColor: '#E1DFDA', borderRadius: 6, overflow: 'hidden' },
  segmentItem: { paddingHorizontal: 12, minHeight: 36, justifyContent: 'center', backgroundColor: '#fff' },
  segmentItemOn: { backgroundColor: '#151513' },
  segmentText: { fontSize: 13, fontWeight: '600', color: '#57544F', fontVariant: ['tabular-nums'] },
  segmentTextOn: { color: '#fff' },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#151513', borderRadius: 5, paddingHorizontal: 14, minHeight: 38 },
  addBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  summary: { fontSize: 13, color: '#75726C', fontVariant: ['tabular-nums'] },
  summaryStrong: { color: '#151513', fontWeight: '700' },
  summaryOwed: { color: '#97301D', fontWeight: '700' },
  listContent: { paddingBottom: 24, maxWidth: 900, width: '100%', alignSelf: 'center' },
  list: { backgroundColor: '#fff' },
  row: { paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#E1DFDA', gap: 8 },
  rowTop: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  customerName: { fontSize: 15, fontWeight: '700', color: '#151513' },
  blockedTag: { fontSize: 12, fontWeight: '600', color: '#97301D' },
  customerMeta: { marginTop: 2, fontSize: 12, color: '#75726C' },
  owes: { fontSize: 16, fontWeight: '700', color: '#97301D', fontVariant: ['tabular-nums'] },
  owesNone: { fontSize: 13, color: '#A3A09A' },
  limit: { fontSize: 11, color: '#75726C', marginTop: 1, fontVariant: ['tabular-nums'] },
  rowActions: { flexDirection: 'row', gap: 18, alignItems: 'center' },
  rowAction: { fontSize: 13, fontWeight: '600', color: '#57544F', paddingVertical: 4 },
  rowActionPrimary: { backgroundColor: '#151513', borderRadius: 5, paddingHorizontal: 10, paddingVertical: 6 },
  rowActionPrimaryText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  empty: { alignItems: 'center', padding: 40, gap: 4 },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: '#151513' },
  paymentMethodRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  paymentMethodChip: { borderWidth: 1, borderColor: '#E1DFDA', borderRadius: 5, paddingHorizontal: 12, minHeight: 36, justifyContent: 'center', backgroundColor: '#fff' },
  paymentMethodChipActive: { borderColor: '#151513', backgroundColor: '#151513' },
  paymentMethodChipText: { color: '#57544F', fontSize: 13, fontWeight: '600' },
  paymentMethodChipTextActive: { color: '#fff' },
  paymentHint: { marginTop: -6, marginBottom: 10, color: '#75726C', fontSize: 12 },
  input: { borderWidth: 1, borderColor: '#CBC8C1', borderRadius: 5, paddingHorizontal: 12, minHeight: 44, color: '#151513', marginBottom: 10, fontSize: 15 },
  emptyText: { color: '#75726C', textAlign: 'center', paddingVertical: 8, fontSize: 13 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(21,21,19,0.4)', justifyContent: 'center', padding: 16 },
  modalBody: { backgroundColor: '#fff', borderRadius: 8, padding: 18, maxWidth: 520, width: '100%', alignSelf: 'center' },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#151513', marginBottom: 4 },
  modalSub: { fontSize: 13, color: '#75726C', marginBottom: 12 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4 },
  cancelBtn: { borderWidth: 1, borderColor: '#E1DFDA', borderRadius: 5, paddingHorizontal: 14, minHeight: 42, justifyContent: 'center' },
  cancelBtnText: { color: '#151513', fontWeight: '600' },
  saveBtn: { backgroundColor: '#151513', borderRadius: 5, paddingHorizontal: 16, minHeight: 42, justifyContent: 'center', alignItems: 'center' },
  saveBtnText: { color: '#fff', fontWeight: '700' },
  ledgerItem: { flexDirection: 'row', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#E1DFDA' },
  ledgerType: { fontSize: 14, fontWeight: '700', color: '#151513' },
  ledgerAmount: { fontSize: 14, fontWeight: '700', color: '#151513', fontVariant: ['tabular-nums'] },
  ledgerMeta: { marginTop: 2, color: '#75726C', fontSize: 12, fontVariant: ['tabular-nums'] },
  ledgerLink: { marginTop: 4, color: '#151513', fontSize: 12, fontWeight: '700' },
  ledgerNote: { marginTop: 4, color: '#75726C', fontSize: 12 },
});
