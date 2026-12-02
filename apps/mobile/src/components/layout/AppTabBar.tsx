/**
 * The app's navigation, in two shapes:
 * - phones and tablets held upright: a bottom bar (icon + label, no boxes, ink when active);
 * - tablets held sideways: a side bar like the desktop app (brand, shop name, sections,
 *   sync status at the bottom), so screens get the full width.
 */
import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import { colorTokens } from '../../theme/tokens';
import type { SyncStatus } from '../../lib/sync-engine';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

const TAB_META: Record<string, { label: string; icon: IoniconName; activeIcon: IoniconName }> = {
  Dashboard: { label: 'Today', icon: 'home-outline', activeIcon: 'home' },
  NewSale: { label: 'Sell', icon: 'card-outline', activeIcon: 'card' },
  Products: { label: 'Parts', icon: 'cube-outline', activeIcon: 'cube' },
  History: { label: 'Sales', icon: 'receipt-outline', activeIcon: 'receipt' },
  Settings: { label: 'More', icon: 'ellipsis-horizontal-circle-outline', activeIcon: 'ellipsis-horizontal-circle' },
};

export function AppTabBar({
  state,
  navigation,
  wide,
  bottomInset,
  syncStatus,
  businessName,
  userName,
}: BottomTabBarProps & {
  wide: boolean;
  bottomInset: number;
  syncStatus: SyncStatus;
  businessName: string | null;
  userName: string | null;
}) {
  const go = (routeName: string, routeKey: string, focused: boolean) => {
    const event = navigation.emit({ type: 'tabPress', target: routeKey, canPreventDefault: true });
    if (!focused && !event.defaultPrevented) navigation.navigate(routeName);
  };

  if (wide) {
    return (
      <View style={[styles.side, { paddingBottom: Math.max(12, bottomInset) }]}>
        <View style={styles.brand}>
          <Image source={require('../../../assets/mark-ink.png')} style={styles.brandMark} resizeMode="contain" />
          <Text style={styles.brandWord}>AUTOSTOCK</Text>
        </View>
        {businessName ? <Text style={styles.shopName} numberOfLines={1}>{businessName}</Text> : null}

        <View style={styles.sideNav}>
          {state.routes.map((route, index) => {
            const meta = TAB_META[route.name] || { label: route.name, icon: 'ellipse-outline', activeIcon: 'ellipse' };
            const focused = state.index === index;
            const isSell = route.name === 'NewSale';
            return (
              <Pressable
                key={route.key}
                onPress={() => go(route.name, route.key, focused)}
                accessibilityRole="button"
                accessibilityState={{ selected: focused }}
                style={({ pressed }) => [
                  styles.sideItem,
                  isSell && styles.sideItemSell,
                  focused && !isSell && styles.sideItemOn,
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Ionicons
                  name={focused ? meta.activeIcon : meta.icon}
                  size={18}
                  color={isSell ? '#fff' : focused ? colorTokens.brandPrimary : '#57544F'}
                />
                <Text style={[styles.sideLabel, isSell && styles.sideLabelSell, focused && !isSell && styles.sideLabelOn]}>
                  {isSell ? 'New sale' : meta.label}
                </Text>
                {route.name === 'Settings' && syncStatus.pendingCount > 0 ? (
                  <Text style={styles.sideBadge}>{syncStatus.pendingCount}</Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>

        <View style={{ flex: 1 }} />
        <Pressable onPress={() => navigation.getParent()?.navigate('SyncCenter')} style={styles.sideSync}>
          <View style={[styles.dot, { backgroundColor: syncDotColor(syncStatus) }]} />
          <View style={{ flex: 1 }}>
            <Text style={styles.sideSyncTitle}>{syncLabel(syncStatus)}</Text>
            {userName ? <Text style={styles.sideSyncMeta} numberOfLines={1}>{userName}</Text> : null}
          </View>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[styles.bottom, { paddingBottom: Math.max(8, bottomInset) }]}>
      {state.routes.map((route, index) => {
        const meta = TAB_META[route.name] || { label: route.name, icon: 'ellipse-outline', activeIcon: 'ellipse' };
        const focused = state.index === index;
        const badge = (route.name === 'Settings' || route.name === 'NewSale') && syncStatus.pendingCount > 0 ? syncStatus.pendingCount : 0;
        return (
          <Pressable
            key={route.key}
            onPress={() => go(route.name, route.key, focused)}
            accessibilityRole="button"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={meta.label}
            style={styles.bottomItem}
          >
            <View>
              <Ionicons name={focused ? meta.activeIcon : meta.icon} size={23} color={focused ? colorTokens.brandPrimary : '#A3A09A'} />
              {badge > 0 ? <Text style={styles.bottomBadge}>{badge}</Text> : null}
            </View>
            <Text style={[styles.bottomLabel, focused && styles.bottomLabelOn]}>{meta.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function syncDotColor(s: SyncStatus): string {
  if (!s.isOnline) return '#A3A09A';
  if (s.failedCount > 0 || s.conflictCount > 0) return colorTokens.danger;
  if (s.pendingCount > 0) return colorTokens.signal;
  return colorTokens.success;
}

function syncLabel(s: SyncStatus): string {
  if (!s.isOnline) return 'Offline';
  if (s.isSyncing) return 'Syncing';
  if (s.failedCount > 0 || s.conflictCount > 0) return 'Sync problem';
  if (s.pendingCount > 0) return `${s.pendingCount} waiting to sync`;
  return 'All synced';
}

const styles = StyleSheet.create({
  bottom: {
    flexDirection: 'row',
    backgroundColor: colorTokens.panelSurface,
    borderTopWidth: 1,
    borderTopColor: colorTokens.borderDefault,
    paddingTop: 8,
  },
  bottomItem: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, minHeight: 48 },
  bottomLabel: { fontSize: 11, fontWeight: '500', color: '#A3A09A' },
  bottomLabelOn: { color: colorTokens.brandPrimary, fontWeight: '700' },
  bottomBadge: {
    position: 'absolute', top: -4, right: -10, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4,
    backgroundColor: colorTokens.signal, color: '#fff', fontSize: 10, fontWeight: '700', textAlign: 'center', lineHeight: 16, overflow: 'hidden',
  },

  side: {
    width: 228,
    backgroundColor: colorTokens.surfaceBase,
    borderRightWidth: 1,
    borderRightColor: colorTokens.borderDefault,
    paddingTop: 18,
    paddingHorizontal: 12,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6 },
  brandMark: { width: 24, height: 24 },
  brandWord: { fontSize: 16, fontWeight: '800', letterSpacing: 0.6, color: colorTokens.brandPrimary },
  shopName: { fontSize: 13, color: '#75726C', marginTop: 6, paddingHorizontal: 6 },
  sideNav: { marginTop: 18, gap: 2 },
  sideItem: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 42, paddingHorizontal: 10, borderRadius: 6 },
  sideItemOn: { backgroundColor: colorTokens.panelSurface, borderWidth: 1, borderColor: colorTokens.borderDefault },
  sideItemSell: { backgroundColor: colorTokens.brandPrimary, marginBottom: 10 },
  sideLabel: { fontSize: 15, color: '#3D3B37', fontWeight: '500', flex: 1 },
  sideLabelOn: { color: colorTokens.brandPrimary, fontWeight: '700' },
  sideLabelSell: { color: '#fff', fontWeight: '700' },
  sideBadge: {
    minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, backgroundColor: colorTokens.signal,
    color: '#fff', fontSize: 11, fontWeight: '700', textAlign: 'center', lineHeight: 20, overflow: 'hidden',
  },
  sideSync: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 12,
    borderTopWidth: 1, borderTopColor: colorTokens.borderDefault,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  sideSyncTitle: { fontSize: 13, fontWeight: '600', color: colorTokens.brandPrimary },
  sideSyncMeta: { fontSize: 12, color: '#75726C', marginTop: 1 },
});
