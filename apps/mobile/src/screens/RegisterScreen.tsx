import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView,
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { PasswordInput } from '../components/PasswordInput';

export function RegisterScreen({ navigation }: any) {
  const { register, isLoading } = useAuth();
  const [businessName, setBusinessName] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const handleRegister = async () => {
    if (!businessName.trim() || !fullName.trim() || !password) {
      Alert.alert('Error', 'Please fill in all required fields');
      return;
    }
    if (password !== confirmPassword) {
      Alert.alert('Error', 'Passwords do not match');
      return;
    }
    if (password.length < 6) {
      Alert.alert('Error', 'Password must be at least 6 characters');
      return;
    }
    try {
      await register({
        businessName: businessName.trim(), fullName: fullName.trim(),
        email: email.trim(), phone: phone.trim(), password,
      });
    } catch (e: any) {
      Alert.alert('Registration Failed', e.message);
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
            {/* Header */}
            <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
              <Text style={styles.backText}>← Back</Text>
            </TouchableOpacity>

            <View style={styles.headerArea}>
              <Text style={styles.title}>Create account</Text>
              <Text style={styles.subtitle}>Set up your business on AutoStock</Text>
            </View>

            {/* Form */}
            <View style={styles.form}>
              <Text style={styles.sectionLabel}>Business info</Text>
              <View style={styles.inputGroup}>
                <Text style={styles.label}>Business Name *</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. Ade Auto Parts"
                  placeholderTextColor="#A3A09A"
                  value={businessName}
                  onChangeText={setBusinessName}
                />
              </View>

              <Text style={[styles.sectionLabel, { marginTop: 20 }]}>Personal info</Text>
              <View style={styles.inputGroup}>
                <Text style={styles.label}>Full Name *</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Your full name"
                  placeholderTextColor="#A3A09A"
                  value={fullName}
                  onChangeText={setFullName}
                />
              </View>

              <View style={isTablet ? styles.rowTablet : undefined}>
                <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                  <Text style={styles.label}>Email</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="email@example.com"
                    placeholderTextColor="#A3A09A"
                    value={email}
                    onChangeText={setEmail}
                    autoCapitalize="none"
                    keyboardType="email-address"
                  />
                </View>
                <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                  <Text style={styles.label}>Phone</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="08012345678"
                    placeholderTextColor="#A3A09A"
                    value={phone}
                    onChangeText={setPhone}
                    keyboardType="phone-pad"
                  />
                </View>
              </View>

              <Text style={[styles.sectionLabel, { marginTop: 20 }]}>Security</Text>
              <View style={isTablet ? styles.rowTablet : undefined}>
                <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                  <Text style={styles.label}>Password *</Text>
                  <PasswordInput
                    style={styles.input}
                    placeholder="Min. 6 characters"
                    placeholderTextColor="#A3A09A"
                    value={password}
                    onChangeText={setPassword}
                  />
                </View>
                <View style={[styles.inputGroup, isTablet && { flex: 1 }]}>
                  <Text style={styles.label}>Confirm Password *</Text>
                  <PasswordInput
                    style={styles.input}
                    placeholder="Re-enter password"
                    placeholderTextColor="#A3A09A"
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                  />
                </View>
              </View>

              <TouchableOpacity
                style={[styles.button, isLoading && styles.buttonDisabled]}
                onPress={handleRegister}
                disabled={isLoading}
                activeOpacity={0.8}
              >
                {isLoading ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.buttonText}>Create account</Text>
                )}
              </TouchableOpacity>
            </View>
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
    backgroundColor: '#ffffff', borderRadius: 8, padding: 24,
    shadowColor: '#151513', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08, shadowRadius: 20, elevation: 4,
  },
  cardTablet: { width: '92%', maxWidth: 560, alignSelf: 'center', padding: 36 },
  backBtn: { marginBottom: 8 },
  backText: { color: '#151513', fontSize: 15, fontWeight: '600' },
  headerArea: { marginBottom: 20 },
  title: { fontSize: 26, fontWeight: '800', color: '#151513', letterSpacing: -0.5 },
  subtitle: { fontSize: 14, color: '#75726C', marginTop: 4 },
  form: {},
  sectionLabel: {
    fontSize: 11, fontWeight: '700', color: '#151513', letterSpacing: 1,
    textTransform: 'uppercase', marginBottom: 8,
  },
  inputGroup: { marginBottom: 12 },
  label: { fontSize: 13, fontWeight: '600', color: '#3D3B37', marginBottom: 6 },
  input: {
    borderWidth: 1.5, borderColor: '#E1DFDA', backgroundColor: '#F2F1EE',
    borderRadius: 6, paddingHorizontal: 16, paddingVertical: 13, fontSize: 15,
    color: '#151513',
  },
  rowTablet: { flexDirection: 'row', gap: 12 },
  button: {
    backgroundColor: '#151513', borderRadius: 6, paddingVertical: 16,
    alignItems: 'center', marginTop: 20,
    shadowColor: '#151513', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 8, elevation: 4,
  },
  buttonDisabled: { opacity: 0.7 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700', letterSpacing: 0.3 },
});
