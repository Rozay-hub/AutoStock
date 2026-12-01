import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colorTokens } from '../theme/tokens';

export function DeviceRevokedScreen() {
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.container}>
        <View style={styles.iconCircle}>
          <Text style={styles.icon}>🚫</Text>
        </View>

        <Text style={styles.heading}>Device revoked</Text>
        <Text style={styles.body}>
          This device has been revoked by the business owner. You can no longer use AutoStock on this device.
        </Text>
        <Text style={styles.sub}>
          Contact the business owner to restore access or register a new device.
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FBEFEC' },
  container: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32 },
  iconCircle: {
    width: 64, height: 64, borderRadius: 12,
    backgroundColor: '#FBEFEC', alignItems: 'center', justifyContent: 'center', marginBottom: 24,
  },
  icon: { fontSize: 32 },
  heading: { fontSize: 24, fontWeight: '700', color: colorTokens.textPrimary, marginBottom: 12 },
  body: { fontSize: 15, color: '#57544F', textAlign: 'center', lineHeight: 22, marginBottom: 12 },
  sub: { fontSize: 13, color: colorTokens.textMuted, textAlign: 'center', lineHeight: 18 },
});
