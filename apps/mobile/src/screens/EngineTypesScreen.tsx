import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, Alert, Modal, ScrollView,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EnginePickerModal } from '../components/EnginePickerModal';
import { EnginePartsChecklist, picksFromKeys } from '../components/EnginePartsChecklist';
import { useAuth } from '../context/AuthContext';
import { query, run } from '../lib/db';
import { addEngineWithParts, addPartsToEngine } from '../lib/engines';
import { emitEngineTypeDeactivated } from '../lib/sync-events';
import { brandFromName, existingPickKeys, PART_TYPE_SHORT, type PartPick, type PartType } from '../lib/part-kinds';
import { colorTokens, numericText, typographyTokens } from '../theme/tokens';

interface EngineType {
  id: string;
  name: string;
  is_active: number;
  business_id: string;
  created_at: string;
  product_count: number;
  piece_count: number;
}

type EnginePart = { engine_type_id: string; type: string | null; name: string };

/** "Mains · Conrods · Rings NPR, TP" from an engine's parts. */
function sellsSummary(parts: EnginePart[]): string {
  const order: PartType[] = ['main', 'conrod', 'thrust_washer', 'piston_ring', 'cylinder_liner', 'other'];
  const brands: Partial<Record<PartType, Set<string>>> = {};
  for (const part of parts) {
    const type = (part.type || 'other') as PartType;
    if (!brands[type]) brands[type] = new Set();
    const brand = brandFromName(part.name);
    if (brand && (type === 'piston_ring' || type === 'cylinder_liner')) brands[type]!.add(brand);
  }
  return order
    .filter((type) => brands[type])
    .map((type) => {
      const set = brands[type]!;
      return set.size ? `${PART_TYPE_SHORT[type]} ${Array.from(set).sort().join(', ')}` : PART_TYPE_SHORT[type];
    })
    .join(' · ');
}

