import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView,
  ActivityIndicator, KeyboardAvoidingView, Platform, useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getApiUrl } from '../lib/api';

export function ForgotPasswordScreen({ navigation }: any) {
  const [emailOrPhone, setEmailOrPhone] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const handleSubmit = async () => {
    if (!emailOrPhone.trim()) {
      setError('Email or phone is required');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${getApiUrl()}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email_or_phone: emailOrPhone.trim() }),
      });

      if (!res.ok) {
        const data: any = await res.json().catch(() => ({}));
        throw new Error(data.message || 'Request failed');
      }

      setSubmitted(true);
    } catch (err: any) {
      setError(err.message || 'Failed to send reset request. Check your internet connection.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[styles.container, isTablet && styles.containerTablet]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={[styles.card, isTablet && styles.cardTablet]}>
            <View style={styles.logoArea}>
              <Text style={styles.title}>AutoStock</Text>
              <Text style={styles.subtitle}>Reset your password</Text>
            </View>

            {submitted ? (
              <View style={styles.successArea}>
                <View style={styles.successIcon}>
                  <Text style={styles.successCheck}>✓</Text>
                </View>
                <Text style={styles.successTitle}>Check your email</Text>
                <Text style={styles.successBody}>
                  If an account exists for{' '}
                  <Text style={{ fontWeight: '700' }}>{emailOrPhone}</Text>
                  , you'll receive password reset instructions.
                </Text>
                <TouchableOpacity
                  style={styles.backBtn}
                  onPress={() => navigation.goBack()}
                  activeOpacity={0.7}
                >
                  <Text style={styles.backBtnText}>Back to sign in</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <Text style={styles.description}>
                  Enter your email or phone number. This requires an internet connection.
                </Text>

                <Text style={styles.label}>Email or phone</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Enter email or phone number"
                  placeholderTextColor="#A3A09A"
                  value={emailOrPhone}
                  onChangeText={(v) => { setEmailOrPhone(v); setError(null); }}
                  autoCapitalize="none"
                  keyboardType="email-address"
                />

                {error && (
                  <View style={styles.errorBanner}>
                    <Text style={styles.errorText}>{error}</Text>
                  </View>
                )}

                <TouchableOpacity
                  style={[styles.button, loading && styles.buttonDisabled]}
                  onPress={handleSubmit}
                  disabled={loading}
                  activeOpacity={0.8}
                >
                  {loading ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.buttonText}>Send reset instructions</Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.footerLink}
                  onPress={() => navigation.goBack()}
                  activeOpacity={0.7}
                >
                  <Text style={styles.footerLinkText}>Back to sign in</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F2F1EE' },
  container: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  containerTablet: { alignItems: 'center' },
  card: {
    backgroundColor: '#ffffff', borderRadius: 8, padding: 28,
    shadowColor: '#151513', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08, shadowRadius: 20, elevation: 4,
  },
  cardTablet: { width: 480, padding: 40 },
  logoArea: { alignItems: 'center', marginBottom: 24 },
  title: { fontSize: 28, fontWeight: '800', color: '#151513', letterSpacing: -0.5 },
  subtitle: { fontSize: 14, color: '#75726C', marginTop: 4 },
  description: { fontSize: 14, color: '#75726C', marginBottom: 16, lineHeight: 20 },
  label: { fontSize: 13, fontWeight: '600', color: '#3D3B37', marginBottom: 6 },
  input: {
    borderWidth: 1.5, borderColor: '#E1DFDA', backgroundColor: '#F2F1EE',
    borderRadius: 6, paddingHorizontal: 16, paddingVertical: 14, fontSize: 15,
    color: '#151513',
  },
  errorBanner: {
    backgroundColor: '#FBEFEC', borderRadius: 6, padding: 12,
    marginTop: 12, borderWidth: 1, borderColor: '#EBB2A5',
  },
  errorText: { color: '#B23A24', fontSize: 13, textAlign: 'center', fontWeight: '500' },
  button: {
    backgroundColor: '#151513', borderRadius: 6, paddingVertical: 16,
    alignItems: 'center', marginTop: 20,
    shadowColor: '#151513', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 8, elevation: 4,
  },
  buttonDisabled: { opacity: 0.7 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700', letterSpacing: 0.3 },
  footerLink: { paddingVertical: 16, alignItems: 'center' },
  footerLinkText: { color: '#151513', fontSize: 15, fontWeight: '600' },
  successArea: { alignItems: 'center', paddingVertical: 12 },
  successIcon: {
    width: 48, height: 48, borderRadius: 10, backgroundColor: '#EDF4EC',
    justifyContent: 'center', alignItems: 'center', marginBottom: 16,
  },
  successCheck: { fontSize: 24, color: '#2F6529', fontWeight: '700' },
  successTitle: { fontSize: 18, fontWeight: '700', color: '#151513', marginBottom: 8 },
  successBody: { fontSize: 14, color: '#75726C', textAlign: 'center', lineHeight: 20, marginBottom: 20 },
  backBtn: {
    borderWidth: 1.5, borderColor: '#151513', borderRadius: 6,
    paddingVertical: 14, paddingHorizontal: 32, alignItems: 'center',
  },
  backBtnText: { color: '#151513', fontSize: 15, fontWeight: '600' },
});
