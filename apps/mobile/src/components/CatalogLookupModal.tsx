import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  Modal,
  StyleSheet,
  SafeAreaView,
  ScrollView,
} from 'react-native';
import {
  searchCatalog,
  getAllManufacturers,
  getAvailableBearingTypes,
  getBearingPartNumber,
  BEARING_TYPE_LABELS,
  type CatalogEntry,
  type BearingType,
} from '../lib/catalogService';

export interface CatalogSelection {
  partNumber: string;
  productName: string;   // e.g. "3F Conrod Bearing"
  bearingType: BearingType;
  engineModel: string;
  manufacturer: string;
}

interface CatalogLookupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (selection: CatalogSelection) => void;
}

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
};

export function CatalogLookupModal({ isOpen, onClose, onSelect }: CatalogLookupModalProps) {
  const [query, setQuery] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [results, setResults] = useState<CatalogEntry[]>([]);
  const [selectedEntry, setSelectedEntry] = useState<CatalogEntry | null>(null);
  const [selectedType, setSelectedType] = useState<BearingType | null>(null);
  const [showMfrPicker, setShowMfrPicker] = useState(false);
  const manufacturers = getAllManufacturers();

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setManufacturer('');
    setResults([]);
    setSelectedEntry(null);
    setSelectedType(null);
  }, [isOpen]);

  useEffect(() => {
    setResults(searchCatalog(query.trim(), manufacturer || undefined).slice(0, 60));
  }, [query, manufacturer]);

  const handleSelectEntry = (entry: CatalogEntry) => {
    setSelectedEntry(entry);
    const types = getAvailableBearingTypes(entry);
    setSelectedType(types[0] ?? null);
  };

  const handleConfirm = () => {
    if (!selectedEntry || !selectedType) return;
    const partNo = getBearingPartNumber(selectedEntry, selectedType);
    if (!partNo) return;
    onSelect({
      partNumber: partNo,
      productName: `${selectedEntry.engineModel} ${BEARING_TYPE_LABELS[selectedType]}`,
      bearingType: selectedType,
      engineModel: selectedEntry.engineModel,
      manufacturer: selectedEntry.manufacturer,
    });
    onClose();
  };

  return (
    <Modal visible={isOpen} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} style={styles.headerBack}>
            <Text style={styles.headerBackText}>✕</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Bearing Catalog</Text>
          <View style={{ width: 32 }} />
        </View>

        {selectedEntry ? (
          /* Detail view */
          <ScrollView style={styles.detailScroll} contentContainerStyle={styles.detailContent}>
            <TouchableOpacity onPress={() => setSelectedEntry(null)} style={styles.backRow}>
              <Text style={styles.backRowText}>← Back to results</Text>
            </TouchableOpacity>

            <View style={styles.detailCard}>
              <Text style={styles.detailMfr}>{selectedEntry.manufacturer}</Text>
              <Text style={styles.detailEngine}>{selectedEntry.engineModel}</Text>
              {selectedEntry.yearRange ? <Text style={styles.detailMeta}>{selectedEntry.yearRange}</Text> : null}
              {selectedEntry.vehicles ? (
                <Text style={styles.detailVehicles} numberOfLines={4}>{selectedEntry.vehicles}</Text>
              ) : null}
            </View>

            <Text style={styles.sectionTitle}>SELECT PART NUMBER</Text>
            {getAvailableBearingTypes(selectedEntry).map((type) => {
              const partNo = getBearingPartNumber(selectedEntry, type);
              if (!partNo) return null;
              return (
                <TouchableOpacity
                  key={type}
                  style={[styles.typeRow, selectedType === type && styles.typeRowSelected]}
                  onPress={() => setSelectedType(type)}
                >
                  <Text style={[styles.typeLabel, selectedType === type && styles.typeLabelSelected]}>
                    {BEARING_TYPE_LABELS[type]}
                  </Text>
                  <Text style={[styles.typePartNo, selectedType === type && styles.typePartNoSelected]}>
                    {partNo}
                  </Text>
                </TouchableOpacity>
              );
            })}

            {selectedType && (
              <View style={styles.confirmBox}>
                <View>
                  <Text style={styles.confirmLabel}>Product name</Text>
                  <Text style={styles.confirmName}>
                    {selectedEntry.engineModel} {BEARING_TYPE_LABELS[selectedType]}
                  </Text>
                  <Text style={styles.confirmPartNo}>
                    Part No: {getBearingPartNumber(selectedEntry, selectedType)}
                  </Text>
                </View>
                <TouchableOpacity style={styles.confirmBtn} onPress={handleConfirm}>
                  <Text style={styles.confirmBtnText}>Use This</Text>
                </TouchableOpacity>
              </View>
            )}
          </ScrollView>
        ) : (
          /* Search view */
          <>
            <View style={styles.searchBar}>
              <TextInput
                style={styles.searchInput}
                value={query}
                onChangeText={setQuery}
                placeholder="Engine code or vehicle..."
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
              />
              <TouchableOpacity
                style={styles.mfrBtn}
                onPress={() => setShowMfrPicker(true)}
              >
                <Text style={styles.mfrBtnText} numberOfLines={1}>
                  {manufacturer || 'All'} ▾
                </Text>
              </TouchableOpacity>
            </View>

            {results.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyText}>No results found</Text>
              </View>
            ) : (
              <FlatList
                data={results}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: 12, gap: 8 }}
                renderItem={({ item }) => (
                  <TouchableOpacity
                    style={styles.resultCard}
                    onPress={() => handleSelectEntry(item)}
                    activeOpacity={0.7}
                  >
                    <View style={styles.resultTop}>
                      <Text style={styles.resultMfr}>{item.manufacturer}</Text>
                      {item.yearRange ? <Text style={styles.resultYear}>{item.yearRange}</Text> : null}
                    </View>
                    <Text style={styles.resultEngine}>{item.engineModel}</Text>
                    {item.vehicles ? (
                      <Text style={styles.resultVehicles} numberOfLines={1}>{item.vehicles}</Text>
                    ) : null}
                    <View style={styles.resultParts}>
                      {item.mainBearing && (
                        <Text style={styles.resultPartChip}>Main: {item.mainBearing}</Text>
                      )}
                      {item.conrodBearing && (
                        <Text style={styles.resultPartChip}>Con-rod: {item.conrodBearing}</Text>
                      )}
                    </View>
                  </TouchableOpacity>
                )}
              />
            )}
          </>
        )}

        {/* Manufacturer picker */}
        <Modal visible={showMfrPicker} animationType="slide" transparent onRequestClose={() => setShowMfrPicker(false)}>
          <View style={styles.pickerOverlay}>
            <View style={styles.pickerSheet}>
              <Text style={styles.pickerTitle}>Select Make</Text>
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
  headerBack: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  headerBackText: { fontSize: 18, color: colors.textSub },
  headerTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
  searchBar: { flexDirection: 'row', gap: 8, padding: 12, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  searchInput: { flex: 1, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: colors.text },
  mfrBtn: { backgroundColor: colors.primaryLight, borderWidth: 1, borderColor: colors.primaryBorder, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 9, justifyContent: 'center', maxWidth: 90 },
  mfrBtnText: { fontSize: 12, color: colors.primary, fontWeight: '700' },
  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  emptyText: { fontSize: 15, color: colors.textSub, textAlign: 'center' },
  emptyHint: { fontSize: 13, color: colors.textMuted, marginTop: 6, textAlign: 'center' },
  resultCard: { backgroundColor: colors.surface, borderRadius: 10, padding: 12, borderWidth: 1, borderColor: colors.border, marginBottom: 6 },
  resultTop: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
  resultMfr: { fontSize: 11, fontWeight: '700', color: colors.primary, textTransform: 'uppercase' },
  resultYear: { fontSize: 11, color: colors.textMuted },
  resultEngine: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 2 },
  resultVehicles: { fontSize: 12, color: colors.textSub, marginBottom: 6 },
  resultParts: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  resultPartChip: { fontSize: 11, fontFamily: 'monospace', backgroundColor: colors.bg, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2, borderWidth: 1, borderColor: colors.border, color: colors.text, fontWeight: '600' },
  detailScroll: { flex: 1 },
  detailContent: { padding: 16, gap: 14 },
  backRow: { marginBottom: 4 },
  backRowText: { fontSize: 14, color: colors.primary, fontWeight: '600' },
  detailCard: { backgroundColor: colors.primaryLight, borderRadius: 12, padding: 16, borderWidth: 1, borderColor: colors.primaryBorder },
  detailMfr: { fontSize: 11, fontWeight: '700', color: colors.primary, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 },
  detailEngine: { fontSize: 22, fontWeight: '800', color: colors.text, marginBottom: 4 },
  detailMeta: { fontSize: 12, color: colors.textSub, marginBottom: 4 },
  detailVehicles: { fontSize: 13, color: colors.text, lineHeight: 19 },
  sectionTitle: { fontSize: 11, fontWeight: '700', color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.8 },
  typeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: colors.surface, borderRadius: 10, padding: 14, borderWidth: 1, borderColor: colors.border },
  typeRowSelected: { backgroundColor: colors.primaryLight, borderColor: colors.primary },
  typeLabel: { fontSize: 14, color: colors.textSub },
  typeLabelSelected: { color: colors.primary, fontWeight: '600' },
  typePartNo: { fontSize: 16, fontFamily: 'monospace', fontWeight: '800', color: colors.text },
  typePartNoSelected: { color: colors.primary },
  confirmBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.bg, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: colors.border, gap: 12 },
  confirmLabel: { fontSize: 11, color: colors.textMuted, marginBottom: 2 },
  confirmName: { fontSize: 15, fontWeight: '700', color: colors.text },
  confirmPartNo: { fontSize: 11, fontFamily: 'monospace', color: colors.textSub, marginTop: 2 },
  confirmBtn: { backgroundColor: colors.primary, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12, alignItems: 'center' },
  confirmBtnText: { fontSize: 14, fontWeight: '700', color: '#ffffff' },
  pickerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  pickerSheet: { backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  pickerTitle: { fontSize: 17, fontWeight: '700', color: colors.text, marginBottom: 12 },
  pickerOption: { paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: colors.border },
  pickerOptionText: { fontSize: 15, color: colors.text },
  pickerOptionActive: { color: colors.primary, fontWeight: '700' },
  pickerClose: { marginTop: 12, backgroundColor: colors.bg, borderRadius: 10, padding: 14, alignItems: 'center' },
  pickerCloseText: { fontSize: 15, fontWeight: '600', color: colors.textSub },
});