export function EngineTypesScreen() {
  const { businessId, user } = useAuth();
  const insets = useSafeAreaInsets();
  const [engineTypes, setEngineTypes] = useState<EngineType[]>([]);
  const [partsByEngine, setPartsByEngine] = useState<Record<string, EnginePart[]>>({});
  const [showAdd, setShowAdd] = useState(false);
  const [addingTo, setAddingTo] = useState<EngineType | null>(null);
  const [extraPicks, setExtraPicks] = useState<Set<string>>(new Set());
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;
  const isOwner = user?.role === 'owner';

  const loadEngineTypes = useCallback(() => {
    if (!businessId) return;
    const data = query<EngineType>(
      `SELECT e.*,
              (SELECT COUNT(*) FROM products p WHERE p.engine_type_id = e.id AND p.is_active = 1) AS product_count,
              (SELECT COALESCE(SUM(p.quantity), 0) FROM products p WHERE p.engine_type_id = e.id AND p.is_active = 1) AS piece_count
       FROM engine_types e
       WHERE e.business_id = ?
       ORDER BY e.is_active DESC, e.name`,
      [businessId]
    );
    setEngineTypes(data);
    const parts = query<EnginePart>(
      `SELECT engine_type_id, type, name FROM products
       WHERE business_id = ? AND is_active = 1 AND engine_type_id IS NOT NULL`,
      [businessId]
    );
    const grouped: Record<string, EnginePart[]> = {};
    for (const part of parts) (grouped[part.engine_type_id] ||= []).push(part);
    setPartsByEngine(grouped);
  }, [businessId]);

  useFocusEffect(useCallback(() => { loadEngineTypes(); }, [loadEngineTypes]));

  const handleAddEngine = (engineModel: string, picks: PartPick[]) => {
    const trimmed = engineModel.trim();
    if (!trimmed || !businessId || !user) return;
    try {
      addEngineWithParts(businessId, trimmed, picks);
      loadEngineTypes();
    } catch (error: any) {
      Alert.alert('Couldn’t add the engine', error?.message || 'Try again.');
    }
  };

  const openAddParts = (engine: EngineType) => {
    setExtraPicks(new Set());
    setAddingTo(engine);
  };

  const handleAddParts = () => {
    if (!businessId || !addingTo || extraPicks.size === 0) return;
    try {
      addPartsToEngine(businessId, addingTo.id, addingTo.name, picksFromKeys(extraPicks));
      setAddingTo(null);
      loadEngineTypes();
    } catch (error: any) {
      Alert.alert('Couldn’t add the parts', error?.message || 'Try again.');
    }
  };

  const handleToggleActive = (item: EngineType) => {
    if (!isOwner) return;
    const hiding = Boolean(item.is_active);
    Alert.alert(
      hiding ? `Hide ${item.name}?` : `Show ${item.name} again?`,
      hiding ? 'It leaves the lists. Its parts and sales history stay.' : 'It comes back into the lists.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: hiding ? 'Hide' : 'Show again',
          style: hiding ? 'destructive' : 'default',
          onPress: () => {
            run('UPDATE engine_types SET is_active = ?, updated_at = ? WHERE id = ?', [hiding ? 0 : 1, new Date().toISOString(), item.id]);
            if (hiding) emitEngineTypeDeactivated({ engineTypeId: item.id, businessId: item.business_id });
            loadEngineTypes();
          },
        },
      ]
    );
  };

  const activeCount = engineTypes.filter((e) => e.is_active).length;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerNote}>The engine codes your parts are grouped under, e.g. 1KZ-TE, 4JB1.</Text>
        <View style={styles.titleRow}>
          <Text style={styles.countLabel}>
            {activeCount} {activeCount === 1 ? 'engine' : 'engines'}
          </Text>
          {isOwner && (
            <TouchableOpacity style={styles.addBtn} onPress={() => setShowAdd(true)} activeOpacity={0.8}>
              <Text style={styles.addBtnText}>Add engine</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <FlatList
        data={engineTypes}
        keyExtractor={(item) => item.id}
        numColumns={isTablet ? 2 : 1}
        key={isTablet ? 'tablet' : 'phone'}
        columnWrapperStyle={isTablet ? { gap: 10 } : undefined}
        contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 24 + insets.bottom, gap: 10 }}
        renderItem={({ item }) => {
          const summary = sellsSummary(partsByEngine[item.id] || []);
          return (
            <View style={[styles.card, isTablet && { flex: 1 }, !item.is_active && styles.cardHidden]}>
              <View style={styles.cardTop}>
                <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                <Text style={[styles.counts, numericText]}>
                  {item.product_count} {item.product_count === 1 ? 'part' : 'parts'} · {item.piece_count} pcs
                </Text>
              </View>
              <Text style={styles.sells} numberOfLines={2}>
                {item.is_active ? summary || 'No parts yet' : 'Hidden from lists'}
              </Text>
              {isOwner && (
                <View style={styles.actions}>
                  {item.is_active ? (
                    <>
                      <TouchableOpacity style={styles.actionMain} onPress={() => openAddParts(item)} activeOpacity={0.8}>
                        <Text style={styles.actionMainText}>Add parts</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.actionQuiet} onPress={() => handleToggleActive(item)}>
                        <Text style={styles.actionQuietText}>Hide</Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <TouchableOpacity style={styles.actionQuiet} onPress={() => handleToggleActive(item)}>
                      <Text style={[styles.actionQuietText, { color: colorTokens.textPrimary }]}>Show again</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </View>
          );
        }}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>No engines yet</Text>
            <Text style={styles.emptySub}>
              {isOwner ? 'Add the engines you sell parts for, like 1KZ-TE or 4JB1.' : 'The owner hasn’t added any engines yet.'}
            </Text>
          </View>
        }
      />

      <EnginePickerModal
        isOpen={showAdd}
        onClose={() => setShowAdd(false)}
        existingNames={engineTypes.map((e) => e.name)}
        onSelect={(engineModel, _manufacturer, picks) => {
          handleAddEngine(engineModel, picks);
          setShowAdd(false);
        }}
      />

      <Modal visible={Boolean(addingTo)} animationType="slide" transparent onRequestClose={() => setAddingTo(null)}>
        <View style={styles.overlay}>
          <View style={[styles.sheet, isTablet && styles.sheetTablet, { paddingBottom: 16 + insets.bottom }]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle} numberOfLines={1}>Add parts to {addingTo?.name}</Text>
              <TouchableOpacity onPress={() => setAddingTo(null)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Text style={styles.sheetClose}>Cancel</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingBottom: 4 }}>
              <Text style={styles.sheetSub}>Each part you tick comes in every size, at zero price and stock until you fill them in.</Text>
              {addingTo && (
                <EnginePartsChecklist
                  selected={extraPicks}
                  onChange={setExtraPicks}
                  existing={existingPickKeys(partsByEngine[addingTo.id] || [])}
                />
              )}
            </ScrollView>
            <TouchableOpacity
              style={[styles.sheetBtn, extraPicks.size === 0 && { opacity: 0.4 }]}
              onPress={handleAddParts}
              disabled={extraPicks.size === 0}
            >
              <Text style={styles.sheetBtnText}>
                {extraPicks.size === 0 ? 'Tick a part to add' : `Add ${extraPicks.size} ${extraPicks.size === 1 ? 'part' : 'parts'}`}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colorTokens.surfaceBase },
  header: {
    backgroundColor: colorTokens.panelSurface, paddingHorizontal: 14, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: colorTokens.borderDefault, marginBottom: 10,
  },
  headerNote: { fontSize: 13, color: colorTokens.textMuted, marginBottom: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  countLabel: { fontSize: 13, color: colorTokens.textPrimary, fontWeight: '600' },
  addBtn: { backgroundColor: colorTokens.textPrimary, borderRadius: 5, paddingHorizontal: 14, minHeight: 38, justifyContent: 'center' },
  addBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  card: {
    backgroundColor: colorTokens.panelSurface, borderRadius: 6, padding: 14,
    borderWidth: 1, borderColor: colorTokens.borderDefault,
  },
  cardHidden: { opacity: 0.6 },
  cardTop: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 },
  name: { flexShrink: 1, fontSize: 17, fontWeight: '700', color: colorTokens.textPrimary },
  counts: { fontSize: 12, color: colorTokens.textMuted },
  sells: { fontSize: 14, color: colorTokens.textMuted, marginTop: 4, lineHeight: 19 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  actionMain: {
    borderWidth: 1, borderColor: colorTokens.borderStrong, borderRadius: 5,
    paddingHorizontal: 14, minHeight: 38, justifyContent: 'center',
  },
  actionMainText: { fontSize: 14, fontWeight: '700', color: colorTokens.textPrimary },
  actionQuiet: { paddingHorizontal: 10, minHeight: 38, justifyContent: 'center' },
  actionQuietText: { fontSize: 14, fontWeight: '600', color: colorTokens.textMuted },
  empty: { alignItems: 'center', padding: 48 },
  emptyTitle: { fontSize: typographyTokens.heading, fontWeight: '700', color: colorTokens.textPrimary },
  emptySub: { fontSize: 13, color: colorTokens.textMuted, marginTop: 6, textAlign: 'center' },
  overlay: { flex: 1, backgroundColor: 'rgba(21,21,19,0.4)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colorTokens.panelSurface, borderTopLeftRadius: 10, borderTopRightRadius: 10,
    padding: 16, maxHeight: '90%',
  },
  sheetTablet: { alignSelf: 'center', width: '92%', maxWidth: 560, borderRadius: 10, marginBottom: 40 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 6 },
  sheetTitle: { flex: 1, fontSize: 19, fontWeight: '700', color: colorTokens.textPrimary },
  sheetClose: { fontSize: 15, fontWeight: '600', color: colorTokens.textMuted },
  sheetSub: { fontSize: 14, color: colorTokens.textMuted, lineHeight: 20, marginBottom: 16 },
  sheetBtn: { backgroundColor: colorTokens.textPrimary, borderRadius: 6, minHeight: 50, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  sheetBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
