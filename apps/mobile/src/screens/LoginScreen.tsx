import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView,
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';

export function LoginScreen({ navigation }: any) {
  const { login, isLoading, error } = useAuth();
  const [emailOrPhone, setEmailOrPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const handleLogin = async () => {
    if (!emailOrPhone.trim() || !password) {
      Alert.alert('Error', 'Please enter email/phone and password');
      return;
    }
    try {
      await login(emailOrPhone.trim(), password);
    } catch (e: any) {
      Alert.alert('Login Failed', e.message);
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
            {/* Logo area */}
            <View style={styles.logoArea}>
              <View style={styles.logoBadge}>
                <Text style={styles.logoIcon}>📊</Text>
              </View>
              <Text style={styles.title}>AutoStock</Text>
              <Text style={styles.subtitle}>Inventory & Sales Management</Text>
            </View>

            {error && (
              <View style={styles.errorBanner}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            {/* Form */}
            <View style={styles.form}>
              <Text style={styles.label}>Email or Phone</Text>
              <TextInput
                style={styles.input}
                placeholder="Enter your email or phone number"
                placeholderTextColor="#9ca3af"
                value={emailOrPhone}
                onChangeText={setEmailOrPhone}
                autoCapitalize="none"
                keyboardType="email-address"
              />

              <Text style={styles.label}>Password</Text>
              <View style={styles.passwordRow}>
                <TextInput
                  style={[styles.input, styles.passwordInput]}
                  placeholder="Enter your password"
                  placeholderTextColor="#9ca3af"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                />
                <TouchableOpacity
                  style={styles.eyeBtn}
                  onPress={() => setShowPassword(!showPassword)}
                >
                  <Text style={styles.eyeText}>{showPassword ? '🙈' : '👁️'}</Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={[styles.button, isLoading && styles.buttonDisabled]}
                onPress={handleLogin}
                disabled={isLoading}
                activeOpacity={0.8}
              >
                {isLoading ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.buttonText}>Sign In</Text>
                )}
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={styles.forgotBtn}
              onPress={() => navigation.navigate('ForgotPassword')}
              activeOpacity={0.7}
            >
              <Text style={styles.forgotText}>Forgot password?</Text>
            </TouchableOpacity>

            {/* Footer */}
            <View style={styles.footer}>
              <View style={styles.divider}>
                <View style={styles.dividerLine} />
                <Text style={styles.dividerText}>or</Text>
                <View style={styles.dividerLine} />
              </View>

              <TouchableOpacity
                style={styles.registerBtn}
                onPress={() => navigation.navigate('Register')}
                activeOpacity={0.7}
              >
                <Text style={styles.registerText}>Create a new account</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.employeeBtn}
                onPress={() => navigation.navigate('EmployeeRegister')}
                activeOpacity={0.7}
              >
                <Text style={styles.employeeText}>Join with invite code</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f0f4fa' },
  container: {
    flexGrow: 1, justifyContent: 'center', padding: 20,
  },
  containerTablet: { alignItems: 'center' },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 28,
    shadowColor: '#0b6ef9',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 20,
    elevation: 4,
  },
  cardTablet: { width: '92%', maxWidth: 480, alignSelf: 'center', padding: 40 },
  logoArea: { alignItems: 'center', marginBottom: 28 },
  logoBadge: {
    width: 68, height: 68, borderRadius: 20,
    backgroundColor: '#eef4ff',
    justifyContent: 'center', alignItems: 'center',
    marginBottom: 14,
  },
  logoIcon: { fontSize: 32 },
  title: { fontSize: 28, fontWeight: '800', color: '#0b6ef9', letterSpacing: -0.5 },
  subtitle: { fontSize: 14, color: '#6b7280', marginTop: 4 },
  errorBanner: {
    backgroundColor: '#fef2f2', borderRadius: 12, padding: 12,
    marginBottom: 16, borderWidth: 1, borderColor: '#fecaca',
  },
  errorText: { color: '#dc2626', fontSize: 13, textAlign: 'center', fontWeight: '500' },
  form: { gap: 4 },
  label: { fontSize: 13, fontWeight: '600', color: '#374151', marginBottom: 6, marginTop: 12 },
  input: {
    borderWidth: 1.5, borderColor: '#e5e7eb', backgroundColor: '#f9fafb',
    borderRadius: 14, paddingHorizontal: 16, paddingVertical: 14, fontSize: 15,
    color: '#0c1220',
  },
  passwordRow: { position: 'relative' },
  passwordInput: { paddingRight: 50 },
  eyeBtn: {
    position: 'absolute', right: 14, top: 0, bottom: 0,
    justifyContent: 'center',
  },
  eyeText: { fontSize: 18 },
  button: {
    backgroundColor: '#0b6ef9', borderRadius: 14, paddingVertical: 16,
    alignItems: 'center', marginTop: 20,
    shadowColor: '#0b6ef9', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 8, elevation: 4,
  },
  buttonDisabled: { opacity: 0.7 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700', letterSpacing: 0.3 },
  footer: { marginTop: 24 },
  divider: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  dividerLine: { flex: 1, height: 1, backgroundColor: '#e5e7eb' },
  dividerText: { marginHorizontal: 12, color: '#9ca3af', fontSize: 13 },
  registerBtn: {
    borderWidth: 1.5, borderColor: '#0b6ef9', borderRadius: 14,
    paddingVertical: 14, alignItems: 'center',
  },
  registerText: { color: '#0b6ef9', fontSize: 15, fontWeight: '600' },
  forgotBtn: { alignItems: 'center', marginTop: 12 },
  forgotText: { color: '#6b7280', fontSize: 13 },
  employeeBtn: { paddingVertical: 10, alignItems: 'center' },
  employeeText: { color: '#6b7280', fontSize: 14, fontWeight: '600' },
});
