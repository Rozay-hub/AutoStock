import React, { useState, useEffect } from 'react';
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
import {
  searchPistonRings,
  getAllPistonRingMakers,
  searchCylinderLiners,
  getAllCylinderLinerMakers,
  type PistonRingEntry,
  type CylinderLinerEntry,
} from '../lib/pistonRingCatalogService';

export type CatalogCategory = 'bearing' | 'piston_ring' | 'cylinder_liner';

const CATEGORY_LABELS: Record<CatalogCategory, string> = {
  bearing: 'Bearings',
  piston_ring: 'Piston Rings',
  cylinder_liner: 'Cylinder Liners',
};

export type CatalogSelection =
  | {
      kind: 'bearing';
      partNumber: string;
      productName: string; // e.g. "3F Conrod Bearing"
      bearingType: BearingType;
      engineModel: string;
      manufacturer: string;
    }
  | {
      kind: 'piston_ring';
      partNumber: string;
      productName: string;
      engineModel: string;
      manufacturer: string;
    }
  | {
      kind: 'cylinder_liner';
      partNumber: string;
      productName: string;
      engineModel: string;
      manufacturer: string;
    };

interface CatalogLookupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (selection: CatalogSelection) => void;
  initialCategory?: CatalogCategory;
}

type SelectedDetail =
  | { kind: 'bearing'; entry: CatalogEntry; bearingType: BearingType | null }
  | { kind: 'piston_ring'; entry: PistonRingEntry }
  | { kind: 'cylinder_liner'; entry: CylinderLinerEntry };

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
};

