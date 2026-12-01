import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, Alert,
  useWindowDimensions,
} from 'react-native';
import { EnginePickerModal } from '../components/EnginePickerModal';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { query, run } from '../lib/db';
import { addEngineWithParts } from '../lib/engines';
import { emitEngineTypeDeactivated } from '../lib/sync-events';

interface EngineType {
  id: string;
  name: string;
  is_active: number;
  business_id: string;
  created_at: string;
  product_count: number;
}

export function EngineTypesScreen() {
  const { businessId, user } = useAuth();
  const [engineTypes, setEngineTypes] = useState<EngineType[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const loadEngineTypes = useCallback(() => {
    if (!businessId) return;
    const data = query<EngineType>(
      `SELECT e.*, COALESCE(pc.cnt, 0) AS product_count
       FROM engine_types e
       LEFT JOIN (SELECT engine_type_id, COUNT(*) AS cnt FROM products GROUP BY engine_type_id) pc
         ON pc.engine_type_id = e.id
       WHERE e.business_id = ?
       ORDER BY e.name`,
      [businessId]
    );
    setEngineTypes(data);
  }, [businessId]);

  useFocusEffect(useCallback(() => { loadEngineTypes(); }, [loadEngineTypes]));

  const handleAddEngineType = (engineModel: string) => {
    const trimmed = engineModel.trim();
    if (!trimmed || !businessId || !user) return;
    const { engineName } = addEngineWithParts(businessId, trimmed);
    loadEngineTypes();
    Alert.alert('Engine added', `${engineName} added with its main and con-rod bearings and the set.`);
  };

  const handleToggleActive = (item: EngineType) => {
    if (user?.role !== 'owner') return;
    const action = item.is_active ? 'deactivate' : 'reactivate';
    Alert.alert(
      `${action.charAt(0).toUpperCase() + action.slice(1)} Engine Type`,
      `Are you sure you want to ${action} "${item.name}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: action.charAt(0).toUpperCase() + action.slice(1),
          style: item.is_active ? 'destructive' : 'default',
          onPress: () => {
            const newActive = item.is_active ? 0 : 1;
            run('UPDATE engine_types SET is_active = ?, updated_at = ? WHERE id = ?', [newActive, new Date().toISOString(), item.id]);
            if (item.is_active) {
              emitEngineTypeDeactivated({ engineTypeId: item.id, businessId: item.business_id });
            }
            loadEngineTypes();
          },
        },
      ]
    );
  };

  const isOwner = user?.role === 'owner';

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text style={styles.headerIcon}>🏭</Text>
          <Text style={styles.headerTitle}>Engines</Text>
        </View>
        {isOwner && (
          <TouchableOpacity style={styles.addBtn} onPress={() => setShowAdd(true)} activeOpacity={0.7}>
            <Text style={styles.addBtnText}>+ Add Engine Type</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={styles.countLabel}>
        {engineTypes.length} engine type{engineTypes.length !== 1 ? 's' : ''}
      </Text>

      {/* Engine Types List */}
      <FlatList
        data={engineTypes}
        keyExtractor={(item) => item.id}
        numColumns={isTablet ? 2 : 1}
        key={isTablet ? 'tablet' : 'phone'}
        columnWrapperStyle={isTablet ? { gap: 12 } : undefined}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={[styles.card, isTablet && { flex: 1 }]}
            onLongPress={() => handleToggleActive(item)}
            activeOpacity={0.7}
          >
            <View style={styles.cardLeft}>
              <View style={styles.iconBg}>
                <Text style={styles.icon}>⚙️</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                <View style={styles.metaRow}>
                  <View style={styles.productCountBadge}>
                    <Text style={styles.productCountText}>🔧 {item.product_count} product{item.product_count !== 1 ? 's' : ''}</Text>
                  </View>
                </View>
              </View>
            </View>
            <View style={styles.statusArea}>
              <View style={[styles.statusBadge, item.is_active ? styles.activeBadge : styles.inactiveBadge]}>
                <Text style={[styles.statusText, item.is_active ? styles.activeText : styles.inactiveText]}>
                  {item.is_active ? 'Active' : 'Inactive'}
                </Text>
              </View>
              {isOwner && (
                <Text style={styles.longPressHint}>Hold to toggle</Text>
              )}
            </View>
          </TouchableOpacity>
        )}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyIcon}>🏭</Text>
            <Text style={styles.emptyTitle}>No engine types yet</Text>
            <Text style={styles.emptySub}>
              {isOwner ? 'Tap "+ Add Engine Type" to create your first engine type' : 'No engine types have been created yet'}
            </Text>
          </View>
        }
      />

      <EnginePickerModal
        isOpen={showAdd}
        onClose={() => setShowAdd(false)}
        existingNames={engineTypes.map((e) => e.name)}
        onSelect={(engineModel) => {
          handleAddEngineType(engineModel);
          setShowAdd(false);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F2F1EE' },
  header: { backgroundColor: '#fff', padding: 12, borderBottomWidth: 1, borderBottomColor: '#E1DFDA' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  headerIcon: { fontSize: 22 },
  headerTitle: { fontSize: 20, fontWeight: '800', color: '#151513' },
  addBtn: {
    backgroundColor: '#151513', borderRadius: 6, paddingVertical: 12, alignItems: 'center',
    shadowColor: '#151513', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 3,
  },
  addBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  countLabel: { fontSize: 12, color: '#75726C', paddingHorizontal: 14, paddingTop: 10, fontWeight: '500' },
  card: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#fff', borderRadius: 6, padding: 14,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  cardLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 12 },
  iconBg: {
    width: 44, height: 44, borderRadius: 6, backgroundColor: '#F2F1EE',
    justifyContent: 'center', alignItems: 'center',
  },
  icon: { fontSize: 20 },
  name: { fontSize: 15, fontWeight: '700', color: '#151513' },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  productCountBadge: {
    backgroundColor: '#F2F1EE', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3,
  },
  productCountText: { fontSize: 11, color: '#75726C', fontWeight: '500' },
  statusArea: { alignItems: 'center', paddingLeft: 12, minWidth: 70 },
  statusBadge: { borderRadius: 4, paddingHorizontal: 10, paddingVertical: 4 },
  activeBadge: { backgroundColor: '#EDF4EC' },
  inactiveBadge: { backgroundColor: '#FBEFEC' },
  statusText: { fontSize: 12, fontWeight: '700' },
  activeText: { color: '#2F6529' },
  inactiveText: { color: '#B23A24' },
  longPressHint: { fontSize: 9, color: '#A3A09A', marginTop: 4 },
  emptyContainer: { alignItems: 'center', padding: 48 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#151513' },
  emptySub: { fontSize: 13, color: '#75726C', marginTop: 4, textAlign: 'center' },
});
