import React, { useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, KeyboardAvoidingView,
  Platform, Image, TouchableOpacity, Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import Input from '../../src/components/Input';
import Button from '../../src/components/Button';
import { COLORS, FONTS, SIZES, SHADOWS } from '../../src/constants/theme';
import { APP_NAME } from '../../src/constants/config';

export default function LoginScreen() {
  const router = useRouter();
  const { login, error, setError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    if (!email.trim() || !password.trim()) {
      setError('Please enter your email and password');
      return;
    }

    setLoading(true);
    try {
      const data = await login(email.trim(), password);
      // Check if password reset required
      if (data?.user?.must_reset_password) {
        router.replace('/(auth)/change-password');
      } else {
        router.replace('/(tabs)/home');
      }
    } catch (e) {
      // error is set by AuthContext
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.logoContainer}>
            <Ionicons name="finger-print" size={48} color={COLORS.white} />
          </View>
          <Text style={styles.appName}>{APP_NAME}</Text>
          <Text style={styles.subtitle}>Smart Attendance Management</Text>
        </View>

        {/* Form Card */}
        <View style={styles.formCard}>
          <Text style={styles.formTitle}>Welcome Back</Text>
          <Text style={styles.formSubtitle}>Sign in to your account</Text>

          {error && (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={18} color={COLORS.danger} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          <Input
            label="Email Address"
            icon="mail-outline"
            placeholder="Enter your email"
            value={email}
            onChangeText={(text) => { setEmail(text); setError(null); }}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
          />

          <Input
            label="Password"
            icon="lock-closed-outline"
            placeholder="Enter your password"
            value={password}
            onChangeText={(text) => { setPassword(text); setError(null); }}
            secureTextEntry
          />

          <Button
            title="Sign In"
            onPress={handleLogin}
            loading={loading}
            style={styles.loginBtn}
          />

          <TouchableOpacity
            onPress={() => router.push('/(auth)/forgot-password')}
            style={styles.forgotLink}
          >
            <Text style={styles.forgotText}>Forgot Password?</Text>
          </TouchableOpacity>
        </View>

        {/* Server Config Link */}
        <TouchableOpacity
          onPress={() => router.push('/(auth)/server-config')}
          style={styles.serverLink}
        >
          <Ionicons name="server-outline" size={16} color={COLORS.textSecondary} />
          <Text style={styles.serverText}>Configure Server</Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.primary },
  scrollContent: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24 },
  header: { alignItems: 'center', marginBottom: 32 },
  logoContainer: {
    width: 80, height: 80, borderRadius: 40,
    backgroundColor: 'rgba(255,255,255,0.2)',
    justifyContent: 'center', alignItems: 'center', marginBottom: 16,
  },
  appName: { ...FONTS.h1, color: COLORS.white, marginBottom: 4 },
  subtitle: { ...FONTS.regular, color: 'rgba(255,255,255,0.8)' },
  formCard: {
    backgroundColor: COLORS.white, borderRadius: SIZES.radiusLg,
    padding: 24, ...SHADOWS.lg,
  },
  formTitle: { ...FONTS.h2, marginBottom: 4 },
  formSubtitle: { ...FONTS.regular, color: COLORS.textSecondary, marginBottom: 24 },
  errorBox: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#FFEBEE', borderRadius: SIZES.radiusSm,
    padding: 12, marginBottom: 16,
  },
  errorText: { color: COLORS.danger, fontSize: 13, marginLeft: 8, flex: 1 },
  loginBtn: { marginTop: 8 },
  forgotLink: { alignItems: 'center', marginTop: 16 },
  forgotText: { color: COLORS.primary, fontSize: 14, fontWeight: '500' },
  serverLink: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    marginTop: 24, marginBottom: 16,
  },
  serverText: { color: COLORS.textSecondary, fontSize: 13, marginLeft: 6 },
});
