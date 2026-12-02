import React from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

/** One price box per size; empty boxes sell at the set's main price. */
export function SizePriceBoxes({
  labels,
  basePrice,
  values,
  onChange,
}: {
  labels: string[];
  basePrice: number;
  values: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
}) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>Price by size</Text>
      <Text style={styles.hint}>Leave a size empty to sell it at the set price.</Text>
      <View style={styles.grid}>
        {labels.map((label) => (
          <View key={label} style={styles.box}>
            <Text style={styles.label}>{label}</Text>
            <Text style={styles.naira}>₦</Text>
            <TextInput
              style={styles.input}
              value={values[label] ?? ''}
              onChangeText={(text) => onChange({ ...values, [label]: text.replace(/[^0-9.]/g, '') })}
              placeholder={basePrice > 0 ? String(basePrice) : '0'}
              placeholderTextColor="#A3A09A"
              keyboardType="numeric"
              accessibilityLabel={`Price for size ${label}`}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 14 },
  title: { fontSize: 13, fontWeight: '600', color: '#3D3B37' },
  hint: { fontSize: 12, color: '#75726C', marginTop: 2, marginBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  box: {
    flexDirection: 'row', alignItems: 'center', gap: 4, width: '48%',
    borderWidth: 1, borderColor: '#E1DFDA', borderRadius: 5, paddingHorizontal: 10, minHeight: 44, backgroundColor: '#fff',
  },
  label: { width: 38, fontSize: 13, color: '#57544F', fontVariant: ['tabular-nums'] },
  naira: { fontSize: 13, color: '#75726C' },
  input: { flex: 1, minWidth: 0, width: '100%', textAlign: 'right', fontSize: 15, color: '#151513', paddingVertical: 8, fontVariant: ['tabular-nums'] },
});
