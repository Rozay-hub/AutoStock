import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView,
  Alert, KeyboardAvoidingView, Platform, ActivityIndicator, useWindowDimensions, Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { run, getOne, query as dbQuery } from '../lib/db';
import { addEngineWithParts } from '../lib/engines';
import type { PartPick } from '../lib/part-kinds';
import { emitBusinessUpdated, emitSettingsUpdated } from '../lib/sync-events';
import { syncNow, getSyncStatus } from '../lib/sync-engine';
import { EnginePickerModal } from '../components/EnginePickerModal';
import { colorTokens } from '../theme/tokens';

const STEPS = ['Welcome', 'Your shop', 'Your engines', 'Before you open'];

export function OnboardingWizardScreen({ onComplete }: any) {
  const { user, businessId, businessName } = useAuth();
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);

  const [bizName, setBizName] = useState(businessName || '');
  const [allowOversell, setAllowOversell] = useState(false);

  const [engines, setEngines] = useState<Array<{ id: string; name: string }>>([]);
  const [addedThisSession, setAddedThisSession] = useState<string[]>([]);
  const [showPicker, setShowPicker] = useState(false);

  const [reminderSet, setReminderSet] = useState(false);

  const loadEngines = () => {
    if (!businessId) return;
    setEngines(dbQuery<{ id: string; name: string }>(
      'SELECT id, name FROM engine_types WHERE business_id = ? AND is_active = 1 ORDER BY name',
      [businessId]
    ));
  };

  useEffect(() => {
    if (!businessId) return;
    const row = getOne<{ allow_oversell: number }>('SELECT allow_oversell FROM businesses WHERE id = ?', [businessId]);
    setAllowOversell(row?.allow_oversell === 1);
    loadEngines();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId]);

  const next = () => setStep((s) => Math.min(s + 1, STEPS.length - 1));
  const prev = () => setStep((s) => Math.max(s - 1, 0));

  const handleSaveBusiness = () => {
    if (!businessId || !bizName.trim()) return;
    setSaving(true);
    try {
      run('UPDATE businesses SET name = ?, allow_oversell = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [bizName.trim(), allowOversell ? 1 : 0, businessId]);
      const now = new Date().toISOString();
      emitBusinessUpdated({ businessId, name: bizName.trim(), updatedAt: now });
      emitSettingsUpdated({ businessId, allowOversell, updatedAt: now });
      next();
    } catch (e: any) {
      Alert.alert('Could not save', e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleAddEngine = (engineModel: string, picks?: PartPick[]) => {
    if (!businessId || !engineModel.trim()) return;
    const name = engineModel.trim().toUpperCase();
    if (engines.some((e) => e.name.toUpperCase() === name)) {
      Alert.alert('Already added', `${name} is already in your list.`);
      return;
    }
    try {
      const { engineName } = addEngineWithParts(businessId, engineModel, picks);
      setAddedThisSession((prev) => [...prev, engineName]);
      loadEngines();
    } catch (e: any) {
      Alert.alert('Could not add engine', e.message);
    }
  };

  const handleRemindLater = () => {
    if (businessId) {
      const snooze = new Date();
      snooze.setDate(snooze.getDate() + 7);
      run('UPDATE businesses SET backup_nag_snooze_until = ? WHERE id = ?', [snooze.toISOString(), businessId]);
    }
    setReminderSet(true);
  };

  const handleComplete = () => {
    if (!businessId) return;
    run('UPDATE businesses SET onboarding_complete = 1 WHERE id = ?', [businessId]);
    if (onComplete) onComplete();
  };

  const renderBtn = (label: string, onPress: () => void, opts?: { loading?: boolean; secondary?: boolean; disabled?: boolean; flex?: boolean }) => (
    <TouchableOpacity
      style={[styles.btn, opts?.flex && { flex: 1 }, opts?.secondary && styles.btnSecondary, opts?.disabled && styles.btnDisabled]}
      onPress={onPress}
      disabled={opts?.loading || opts?.disabled}
      activeOpacity={0.8}
    >
      {opts?.loading ? (
        <ActivityIndicator size="small" color={opts?.secondary ? colorTokens.textPrimary : '#fff'} />
      ) : (
        <Text style={[styles.btnText, opts?.secondary && styles.btnTextSecondary]}>{label}</Text>
      )}
    </TouchableOpacity>
  );

  const renderWelcome = () => (
    <View>
      <Text style={styles.heading}>Set up your shop</Text>
      <Text style={styles.body}>
        Three quick steps: your shop name, the engines you stock, and how syncing works. Prices and stock go in afterwards, under Parts.
      </Text>
      {renderBtn('Start', next)}
    </View>
  );

  const renderShop = () => (
    <View>
      <Text style={styles.heading}>Your shop</Text>
      <Text style={styles.body}>This name goes on receipts and invoices.</Text>
      <Text style={styles.label}>Shop name</Text>
      <TextInput
        style={styles.input}
        value={bizName}
        onChangeText={setBizName}
        placeholder="e.g. Ebube Motors"
        placeholderTextColor={colorTokens.textDim}
      />
      <TouchableOpacity style={styles.checkRow} onPress={() => setAllowOversell(!allowOversell)} activeOpacity={0.7}>
        <View style={[styles.checkbox, allowOversell && styles.checkboxChecked]}>
          {allowOversell && <Text style={styles.checkmark}>✓</Text>}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.checkLabel}>Allow selling a size the app shows as zero</Text>
          <Text style={styles.checkHint}>Turn on if stock sometimes arrives before you record it.</Text>
        </View>
      </TouchableOpacity>
      <Text style={styles.fine}>Amounts are in naira (₦).</Text>
      <View style={styles.btnRow}>
        {renderBtn('Back', prev, { secondary: true, flex: true })}
        {renderBtn('Save and continue', handleSaveBusiness, { loading: saving, disabled: !bizName.trim(), flex: true })}
      </View>
    </View>
  );

  const renderEngines = () => (
    <View>
      <Text style={styles.heading}>The engines you stock</Text>
      <Text style={styles.body}>
        Pick each engine from the built-in TAIHO catalogue, or type its code. Then tick what you sell for it: main and conrod bearings, thrust washers, NPR or TP rings, liners. Each comes in every size from STD to 1.00.
      </Text>

      <View style={styles.ledger}>
        {engines.length === 0 ? (
          <Text style={styles.ledgerEmpty}>No engines yet.</Text>
        ) : (
          engines.map((e, i) => (
            <View key={e.id} style={[styles.ledgerRow, i > 0 && styles.ledgerRule]}>
              <Text style={styles.engineName}>{e.name}</Text>
              <Text style={styles.ledgerNote}>
                {addedThisSession.includes(e.name) ? 'Added just now' : 'Already in your list'}
              </Text>
            </View>
          ))
        )}
      </View>
      {renderBtn('Add an engine', () => setShowPicker(true), { secondary: true })}

      <Text style={styles.fine}>
        Piston rings and cylinder liners go in from Parts. Its catalogue look-up fills in the NPR and TP part numbers.
      </Text>

      <View style={styles.btnRow}>
        {renderBtn('Back', prev, { secondary: true, flex: true })}
        {renderBtn(engines.length === 0 ? 'Skip for now' : 'Continue', next, { flex: true })}
      </View>

      <EnginePickerModal
        isOpen={showPicker}
        onClose={() => setShowPicker(false)}
        existingNames={engines.map((e) => e.name)}
        onSelect={(engineModel: string, _manufacturer: string, picks: PartPick[]) => {
          setShowPicker(false);
          handleAddEngine(engineModel, picks);
        }}
      />
    </View>
  );

  const renderBeforeYouOpen = () => {
    const status = getSyncStatus();
    const syncLine = !status.isOnline
      ? 'Offline right now. Everything you record is kept and sends when the connection is back.'
      : status.pendingCount > 0
        ? `Online. ${status.pendingCount} ${status.pendingCount === 1 ? 'change' : 'changes'} waiting to send.`
        : 'Online and up to date.';
    return (
      <View>
        <Text style={styles.heading}>Before you open</Text>
        <View style={styles.ledger}>
          <View style={styles.factRow}>
            <Text style={styles.factKey}>No internet</Text>
            <Text style={styles.factValue}>Selling and receiving stock keep working.</Text>
          </View>
          <View style={[styles.factRow, styles.ledgerRule]}>
            <Text style={styles.factKey}>Sync</Text>
            <Text style={styles.factValue}>About once a minute when online, so this phone and the counter PC see the same stock.</Text>
          </View>
          <View style={[styles.factRow, styles.ledgerRule]}>
            <Text style={styles.factKey}>Now</Text>
            <Text style={styles.factValue}>{syncLine}</Text>
          </View>
        </View>
        {status.isOnline && status.pendingCount > 0 &&
          renderBtn('Send now', () => syncNow({ reason: 'manual' }), { secondary: true })}

        <Text style={[styles.body, { marginTop: 16 }]}>
          Backups live under Settings, Backup. Save one to Google Drive or WhatsApp once your stock is in.
        </Text>
        {reminderSet ? (
          <Text style={styles.done}>We'll remind you in a week.</Text>
        ) : (
          renderBtn('Remind me in a week', handleRemindLater, { secondary: true })
        )}

        <View style={styles.btnRow}>
          {renderBtn('Back', prev, { secondary: true, flex: true })}
          {renderBtn('Open AutoStock', handleComplete, { flex: true })}
        </View>
        {user?.role === 'owner' && engines.length > 0 && (
          <Text style={styles.fine}>Next: open Parts and put in your prices and what's on the shelf.</Text>
        )}
      </View>
    );
  };

  const steps = [renderWelcome, renderShop, renderEngines, renderBeforeYouOpen];
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={[styles.scrollContent, isTablet && styles.scrollContentTablet]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.brandRow}>
            <Image source={require('../../assets/mark-ink.png')} style={styles.brandMarkImage} resizeMode="contain" accessibilityLabel="AutoStock" />
            <Text style={styles.brand}>AUTOSTOCK</Text>
          </View>
          {step > 0 && (
            <View style={styles.progressRow}>
              {STEPS.slice(1).map((title, i) => (
                <View key={title} style={[styles.progressDot, i + 1 <= step && styles.progressDotActive]} />
              ))}
            </View>
          )}
          <View style={[styles.card, isTablet && styles.cardTablet]}>
            {steps[step]()}
          </View>
          {step > 0 && (
            <Text style={styles.stepIndicator}>Step {step} of {STEPS.length - 1} · {STEPS[step]}</Text>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F2F1EE' },
  scrollContent: { padding: 20, paddingBottom: 40 },
  scrollContentTablet: { alignItems: 'center', paddingHorizontal: 40 },
  brandRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 16 },
  brandMarkImage: { width: 25, height: 22 },
  brand: { fontSize: 16, fontWeight: '700', letterSpacing: 0.5, color: colorTokens.textPrimary },
  card: { backgroundColor: '#fff', borderRadius: 4, padding: 20, borderWidth: 1, borderColor: colorTokens.borderDefault },
  cardTablet: { width: '100%', maxWidth: 600, alignSelf: 'center' },
  progressRow: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginBottom: 16 },
  progressDot: { width: 32, height: 4, borderRadius: 2, backgroundColor: '#E1DFDA' },
  progressDotActive: { backgroundColor: colorTokens.textPrimary },
  heading: { fontSize: 22, fontWeight: '700', color: colorTokens.textPrimary, marginBottom: 8 },
  body: { fontSize: 14, color: colorTokens.textMuted, marginBottom: 16, lineHeight: 20 },
  fine: { fontSize: 13, color: colorTokens.textMuted, marginTop: 14, lineHeight: 19 },
  done: { fontSize: 14, color: '#2F6529', fontWeight: '600', marginTop: 4 },
  label: { fontSize: 13, fontWeight: '600', color: colorTokens.textPrimary, marginBottom: 6 },
  input: { borderWidth: 1, borderColor: colorTokens.borderDefault, borderRadius: 4, padding: 12, fontSize: 15, color: colorTokens.textPrimary, backgroundColor: '#FAFAF8' },
  btn: { backgroundColor: colorTokens.textPrimary, borderRadius: 4, paddingVertical: 14, paddingHorizontal: 20, alignItems: 'center', marginTop: 12 },
  btnSecondary: { backgroundColor: '#fff', borderWidth: 1, borderColor: colorTokens.borderDefault },
  btnDisabled: { opacity: 0.45 },
  btnText: { color: '#fff', fontWeight: '600', fontSize: 15 },
  btnTextSecondary: { color: colorTokens.textPrimary },
  btnRow: { flexDirection: 'row', marginTop: 20, gap: 12 },
  checkRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 16, gap: 10 },
  checkbox: { width: 22, height: 22, borderWidth: 2, borderColor: colorTokens.borderDefault, borderRadius: 3, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  checkboxChecked: { backgroundColor: colorTokens.textPrimary, borderColor: colorTokens.textPrimary },
  checkmark: { color: '#fff', fontWeight: '700', fontSize: 13 },
  checkLabel: { fontSize: 14, color: colorTokens.textPrimary },
  checkHint: { fontSize: 12.5, color: colorTokens.textMuted, marginTop: 2 },
  ledger: { borderWidth: 1, borderColor: colorTokens.borderDefault, borderRadius: 4, backgroundColor: '#fff' },
  ledgerEmpty: { padding: 16, fontSize: 14, color: colorTokens.textMuted },
  ledgerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 12 },
  ledgerRule: { borderTopWidth: 1, borderTopColor: '#E1DFDA' },
  engineName: { fontSize: 15, fontWeight: '600', color: colorTokens.textPrimary, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  ledgerNote: { fontSize: 12.5, color: colorTokens.textMuted },
  factRow: { paddingHorizontal: 14, paddingVertical: 12 },
  factKey: { fontSize: 13, fontWeight: '600', color: colorTokens.textPrimary, marginBottom: 2 },
  factValue: { fontSize: 13.5, color: colorTokens.textMuted, lineHeight: 19 },
  stepIndicator: { textAlign: 'center', color: colorTokens.textDim, fontSize: 12, marginTop: 12 },
});
