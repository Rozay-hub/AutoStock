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
        <Text style={styles.heading}>Change Password</Text>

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
                <Text style={styles.buttonText}>Send Reset Link</Text>
              )}
            </TouchableOpacity>
          </>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#f0f4fa' },
  container: { padding: 16, paddingTop: 8 },
  containerTablet: { paddingHorizontal: 40, maxWidth: 600, alignSelf: 'center', width: '100%' },
  card: {
    backgroundColor: '#fff', borderRadius: 20, padding: 24,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  heading: { fontSize: 20, fontWeight: '700', color: '#0c1220', marginBottom: 8 },
  description: { fontSize: 14, color: '#6b7280', lineHeight: 20, marginBottom: 16 },
  infoBox: {
    backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e5e7eb',
    borderRadius: 12, padding: 14, marginBottom: 4,
  },
  infoLabel: { fontSize: 12, color: '#6b7280', fontWeight: '600', marginBottom: 4 },
  infoValue: { fontSize: 15, color: '#0c1220', fontWeight: '600' },
  errorBanner: {
    backgroundColor: '#fef2f2', borderRadius: 12, padding: 12,
    marginTop: 12, borderWidth: 1, borderColor: '#fecaca',
  },
  errorText: { color: '#dc2626', fontSize: 13, textAlign: 'center', fontWeight: '500' },
  button: {
    backgroundColor: '#0b6ef9', borderRadius: 14, paddingVertical: 16,
    alignItems: 'center', marginTop: 20,
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  successArea: { alignItems: 'center', paddingVertical: 12 },
  successIcon: {
    width: 48, height: 48, borderRadius: 24, backgroundColor: '#dcfce7',
    justifyContent: 'center', alignItems: 'center', marginBottom: 16,
  },
  successCheck: { fontSize: 24, color: '#16a34a', fontWeight: '700' },
  successTitle: { fontSize: 18, fontWeight: '700', color: '#0c1220', marginBottom: 8 },
  successBody: { fontSize: 14, color: '#6b7280', textAlign: 'center', lineHeight: 20, marginBottom: 20 },
  doneBtn: {
    borderWidth: 1.5, borderColor: '#0b6ef9', borderRadius: 14,
    paddingVertical: 14, paddingHorizontal: 32, alignItems: 'center',
  },
  doneBtnText: { color: '#0b6ef9', fontSize: 15, fontWeight: '600' },
});
