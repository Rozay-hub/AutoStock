import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView,
  ActivityIndicator, useWindowDimensions,
} from 'react-native';
import { useAuth } from '../context/AuthContext';
import { getApiUrl } from '../lib/api';

export function ChangePasswordScreen({ navigation }: any) {
  const { user } = useAuth();
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const emailOrPhone = user?.email || user?.phone || '';

  const handleSendReset = async () => {
    if (!emailOrPhone) {
      setError('No email or phone on your account. Contact your business owner.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${getApiUrl()}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email_or_phone: emailOrPhone }),
      });

      if (!res.ok) {
        const data: any = await res.json().catch(() => ({}));
        throw new Error(data.message || 'Request failed');
      }

      setSent(true);
    } catch (err: any) {
      setError(err.message || 'Failed to send reset email. Check your internet connection.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.container, isTablet && styles.containerTablet]}
    >
      <View style={styles.card}>
        <Text style={styles.heading}>Change password</Text>

        {sent ? (
          <View style={styles.successArea}>
            <View style={styles.successIcon}>
              <Text style={styles.successCheck}>✓</Text>
            </View>
            <Text style={styles.successTitle}>Reset email sent</Text>
            <Text style={styles.successBody}>
              Check your inbox at{' '}
              <Text style={{ fontWeight: '700' }}>{emailOrPhone}</Text>
              {' '}for password reset instructions.
            </Text>
            <TouchableOpacity
              style={styles.doneBtn}
              onPress={() => navigation.goBack()}
              activeOpacity={0.7}
            >
              <Text style={styles.doneBtnText}>Done</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <Text style={styles.description}>
              We'll send a password reset link to your registered email. This requires an internet connection.
            </Text>

            <View style={styles.infoBox}>
              <Text style={styles.infoLabel}>Sending to</Text>
              <Text style={styles.infoValue}>{emailOrPhone || 'No email/phone set'}</Text>
            </View>

            {error && (
              <View style={styles.errorBanner}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            <TouchableOpacity
              style={[styles.button, loading && styles.buttonDisabled]}
              onPress={handleSendReset}
              disabled={loading || !emailOrPhone}
              activeOpacity={0.8}
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.buttonText}>Send reset link</Text>
              )}
            </TouchableOpacity>
          </>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#F2F1EE' },
  container: { padding: 16, paddingTop: 8 },
  containerTablet: { paddingHorizontal: 40, maxWidth: 600, alignSelf: 'center', width: '100%' },
  card: {
    backgroundColor: '#fff', borderRadius: 8, padding: 24,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  heading: { fontSize: 20, fontWeight: '700', color: '#151513', marginBottom: 8 },
  description: { fontSize: 14, color: '#75726C', lineHeight: 20, marginBottom: 16 },
  infoBox: {
    backgroundColor: '#F2F1EE', borderWidth: 1, borderColor: '#E1DFDA',
    borderRadius: 6, padding: 14, marginBottom: 4,
  },
  infoLabel: { fontSize: 12, color: '#75726C', fontWeight: '600', marginBottom: 4 },
  infoValue: { fontSize: 15, color: '#151513', fontWeight: '600' },
  errorBanner: {
    backgroundColor: '#FBEFEC', borderRadius: 6, padding: 12,
    marginTop: 12, borderWidth: 1, borderColor: '#EBB2A5',
  },
  errorText: { color: '#B23A24', fontSize: 13, textAlign: 'center', fontWeight: '500' },
  button: {
    backgroundColor: '#151513', borderRadius: 6, paddingVertical: 16,
    alignItems: 'center', marginTop: 20,
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  successArea: { alignItems: 'center', paddingVertical: 12 },
  successIcon: {
    width: 48, height: 48, borderRadius: 10, backgroundColor: '#EDF4EC',
    justifyContent: 'center', alignItems: 'center', marginBottom: 16,
  },
  successCheck: { fontSize: 24, color: '#2F6529', fontWeight: '700' },
  successTitle: { fontSize: 18, fontWeight: '700', color: '#151513', marginBottom: 8 },
  successBody: { fontSize: 14, color: '#75726C', textAlign: 'center', lineHeight: 20, marginBottom: 20 },
  doneBtn: {
    borderWidth: 1.5, borderColor: '#151513', borderRadius: 6,
    paddingVertical: 14, paddingHorizontal: 32, alignItems: 'center',
  },
  doneBtnText: { color: '#151513', fontSize: 15, fontWeight: '600' },
});
