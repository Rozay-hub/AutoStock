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
} from '../lib/catalogService';
import {
  searchPistonRings,
  getAllPistonRingMakers,
  searchCylinderLiners,
  getAllCylinderLinerMakers,
  type PistonRingEntry,
  type CylinderLinerEntry,
} from '../lib/pistonRingCatalogService';

type CatalogCategory = 'bearing' | 'piston_ring' | 'cylinder_liner';

const CATEGORY_LABELS: Record<CatalogCategory, string> = {
  bearing: 'Bearings',
  piston_ring: 'Piston Rings',
  cylinder_liner: 'Cylinder Liners',
};

const colorTokens = {
  brandPrimary: '#151513',
  brandLight: '#F2F1EE',
  brandBorder: '#CBC8C1',
  textPrimary: '#151513',
  textSecondary: '#75726C',
  textMuted: '#A3A09A',
  surface: '#ffffff',
  surfaceAlt: '#F2F1EE',
  border: '#E1DFDA',
  danger: '#B23A24',
};

export function CatalogScreen() {
  const [category, setCategory] = useState<CatalogCategory>('bearing');
  const [query, setQuery] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [showMfrPicker, setShowMfrPicker] = useState(false);
  const [selectedBearing, setSelectedBearing] = useState<CatalogEntry | null>(null);
  const [selectedRing, setSelectedRing] = useState<PistonRingEntry | null>(null);
  const [selectedLiner, setSelectedLiner] = useState<CylinderLinerEntry | null>(null);

  const manufacturers =
    category === 'bearing'
      ? getAllManufacturers()
      : category === 'piston_ring'
        ? getAllPistonRingMakers()
        : getAllCylinderLinerMakers();

  const handleCategoryChange = (cat: CatalogCategory) => {
    setCategory(cat);
    setQuery('');
    setManufacturer('');
    setSelectedBearing(null);
    setSelectedRing(null);
    setSelectedLiner(null);
  };

  const bearingResults = useCallback(
    () => (category === 'bearing' ? searchCatalog(query.trim(), manufacturer || undefined) : []),
    [category, query, manufacturer]
  )();
  const ringResults = useCallback(
    () => (category === 'piston_ring' ? searchPistonRings(query.trim(), manufacturer || undefined) : []),
    [category, query, manufacturer]
  )();
  const linerResults = useCallback(
    () => (category === 'cylinder_liner' ? searchCylinderLiners(query.trim(), manufacturer || undefined) : []),
    [category, query, manufacturer]
  )();

  if (selectedBearing) return <BearingDetailScreen entry={selectedBearing} onBack={() => setSelectedBearing(null)} />;
  if (selectedRing) return <PistonRingDetailScreen entry={selectedRing} onBack={() => setSelectedRing(null)} />;
  if (selectedLiner) return <CylinderLinerDetailScreen entry={selectedLiner} onBack={() => setSelectedLiner(null)} />;

  return (
    <SafeAreaView style={styles.container}>
      {/* Category tabs */}
      <View style={styles.tabRow}>
        {(Object.keys(CATEGORY_LABELS) as CatalogCategory[]).map((cat) => (
          <TouchableOpacity
            key={cat}
            style={[styles.tabBtn, category === cat && styles.tabBtnActive]}
            onPress={() => handleCategoryChange(cat)}
          >
            <Text style={[styles.tabBtnText, category === cat && styles.tabBtnTextActive]}>
              {CATEGORY_LABELS[cat]}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Search bar */}
      <View style={styles.searchContainer}>
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder="Engine code or vehicle..."
          placeholderTextColor={colorTokens.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </View>

      {/* Make filter */}
      <View style={styles.filterRow}>
        <TouchableOpacity style={styles.filterBtn} onPress={() => setShowMfrPicker(true)}>
          <Text style={styles.filterBtnText}>{manufacturer || 'All Makes'} ▾</Text>
        </TouchableOpacity>
        {(query || manufacturer) && (
          <TouchableOpacity style={styles.clearBtn} onPress={() => { setQuery(''); setManufacturer(''); }}>
            <Text style={styles.clearBtnText}>Clear</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Results */}
      {category === 'bearing' && <BearingList results={bearingResults} onSelect={setSelectedBearing} />}
      {category === 'piston_ring' && <PistonRingList results={ringResults} onSelect={setSelectedRing} />}
      {category === 'cylinder_liner' && <CylinderLinerList results={linerResults} onSelect={setSelectedLiner} />}

      {/* Manufacturer picker modal */}
      <Modal visible={showMfrPicker} animationType="slide" transparent>
        <View style={styles.pickerOverlay}>
          <View style={styles.pickerSheet}>
            <Text style={styles.pickerTitle}>Select make</Text>
            <ScrollView>
              <TouchableOpacity style={styles.pickerOption} onPress={() => { setManufacturer(''); setShowMfrPicker(false); }}>
                <Text style={[styles.pickerOptionText, !manufacturer && styles.pickerOptionActive]}>All Makes</Text>
              </TouchableOpacity>
              {manufacturers.map((m) => (
                <TouchableOpacity key={m} style={styles.pickerOption} onPress={() => { setManufacturer(m); setShowMfrPicker(false); }}>
                  <Text style={[styles.pickerOptionText, manufacturer === m && styles.pickerOptionActive]}>{m}</Text>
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

// ============================================
// Bearing list + detail
// ============================================

function BearingList({ results, onSelect }: { results: CatalogEntry[]; onSelect: (e: CatalogEntry) => void }) {
  if (results.length === 0) {
    return (
      <View style={styles.emptyState}>
        <Text style={styles.emptyText}>No results. Try a different search.</Text>
      </View>
    );
  }
  return (
    <FlatList
      data={results}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.list}
      renderItem={({ item }) => (
        <TouchableOpacity style={styles.resultCard} onPress={() => onSelect(item)} activeOpacity={0.7}>
          <View style={styles.resultHeader}>
            <Text style={styles.mfrLabel}>{item.manufacturer}</Text>
            {item.yearRange ? <Text style={styles.yearLabel}>{item.yearRange}</Text> : null}
          </View>
          <Text style={styles.engineModel}>{item.engineModel}</Text>
          {item.vehicles ? <Text style={styles.vehicles} numberOfLines={2}>{item.vehicles}</Text> : null}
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
  );
}

function BearingDetailScreen({ entry, onBack }: { entry: CatalogEntry; onBack: () => void }) {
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
            <Text style={styles.detailMeta}>{[entry.yearRange, entry.displacement].filter(Boolean).join(' · ')}</Text>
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

// ============================================
// Piston-ring list + detail
// ============================================

function PistonRingList({ results, onSelect }: { results: PistonRingEntry[]; onSelect: (e: PistonRingEntry) => void }) {
  if (results.length === 0) {
    return (
      <View style={styles.emptyState}>
        <Text style={styles.emptyText}>No results. Try a different search.</Text>
      </View>
    );
  }
  return (
    <FlatList
      data={results}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.list}
      renderItem={({ item }) => (
        <TouchableOpacity style={styles.resultCard} onPress={() => onSelect(item)} activeOpacity={0.7}>
          <View style={styles.resultHeader}>
            <Text style={styles.mfrLabel}>{item.maker}</Text>
            <Text style={styles.yearLabel}>{item.brand}</Text>
            {item.displacementCc ? <Text style={styles.yearLabel}>{item.displacementCc}cc</Text> : null}
          </View>
          <Text style={styles.engineModel}>{item.engineModel}</Text>
          {item.vehicles ? <Text style={styles.vehicles} numberOfLines={2}>{item.vehicles}</Text> : null}
          <View style={styles.partNumbers}>
            <View style={styles.partChip}>
              <Text style={styles.partChipLabel}>Code</Text>
              <Text style={styles.partChipValue}>{item.catalogCode}</Text>
            </View>
          </View>
        </TouchableOpacity>
      )}
    />
  );
}

function PistonRingDetailScreen({ entry, onBack }: { entry: PistonRingEntry; onBack: () => void }) {
  return (
    <SafeAreaView style={styles.container}>
      <TouchableOpacity style={styles.backBtn} onPress={onBack}>
        <Text style={styles.backBtnText}>← Back to Results</Text>
      </TouchableOpacity>
      <ScrollView contentContainerStyle={styles.detailContent}>
        <View style={styles.detailHeader}>
          <Text style={styles.detailMfr}>{entry.maker} · {entry.brand}</Text>
          <Text style={styles.detailEngine}>{entry.engineModel}</Text>
          {entry.displacementCc ? (
            <Text style={styles.detailMeta}>{entry.displacementCc}cc{entry.cylinders ? ` · ${entry.cylinders}cyl` : ''}</Text>
          ) : null}
        </View>
        {entry.vehicles ? (
          <View style={styles.detailSection}>
            <Text style={styles.detailSectionTitle}>VEHICLE APPLICATIONS</Text>
            <Text style={styles.detailVehicles}>{entry.vehicles}</Text>
          </View>
        ) : null}
        <View style={styles.detailSection}>
          <Text style={styles.detailSectionTitle}>RING SET POSITIONS</Text>
          {entry.positions.map((p, i) => (
            <View key={i} style={styles.partRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.partRowLabel}>{p.position}</Text>
                <Text style={styles.partRowSub}>
                  {[p.d1, p.h1, p.a1].map((v) => v ?? '—').join(' × ')} {p.detail ? `· ${p.detail}` : ''}
                </Text>
              </View>
              <Text style={styles.partRowValue}>{p.reference || '—'}</Text>
            </View>
          ))}
        </View>
        <View style={styles.detailSection}>
          <Text style={styles.detailSectionTitle}>CATALOG CODE</Text>
          <Text style={styles.detailVehicles}>{entry.catalogCode}</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// ============================================
// Cylinder-liner list + detail
// ============================================

function CylinderLinerList({ results, onSelect }: { results: CylinderLinerEntry[]; onSelect: (e: CylinderLinerEntry) => void }) {
  if (results.length === 0) {
    return (
      <View style={styles.emptyState}>
        <Text style={styles.emptyText}>No results. Try a different search.</Text>
      </View>
    );
  }
  return (
    <FlatList
      data={results}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.list}
      renderItem={({ item }) => (
        <TouchableOpacity style={styles.resultCard} onPress={() => onSelect(item)} activeOpacity={0.7}>
          <View style={styles.resultHeader}>
            <Text style={styles.mfrLabel}>{item.maker}</Text>
            <Text style={styles.yearLabel}>{item.brand}</Text>
            {item.displacementCc ? <Text style={styles.yearLabel}>{item.displacementCc}cc</Text> : null}
          </View>
          <Text style={styles.engineModel}>{item.engineModel}</Text>
          {item.type ? <Text style={styles.vehicles}>Type: {item.type}</Text> : null}
          <View style={styles.partNumbers}>
            <View style={styles.partChip}>
              <Text style={styles.partChipLabel}>Code</Text>
              <Text style={styles.partChipValue}>{item.catalogCode}</Text>
            </View>
          </View>
        </TouchableOpacity>
      )}
    />
  );
}

function CylinderLinerDetailScreen({ entry, onBack }: { entry: CylinderLinerEntry; onBack: () => void }) {
  return (
    <SafeAreaView style={styles.container}>
      <TouchableOpacity style={styles.backBtn} onPress={onBack}>
        <Text style={styles.backBtnText}>← Back to Results</Text>
      </TouchableOpacity>
      <ScrollView contentContainerStyle={styles.detailContent}>
        <View style={styles.detailHeader}>
          <Text style={styles.detailMfr}>{entry.maker} · {entry.brand}</Text>
          <Text style={styles.detailEngine}>{entry.engineModel}</Text>
          {entry.displacementCc ? <Text style={styles.detailMeta}>{entry.displacementCc}cc</Text> : null}
        </View>
        <View style={styles.detailSection}>
          <Text style={styles.detailSectionTitle}>SPECIFICATIONS</Text>
          <View style={styles.partRow}>
            <Text style={styles.partRowLabel}>Type</Text>
            <Text style={styles.partRowValue}>{entry.type || '—'}</Text>
          </View>
          {entry.boreOrA !== null && (
            <View style={styles.partRow}>
              <Text style={styles.partRowLabel}>Bore / A (mm)</Text>
              <Text style={styles.partRowValue}>{entry.boreOrA}</Text>
            </View>
          )}
          {entry.dims ? (
            <View style={styles.partRow}>
              <Text style={styles.partRowLabel}>Dimensions (mm)</Text>
              <Text style={styles.partRowValue}>{entry.dims}</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.detailSection}>
          <Text style={styles.detailSectionTitle}>CATALOG CODE</Text>
          <Text style={styles.detailVehicles}>{entry.catalogCode}</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colorTokens.surfaceAlt },
  tabRow: { flexDirection: 'row', gap: 4, padding: 8, backgroundColor: colorTokens.surface, borderBottomWidth: 1, borderBottomColor: colorTokens.border },
  tabBtn: { flex: 1, paddingVertical: 8, borderRadius: 4, alignItems: 'center', backgroundColor: colorTokens.surfaceAlt },
  tabBtnActive: { backgroundColor: colorTokens.brandLight, borderWidth: 1, borderColor: colorTokens.brandBorder },
  tabBtnText: { fontSize: 12, fontWeight: '600', color: colorTokens.textSecondary },
  tabBtnTextActive: { color: colorTokens.brandPrimary },
  searchContainer: { padding: 12, backgroundColor: colorTokens.surface, borderBottomWidth: 1, borderBottomColor: colorTokens.border },
  searchInput: {
    backgroundColor: colorTokens.surfaceAlt,
    borderWidth: 1,
    borderColor: colorTokens.border,
    borderRadius: 5,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: colorTokens.textPrimary,
  },
  filterRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, gap: 8, backgroundColor: colorTokens.surface, borderBottomWidth: 1, borderBottomColor: colorTokens.border },
  filterBtn: { borderWidth: 1, borderColor: colorTokens.brandBorder, borderRadius: 4, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: colorTokens.brandLight },
  filterBtnText: { fontSize: 13, color: colorTokens.brandPrimary, fontWeight: '600' },
  clearBtn: { borderWidth: 1, borderColor: colorTokens.border, borderRadius: 4, paddingHorizontal: 12, paddingVertical: 6 },
  clearBtnText: { fontSize: 13, color: colorTokens.textSecondary },
  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  emptyText: { fontSize: 15, color: colorTokens.textSecondary, textAlign: 'center' },
  emptyHint: { fontSize: 13, color: colorTokens.textMuted, marginTop: 6, textAlign: 'center' },
  list: { padding: 12, gap: 10 },
  resultCard: { backgroundColor: colorTokens.surface, borderRadius: 6, padding: 14, borderWidth: 1, borderColor: colorTokens.border, marginBottom: 8 },
  resultHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
  mfrLabel: { fontSize: 11, fontWeight: '700', color: colorTokens.brandPrimary, textTransform: 'uppercase', letterSpacing: 0.5 },
  yearLabel: { fontSize: 11, color: colorTokens.textMuted },
  engineModel: { fontSize: 16, fontWeight: '700', color: colorTokens.textPrimary, marginBottom: 3 },
  vehicles: { fontSize: 12, color: colorTokens.textSecondary, lineHeight: 17, marginBottom: 8 },
  partNumbers: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  partChip: { backgroundColor: colorTokens.surfaceAlt, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, borderWidth: 1, borderColor: colorTokens.border },
  partChipLabel: { fontSize: 10, color: colorTokens.textMuted },
  partChipValue: { fontSize: 12, fontFamily: 'monospace', fontWeight: '700', color: colorTokens.textPrimary },
  pickerOverlay: { flex: 1, backgroundColor: 'rgba(21,21,19,0.4)', justifyContent: 'flex-end' },
  pickerSheet: { backgroundColor: colorTokens.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, maxHeight: '70%' },
  pickerTitle: { fontSize: 17, fontWeight: '700', color: colorTokens.textPrimary, marginBottom: 12 },
  pickerOption: { paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: colorTokens.border },
  pickerOptionText: { fontSize: 15, color: colorTokens.textPrimary },
  pickerOptionActive: { color: colorTokens.brandPrimary, fontWeight: '700' },
  pickerClose: { marginTop: 12, backgroundColor: colorTokens.surfaceAlt, borderRadius: 5, padding: 14, alignItems: 'center' },
  pickerCloseText: { fontSize: 15, fontWeight: '600', color: colorTokens.textSecondary },
  backBtn: { padding: 14, borderBottomWidth: 1, borderBottomColor: colorTokens.border, backgroundColor: colorTokens.surface },
  backBtnText: { fontSize: 14, color: colorTokens.brandPrimary, fontWeight: '600' },
  detailContent: { padding: 16, gap: 16 },
  detailHeader: { backgroundColor: colorTokens.brandLight, borderRadius: 6, padding: 16, borderWidth: 1, borderColor: colorTokens.brandBorder },
  detailMfr: { fontSize: 11, fontWeight: '700', color: colorTokens.brandPrimary, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 },
  detailEngine: { fontSize: 22, fontWeight: '800', color: colorTokens.textPrimary, marginBottom: 4 },
  detailMeta: { fontSize: 12, color: colorTokens.textSecondary },
  detailSection: { gap: 8 },
  detailSectionTitle: { fontSize: 11, fontWeight: '700', color: colorTokens.textMuted, textTransform: 'uppercase', letterSpacing: 0.8 },
  detailVehicles: { fontSize: 14, color: colorTokens.textPrimary, lineHeight: 20 },
  partRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: colorTokens.surface, borderRadius: 4, padding: 12, borderWidth: 1, borderColor: colorTokens.border },
  partRowLabel: { fontSize: 13, color: colorTokens.textSecondary },
  partRowSub: { fontSize: 11, fontFamily: 'monospace', color: colorTokens.textMuted, marginTop: 2 },
  partRowValue: { fontSize: 15, fontFamily: 'monospace', fontWeight: '800', color: colorTokens.textPrimary },
});