export function CatalogLookupModal({ isOpen, onClose, onSelect, initialCategory }: CatalogLookupModalProps) {
  const [category, setCategory] = useState<CatalogCategory>(initialCategory || 'bearing');
  const [query, setQuery] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [selected, setSelected] = useState<SelectedDetail | null>(null);
  const [showMfrPicker, setShowMfrPicker] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setCategory(initialCategory || 'bearing');
    setQuery('');
    setManufacturer('');
    setSelected(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    setQuery('');
    setManufacturer('');
    setSelected(null);
  }, [category]);

  const manufacturers =
    category === 'bearing'
      ? getAllManufacturers()
      : category === 'piston_ring'
        ? getAllPistonRingMakers()
        : getAllCylinderLinerMakers();

  const bearingResults: CatalogEntry[] =
    category === 'bearing' ? searchCatalog(query.trim(), manufacturer || undefined) : [];
  const ringResults: PistonRingEntry[] =
    category === 'piston_ring' ? searchPistonRings(query.trim(), manufacturer || undefined) : [];
  const linerResults: CylinderLinerEntry[] =
    category === 'cylinder_liner' ? searchCylinderLiners(query.trim(), manufacturer || undefined) : [];

  const handleSelectBearing = (entry: CatalogEntry) => {
    const types = getAvailableBearingTypes(entry);
    setSelected({ kind: 'bearing', entry, bearingType: types[0] ?? null });
  };

  const handleConfirm = () => {
    if (!selected) return;

    if (selected.kind === 'bearing') {
      if (!selected.bearingType) return;
      const partNo = getBearingPartNumber(selected.entry, selected.bearingType);
      if (!partNo) return;
      onSelect({
        kind: 'bearing',
        partNumber: partNo,
        productName: `${selected.entry.engineModel} ${BEARING_TYPE_LABELS[selected.bearingType]}`,
        bearingType: selected.bearingType,
        engineModel: selected.entry.engineModel,
        manufacturer: selected.entry.manufacturer,
      });
    } else if (selected.kind === 'piston_ring') {
      const e = selected.entry;
      onSelect({
        kind: 'piston_ring',
        partNumber: e.catalogCode,
        productName: `${e.maker} ${e.engineModel} Piston Ring Set (${e.brand})`,
        engineModel: e.engineModel,
        manufacturer: e.maker,
      });
    } else {
      const e = selected.entry;
      onSelect({
        kind: 'cylinder_liner',
        partNumber: e.catalogCode,
        productName: `${e.maker} ${e.engineModel} Cylinder Liner (${e.brand})`,
        engineModel: e.engineModel,
        manufacturer: e.maker,
      });
    }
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
          <Text style={styles.headerTitle}>Parts catalog</Text>
          <View style={{ width: 32 }} />
        </View>

        {/* Category tabs */}
        <View style={styles.tabRow}>
          {(Object.keys(CATEGORY_LABELS) as CatalogCategory[]).map((cat) => (
            <TouchableOpacity
              key={cat}
              style={[styles.tabBtn, category === cat && styles.tabBtnActive]}
              onPress={() => setCategory(cat)}
            >
              <Text style={[styles.tabBtnText, category === cat && styles.tabBtnTextActive]}>
                {CATEGORY_LABELS[cat]}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {selected ? (
          <ScrollView style={styles.detailScroll} contentContainerStyle={styles.detailContent}>
            <TouchableOpacity onPress={() => setSelected(null)} style={styles.backRow}>
              <Text style={styles.backRowText}>← Back to results</Text>
            </TouchableOpacity>

            {selected.kind === 'bearing' && (
              <BearingDetail
                entry={selected.entry}
                bearingType={selected.bearingType}
                onSelectType={(t) => setSelected({ kind: 'bearing', entry: selected.entry, bearingType: t })}
                onConfirm={handleConfirm}
              />
            )}
            {selected.kind === 'piston_ring' && <PistonRingDetail entry={selected.entry} onConfirm={handleConfirm} />}
            {selected.kind === 'cylinder_liner' && <CylinderLinerDetail entry={selected.entry} onConfirm={handleConfirm} />}
          </ScrollView>
        ) : (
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
              <TouchableOpacity style={styles.mfrBtn} onPress={() => setShowMfrPicker(true)}>
                <Text style={styles.mfrBtnText} numberOfLines={1}>{manufacturer || 'All'} ▾</Text>
              </TouchableOpacity>
            </View>

            {category === 'bearing' && <BearingResults results={bearingResults} onSelect={handleSelectBearing} />}
            {category === 'piston_ring' && (
              <PistonRingResults results={ringResults} onSelect={(e) => setSelected({ kind: 'piston_ring', entry: e })} />
            )}
            {category === 'cylinder_liner' && (
              <CylinderLinerResults results={linerResults} onSelect={(e) => setSelected({ kind: 'cylinder_liner', entry: e })} />
            )}
          </>
        )}

        {/* Manufacturer picker */}
        <Modal visible={showMfrPicker} animationType="slide" transparent onRequestClose={() => setShowMfrPicker(false)}>
          <View style={styles.pickerOverlay}>
            <View style={styles.pickerSheet}>
              <Text style={styles.pickerTitle}>Select make</Text>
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

// ============================================
// Bearing sub-views
// ============================================

function BearingResults({ results, onSelect }: { results: CatalogEntry[]; onSelect: (e: CatalogEntry) => void }) {
  if (results.length === 0) {
    return (
      <View style={styles.emptyState}>
        <Text style={styles.emptyText}>No results found</Text>
      </View>
    );
  }
  return (
    <FlatList
      data={results}
      keyExtractor={(item) => item.id}
      contentContainerStyle={{ padding: 12, gap: 8 }}
      renderItem={({ item }) => (
        <TouchableOpacity style={styles.resultCard} onPress={() => onSelect(item)} activeOpacity={0.7}>
          <View style={styles.resultTop}>
            <Text style={styles.resultMfr}>{item.manufacturer}</Text>
            {item.yearRange ? <Text style={styles.resultYear}>{item.yearRange}</Text> : null}
          </View>
          <Text style={styles.resultEngine}>{item.engineModel}</Text>
          {item.vehicles ? <Text style={styles.resultVehicles} numberOfLines={1}>{item.vehicles}</Text> : null}
          <View style={styles.resultParts}>
            {item.mainBearing && <Text style={styles.resultPartChip}>Main: {item.mainBearing}</Text>}
            {item.conrodBearing && <Text style={styles.resultPartChip}>Con-rod: {item.conrodBearing}</Text>}
          </View>
        </TouchableOpacity>
      )}
    />
  );
}

function BearingDetail({
  entry, bearingType, onSelectType, onConfirm,
}: { entry: CatalogEntry; bearingType: BearingType | null; onSelectType: (t: BearingType) => void; onConfirm: () => void }) {
  return (
    <>
      <View style={styles.detailCard}>
        <Text style={styles.detailMfr}>{entry.manufacturer}</Text>
        <Text style={styles.detailEngine}>{entry.engineModel}</Text>
        {entry.yearRange ? <Text style={styles.detailMeta}>{entry.yearRange}</Text> : null}
        {entry.vehicles ? <Text style={styles.detailVehicles} numberOfLines={4}>{entry.vehicles}</Text> : null}
      </View>

      <Text style={styles.sectionTitle}>SELECT PART NUMBER</Text>
      {getAvailableBearingTypes(entry).map((type) => {
        const partNo = getBearingPartNumber(entry, type);
        if (!partNo) return null;
        return (
          <TouchableOpacity
            key={type}
            style={[styles.typeRow, bearingType === type && styles.typeRowSelected]}
            onPress={() => onSelectType(type)}
          >
            <Text style={[styles.typeLabel, bearingType === type && styles.typeLabelSelected]}>
              {BEARING_TYPE_LABELS[type]}
            </Text>
            <Text style={[styles.typePartNo, bearingType === type && styles.typePartNoSelected]}>{partNo}</Text>
          </TouchableOpacity>
        );
      })}

      {bearingType && (
        <View style={styles.confirmBox}>
          <View>
            <Text style={styles.confirmLabel}>Product name</Text>
            <Text style={styles.confirmName}>{entry.engineModel} {BEARING_TYPE_LABELS[bearingType]}</Text>
            <Text style={styles.confirmPartNo}>Part No: {getBearingPartNumber(entry, bearingType)}</Text>
          </View>
          <TouchableOpacity style={styles.confirmBtn} onPress={onConfirm}>
            <Text style={styles.confirmBtnText}>Use this</Text>
          </TouchableOpacity>
        </View>
      )}
    </>
  );
}

// ============================================
// Piston-ring sub-views
// ============================================

function PistonRingResults({ results, onSelect }: { results: PistonRingEntry[]; onSelect: (e: PistonRingEntry) => void }) {
  if (results.length === 0) {
    return (
      <View style={styles.emptyState}>
        <Text style={styles.emptyText}>No results found</Text>
      </View>
    );
  }
  return (
    <FlatList
      data={results}
      keyExtractor={(item) => item.id}
      contentContainerStyle={{ padding: 12, gap: 8 }}
      renderItem={({ item }) => (
        <TouchableOpacity style={styles.resultCard} onPress={() => onSelect(item)} activeOpacity={0.7}>
          <View style={styles.resultTop}>
            <Text style={styles.resultMfr}>{item.maker}</Text>
            <Text style={styles.resultYear}>{item.brand}</Text>
            {item.displacementCc ? <Text style={styles.resultYear}>{item.displacementCc}cc</Text> : null}
          </View>
          <Text style={styles.resultEngine}>{item.engineModel}</Text>
          {item.vehicles ? <Text style={styles.resultVehicles} numberOfLines={1}>{item.vehicles}</Text> : null}
          <View style={styles.resultParts}>
            <Text style={styles.resultPartChip}>Code: {item.catalogCode}</Text>
          </View>
        </TouchableOpacity>
      )}
    />
  );
}

function PistonRingDetail({ entry, onConfirm }: { entry: PistonRingEntry; onConfirm: () => void }) {
  return (
    <>
      <View style={styles.detailCard}>
        <Text style={styles.detailMfr}>{entry.maker} · {entry.brand}</Text>
        <Text style={styles.detailEngine}>{entry.engineModel}</Text>
        {entry.displacementCc ? (
          <Text style={styles.detailMeta}>{entry.displacementCc}cc{entry.cylinders ? ` · ${entry.cylinders}cyl` : ''}</Text>
        ) : null}
        {entry.vehicles ? <Text style={styles.detailVehicles} numberOfLines={4}>{entry.vehicles}</Text> : null}
      </View>

      <Text style={styles.sectionTitle}>RING SET POSITIONS</Text>
      {entry.positions.map((p, i) => (
        <View key={i} style={styles.typeRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.typeLabel}>{p.position}</Text>
            <Text style={styles.confirmPartNo}>
              {[p.d1, p.h1, p.a1].map((v) => v ?? '—').join(' × ')} {p.detail ? `· ${p.detail}` : ''}
            </Text>
          </View>
          <Text style={styles.typePartNo}>{p.reference || '—'}</Text>
        </View>
      ))}

      <View style={styles.confirmBox}>
        <View>
          <Text style={styles.confirmLabel}>Product name</Text>
          <Text style={styles.confirmName}>{entry.maker} {entry.engineModel} Piston Ring Set ({entry.brand})</Text>
          <Text style={styles.confirmPartNo}>Catalog Code: {entry.catalogCode}</Text>
        </View>
        <TouchableOpacity style={styles.confirmBtn} onPress={onConfirm}>
          <Text style={styles.confirmBtnText}>Use this</Text>
        </TouchableOpacity>
      </View>
    </>
  );
}

// ============================================
// Cylinder-liner sub-views
// ============================================

function CylinderLinerResults({ results, onSelect }: { results: CylinderLinerEntry[]; onSelect: (e: CylinderLinerEntry) => void }) {
  if (results.length === 0) {
    return (
      <View style={styles.emptyState}>
        <Text style={styles.emptyText}>No results found</Text>
      </View>
    );
  }
  return (
    <FlatList
      data={results}
      keyExtractor={(item) => item.id}
      contentContainerStyle={{ padding: 12, gap: 8 }}
      renderItem={({ item }) => (
        <TouchableOpacity style={styles.resultCard} onPress={() => onSelect(item)} activeOpacity={0.7}>
          <View style={styles.resultTop}>
            <Text style={styles.resultMfr}>{item.maker}</Text>
            <Text style={styles.resultYear}>{item.brand}</Text>
            {item.displacementCc ? <Text style={styles.resultYear}>{item.displacementCc}cc</Text> : null}
          </View>
          <Text style={styles.resultEngine}>{item.engineModel}</Text>
          {item.type ? <Text style={styles.resultVehicles}>Type: {item.type}</Text> : null}
          <View style={styles.resultParts}>
            <Text style={styles.resultPartChip}>Code: {item.catalogCode}</Text>
          </View>
        </TouchableOpacity>
      )}
    />
  );
}

function CylinderLinerDetail({ entry, onConfirm }: { entry: CylinderLinerEntry; onConfirm: () => void }) {
  return (
    <>
      <View style={styles.detailCard}>
        <Text style={styles.detailMfr}>{entry.maker} · {entry.brand}</Text>
        <Text style={styles.detailEngine}>{entry.engineModel}</Text>
        {entry.displacementCc ? <Text style={styles.detailMeta}>{entry.displacementCc}cc</Text> : null}
      </View>

      <Text style={styles.sectionTitle}>SPECIFICATIONS</Text>
      <View style={styles.typeRow}>
        <Text style={styles.typeLabel}>Type</Text>
        <Text style={styles.typePartNo}>{entry.type || '—'}</Text>
      </View>
      {entry.boreOrA !== null && (
        <View style={styles.typeRow}>
          <Text style={styles.typeLabel}>Bore / A (mm)</Text>
          <Text style={styles.typePartNo}>{entry.boreOrA}</Text>
        </View>
      )}
      {entry.dims ? (
        <View style={styles.typeRow}>
          <Text style={styles.typeLabel}>Dimensions (mm)</Text>
          <Text style={styles.typePartNo}>{entry.dims}</Text>
        </View>
      ) : null}

      <View style={styles.confirmBox}>
        <View>
          <Text style={styles.confirmLabel}>Product name</Text>
          <Text style={styles.confirmName}>{entry.maker} {entry.engineModel} Cylinder Liner ({entry.brand})</Text>
          <Text style={styles.confirmPartNo}>Catalog Code: {entry.catalogCode}</Text>
        </View>
        <TouchableOpacity style={styles.confirmBtn} onPress={onConfirm}>
          <Text style={styles.confirmBtnText}>Use this</Text>
        </TouchableOpacity>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  headerBack: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  headerBackText: { fontSize: 18, color: colors.textSub },
  headerTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
  tabRow: { flexDirection: 'row', gap: 4, padding: 8, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  tabBtn: { flex: 1, paddingVertical: 8, borderRadius: 4, alignItems: 'center', backgroundColor: colors.bg },
  tabBtnActive: { backgroundColor: colors.primaryLight, borderWidth: 1, borderColor: colors.primaryBorder },
  tabBtnText: { fontSize: 12, fontWeight: '600', color: colors.textSub },
  tabBtnTextActive: { color: colors.primary },
  searchBar: { flexDirection: 'row', gap: 8, padding: 12, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  searchInput: { flex: 1, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border, borderRadius: 5, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: colors.text },
  mfrBtn: { backgroundColor: colors.primaryLight, borderWidth: 1, borderColor: colors.primaryBorder, borderRadius: 5, paddingHorizontal: 10, paddingVertical: 9, justifyContent: 'center', maxWidth: 90 },
  mfrBtnText: { fontSize: 12, color: colors.primary, fontWeight: '700' },
  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  emptyText: { fontSize: 15, color: colors.textSub, textAlign: 'center' },
  emptyHint: { fontSize: 13, color: colors.textMuted, marginTop: 6, textAlign: 'center' },
  resultCard: { backgroundColor: colors.surface, borderRadius: 5, padding: 12, borderWidth: 1, borderColor: colors.border, marginBottom: 6 },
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
  detailCard: { backgroundColor: colors.primaryLight, borderRadius: 6, padding: 16, borderWidth: 1, borderColor: colors.primaryBorder },
  detailMfr: { fontSize: 11, fontWeight: '700', color: colors.primary, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 },
  detailEngine: { fontSize: 22, fontWeight: '800', color: colors.text, marginBottom: 4 },
  detailMeta: { fontSize: 12, color: colors.textSub, marginBottom: 4 },
  detailVehicles: { fontSize: 13, color: colors.text, lineHeight: 19 },
  sectionTitle: { fontSize: 11, fontWeight: '700', color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.8 },
  typeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: colors.surface, borderRadius: 5, padding: 14, borderWidth: 1, borderColor: colors.border },
  typeRowSelected: { backgroundColor: colors.primaryLight, borderColor: colors.primary },
  typeLabel: { fontSize: 14, color: colors.textSub },
  typeLabelSelected: { color: colors.primary, fontWeight: '600' },
  typePartNo: { fontSize: 16, fontFamily: 'monospace', fontWeight: '800', color: colors.text },
  typePartNoSelected: { color: colors.primary },
  confirmBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.bg, borderRadius: 6, padding: 14, borderWidth: 1, borderColor: colors.border, gap: 12 },
  confirmLabel: { fontSize: 11, color: colors.textMuted, marginBottom: 2 },
  confirmName: { fontSize: 15, fontWeight: '700', color: colors.text },
  confirmPartNo: { fontSize: 11, fontFamily: 'monospace', color: colors.textSub, marginTop: 2 },
  confirmBtn: { backgroundColor: colors.primary, borderRadius: 5, paddingHorizontal: 16, paddingVertical: 12, alignItems: 'center' },
  confirmBtnText: { fontSize: 14, fontWeight: '700', color: '#ffffff' },
  pickerOverlay: { flex: 1, backgroundColor: 'rgba(21,21,19,0.4)', justifyContent: 'flex-end' },
  pickerSheet: { backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  pickerTitle: { fontSize: 17, fontWeight: '700', color: colors.text, marginBottom: 12 },
  pickerOption: { paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: colors.border },
  pickerOptionText: { fontSize: 15, color: colors.text },
  pickerOptionActive: { color: colors.primary, fontWeight: '700' },
  pickerClose: { marginTop: 12, backgroundColor: colors.bg, borderRadius: 5, padding: 14, alignItems: 'center' },
  pickerCloseText: { fontSize: 15, fontWeight: '600', color: colors.textSub },
});
