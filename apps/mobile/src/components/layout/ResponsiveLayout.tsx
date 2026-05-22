/**
 * Lightweight responsive layout primitives.
 * These wrap View with responsive sizing — no business logic.
 */
import React from 'react';
import { View, StyleSheet, type ViewStyle, type StyleProp } from 'react-native';
import { useResponsive } from '../../hooks/useResponsive';

// ─── ResponsiveContainer ──────────────────────────────────────────────────────
/**
 * Centers content and adds responsive horizontal padding.
 * On tablet/desktop it caps the max width to keep content readable.
 */
interface ResponsiveContainerProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  maxWidth?: number;
}

export function ResponsiveContainer({ children, style, maxWidth = 960 }: ResponsiveContainerProps) {
  const { containerPadding, isTablet } = useResponsive();
  return (
    <View
      style={[
        styles.container,
        { paddingHorizontal: containerPadding },
        isTablet && { maxWidth, alignSelf: 'center', width: '100%' },
        style,
      ]}
    >
      {children}
    </View>
  );
}

// ─── TwoColumnRow ─────────────────────────────────────────────────────────────
/**
 * On tablet+: renders children side-by-side (2 columns).
 * On phone: renders children stacked.
 */
interface TwoColumnRowProps {
  children: React.ReactNode;
  gap?: number;
  style?: StyleProp<ViewStyle>;
}

export function TwoColumnRow({ children, gap = 12, style }: TwoColumnRowProps) {
  const { isTablet } = useResponsive();
  return (
    <View style={[isTablet ? { flexDirection: 'row', gap } : null, style]}>
      {React.Children.map(children, (child) => (
        <View style={isTablet ? { flex: 1 } : undefined}>{child}</View>
      ))}
    </View>
  );
}

// ─── ResponsiveModalBody ──────────────────────────────────────────────────────
/**
 * Modal body that caps width on tablets and centers itself.
 * Use inside any modal container that has justifyContent: 'center'.
 */
interface ResponsiveModalBodyProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function ResponsiveModalBody({ children, style }: ResponsiveModalBodyProps) {
  const { modalMaxWidth } = useResponsive();
  return (
    <View
      style={[
        styles.modalBody,
        modalMaxWidth
          ? { width: '100%', maxWidth: modalMaxWidth, alignSelf: 'center' }
          : { width: '100%' },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  modalBody: {
    // Base styles intentionally minimal — callers add background/padding
  },
});
