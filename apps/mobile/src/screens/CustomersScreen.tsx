import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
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
  const outstandingFilterActive = route?.params?.filter === 'outstanding-credit';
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

  const filteredRows = (outstandingFilterActive && outstandingRows.length > 0 ? outstandingRows : rows).filter((row) => {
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
      if (outstandingFilterActive && nextBalance <= 0 && outstandingRows.length <= 1) {
        navigation.setParams({ filter: undefined });
      }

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
    <ScrollView style={styles.container} contentContainerStyle={{ padding: 16 }}>
      <Text style={styles.title}>Customers</Text>
      <Text style={styles.subtitle}>Manage customer profiles, limits, status, and ledger.</Text>

      {outstandingFilterActive && (
        <View style={styles.filterChip}>
          <Text style={styles.filterChipText}>
            {outstandingRows.length > 0 ? 'Showing customers with outstanding credit' : 'No outstanding credit left. Showing all customers'}
          </Text>
          <TouchableOpacity style={styles.filterChipClear} onPress={() => navigation.setParams({ filter: undefined })}>
            <Text style={styles.filterChipClearText}>Clear</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.card}>
        <TextInput
          style={styles.input}
          value={search}
          onChangeText={setSearch}
          placeholder="Search name, phone, business"
          placeholderTextColor="#94a3b8"
        />
        <TouchableOpacity style={styles.addBtn} onPress={openCreate}>
          <Text style={styles.addBtnText}>Add Customer</Text>
        </TouchableOpacity>
      </View>

      {filteredRows.map((row) => (
        <View key={row.id} style={styles.customerCard}>
          <View style={styles.customerHeader}>
            <Text style={styles.customerName}>{row.name}</Text>
            <Text style={[styles.statusBadge, row.is_blocked === 1 ? styles.statusBlocked : styles.statusActive]}>
              {row.is_blocked === 1 ? 'Blocked' : 'Active'}
            </Text>
          </View>
          <Text style={styles.customerMeta}>Phone: {row.phone || '-'}</Text>
          <Text style={styles.customerMeta}>Business: {row.business_name || '-'}</Text>
          <Text style={styles.customerMeta}>Credit limit: ₦{Number(row.credit_limit || 0).toLocaleString()}</Text>
          <Text style={[styles.customerMeta, Number(row.credit_balance || 0) > 0 && { color: '#b91c1c', fontWeight: '700' }]}>
            Balance: ₦{Number(row.credit_balance || 0).toLocaleString()}
          </Text>
          <Text style={styles.customerMeta}>Ledger entries: {row.ledger_entries}</Text>

          <View style={styles.actionsRow}>
            <TouchableOpacity style={styles.actionBtn} onPress={() => openLedger(row)}>
              <Text style={styles.actionBtnText}>Ledger</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.actionBtn} onPress={() => openPayment(row)}>
              <Text style={styles.actionBtnText}>Pay</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.actionBtn} onPress={() => openEdit(row)}>
              <Text style={styles.actionBtnText}>Edit</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.actionBtn, row.is_blocked === 1 ? styles.unblockBtn : styles.blockBtn]}
              onPress={() => toggleBlocked(row)}
            >
              <Text style={[styles.actionBtnText, { color: row.is_blocked === 1 ? '#0f766e' : '#b91c1c' }]}>
                {row.is_blocked === 1 ? 'Unblock' : 'Block'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ))}

      {filteredRows.length === 0 && (
        <View style={styles.card}>
          <Text style={styles.emptyText}>No customers found.</Text>
        </View>
      )}

      <Modal visible={editOpen} transparent animationType="slide" onRequestClose={() => setEditOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBody}>
            <Text style={styles.modalTitle}>{form.id ? 'Edit Customer' : 'Add Customer'}</Text>
            <TextInput style={styles.input} value={form.name} onChangeText={(v) => setForm((p) => ({ ...p, name: v }))} placeholder="Customer name" />
            <TextInput style={styles.input} value={form.phone} onChangeText={(v) => setForm((p) => ({ ...p, phone: v }))} placeholder="Phone" keyboardType="phone-pad" />
            <TextInput style={styles.input} value={form.businessName} onChangeText={(v) => setForm((p) => ({ ...p, businessName: v }))} placeholder="Business name" />
            <TextInput style={styles.input} value={form.address} onChangeText={(v) => setForm((p) => ({ ...p, address: v }))} placeholder="Address" />
            <TextInput style={styles.input} value={form.creditLimit} onChangeText={(v) => setForm((p) => ({ ...p, creditLimit: v }))} placeholder="Credit limit" keyboardType="numeric" />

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
            <Text style={styles.modalTitle}>Ledger: {ledgerCustomerName}</Text>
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
                  <Text style={styles.ledgerType}>{entry.entry_type}</Text>
                  <Text style={styles.ledgerMeta}>Amount: ₦{Number(entry.amount || 0).toLocaleString()}</Text>
                  <Text style={styles.ledgerMeta}>Delta: ₦{Number(entry.balance_delta || 0).toLocaleString()}</Text>
                  <Text style={styles.ledgerMeta}>Balance: ₦{Number(entry.balance_after || 0).toLocaleString()}</Text>
                  <Text style={styles.ledgerMeta}>{new Date(entry.created_at).toLocaleString()}</Text>
                  {entry.reference_type === 'sale' && entry.reference_id ? (
                    <Text style={styles.ledgerLink}>Open sale transaction</Text>
                  ) : null}
                  {entry.note ? <Text style={styles.ledgerNote}>{entry.note}</Text> : null}
                </TouchableOpacity>
              ))}
              {ledgerRows.length === 0 ? <Text style={styles.emptyText}>No ledger entries.</Text> : null}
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
            <Text style={styles.modalTitle}>Record Payment{paymentCustomer ? `: ${paymentCustomer.name}` : ''}</Text>
            <Text style={styles.customerMeta}>
              Outstanding: ₦{paymentOutstanding.toLocaleString()}
            </Text>
            <TextInput
              style={styles.input}
              value={paymentAmount}
              onChangeText={handlePaymentAmountChange}
              placeholder="Amount paid"
              keyboardType="numeric"
            />
            {paymentOutstanding > 0 && (
              <Text style={styles.paymentHint}>Maximum allowed: ₦{paymentOutstanding.toLocaleString()}</Text>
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
                <Text style={styles.saveBtnText}>Save Payment</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#eef3fb' },
  title: { fontSize: 24, fontWeight: '800', color: '#0f172a' },
  subtitle: { color: '#64748b', marginTop: 4, marginBottom: 12 },
  filterChip: {
    backgroundColor: '#eff6ff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  filterChipText: { color: '#1e3a8a', fontSize: 12, fontWeight: '600', flex: 1 },
  filterChipClear: { marginLeft: 10, backgroundColor: '#dbeafe', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  filterChipClearText: { color: '#1d4ed8', fontSize: 12, fontWeight: '700' },
  card: { backgroundColor: '#fff', borderRadius: 14, padding: 12, marginBottom: 12 },
  customerCard: { backgroundColor: '#fff', borderRadius: 14, padding: 12, marginBottom: 10 },
  customerHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  customerName: { fontSize: 16, fontWeight: '800', color: '#0f172a' },
  statusBadge: { fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  statusActive: { backgroundColor: '#dcfce7', color: '#166534' },
  statusBlocked: { backgroundColor: '#fee2e2', color: '#b91c1c' },
  customerMeta: { marginTop: 4, fontSize: 13, color: '#334155' },
  actionsRow: { marginTop: 10, flexDirection: 'row', gap: 8 },
  actionBtn: { backgroundColor: '#e2e8f0', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  actionBtnText: { color: '#0f172a', fontWeight: '700', fontSize: 12 },
  paymentMethodRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  paymentMethodChip: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#f8fafc' },
  paymentMethodChipActive: { borderColor: '#0b6ef9', backgroundColor: '#eaf2ff' },
  paymentMethodChipText: { color: '#334155', fontSize: 12, fontWeight: '600' },
  paymentMethodChipTextActive: { color: '#0b6ef9' },
  paymentHint: { marginTop: -6, marginBottom: 10, color: '#64748b', fontSize: 12 },
  blockBtn: { backgroundColor: '#fee2e2' },
  unblockBtn: { backgroundColor: '#ccfbf1' },
  input: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 10, color: '#0f172a', marginBottom: 10 },
  addBtn: { backgroundColor: '#0b6ef9', borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  addBtnText: { color: '#fff', fontWeight: '700' },
  emptyText: { color: '#64748b', textAlign: 'center', paddingVertical: 8 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.3)', justifyContent: 'center', padding: 16 },
  modalBody: { backgroundColor: '#fff', borderRadius: 16, padding: 14, maxWidth: 520, width: '100%', alignSelf: 'center' },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#0f172a', marginBottom: 10 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4 },
  cancelBtn: { backgroundColor: '#e2e8f0', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  cancelBtnText: { color: '#0f172a', fontWeight: '700' },
  saveBtn: { backgroundColor: '#0b6ef9', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, alignItems: 'center' },
  saveBtnText: { color: '#fff', fontWeight: '700' },
  ledgerItem: { borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10, padding: 10, marginBottom: 8 },
  ledgerType: { fontSize: 13, fontWeight: '800', color: '#0f172a' },
  ledgerMeta: { marginTop: 2, color: '#334155', fontSize: 12 },
  ledgerLink: { marginTop: 4, color: '#2563eb', fontSize: 12, fontWeight: '700' },
  ledgerNote: { marginTop: 4, color: '#64748b', fontSize: 12 },
});
