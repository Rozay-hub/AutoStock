import React, { useCallback, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { generateUUID, query, run } from '../lib/db';
import { emitVariantLabelCreated, emitVariantLabelDeactivated } from '../lib/sync-events';

type Row = {
  id: string;
  label: string;
  is_active: number;
};

export function VariantLabelsScreen() {
  const { businessId } = useAuth();
  const [rows, setRows] = useState<Row[]>([]);
  const [newLabel, setNewLabel] = useState('');

  const loadRows = useCallback(() => {
    if (!businessId) return;
    const data = query<Row>(
      `SELECT id, label, is_active
       FROM business_variant_labels
       WHERE business_id = ?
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
    setRows(data);
  }, [businessId]);

  useFocusEffect(useCallback(() => { loadRows(); }, [loadRows]));

  const addLabel = () => {
    if (!businessId) return;
    const label = newLabel.trim().toUpperCase();
    if (!label) return;
    const id = generateUUID();
    const numeric = label === 'STD' ? null : Number(label);
    run(
      'INSERT OR IGNORE INTO business_variant_labels (id, business_id, label, numeric_value, is_active) VALUES (?, ?, ?, ?, 1)',
      [id, businessId, label, Number.isFinite(numeric) ? numeric : null]
    );
    emitVariantLabelCreated({
      id,
      businessId,
      label,
      numericValue: Number.isFinite(numeric) ? numeric : null,
    });
    setNewLabel('');
    loadRows();
  };

  const deactivate = (row: Row) => {
    if (!businessId || row.is_active === 0) return;
    const inUse = query<{ c: number }>(
      `SELECT COUNT(*) as c
       FROM product_variants
       WHERE business_id = ? AND label = ? AND quantity > 0`,
      [businessId, row.label]
    )[0]?.c ?? 0;
    if (inUse > 0) {
      Alert.alert('Cannot deactivate', 'This size still has stock.');
      return;
    }
    run('UPDATE business_variant_labels SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [row.id]);
    emitVariantLabelDeactivated({ businessId, label: row.label });
    loadRows();
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ padding: 16 }}>
      <Text style={styles.title}>Variant Labels</Text>
      <Text style={styles.subtitle}>Manage bearing sizes used in sales and inventory.</Text>

      <View style={styles.card}>
        <Text style={styles.label}>Add Label</Text>
        <View style={styles.row}>
          <TextInput
            style={styles.input}
            value={newLabel}
            onChangeText={setNewLabel}
            placeholder="STD, 0.25, 0.50..."
            placeholderTextColor="#9ca3af"
          />
          <TouchableOpacity style={styles.addBtn} onPress={addLabel}>
            <Text style={styles.addBtnText}>Add</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.card}>
        {rows.map((row) => (
          <View key={row.id} style={styles.item}>
            <View>
              <Text style={styles.itemTitle}>{row.label}</Text>
              <Text style={styles.itemMeta}>{row.is_active ? 'Active' : 'Inactive'}</Text>
            </View>
            <TouchableOpacity
              style={[styles.deactivateBtn, row.is_active === 0 && styles.disabledBtn]}
              onPress={() => deactivate(row)}
              disabled={row.is_active === 0}
            >
              <Text style={styles.deactivateText}>{row.is_active ? 'Deactivate' : 'Inactive'}</Text>
            </TouchableOpacity>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#eef3fb' },
  title: { fontSize: 24, fontWeight: '800', color: '#0f172a' },
  subtitle: { fontSize: 13, color: '#64748b', marginTop: 4, marginBottom: 12 },
  card: { backgroundColor: '#fff', borderRadius: 14, padding: 12, marginBottom: 12 },
  label: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, color: '#0f172a' },
  addBtn: { backgroundColor: '#0b6ef9', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  addBtnText: { color: '#fff', fontWeight: '700' },
  item: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#eef2f7' },
  itemTitle: { fontSize: 16, fontWeight: '700', color: '#0f172a' },
  itemMeta: { fontSize: 12, color: '#64748b' },
  deactivateBtn: { borderRadius: 10, backgroundColor: '#fee2e2', paddingHorizontal: 10, paddingVertical: 6 },
  deactivateText: { color: '#b91c1c', fontWeight: '700', fontSize: 12 },
  disabledBtn: { backgroundColor: '#e2e8f0' },
});
