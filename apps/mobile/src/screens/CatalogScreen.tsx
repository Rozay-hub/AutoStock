import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Modal,
  SafeAreaView,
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

const colorTokens = {
  brandPrimary: '#2563eb',
  brandLight: '#eff6ff',
  brandBorder: '#bfdbfe',
  textPrimary: '#0f172a',
  textSecondary: '#64748b',
  textMuted: '#94a3b8',
  surface: '#ffffff',
  surfaceAlt: '#f8fafc',
  border: '#e2e8f0',
  danger: '#dc2626',
};

export function CatalogScreen() {
  const [query, setQuery] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [showMfrPicker, setShowMfrPicker] = useState(false);
  const [selectedEntry, setSelectedEntry] = useState<CatalogEntry | null>(null);
  const manufacturers = getAllManufacturers();

  const results = useCallback(() => {
    return searchCatalog(query.trim(), manufacturer || undefined).slice(0, 100);
  }, [query, manufacturer])();

  const handleSelectEntry = (entry: CatalogEntry) => {
    setSelectedEntry(entry);
  };

  if (selectedEntry) {
    return <EntryDetail entry={selectedEntry} onBack={() => setSelectedEntry(null)} />;
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Search bar */}
      <View style={styles.searchContainer}>
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder="Engine code or vehicle (e.g. 1GR-FE, Hilux)"
          placeholderTextColor={colorTokens.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </View>

      {/* Make filter */}
      <View style={styles.filterRow}>
        <TouchableOpacity
          style={styles.filterBtn}
          onPress={() => setShowMfrPicker(true)}
        >
          <Text style={styles.filterBtnText}>
            {manufacturer || 'All Makes'} ▾
          </Text>
        </TouchableOpacity>
        {(query || manufacturer) && (
          <TouchableOpacity
            style={styles.clearBtn}
            onPress={() => { setQuery(''); setManufacturer(''); }}
          >
            <Text style={styles.clearBtnText}>Clear</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Results */}
      {results.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyText}>No results. Try a different search.</Text>
        </View>
      ) : (
        <FlatList
          data={results}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.resultCard}
              onPress={() => handleSelectEntry(item)}
              activeOpacity={0.7}
            >
              <View style={styles.resultHeader}>
                <Text style={styles.mfrLabel}>{item.manufacturer}</Text>
                {item.yearRange ? <Text style={styles.yearLabel}>{item.yearRange}</Text> : null}
              </View>
              <Text style={styles.engineModel}>{item.engineModel}</Text>
              {item.vehicles ? (
                <Text style={styles.vehicles} numberOfLines={2}>{item.vehicles}</Text>
              ) : null}
              <View style={styles.partNumbers}>
                {item.mainBearing && (
                  <View style={styles.partChip}>
                    <Text style={styles.partChipLabel}>Main</Text>
                    <Text style={styles.partChipValue}>{item.mainBearing}</Text>
                  </View>
                )}
                {item.conrodBearing && (
                  <View style={styles.partChip}>
                    <Text style={styles.partChipLabel}>Con-rod</Text>
                    <Text style={styles.partChipValue}>{item.conrodBearing}</Text>
                  </View>
                )}
              </View>
            </TouchableOpacity>
          )}
        />
      )}

      {/* Manufacturer picker modal */}
      <Modal visible={showMfrPicker} animationType="slide" transparent>
        <View style={styles.pickerOverlay}>
          <View style={styles.pickerSheet}>
            <Text style={styles.pickerTitle}>Select Make</Text>
            <ScrollView>
              <TouchableOpacity
                style={styles.pickerOption}
                onPress={() => { setManufacturer(''); setShowMfrPicker(false); }}
              >
                <Text style={[styles.pickerOptionText, !manufacturer && styles.pickerOptionActive]}>
                  All Makes
                </Text>
              </TouchableOpacity>
              {manufacturers.map((m) => (
                <TouchableOpacity
                  key={m}
                  style={styles.pickerOption}
                  onPress={() => { setManufacturer(m); setShowMfrPicker(false); }}
                >
                  <Text style={[styles.pickerOptionText, manufacturer === m && styles.pickerOptionActive]}>
                    {m}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TouchableOpacity style={styles.pickerClose} onPress={() => setShowMfrPicker(false)}>
              <Text style={styles.pickerCloseText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function EntryDetail({ entry, onBack }: { entry: CatalogEntry; onBack: () => void }) {
  const types = getAvailableBearingTypes(entry);

  return (
    <SafeAreaView style={styles.container}>
      <TouchableOpacity style={styles.backBtn} onPress={onBack}>
        <Text style={styles.backBtnText}>← Back to Results</Text>
      </TouchableOpacity>
      <ScrollView contentContainerStyle={styles.detailContent}>
        <View style={styles.detailHeader}>
          <Text style={styles.detailMfr}>{entry.manufacturer}</Text>
          <Text style={styles.detailEngine}>{entry.engineModel}</Text>
          {entry.yearRange || entry.displacement ? (
            <Text style={styles.detailMeta}>
              {[entry.yearRange, entry.displacement].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
        </View>

        {entry.vehicles ? (
          <View style={styles.detailSection}>
            <Text style={styles.detailSectionTitle}>VEHICLE APPLICATIONS</Text>
            <Text style={styles.detailVehicles}>{entry.vehicles}</Text>
          </View>
        ) : null}

        <View style={styles.detailSection}>
          <Text style={styles.detailSectionTitle}>PART NUMBERS</Text>
          {types.map((type) => {
            const partNo = getBearingPartNumber(entry, type);
            if (!partNo) return null;
            return (
              <View key={type} style={styles.partRow}>
                <Text style={styles.partRowLabel}>{BEARING_TYPE_LABELS[type]}</Text>
                <Text style={styles.partRowValue}>{partNo}</Text>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colorTokens.surfaceAlt },
  searchContainer: { padding: 12, backgroundColor: colorTokens.surface, borderBottomWidth: 1, borderBottomColor: colorTokens.border },
  searchInput: {
    backgroundColor: colorTokens.surfaceAlt,
    borderWidth: 1,
    borderColor: colorTokens.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: colorTokens.textPrimary,
  },
  filterRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, gap: 8, backgroundColor: colorTokens.surface, borderBottomWidth: 1, borderBottomColor: colorTokens.border },
  filterBtn: { borderWidth: 1, borderColor: colorTokens.brandBorder, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: colorTokens.brandLight },
  filterBtnText: { fontSize: 13, color: colorTokens.brandPrimary, fontWeight: '600' },
  clearBtn: { borderWidth: 1, borderColor: colorTokens.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  clearBtnText: { fontSize: 13, color: colorTokens.textSecondary },
  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  emptyText: { fontSize: 15, color: colorTokens.textSecondary, textAlign: 'center' },
  emptyHint: { fontSize: 13, color: colorTokens.textMuted, marginTop: 6, textAlign: 'center' },
  list: { padding: 12, gap: 10 },
  resultCard: { backgroundColor: colorTokens.surface, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: colorTokens.border, marginBottom: 8 },
  resultHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
  mfrLabel: { fontSize: 11, fontWeight: '700', color: colorTokens.brandPrimary, textTransform: 'uppercase', letterSpacing: 0.5 },
  yearLabel: { fontSize: 11, color: colorTokens.textMuted },
  engineModel: { fontSize: 16, fontWeight: '700', color: colorTokens.textPrimary, marginBottom: 3 },
  vehicles: { fontSize: 12, color: colorTokens.textSecondary, lineHeight: 17, marginBottom: 8 },
  partNumbers: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  partChip: { backgroundColor: colorTokens.surfaceAlt, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, borderWidth: 1, borderColor: colorTokens.border },
  partChipLabel: { fontSize: 10, color: colorTokens.textMuted },
  partChipValue: { fontSize: 12, fontFamily: 'monospace', fontWeight: '700', color: colorTokens.textPrimary },
  pickerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  pickerSheet: { backgroundColor: colorTokens.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, maxHeight: '70%' },
  pickerTitle: { fontSize: 17, fontWeight: '700', color: colorTokens.textPrimary, marginBottom: 12 },
  pickerOption: { paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: colorTokens.border },
  pickerOptionText: { fontSize: 15, color: colorTokens.textPrimary },
  pickerOptionActive: { color: colorTokens.brandPrimary, fontWeight: '700' },
  pickerClose: { marginTop: 12, backgroundColor: colorTokens.surfaceAlt, borderRadius: 10, padding: 14, alignItems: 'center' },
  pickerCloseText: { fontSize: 15, fontWeight: '600', color: colorTokens.textSecondary },
  backBtn: { padding: 14, borderBottomWidth: 1, borderBottomColor: colorTokens.border, backgroundColor: colorTokens.surface },
  backBtnText: { fontSize: 14, color: colorTokens.brandPrimary, fontWeight: '600' },
  detailContent: { padding: 16, gap: 16 },
  detailHeader: { backgroundColor: colorTokens.brandLight, borderRadius: 12, padding: 16, borderWidth: 1, borderColor: colorTokens.brandBorder },
  detailMfr: { fontSize: 11, fontWeight: '700', color: colorTokens.brandPrimary, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 },
  detailEngine: { fontSize: 22, fontWeight: '800', color: colorTokens.textPrimary, marginBottom: 4 },
  detailMeta: { fontSize: 12, color: colorTokens.textSecondary },
  detailSection: { gap: 8 },
  detailSectionTitle: { fontSize: 11, fontWeight: '700', color: colorTokens.textMuted, textTransform: 'uppercase', letterSpacing: 0.8 },
  detailVehicles: { fontSize: 14, color: colorTokens.textPrimary, lineHeight: 20 },
  partRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: colorTokens.surface, borderRadius: 8, padding: 12, borderWidth: 1, borderColor: colorTokens.border },
  partRowLabel: { fontSize: 13, color: colorTokens.textSecondary },
  partRowValue: { fontSize: 15, fontFamily: 'monospace', fontWeight: '800', color: colorTokens.textPrimary },
});
