import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import api from '../../src/services/api';
import Input from '../../src/components/Input';
import Button from '../../src/components/Button';
import { COLORS, FONTS, SIZES, SHADOWS } from '../../src/constants/theme';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState(null);

  const handleSubmit = async () => {
    if (!email.trim()) {
      setError('Please enter your email address');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await api.forgotPassword(email.trim());
      setSent(true);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <View style={styles.iconWrap}>
            <Ionicons name={sent ? 'checkmark-circle' : 'mail-outline'} size={48} color={sent ? COLORS.success : COLORS.primary} />
          </View>

          <Text style={styles.title}>{sent ? 'Email Sent!' : 'Forgot Password'}</Text>
          <Text style={styles.subtitle}>
            {sent
              ? 'Check your email for a temporary password. Use it to log in and then change your password.'
              : 'Enter your email address and we\'ll send you a temporary password.'}
          </Text>

          {!sent && (
            <>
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
                onChangeText={(t) => { setEmail(t); setError(null); }}
                keyboardType="email-address"
                autoCapitalize="none"
              />
              <Button title="Send Reset Email" onPress={handleSubmit} loading={loading} />
            </>
          )}

          <Button
            title={sent ? 'Back to Login' : 'Cancel'}
            variant="outline"
            onPress={() => router.back()}
            style={{ marginTop: 12 }}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  scrollContent: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  card: { backgroundColor: COLORS.white, borderRadius: SIZES.radiusLg, padding: 24, ...SHADOWS.md },
  iconWrap: { alignItems: 'center', marginBottom: 16 },
  title: { ...FONTS.h2, textAlign: 'center', marginBottom: 8 },
  subtitle: { ...FONTS.regular, color: COLORS.textSecondary, textAlign: 'center', marginBottom: 24 },
  errorBox: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#FFEBEE', borderRadius: SIZES.radiusSm,
    padding: 12, marginBottom: 16,
  },
  errorText: { color: COLORS.danger, fontSize: 13, marginLeft: 8, flex: 1 },
});
