import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, FlatList, Modal, StyleSheet,
  SafeAreaView, ScrollView, KeyboardAvoidingView, Platform,
} from 'react-native';
import { searchCatalog, getAllManufacturers, getAllCatalogEntries, type CatalogEntry } from '../lib/catalogService';
import { EnginePartsChecklist, picksFromKeys } from './EnginePartsChecklist';
import type { PartPick } from '../lib/part-kinds';

interface EnginePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (engineModel: string, manufacturer: string, picks: PartPick[]) => void;
  existingNames?: string[];
}

type Tab = 'catalog' | 'manual';

const colors = {
  primary: '#151513',
  primaryLight: '#F2F1EE',
  primaryBorder: '#CBC8C1',
  text: '#151513',
  textSub: '#75726C',
  textMuted: '#A3A09A',
  surface: '#ffffff',
  bg: '#F2F1EE',
  border: '#E1DFDA',
  success: '#2F6529',
  successLight: '#EDF4EC',
};

export function EnginePickerModal({ isOpen, onClose, onSelect, existingNames = [] }: EnginePickerModalProps) {
  const [tab, setTab] = useState<Tab>('catalog');
  const [query, setQuery] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [manualName, setManualName] = useState('');
  const [showMfrPicker, setShowMfrPicker] = useState(false);
  const [chosen, setChosen] = useState<{ model: string; manufacturer: string } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set(['main', 'conrod']));
  const manufacturers = getAllManufacturers();
  const existingSet = new Set(existingNames.map((n) => n.toUpperCase()));

  useEffect(() => {
    if (isOpen) {
      setTab('catalog');
      setQuery('');
      setManufacturer('');
      setManualName('');
      setChosen(null);
      setPicked(new Set(['main', 'conrod']));
    }
  }, [isOpen]);

  const rawResults = (query.trim() || manufacturer)
    ? searchCatalog(query.trim(), manufacturer || undefined)
    : getAllCatalogEntries();

  const seen = new Set<string>();
  const results = rawResults.filter((e) => {
    const key = `${e.manufacturer}|${e.engineModel}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 100);

  const handleCatalogSelect = (entry: CatalogEntry) => {
    setChosen({ model: entry.engineModel, manufacturer: entry.manufacturer });
  };

  const manualExists = existingSet.has(manualName.trim().toUpperCase());
  const handleManualAdd = () => {
    const name = manualName.trim();
    if (!name || manualExists) return;
    setChosen({ model: name, manufacturer: '' });
  };

  const finish = () => {
    if (!chosen || picked.size === 0) return;
    onSelect(chosen.model, chosen.manufacturer, picksFromKeys(picked));
    onClose();
  };

  if (chosen) {
    const count = picked.size;
    return (
      <Modal visible={isOpen} animationType="slide" onRequestClose={() => setChosen(null)}>
        <SafeAreaView style={styles.container}>
          <View style={styles.header}>
            <TouchableOpacity onPress={() => setChosen(null)} style={styles.backBtn}>
              <Text style={styles.backBtnText}>‹ Back</Text>
            </TouchableOpacity>
            <Text style={styles.title} numberOfLines={1}>{chosen.model.toUpperCase()}</Text>
            <View style={{ width: 64 }} />
          </View>
          <ScrollView contentContainerStyle={styles.pickContent}>
            <Text style={styles.pickTitle}>What do you sell for this engine?</Text>
            <Text style={styles.pickSub}>
              Each one you tick becomes a part in every size, ready for prices and stock. You can add the rest later.
            </Text>
            <EnginePartsChecklist selected={picked} onChange={setPicked} />
            {picked.has('main') && picked.has('conrod') && (
              <Text style={styles.pickNote}>Main and conrod also get a set you can sell together.</Text>
            )}
          </ScrollView>
          <View style={styles.pickFooter}>
            <TouchableOpacity
              style={[styles.manualBtn, count === 0 && styles.manualBtnDisabled, { marginTop: 0 }]}
              onPress={finish}
              disabled={count === 0}
            >
              <Text style={styles.manualBtnText}>
                {count === 0 ? 'Tick at least one part' : `Add engine with ${count} ${count === 1 ? 'part' : 'parts'}`}
              </Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
    );
  }

  return (
    <Modal visible={isOpen} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>✕</Text>
          </TouchableOpacity>
          <Text style={styles.title}>Add engine</Text>
          <View style={{ width: 32 }} />
        </View>

        {/* Tabs */}
        <View style={styles.tabBar}>
          <TouchableOpacity
            style={[styles.tab, tab === 'catalog' && styles.tabActive]}
            onPress={() => setTab('catalog')}
          >
            <Text style={[styles.tabText, tab === 'catalog' && styles.tabTextActive]}>
              From the catalogue
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tab, tab === 'manual' && styles.tabActive]}
            onPress={() => setTab('manual')}
          >
            <Text style={[styles.tabText, tab === 'manual' && styles.tabTextActive]}>
              Type the code
            </Text>
          </TouchableOpacity>
        </View>

        {tab === 'manual' ? (
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.manualContainer}
          >
            <View style={styles.manualContent}>
              <Text style={styles.manualLabel}>Engine code</Text>
              <TextInput
                style={styles.manualInput}
                value={manualName}
                onChangeText={setManualName}
                placeholder="e.g. 1AZ, 2GR, K24, 4G63"
                placeholderTextColor={colors.textMuted}
                autoFocus
                autoCapitalize="characters"
              />
              <Text style={styles.manualHint}>
                {manualExists ? 'You already have this engine. Add parts to it from the Engines list.' : 'For engines the catalogue doesn’t list.'}
              </Text>
              <TouchableOpacity
                style={[styles.manualBtn, (!manualName.trim() || manualExists) && styles.manualBtnDisabled]}
                onPress={handleManualAdd}
                disabled={!manualName.trim() || manualExists}
              >
                <Text style={styles.manualBtnText}>Next: pick parts</Text>
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        ) : (
          <>
            {/* Search */}
            <View style={styles.searchRow}>
              <TextInput
                style={styles.searchInput}
                value={query}
                onChangeText={setQuery}
                placeholder="Engine or vehicle"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <TouchableOpacity style={styles.mfrBtn} onPress={() => setShowMfrPicker(true)}>
                <Text style={styles.mfrBtnText} numberOfLines={1}>{manufacturer || 'All'} ▾</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.countLabel}>
              {results.length} engine{results.length !== 1 ? 's' : ''}
              {existingNames.length > 0 ? ` · ${existingNames.length} already added` : ''}
            </Text>

            <FlatList
              data={results}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.list}
              renderItem={({ item }) => {
                const alreadyAdded = existingSet.has(item.engineModel.toUpperCase());
                return (
                  <TouchableOpacity
                    style={[styles.row, alreadyAdded && styles.rowAdded]}
                    onPress={() => !alreadyAdded && handleCatalogSelect(item)}
                    activeOpacity={alreadyAdded ? 1 : 0.7}
                  >
                    <View style={styles.rowLeft}>
                      <View style={styles.rowMeta}>
                        <Text style={styles.rowMfr}>{item.manufacturer}</Text>
                        {item.yearRange ? <Text style={styles.rowYear}>{item.yearRange}</Text> : null}
                      </View>
                      <Text style={[styles.rowEngine, alreadyAdded && styles.rowEngineAdded]}>
                        {item.engineModel}
                      </Text>
                      {item.vehicles ? (
                        <Text style={styles.rowVehicles} numberOfLines={1}>{item.vehicles}</Text>
                      ) : null}
                    </View>
                    <View style={styles.rowRight}>
                      {alreadyAdded ? (
                        <View style={styles.addedBadge}>
                          <Text style={styles.addedBadgeText}>Added</Text>
                        </View>
                      ) : (
                        <View style={styles.addBadge}>
                          <Text style={styles.addBadgeText}>Pick</Text>
                        </View>
                      )}
                    </View>
                  </TouchableOpacity>
                );
              }}
            />
          </>
        )}

        {/* Manufacturer picker */}
        <Modal visible={showMfrPicker} animationType="slide" transparent onRequestClose={() => setShowMfrPicker(false)}>
          <View style={styles.pickerOverlay}>
            <View style={styles.pickerSheet}>
              <Text style={styles.pickerTitle}>Filter by make</Text>
              <ScrollView style={{ maxHeight: 400 }}>
                {['', ...manufacturers].map((m) => (
                  <TouchableOpacity
                    key={m || '__all'}
                    style={styles.pickerOption}
                    onPress={() => { setManufacturer(m); setShowMfrPicker(false); }}
                  >
                    <Text style={[styles.pickerOptionText, manufacturer === m && styles.pickerOptionActive]}>
                      {m || 'All Makes'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              <TouchableOpacity style={styles.pickerClose} onPress={() => setShowMfrPicker(false)}>
                <Text style={styles.pickerCloseText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  closeBtnText: { fontSize: 18, color: colors.textSub },
  backBtn: { width: 64, height: 44, justifyContent: 'center' },
  backBtnText: { fontSize: 15, fontWeight: '600', color: colors.text },
  pickContent: { padding: 16, paddingBottom: 32 },
  pickTitle: { fontSize: 20, fontWeight: '700', color: colors.text },
  pickSub: { fontSize: 14, color: colors.textSub, lineHeight: 20, marginTop: 6, marginBottom: 18 },
  pickNote: { fontSize: 13, color: colors.textSub, marginTop: 2 },
  pickFooter: { padding: 16, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  title: { fontSize: 17, fontWeight: '700', color: colors.text },
  tabBar: { flexDirection: 'row', backgroundColor: colors.surface, padding: 8, gap: 6, borderBottomWidth: 1, borderBottomColor: colors.border },
  tab: { flex: 1, paddingVertical: 8, borderRadius: 4, alignItems: 'center', backgroundColor: 'transparent' },
  tabActive: { backgroundColor: colors.primaryLight },
  tabText: { fontSize: 13, fontWeight: '600', color: colors.textSub },
  tabTextActive: { color: colors.primary },
  manualContainer: { flex: 1 },
  manualContent: { padding: 20, gap: 10 },
  manualLabel: { fontSize: 14, fontWeight: '600', color: colors.text },
  manualInput: { borderWidth: 1.5, borderColor: colors.border, borderRadius: 6, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: colors.text, backgroundColor: colors.surface },
  manualHint: { fontSize: 12, color: colors.textMuted, lineHeight: 17 },
  manualBtn: { backgroundColor: colors.primary, borderRadius: 6, padding: 16, alignItems: 'center', marginTop: 8 },
  manualBtnDisabled: { opacity: 0.4 },
  manualBtnText: { fontSize: 15, fontWeight: '700', color: '#fff' },
  searchRow: { flexDirection: 'row', gap: 8, padding: 12, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  searchInput: { flex: 1, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border, borderRadius: 5, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: colors.text },
  mfrBtn: { backgroundColor: colors.primaryLight, borderWidth: 1, borderColor: colors.primaryBorder, borderRadius: 5, paddingHorizontal: 10, paddingVertical: 9, justifyContent: 'center', maxWidth: 90 },
  mfrBtnText: { fontSize: 12, color: colors.primary, fontWeight: '700' },
  countLabel: { fontSize: 11, color: colors.textMuted, paddingHorizontal: 16, paddingVertical: 8 },
  list: { paddingHorizontal: 12, paddingBottom: 24, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: 5, padding: 13, borderWidth: 1, borderColor: colors.border, gap: 10 },
  rowAdded: { opacity: 0.5, backgroundColor: colors.bg },
  rowLeft: { flex: 1 },
  rowMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  rowMfr: { fontSize: 11, fontWeight: '700', color: colors.primary, textTransform: 'uppercase' },
  rowYear: { fontSize: 11, color: colors.textMuted },
  rowEngine: { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 2 },
  rowEngineAdded: { color: colors.textSub },
  rowVehicles: { fontSize: 12, color: colors.textSub },
  rowRight: { alignItems: 'flex-end' },
  addBadge: { backgroundColor: colors.primaryLight, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, borderWidth: 1, borderColor: colors.primaryBorder },
  addBadgeText: { fontSize: 12, color: colors.primary, fontWeight: '700' },
  addedBadge: { backgroundColor: colors.successLight, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  addedBadgeText: { fontSize: 12, color: colors.success, fontWeight: '700' },
  pickerOverlay: { flex: 1, backgroundColor: 'rgba(21,21,19,0.4)', justifyContent: 'flex-end' },
  pickerSheet: { backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  pickerTitle: { fontSize: 17, fontWeight: '700', color: colors.text, marginBottom: 12 },
  pickerOption: { paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: colors.border },
  pickerOptionText: { fontSize: 15, color: colors.text },
  pickerOptionActive: { color: colors.primary, fontWeight: '700' },
  pickerClose: { marginTop: 12, backgroundColor: colors.bg, borderRadius: 5, padding: 14, alignItems: 'center' },
  pickerCloseText: { fontSize: 15, fontWeight: '600', color: colors.textSub },
});
