import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, FlatList, Modal, StyleSheet,
  SafeAreaView, ScrollView, KeyboardAvoidingView, Platform,
} from 'react-native';
import { searchCatalog, getAllManufacturers, getAllCatalogEntries, type CatalogEntry } from '../lib/catalogService';

interface EnginePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (engineModel: string, manufacturer: string) => void;
  existingNames?: string[];
}

type Tab = 'catalog' | 'manual';

const colors = {
  primary: '#2563eb',
  primaryLight: '#eff6ff',
  primaryBorder: '#bfdbfe',
  text: '#0f172a',
  textSub: '#64748b',
  textMuted: '#94a3b8',
  surface: '#ffffff',
  bg: '#f8fafc',
  border: '#e2e8f0',
  success: '#16a34a',
  successLight: '#f0fdf4',
};

export function EnginePickerModal({ isOpen, onClose, onSelect, existingNames = [] }: EnginePickerModalProps) {
  const [tab, setTab] = useState<Tab>('catalog');
  const [query, setQuery] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [manualName, setManualName] = useState('');
  const [showMfrPicker, setShowMfrPicker] = useState(false);
  const manufacturers = getAllManufacturers();
  const existingSet = new Set(existingNames.map((n) => n.toUpperCase()));

  useEffect(() => {
    if (isOpen) {
      setTab('catalog');
      setQuery('');
      setManufacturer('');
      setManualName('');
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
    onSelect(entry.engineModel, entry.manufacturer);
    onClose();
  };

  const handleManualAdd = () => {
    const name = manualName.trim();
    if (!name) return;
    onSelect(name, '');
    onClose();
  };

  return (
    <Modal visible={isOpen} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>✕</Text>
          </TouchableOpacity>
          <Text style={styles.title}>Add Engine Type</Text>
          <View style={{ width: 32 }} />
        </View>

        {/* Tabs */}
        <View style={styles.tabBar}>
          <TouchableOpacity
            style={[styles.tab, tab === 'catalog' && styles.tabActive]}
            onPress={() => setTab('catalog')}
          >
            <Text style={[styles.tabText, tab === 'catalog' && styles.tabTextActive]}>
              📖 From Catalog
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tab, tab === 'manual' && styles.tabActive]}
            onPress={() => setTab('manual')}
          >
            <Text style={[styles.tabText, tab === 'manual' && styles.tabTextActive]}>
              ✏️ Enter Manually
            </Text>
          </TouchableOpacity>
        </View>

        {tab === 'manual' ? (
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.manualContainer}
          >
            <View style={styles.manualContent}>
              <Text style={styles.manualLabel}>Engine Type Name</Text>
              <TextInput
                style={styles.manualInput}
                value={manualName}
                onChangeText={setManualName}
                placeholder="e.g. 1AZ, 2GR, K24, 4G63..."
                placeholderTextColor={colors.textMuted}
                autoFocus
                autoCapitalize="characters"
              />
              <Text style={styles.manualHint}>
                Use this for custom or unlisted engine types not found in the TAIHO catalog.
              </Text>
              <TouchableOpacity
                style={[styles.manualBtn, !manualName.trim() && styles.manualBtnDisabled]}
                onPress={handleManualAdd}
                disabled={!manualName.trim()}
              >
                <Text style={styles.manualBtnText}>Add Engine Type</Text>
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
                placeholder="Search engine or vehicle..."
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
                          <Text style={styles.addedBadgeText}>✓ Added</Text>
                        </View>
                      ) : (
                        <View style={styles.addBadge}>
                          <Text style={styles.addBadgeText}>+ Add</Text>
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
              <Text style={styles.pickerTitle}>Filter by Make</Text>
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
  closeBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  closeBtnText: { fontSize: 18, color: colors.textSub },
  title: { fontSize: 17, fontWeight: '700', color: colors.text },
  tabBar: { flexDirection: 'row', backgroundColor: colors.surface, padding: 8, gap: 6, borderBottomWidth: 1, borderBottomColor: colors.border },
  tab: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center', backgroundColor: 'transparent' },
  tabActive: { backgroundColor: colors.primaryLight },
  tabText: { fontSize: 13, fontWeight: '600', color: colors.textSub },
  tabTextActive: { color: colors.primary },
  manualContainer: { flex: 1 },
  manualContent: { padding: 20, gap: 10 },
  manualLabel: { fontSize: 14, fontWeight: '600', color: colors.text },
  manualInput: { borderWidth: 1.5, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: colors.text, backgroundColor: colors.surface },
  manualHint: { fontSize: 12, color: colors.textMuted, lineHeight: 17 },
  manualBtn: { backgroundColor: colors.primary, borderRadius: 12, padding: 16, alignItems: 'center', marginTop: 8 },
  manualBtnDisabled: { opacity: 0.4 },
  manualBtnText: { fontSize: 15, fontWeight: '700', color: '#fff' },
  searchRow: { flexDirection: 'row', gap: 8, padding: 12, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  searchInput: { flex: 1, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: colors.text },
  mfrBtn: { backgroundColor: colors.primaryLight, borderWidth: 1, borderColor: colors.primaryBorder, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 9, justifyContent: 'center', maxWidth: 90 },
  mfrBtnText: { fontSize: 12, color: colors.primary, fontWeight: '700' },
  countLabel: { fontSize: 11, color: colors.textMuted, paddingHorizontal: 16, paddingVertical: 8 },
  list: { paddingHorizontal: 12, paddingBottom: 24, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: 10, padding: 13, borderWidth: 1, borderColor: colors.border, gap: 10 },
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
  pickerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  pickerSheet: { backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  pickerTitle: { fontSize: 17, fontWeight: '700', color: colors.text, marginBottom: 12 },
  pickerOption: { paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: colors.border },
  pickerOptionText: { fontSize: 15, color: colors.text },
  pickerOptionActive: { color: colors.primary, fontWeight: '700' },
  pickerClose: { marginTop: 12, backgroundColor: colors.bg, borderRadius: 10, padding: 14, alignItems: 'center' },
  pickerCloseText: { fontSize: 15, fontWeight: '600', color: colors.textSub },
});
