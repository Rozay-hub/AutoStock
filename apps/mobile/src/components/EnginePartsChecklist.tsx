import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { colorTokens, typographyTokens } from '../theme/tokens';
import { PART_BRANDS, PART_TYPE_LABEL, pickKey, type PartPick, type PartType } from '../lib/part-kinds';

/**
 * The parts a shop can stock for one engine, as tick boxes: bearings and thrust washer,
 * then rings and liners by brand. Parts the engine already has show as added.
 */
export function EnginePartsChecklist({
  selected,
  onChange,
  existing = new Set<string>(),
}: {
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  existing?: Set<string>;
}) {
  const toggle = (key: string) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onChange(next);
  };

  const box = (pick: PartPick, label: string) => {
    const key = pickKey(pick);
    const added = existing.has(key);
    const on = added || selected.has(key);
    return (
      <TouchableOpacity
        key={key}
        disabled={added}
        onPress={() => toggle(key)}
        style={[styles.box, on && !added && styles.boxOn, added && styles.boxAdded]}
        activeOpacity={0.8}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on, disabled: added }}
      >
        <View style={[styles.tick, on && !added && styles.tickOn, added && styles.tickAdded]}>
          {on && <Text style={[styles.tickMark, added && { color: colorTokens.textMuted }]}>✓</Text>}
        </View>
        <Text style={[styles.boxText, on && !added && styles.boxTextOn, added && styles.boxTextAdded]} numberOfLines={1}>
          {label}
        </Text>
        {added && <Text style={styles.addedNote}>added</Text>}
      </TouchableOpacity>
    );
  };

  const branded = (type: PartType) => (
    <View style={styles.group}>
      <Text style={styles.groupTitle}>{PART_TYPE_LABEL[type]}</Text>
      <View style={styles.row}>{PART_BRANDS.map((brand) => box({ type, brand }, brand))}</View>
    </View>
  );

  return (
    <View>
      <View style={styles.group}>
        <Text style={styles.groupTitle}>Bearings</Text>
        <View style={styles.row}>
          {box({ type: 'main' }, 'Main')}
          {box({ type: 'conrod' }, 'Conrod')}
        </View>
        <View style={[styles.row, { marginTop: 8 }]}>{box({ type: 'thrust_washer' }, 'Thrust washer')}</View>
      </View>
      {branded('piston_ring')}
      {branded('cylinder_liner')}
    </View>
  );
}

/** Ticked keys ("piston_ring:NPR") back into picks, in checklist order. */
export function picksFromKeys(keys: Set<string>): PartPick[] {
  const order = ['main', 'conrod', 'thrust_washer', 'piston_ring:NPR', 'piston_ring:TP', 'cylinder_liner:NPR', 'cylinder_liner:TP'];
  return order
    .filter((key) => keys.has(key))
    .map((key) => {
      const [type, brand] = key.split(':');
      return brand ? { type: type as PartType, brand: brand as PartPick['brand'] } : { type: type as PartType };
    });
}

const styles = StyleSheet.create({
  group: { marginBottom: 16 },
  groupTitle: { fontSize: 13, fontWeight: '600', color: colorTokens.textMuted, marginBottom: 8 },
  row: { flexDirection: 'row', gap: 8 },
  box: {
    flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 12, borderRadius: 6, borderWidth: 1,
    borderColor: colorTokens.borderStrong, backgroundColor: colorTokens.panelSurface,
  },
  boxOn: { backgroundColor: colorTokens.textPrimary, borderColor: colorTokens.textPrimary },
  boxAdded: { backgroundColor: colorTokens.surfaceBase, borderColor: colorTokens.borderDefault },
  tick: {
    width: 18, height: 18, borderRadius: 3, borderWidth: 1.5, borderColor: colorTokens.borderStrong,
    alignItems: 'center', justifyContent: 'center',
  },
  tickOn: { borderColor: '#FFFFFF' },
  tickAdded: { borderColor: colorTokens.textDim },
  tickMark: { fontSize: 12, fontWeight: '800', color: '#FFFFFF', lineHeight: 14 },
  boxText: { flexShrink: 1, fontSize: typographyTokens.body, fontWeight: '600', color: colorTokens.textPrimary },
  boxTextOn: { color: '#FFFFFF' },
  boxTextAdded: { color: colorTokens.textMuted },
  addedNote: { marginLeft: 'auto', fontSize: 12, color: colorTokens.textMuted },
});
