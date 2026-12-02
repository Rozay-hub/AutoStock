import React, { useState, useCallback, useEffect } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity, Alert, Switch, useWindowDimensions,
} from 'react-native';
import { useAuth } from '../context/AuthContext';
import { query, run, getOne, getLowStockThreshold, runningLowRange } from '../lib/db';
import { emitBusinessUpdated, emitPaymentDetailsUpdated, emitSettingsUpdated } from '../lib/sync-events';

interface BusinessData {
  name: string;
  address_street: string;
  phone: string;
  email: string;
}

interface PaymentDetailsData {
  bank_name: string;
  account_number: string;
  account_name: string;
}

export function BusinessSettingsScreen() {
  const { businessId } = useAuth();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const [business, setBusiness] = useState<BusinessData>({ name: '', address_street: '', phone: '', email: '' });
  const [payment, setPayment] = useState<PaymentDetailsData>({ bank_name: '', account_number: '', account_name: '' });
  const [saving, setSaving] = useState(false);
  const [allowOversell, setAllowOversell] = useState(false);
  const [savedLowStock, setSavedLowStock] = useState(2);
  const [lowStockDraft, setLowStockDraft] = useState('2');
  const [initialBusiness, setInitialBusiness] = useState<BusinessData>({ name: '', address_street: '', phone: '', email: '' });
  const [initialPayment, setInitialPayment] = useState<PaymentDetailsData>({ bank_name: '', account_number: '', account_name: '' });

  const loadData = useCallback(() => {
    if (!businessId) return;

    // Load business
    const biz = getOne<{ name: string; address_street: string; phone: string; email: string; allow_oversell: number }>(
      'SELECT name, address_street, phone, email, allow_oversell FROM businesses WHERE id = ?',
      [businessId]
    );
    if (biz) {
      setAllowOversell(biz.allow_oversell === 1);
      const level = getLowStockThreshold(businessId);
      setSavedLowStock(level);
      setLowStockDraft(String(level));
    }
    if (biz) {
      const nextBusiness = {
        name: biz.name || '',
        address_street: biz.address_street || '',
        phone: biz.phone || '',
        email: biz.email || '',
      };
      setBusiness(nextBusiness);
      setInitialBusiness(nextBusiness);
    }

    // Load payment details
    const pd = getOne<{ bank_name: string; account_number: string; account_name: string }>(
      'SELECT bank_name, account_number, account_name FROM payment_details WHERE business_id = ?',
      [businessId]
    );
    if (pd) {
      const nextPayment = {
        bank_name: pd.bank_name || '',
        account_number: pd.account_number || '',
        account_name: pd.account_name || '',
      };
      setPayment(nextPayment);
      setInitialPayment(nextPayment);
    }
  }, [businessId]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleSave = () => {
    if (!businessId) return;
    if (!business.name.trim()) {
      Alert.alert('Validation', 'Business name is required');
      return;
    }

    setSaving(true);
    try {
      // Update business
      run(
        `UPDATE businesses SET name = ?, address_street = ?, phone = ?, email = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [business.name.trim(), business.address_street.trim(), business.phone.trim(), business.email.trim(), businessId]
      );

      const nextBusiness = {
        name: business.name.trim(),
        address_street: business.address_street.trim(),
        phone: business.phone.trim(),
        email: business.email.trim(),
      };

      const changed =
        nextBusiness.name !== initialBusiness.name ||
        nextBusiness.address_street !== initialBusiness.address_street ||
        nextBusiness.phone !== initialBusiness.phone ||
        nextBusiness.email !== initialBusiness.email;

      if (changed) {
        emitBusinessUpdated({
          businessId,
          name: nextBusiness.name,
          addressStreet: nextBusiness.address_street,
          phone: nextBusiness.phone,
          email: nextBusiness.email,
          updatedAt: new Date().toISOString(),
        });
        setInitialBusiness(nextBusiness);
      }

      const nextPayment = {
        bank_name: payment.bank_name.trim(),
        account_number: payment.account_number.trim(),
        account_name: payment.account_name.trim(),
      };

      const paymentChanged =
        nextPayment.bank_name !== initialPayment.bank_name ||
        nextPayment.account_number !== initialPayment.account_number ||
        nextPayment.account_name !== initialPayment.account_name;

      if (paymentChanged) {
        run(
          `INSERT OR REPLACE INTO payment_details (
            id, business_id, bank_name, account_number, account_name, notes, created_at, updated_at
          ) VALUES (
            COALESCE((SELECT id FROM payment_details WHERE business_id = ?), ?),
            ?, ?, ?, ?, COALESCE((SELECT notes FROM payment_details WHERE business_id = ?), ''),
            COALESCE((SELECT created_at FROM payment_details WHERE business_id = ?), CURRENT_TIMESTAMP),
            CURRENT_TIMESTAMP
          )`,
          [
            businessId,
            `pd-${businessId}`,
            businessId,
            nextPayment.bank_name,
            nextPayment.account_number,
            nextPayment.account_name,
            businessId,
            businessId,
          ]
        );
        emitPaymentDetailsUpdated({
          businessId,
          bankName: nextPayment.bank_name,
          accountNumber: nextPayment.account_number,
          accountName: nextPayment.account_name,
        });
        setInitialPayment(nextPayment);
      }

      Alert.alert('Saved', 'Business settings updated successfully');
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={[styles.container, isTablet && styles.containerTablet]}>
      {/* Business Info Section */}
      <Text style={styles.sectionTitle}>BUSINESS INFO</Text>
      <View style={styles.card}>
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>🏪 Business Name</Text>
          <TextInput
            style={styles.input}
            value={business.name}
            onChangeText={(t) => setBusiness((prev) => ({ ...prev, name: t }))}
            placeholder="Enter business name"
            placeholderTextColor="#A3A09A"
          />
        </View>
        <View style={styles.fieldDivider} />
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>📍 Address</Text>
          <TextInput
            style={styles.input}
            value={business.address_street}
            onChangeText={(t) => setBusiness((prev) => ({ ...prev, address_street: t }))}
            placeholder="Enter address"
            placeholderTextColor="#A3A09A"
          />
        </View>
        <View style={styles.fieldDivider} />
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>📱 Phone</Text>
          <TextInput
            style={styles.input}
            value={business.phone}
            onChangeText={(t) => setBusiness((prev) => ({ ...prev, phone: t }))}
            placeholder="Enter phone number"
            placeholderTextColor="#A3A09A"
            keyboardType="phone-pad"
          />
        </View>
        <View style={styles.fieldDivider} />
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>📧 Email</Text>
          <TextInput
            style={styles.input}
            value={business.email}
            onChangeText={(t) => setBusiness((prev) => ({ ...prev, email: t }))}
            placeholder="Enter email address"
            placeholderTextColor="#A3A09A"
            keyboardType="email-address"
            autoCapitalize="none"
          />
        </View>
      </View>

      {/* Payment Details Section */}
      <Text style={styles.sectionTitle}>PAYMENT DETAILS (FOR RECEIPTS)</Text>
      <View style={styles.card}>
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>🏦 Bank Name</Text>
          <TextInput
            style={styles.input}
            value={payment.bank_name}
            onChangeText={(t) => setPayment((prev) => ({ ...prev, bank_name: t }))}
            placeholder="e.g. First Bank, GTBank"
            placeholderTextColor="#A3A09A"
          />
        </View>
        <View style={styles.fieldDivider} />
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>🔢 Account Number</Text>
          <TextInput
            style={styles.input}
            value={payment.account_number}
            onChangeText={(t) => setPayment((prev) => ({ ...prev, account_number: t }))}
            placeholder="Enter account number"
            placeholderTextColor="#A3A09A"
            keyboardType="numeric"
          />
        </View>
        <View style={styles.fieldDivider} />
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>👤 Account Name</Text>
          <TextInput
            style={styles.input}
            value={payment.account_name}
            onChangeText={(t) => setPayment((prev) => ({ ...prev, account_name: t }))}
            placeholder="Enter account name"
            placeholderTextColor="#A3A09A"
          />
        </View>
      </View>

      {/* Inventory Policy */}
      <Text style={styles.sectionTitle}>INVENTORY POLICY</Text>
      <View style={styles.card}>
        <View style={[styles.fieldGroup, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
          <View style={{ flex: 1, marginRight: 12 }}>
            <Text style={[styles.fieldLabel, { marginBottom: 2 }]}>Allow oversell</Text>
            <Text style={{ fontSize: 12, color: '#A3A09A' }}>Permit sales when stock is zero or negative</Text>
          </View>
          <Switch
            value={allowOversell}
            onValueChange={(val) => {
              if (!businessId) return;
              run('UPDATE businesses SET allow_oversell = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [val ? 1 : 0, businessId]);
              emitSettingsUpdated({ businessId, allowOversell: val });
              setAllowOversell(val);
            }}
            trackColor={{ false: '#CBC8C1', true: '#CBC8C1' }}
            thumbColor={allowOversell ? '#151513' : '#f4f3f4'}
          />
        </View>
      </View>

      <Text style={styles.sectionTitle}>RUNNING LOW</Text>
      <View style={styles.card}>
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>Running low at</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <TextInput
              style={[styles.input, { width: 96, textAlign: 'right' }]}
              value={lowStockDraft}
              onChangeText={(t) => setLowStockDraft(t.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              maxLength={4}
              accessibilityLabel="Running low at, pieces or fewer"
            />
            <Text style={{ fontSize: 14, color: '#57544F' }}>pieces or fewer</Text>
          </View>
          <Text style={{ fontSize: 12, color: '#75726C', marginTop: 6 }}>
            A size with {runningLowRange(Number(lowStockDraft) >= 1 ? Number(lowStockDraft) : 2)} shows as running low on every device in the shop.
          </Text>
          <TouchableOpacity
            style={[styles.saveBtn, { marginTop: 12 }, !(Number(lowStockDraft) >= 1 && Number(lowStockDraft) !== savedLowStock) && { opacity: 0.45 }]}
            disabled={!(Number(lowStockDraft) >= 1 && Number(lowStockDraft) !== savedLowStock)}
            onPress={() => {
              if (!businessId) return;
              const value = Math.round(Number(lowStockDraft));
              run('UPDATE businesses SET low_stock_threshold = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [value, businessId]);
              emitSettingsUpdated({ businessId, lowStockThreshold: value });
              setSavedLowStock(value);
              Alert.alert('Saved', `Sizes with ${runningLowRange(value)} now show as running low.`);
            }}
            activeOpacity={0.7}
          >
            <Text style={styles.saveBtnText}>Save running-low level</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Save Button */}
      <TouchableOpacity
        style={[styles.saveBtn, saving && { opacity: 0.7 }]}
        onPress={handleSave}
        disabled={saving}
        activeOpacity={0.7}
      >
        <Text style={styles.saveBtnText}>{saving ? 'Saving...' : 'Save Changes'}</Text>
      </TouchableOpacity>

      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#F2F1EE' },
  container: { padding: 16, paddingBottom: 32 },
  containerTablet: { maxWidth: 500, alignSelf: 'center' as const, width: '100%', paddingHorizontal: 24 },
  sectionTitle: {
    fontSize: 11, fontWeight: '700', color: '#75726C', letterSpacing: 1.2,
    marginBottom: 8, marginLeft: 4, marginTop: 20,
  },
  card: {
    backgroundColor: '#fff', borderRadius: 6, overflow: 'hidden',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  fieldGroup: { paddingHorizontal: 16, paddingVertical: 14 },
  fieldDivider: { height: 1, backgroundColor: '#F2F1EE', marginHorizontal: 16 },
  fieldLabel: { fontSize: 12, fontWeight: '600', color: '#75726C', marginBottom: 8 },
  input: {
    fontSize: 15, fontWeight: '500', color: '#151513', padding: 0,
  },
  saveBtn: {
    backgroundColor: '#151513', borderRadius: 6, paddingVertical: 16, alignItems: 'center',
    marginTop: 28,
    shadowColor: '#151513', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 3,
  },
  saveBtnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
});
