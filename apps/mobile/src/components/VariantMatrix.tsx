import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native';

export interface VariantMatrixRow {
  variantId: string | null;
  label: string;
  numericValue: number | null;
  currentQuantity: number;
  currentPriceOverride: number | null;
  isActive: boolean;
  updatedAt?: string | null;
  priceOverrideDraft: string;
  stockDeltaDraft: string;
}

interface VariantMatrixProps {
  rows: VariantMatrixRow[];
  mode: 'create' | 'edit';
  onChangeRow: (index: number, patch: Partial<VariantMatrixRow>) => void;
}

export function VariantMatrix({ rows, onChangeRow }: VariantMatrixProps) {
  const [bulkPrice, setBulkPrice] = useState('');

  const applyBulkPrice = () => {
    rows.forEach((_, index) => onChangeRow(index, { priceOverrideDraft: bulkPrice }));
  };

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Variants</Text>
      <Text style={styles.hint}>
        Leave price blank to use the base price. Stock change is added to current stock — it does not overwrite it.
      </Text>

      <View style={styles.bulkRow}>
        <TextInput
          style={styles.bulkInput}
          placeholder="Same price for all"
          placeholderTextColor="#9ca3af"
          keyboardType="numeric"
          value={bulkPrice}
          onChangeText={setBulkPrice}
        />
        <TouchableOpacity style={styles.bulkBtn} onPress={applyBulkPrice} activeOpacity={0.8}>
          <Text style={styles.bulkBtnText}>Apply to all</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.headerRow}>
        <Text style={[styles.headerCell, { width: 46 }]}>Variant</Text>
        <Text style={[styles.headerCell, { flex: 1 }]}>Price</Text>
        <Text style={[styles.headerCell, { flex: 1 }]}>Stock Δ</Text>
        <Text style={[styles.headerCell, { width: 48, textAlign: 'right' }]}>On hand</Text>
      </View>

      {rows.map((row, index) => {
        const delta = parseInt(row.stockDeltaDraft, 10) || 0;
        const resultingQty = row.currentQuantity + delta;
        return (
          <View key={row.variantId ?? row.label} style={styles.row}>
            <Text style={styles.label}>{row.label}</Text>
            <TextInput
              style={styles.input}
              placeholder="Base"
              placeholderTextColor="#9ca3af"
              keyboardType="numeric"
              value={row.priceOverrideDraft}
              onChangeText={(text) => onChangeRow(index, { priceOverrideDraft: text })}
            />
            <TextInput
              style={styles.input}
              placeholder="0"
              placeholderTextColor="#9ca3af"
              keyboardType="numbers-and-punctuation"
              value={row.stockDeltaDraft}
              onChangeText={(text) => onChangeRow(index, { stockDeltaDraft: text })}
            />
            <Text style={[styles.stock, resultingQty < 0 && styles.stockNegative]}>{resultingQty}</Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12, padding: 12, marginBottom: 8, backgroundColor: '#f9fafb',
  },
  title: { fontSize: 13, fontWeight: '700', color: '#0c1220' },
  hint: { fontSize: 11, color: '#6b7280', marginTop: 2, marginBottom: 8 },
  bulkRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  bulkInput: {
    flex: 1, borderWidth: 1, borderColor: '#d1d5db', backgroundColor: '#fff',
    borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, color: '#0c1220',
  },
  bulkBtn: {
    borderWidth: 1, borderColor: '#bfdbfe', backgroundColor: '#eff6ff',
    borderRadius: 10, paddingHorizontal: 10, paddingVertical: 9,
  },
  bulkBtnText: { fontSize: 12, fontWeight: '700', color: '#2563eb' },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6, paddingHorizontal: 2 },
  headerCell: { fontSize: 11, fontWeight: '600', color: '#6b7280' },
  row: { flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 8 },
  label: { width: 46, fontSize: 13, fontWeight: '700', color: '#374151' },
  input: {
    flex: 1, borderWidth: 1, borderColor: '#d1d5db', backgroundColor: '#fff',
    borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, color: '#0c1220',
  },
  stock: { fontSize: 12, color: '#6b7280', width: 48, textAlign: 'right', fontWeight: '600' },
  stockNegative: { color: '#dc2626' },
});
