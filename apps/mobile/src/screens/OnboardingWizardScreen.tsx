import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView,
  Alert, KeyboardAvoidingView, Platform, ActivityIndicator, useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { run, getOne, query as dbQuery, generateUUID } from '../lib/db';
import {
  emitProductCreated, emitProductVariantCreated, emitInventoryMovement,
  emitSaleCreated, emitCustomerCreated, emitBusinessUpdated, emitSettingsUpdated,
} from '../lib/sync-events';
import { syncNow, getSyncStatus } from '../lib/sync-engine';
import { colorTokens } from '../theme/tokens';
import { formatNaira } from '../lib/currency';

const STEPS = ['Welcome', 'Business', 'Product', 'Customer', 'Sale', 'Sync', 'Backup'];

export function OnboardingWizardScreen({ navigation, onComplete }: any) {
  const { user, businessId, businessName, logout } = useAuth();
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);

  // Business
  const [bizName, setBizName] = useState(businessName || '');
  const [allowOversell, setAllowOversell] = useState(false);

  // Product
  const [prodName, setProdName] = useState('');
  const [prodType, setProdType] = useState<'main' | 'conrod' | 'other'>('main');
  const [engineType, setEngineType] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodCost, setProdCost] = useState('');
  const [prodStock, setProdStock] = useState('');
  const [createdProductId, setCreatedProductId] = useState<string | null>(null);
  const [createdProductName, setCreatedProductName] = useState('');
  const [createdVariants, setCreatedVariants] = useState<Array<{ variantId: string; label: string }>>([]);

  // Customer
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [createdCustomerId, setCreatedCustomerId] = useState<string | null>(null);

  // Sale
  const [saleQty, setSaleQty] = useState('1');
  const [salePrice, setSalePrice] = useState('');
  const [salePaid, setSalePaid] = useState('');
  const [saleComplete, setSaleComplete] = useState(false);

  // Backup
  const [backupDone, setBackupDone] = useState(false);

  const userId = user?.id || '';

  useEffect(() => {
    if (businessId) {
      const row = getOne<{ allow_oversell: number }>('SELECT allow_oversell FROM businesses WHERE id = ?', [businessId]);
      setAllowOversell(row?.allow_oversell === 1);
    }
  }, [businessId]);

  const next = () => setStep((s) => Math.min(s + 1, 6));
  const prev = () => setStep((s) => Math.max(s - 1, 0));

  const handleSaveBusiness = () => {
    if (!businessId) return;
    setSaving(true);
    try {
      run('UPDATE businesses SET name = ?, allow_oversell = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [bizName, allowOversell ? 1 : 0, businessId]);
      const now = new Date().toISOString();
      emitBusinessUpdated({ businessId, name: bizName, updatedAt: now });
      emitSettingsUpdated({ businessId, allowOversell, updatedAt: now });
      next();
    } catch (e: any) {
      Alert.alert('Error', e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateProduct = () => {
    if (!prodName.trim()) { Alert.alert('Error', 'Product name is required'); return; }
    const initialQty = parseInt(prodStock) || 0;
    if (initialQty <= 0) { Alert.alert('Error', 'Initial stock must be at least 1'); return; }
    if (!businessId) return;

    setSaving(true);
    try {
      const productId = generateUUID();
      const price = parseFloat(prodPrice) || 0;
      const costPrice = parseFloat(prodCost) || 0;
      const now = new Date().toISOString();

      // Engine type
      let engineTypeId: string | null = null;
      if (engineType.trim()) {
        const existing = getOne<{ id: string }>(
          'SELECT id FROM engine_types WHERE business_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?)) AND is_active = 1',
          [businessId, engineType]
        );
        if (existing) {
          engineTypeId = existing.id;
        } else {
          engineTypeId = generateUUID();
          run('INSERT INTO engine_types (id, business_id, name, is_active, created_at) VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)',
            [engineTypeId, businessId, engineType.trim()]);
        }
      }

      run('INSERT INTO products (id, business_id, engine_type_id, name, type, price, cost_price, quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [productId, businessId, engineTypeId, prodName.trim(), prodType, price, costPrice, initialQty]);

      // Variants
      const labels = dbQuery<{ label: string; numeric_value: number | null }>(
        `SELECT label, numeric_value FROM business_variant_labels WHERE business_id = ? AND is_active = 1
         ORDER BY CASE label WHEN 'STD' THEN 0 WHEN '0.25' THEN 1 WHEN '0.50' THEN 2 WHEN '0.75' THEN 3 WHEN '1.00' THEN 4 ELSE 10 END`,
        [businessId]
      );
      const variantRows = labels.length ? labels : [{ label: 'STD', numeric_value: null }];
      const variants: Array<{ variantId: string; label: string }> = [];

      for (const row of variantRows) {
        const variantId = generateUUID();
        const qty = row.label === 'STD' ? initialQty : 0;
        run('INSERT OR IGNORE INTO product_variants (variant_id, business_id, product_id, label, numeric_value, price_override, quantity, is_active) VALUES (?, ?, ?, ?, ?, NULL, ?, 1)',
          [variantId, businessId, productId, row.label, row.numeric_value ?? null, qty]);
        variants.push({ variantId, label: row.label });
      }

      // Opening stock batch
      if (initialQty > 0) {
        run('INSERT INTO inventory_batches (id, business_id, product_id, qty_added, qty_remaining, unit_cost) VALUES (?, ?, ?, ?, ?, ?)',
          [generateUUID(), businessId, productId, initialQty, initialQty, costPrice]);
      }

      // Sync events
      emitProductCreated({
        productId, businessId, engineTypeId,
        name: prodName.trim(), type: prodType,
        price, costPrice, quantity: initialQty,
        isActive: true, createdAt: now,
      });
      for (const v of variants) {
        emitProductVariantCreated({
          variantId: v.variantId, businessId, productId,
          label: v.label, numericValue: null,
          priceOverride: null, quantity: v.label === 'STD' ? initialQty : 0,
          isActive: true, createdAt: now,
        });
      }
      if (initialQty > 0) {
        const stdVariant = variants.find((v) => v.label === 'STD');
        emitInventoryMovement({
          businessId, movementId: generateUUID(), productId,
          variantId: stdVariant?.variantId || null, variantLabel: 'STD',
          qtyDelta: initialQty, unitCost: costPrice,
          reason: 'stock_in', note: 'Opening stock from onboarding',
          performedByUserId: userId, createdAt: now,
        });
      }

      setCreatedProductId(productId);
      setCreatedProductName(prodName.trim());
      setCreatedVariants(variants);
      setSalePrice(prodPrice);
      next();
    } catch (e: any) {
      Alert.alert('Error', e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCustomer = () => {
    if (!custName.trim()) { next(); return; }
    if (!businessId) return;

    setSaving(true);
    try {
      const customerId = generateUUID();
      const now = new Date().toISOString();
      run('INSERT INTO customers (id, business_id, name, phone, is_active, is_blocked, credit_limit, credit_balance, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 0, 0, 0, ?, ?)',
        [customerId, businessId, custName.trim(), custPhone.trim() || null, now, now]);
      emitCustomerCreated({ customerId, businessId, name: custName.trim(), phone: custPhone.trim() || null, creditLimit: 0, createdAt: now });
      setCreatedCustomerId(customerId);
      next();
    } catch (e: any) {
      Alert.alert('Error', e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleRecordSale = () => {
    if (!createdProductId || !businessId) return;
    const qty = parseInt(saleQty) || 1;
    const unitPrice = parseFloat(salePrice) || 0;
    if (unitPrice <= 0) { Alert.alert('Error', 'Price is required'); return; }

    setSaving(true);
    try {
      const saleId = generateUUID();
      const saleItemId = generateUUID();
      const now = new Date().toISOString();
      const lineTotal = qty * unitPrice;
      const paidNow = parseFloat(salePaid) || lineTotal;
      const stdVariant = createdVariants.find((v) => v.label === 'STD');
      const costRow = getOne<{ cost_price: number }>('SELECT cost_price FROM products WHERE id = ?', [createdProductId]);
      const unitCost = costRow?.cost_price || 0;
      const costTotal = unitCost * qty;
      const profitTotal = lineTotal - costTotal;

      run(
        `INSERT INTO sales (id, business_id, customer_id, customer_name, subtotal, total, status, payment_method, created_by, created_by_name, created_by_role, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'COMPLETED', 'Cash', ?, ?, ?, NULL, ?)`,
        [saleId, businessId, createdCustomerId, custName.trim() || null, lineTotal, lineTotal, userId, user?.full_name || '', user?.role || 'owner', now]
      );

      run(
        `INSERT INTO sale_items (id, sale_id, product_id, set_id, variant_id, quantity, unit_price, subtotal, cost_total, profit_total, item_name, created_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [saleItemId, saleId, createdProductId, stdVariant?.variantId || null, qty, unitPrice, lineTotal, costTotal, profitTotal, createdProductName, now]
      );

      run('UPDATE products SET quantity = quantity - ? WHERE id = ?', [qty, createdProductId]);
      if (stdVariant) {
        run('UPDATE product_variants SET quantity = quantity - ? WHERE variant_id = ?', [qty, stdVariant.variantId]);
      }

      const maxInvoice = getOne<{ max_num: number }>('SELECT COALESCE(MAX(invoice_number), 0) AS max_num FROM invoices WHERE business_id = ?', [businessId]);
      const nextNum = (maxInvoice?.max_num || 0) + 1;
      run('INSERT INTO invoices (id, business_id, sale_id, invoice_number, created_at) VALUES (?, ?, ?, ?, ?)',
        [generateUUID(), businessId, saleId, nextNum, now]);

      emitSaleCreated({
        saleId, businessId,
        customerId: createdCustomerId || undefined,
        soldByUserId: userId, soldByRole: user?.role || 'owner',
        soldByName: user?.full_name || '',
        customerName: custName.trim() || null,
        createdAt: now, paymentMethod: 'Cash',
        subtotal: lineTotal, discount: 0, total: lineTotal,
        items: [{
          productId: createdProductId,
          variantId: stdVariant?.variantId || null,
          variantLabel: 'STD',
          name: createdProductName,
          qty, unitPrice, lineTotal,
          costTotal, profitTotal, type: 'product',
        }],
      });

      emitInventoryMovement({
        businessId, movementId: generateUUID(), productId: createdProductId,
        variantId: stdVariant?.variantId || null, variantLabel: 'STD',
        qtyDelta: -qty, reason: 'stock_out_sale',
        note: `Sale #${nextNum}`, performedByUserId: userId, createdAt: now,
      });

      if (paidNow < lineTotal && createdCustomerId) {
        const balance = lineTotal - paidNow;
        run('UPDATE customers SET credit_balance = credit_balance + ? WHERE id = ?', [balance, createdCustomerId]);
      }

      setSaleComplete(true);
      next();
    } catch (e: any) {
      Alert.alert('Error', e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleComplete = () => {
    if (!businessId) return;
    run('UPDATE businesses SET onboarding_complete = 1 WHERE id = ?', [businessId]);
    if (onComplete) {
      onComplete();
    }
  };

  const renderProgressBar = () => (
    <View style={styles.progressRow}>
      {STEPS.map((_, i) => (
        <View key={i} style={[styles.progressDot, i <= step && styles.progressDotActive]} />
      ))}
    </View>
  );

  const renderBtn = (label: string, onPress: () => void, opts?: { loading?: boolean; secondary?: boolean; disabled?: boolean }) => (
    <TouchableOpacity
      style={[styles.btn, opts?.secondary && styles.btnSecondary, opts?.disabled && styles.btnDisabled]}
      onPress={onPress}
      disabled={opts?.loading || opts?.disabled}
      activeOpacity={0.8}
    >
      {opts?.loading ? (
        <ActivityIndicator size="small" color="#fff" />
      ) : (
        <Text style={[styles.btnText, opts?.secondary && styles.btnTextSecondary]}>{label}</Text>
      )}
    </TouchableOpacity>
  );

  const renderStep0 = () => (
    <View style={styles.centerContent}>
      <View style={styles.iconCircle}>
        <Text style={styles.iconEmoji}>⚡</Text>
      </View>
      <Text style={styles.heading}>Welcome to AutoStock</Text>
      <Text style={styles.body}>
        AutoStock works offline. Your data is saved locally and syncs automatically when internet returns.
      </Text>
      {renderBtn('Start Setup', next)}
    </View>
  );

  const renderStep1 = () => (
    <View style={styles.stepContent}>
      <Text style={styles.heading}>Business Basics</Text>
      <Text style={styles.subHeading}>Confirm your business details.</Text>
      <Text style={styles.label}>Business Name</Text>
      <TextInput style={styles.input} value={bizName} onChangeText={setBizName} placeholder="Business name" />
      <TouchableOpacity style={styles.checkRow} onPress={() => setAllowOversell(!allowOversell)}>
        <View style={[styles.checkbox, allowOversell && styles.checkboxChecked]}>
          {allowOversell && <Text style={styles.checkmark}>✓</Text>}
        </View>
        <Text style={styles.checkLabel}>Allow selling when stock is zero</Text>
      </TouchableOpacity>
      <View style={styles.infoBox}>
        <Text style={styles.infoText}>Currency: NGN (Nigerian Naira)</Text>
      </View>
      <View style={styles.btnRow}>
        {renderBtn('Back', prev, { secondary: true })}
        {renderBtn('Save & Continue', handleSaveBusiness, { loading: saving })}
      </View>
    </View>
  );

  const renderStep2 = () => (
    <View style={styles.stepContent}>
      <Text style={styles.heading}>Add Your First Product</Text>
      {createdProductId ? (
        <View style={styles.successBox}>
          <Text style={styles.successText}>Product created: {createdProductName}</Text>
          <Text style={styles.successSub}>Stock added: {prodStock} units</Text>
        </View>
      ) : (
        <>
          <Text style={styles.label}>Product Name</Text>
          <TextInput style={styles.input} value={prodName} onChangeText={setProdName} placeholder="e.g. 4HF1 Piston" />
          <Text style={styles.label}>Engine Type</Text>
          <TextInput style={styles.input} value={engineType} onChangeText={setEngineType} placeholder="e.g. 4HF1" />
          <View style={styles.row}>
            <View style={styles.half}>
              <Text style={styles.label}>Selling Price</Text>
              <TextInput style={styles.input} value={prodPrice} onChangeText={setProdPrice} placeholder="0" keyboardType="numeric" />
            </View>
            <View style={styles.half}>
              <Text style={styles.label}>Cost Price</Text>
              <TextInput style={styles.input} value={prodCost} onChangeText={setProdCost} placeholder="0" keyboardType="numeric" />
            </View>
          </View>
          <Text style={styles.label}>Initial Stock (STD)</Text>
          <TextInput style={styles.input} value={prodStock} onChangeText={setProdStock} placeholder="e.g. 10" keyboardType="numeric" />
        </>
      )}
      <View style={styles.btnRow}>
        {renderBtn('Back', prev, { secondary: true })}
        {createdProductId
          ? renderBtn('Continue', next)
          : renderBtn('Add Product', handleCreateProduct, { loading: saving })}
      </View>
    </View>
  );

  const renderStep3 = () => (
    <View style={styles.stepContent}>
      <Text style={styles.heading}>Add First Customer</Text>
      <Text style={styles.subHeading}>Optional — you can add customers later.</Text>
      {createdCustomerId ? (
        <View style={styles.successBox}>
          <Text style={styles.successText}>Customer added: {custName}</Text>
        </View>
      ) : (
        <>
          <Text style={styles.label}>Customer Name</Text>
          <TextInput style={styles.input} value={custName} onChangeText={setCustName} placeholder="e.g. Emeka Motors" />
          <Text style={styles.label}>Phone (optional)</Text>
          <TextInput style={styles.input} value={custPhone} onChangeText={setCustPhone} placeholder="08012345678" keyboardType="phone-pad" />
        </>
      )}
      <View style={styles.btnRow}>
        {renderBtn('Back', prev, { secondary: true })}
        {createdCustomerId
          ? renderBtn('Continue', next)
          : renderBtn(custName.trim() ? 'Add Customer' : 'Skip', handleCreateCustomer, { loading: saving })}
      </View>
    </View>
  );

  const renderStep4 = () => (
    <View style={styles.stepContent}>
      <Text style={styles.heading}>Record First Sale</Text>
      <Text style={styles.subHeading}>Optional — you can skip this step.</Text>
      {saleComplete ? (
        <>
          <View style={styles.successBox}>
            <Text style={styles.successText}>Sale recorded!</Text>
            <Text style={styles.successSub}>Stock updated automatically.</Text>
          </View>
          <View style={styles.row}>
            <View style={[styles.half, styles.statBox, { backgroundColor: '#EFF6FF' }]}>
              <Text style={styles.statLabel}>Revenue</Text>
              <Text style={styles.statValue}>{formatNaira((parseInt(saleQty) || 1) * (parseFloat(salePrice) || 0))}</Text>
            </View>
            <View style={[styles.half, styles.statBox, { backgroundColor: '#FFFBEB' }]}>
              <Text style={styles.statLabel}>Stock Left</Text>
              <Text style={styles.statValue}>{(parseInt(prodStock) || 0) - (parseInt(saleQty) || 1)}</Text>
            </View>
          </View>
        </>
      ) : (
        <>
          <View style={styles.infoBox}>
            <Text style={styles.infoText}>Product: {createdProductName}</Text>
          </View>
          <View style={styles.row}>
            <View style={styles.half}>
              <Text style={styles.label}>Quantity</Text>
              <TextInput style={styles.input} value={saleQty} onChangeText={setSaleQty} keyboardType="numeric" />
            </View>
            <View style={styles.half}>
              <Text style={styles.label}>Unit Price</Text>
              <TextInput style={styles.input} value={salePrice} onChangeText={setSalePrice} keyboardType="numeric" />
            </View>
          </View>
          <Text style={styles.label}>Amount Paid</Text>
          <TextInput style={styles.input} value={salePaid} onChangeText={setSalePaid}
            placeholder="Leave blank for full payment" keyboardType="numeric" />
        </>
      )}
      <View style={styles.btnRow}>
        {renderBtn('Back', prev, { secondary: true })}
        {saleComplete
          ? renderBtn('Continue', next)
          : (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {renderBtn('Skip', next, { secondary: true })}
              {renderBtn('Record Sale', handleRecordSale, { loading: saving })}
            </View>
          )}
      </View>
    </View>
  );

  const renderStep5 = () => {
    const status = getSyncStatus();
    return (
      <View style={styles.stepContent}>
        <Text style={styles.heading}>Sync & Offline Mode</Text>
        <View style={styles.infoBox}>
          <View style={styles.syncRow}>
            <View style={[styles.dot, { backgroundColor: colorTokens.success }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.syncLabel}>Online</Text>
              <Text style={styles.syncDesc}>Data syncs automatically to the cloud.</Text>
            </View>
          </View>
          <View style={styles.syncRow}>
            <View style={[styles.dot, { backgroundColor: colorTokens.warning }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.syncLabel}>Offline</Text>
              <Text style={styles.syncDesc}>Keep selling. Everything syncs when internet returns.</Text>
            </View>
          </View>
        </View>
        <View style={styles.statusCard}>
          <Text style={styles.statusLabel}>Current: {status.isOnline ? 'Online' : 'Offline'}</Text>
          {status.pendingCount > 0 && (
            <Text style={styles.statusSub}>{status.pendingCount} events pending</Text>
          )}
        </View>
        {status.isOnline && status.pendingCount > 0 &&
          renderBtn('Sync Now', () => syncNow({ reason: 'manual' }), { secondary: true })}
        <View style={styles.btnRow}>
          {renderBtn('Back', prev, { secondary: true })}
          {renderBtn('Continue', next)}
        </View>
      </View>
    );
  };

  const renderStep6 = () => (
    <View style={styles.stepContent}>
      <Text style={styles.heading}>Backup Your Data</Text>
      <View style={[styles.infoBox, { backgroundColor: '#FFFBEB', borderColor: '#FCD34D' }]}>
        <Text style={{ color: '#92400E', fontSize: 14, fontWeight: '600' }}>
          Internet can be unreliable. Backups protect your records.
        </Text>
      </View>
      {backupDone ? (
        <View style={styles.successBox}>
          <Text style={styles.successText}>Backup reminder set!</Text>
        </View>
      ) : (
        <>
          {renderBtn('Remind Me Later', () => {
            if (businessId) {
              const snooze = new Date();
              snooze.setDate(snooze.getDate() + 7);
              run('UPDATE businesses SET backup_nag_snooze_until = ? WHERE id = ?', [snooze.toISOString(), businessId]);
            }
            setBackupDone(true);
          })}
        </>
      )}
      <View style={[styles.btnRow, { marginTop: 24 }]}>
        {renderBtn('Back', prev, { secondary: true })}
        {renderBtn('Go to Dashboard', handleComplete)}
      </View>
    </View>
  );

  const steps = [renderStep0, renderStep1, renderStep2, renderStep3, renderStep4, renderStep5, renderStep6];
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={[styles.scrollContent, isTablet && styles.scrollContentTablet]}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.brand}>AutoStock</Text>
          {step > 0 && renderProgressBar()}
          <View style={[styles.card, isTablet && styles.cardTablet]}>
            {steps[step]()}
          </View>
          {step > 0 && (
            <Text style={styles.stepIndicator}>Step {step} of {STEPS.length - 1}</Text>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#EFF6FF' },
  scrollContent: { padding: 20, paddingBottom: 40 },
  scrollContentTablet: { alignItems: 'center', paddingHorizontal: 40 },
  brand: { fontSize: 24, fontWeight: '700', color: colorTokens.brandPrimary, textAlign: 'center', marginBottom: 16 },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 20, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 8, elevation: 3 },
  cardTablet: { width: '100%', maxWidth: 600, alignSelf: 'center' },
  progressRow: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginBottom: 16 },
  progressDot: { width: 28, height: 4, borderRadius: 2, backgroundColor: '#E2E8F0' },
  progressDotActive: { backgroundColor: colorTokens.brandPrimary },
  centerContent: { alignItems: 'center', paddingVertical: 20 },
  iconCircle: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#DBEAFE', alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  iconEmoji: { fontSize: 28 },
  heading: { fontSize: 20, fontWeight: '700', color: colorTokens.textPrimary, marginBottom: 8 },
  subHeading: { fontSize: 14, color: colorTokens.textMuted, marginBottom: 16 },
  body: { fontSize: 14, color: colorTokens.textMuted, textAlign: 'center', marginBottom: 24, lineHeight: 20 },
  stepContent: { paddingVertical: 4 },
  label: { fontSize: 13, fontWeight: '600', color: colorTokens.textPrimary, marginBottom: 4, marginTop: 12 },
  input: { borderWidth: 1, borderColor: colorTokens.borderDefault, borderRadius: 8, padding: 12, fontSize: 15, color: colorTokens.textPrimary, backgroundColor: '#F8FAFC' },
  row: { flexDirection: 'row', gap: 12 },
  half: { flex: 1 },
  btn: { backgroundColor: colorTokens.brandPrimary, borderRadius: 10, paddingVertical: 14, paddingHorizontal: 24, alignItems: 'center', marginTop: 12, minWidth: 120 },
  btnSecondary: { backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: colorTokens.borderDefault },
  btnDisabled: { opacity: 0.5 },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  btnTextSecondary: { color: colorTokens.textPrimary },
  btnRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 20, gap: 12 },
  successBox: { backgroundColor: '#F0FDF4', borderWidth: 1, borderColor: '#BBF7D0', borderRadius: 10, padding: 16, alignItems: 'center', marginVertical: 12 },
  successText: { color: '#15803D', fontWeight: '600', fontSize: 15 },
  successSub: { color: '#16A34A', fontSize: 13, marginTop: 4 },
  infoBox: { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: colorTokens.borderDefault, borderRadius: 10, padding: 12, marginVertical: 8 },
  infoText: { color: colorTokens.textMuted, fontSize: 13 },
  checkRow: { flexDirection: 'row', alignItems: 'center', marginTop: 16, gap: 10 },
  checkbox: { width: 22, height: 22, borderWidth: 2, borderColor: colorTokens.borderDefault, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  checkboxChecked: { backgroundColor: colorTokens.brandPrimary, borderColor: colorTokens.brandPrimary },
  checkmark: { color: '#fff', fontWeight: '700', fontSize: 14 },
  checkLabel: { fontSize: 14, color: colorTokens.textPrimary },
  syncRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 12 },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 4 },
  syncLabel: { fontWeight: '600', fontSize: 14, color: colorTokens.textPrimary },
  syncDesc: { fontSize: 12, color: colorTokens.textMuted, marginTop: 1 },
  statusCard: { borderWidth: 1, borderColor: colorTokens.borderDefault, borderRadius: 10, padding: 14, marginVertical: 8 },
  statusLabel: { fontWeight: '600', fontSize: 14, color: colorTokens.textPrimary },
  statusSub: { fontSize: 12, color: colorTokens.textMuted, marginTop: 4 },
  statBox: { borderRadius: 10, padding: 12, alignItems: 'center' },
  statLabel: { fontSize: 11, fontWeight: '600', marginBottom: 4 },
  statValue: { fontSize: 18, fontWeight: '700', color: colorTokens.textPrimary },
  stepIndicator: { textAlign: 'center', color: colorTokens.textDim, fontSize: 12, marginTop: 12 },
});
