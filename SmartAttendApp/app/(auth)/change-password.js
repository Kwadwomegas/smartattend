import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import api from '../../src/services/api';
import Input from '../../src/components/Input';
import Button from '../../src/components/Button';
import { COLORS, FONTS, SIZES, SHADOWS } from '../../src/constants/theme';

export default function ChangePasswordScreen() {
  const router = useRouter();
  const { user, refreshUser } = useAuth();
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const isForced = user?.must_reset_password;

  const handleSubmit = async () => {
    if (!currentPw || !newPw || !confirmPw) {
      setError('All fields are required');
      return;
    }
    if (newPw.length < 8) {
      setError('New password must be at least 8 characters');
      return;
    }
    if (newPw !== confirmPw) {
      setError('Passwords do not match');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await api.changePassword(currentPw, newPw);
      await refreshUser();
      router.replace('/(tabs)/home');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <View style={styles.iconWrap}>
            <Ionicons name="shield-checkmark" size={48} color={COLORS.primary} />
          </View>
          <Text style={styles.title}>Change Password</Text>
          <Text style={styles.subtitle}>
            {isForced
              ? 'You must change your temporary password before continuing.'
              : 'Update your account password.'}
          </Text>

          {error && (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={18} color={COLORS.danger} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          <Input label="Current Password" icon="lock-closed-outline" placeholder="Enter current password" value={currentPw} onChangeText={setCurrentPw} secureTextEntry />
          <Input label="New Password" icon="lock-open-outline" placeholder="Enter new password" value={newPw} onChangeText={setNewPw} secureTextEntry />
          <Input label="Confirm New Password" icon="checkmark-circle-outline" placeholder="Confirm new password" value={confirmPw} onChangeText={setConfirmPw} secureTextEntry />

          <Button title="Update Password" onPress={handleSubmit} loading={loading} style={{ marginTop: 8 }} />
          {!isForced && (
            <Button title="Cancel" variant="outline" onPress={() => router.back()} style={{ marginTop: 12 }} />
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  card: { backgroundColor: COLORS.white, borderRadius: SIZES.radiusLg, padding: 24, ...SHADOWS.md },
  iconWrap: { alignItems: 'center', marginBottom: 16 },
  title: { ...FONTS.h2, textAlign: 'center', marginBottom: 8 },
  subtitle: { ...FONTS.regular, color: COLORS.textSecondary, textAlign: 'center', marginBottom: 24 },
  errorBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFEBEE', borderRadius: SIZES.radiusSm, padding: 12, marginBottom: 16 },
  errorText: { color: COLORS.danger, fontSize: 13, marginLeft: 8, flex: 1 },
});
