import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Input from '../../src/components/Input';
import Button from '../../src/components/Button';
import api from '../../src/services/api';
import { COLORS, FONTS, SIZES, SHADOWS } from '../../src/constants/theme';
import { DEFAULT_SERVER_URL } from '../../src/constants/config';

export default function ServerConfigScreen() {
  const router = useRouter();
  const [serverUrl, setServerUrl] = useState('');
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState(null); // 'success' | 'error'

  useEffect(() => {
    loadSavedUrl();
  }, []);

  const loadSavedUrl = async () => {
    await api.loadServerUrl();
    setServerUrl(api.serverUrl || DEFAULT_SERVER_URL);
  };

  const testConnection = async () => {
    if (!serverUrl.trim()) {
      Alert.alert('Error', 'Please enter a server URL');
      return;
    }
    setTesting(true);
    setStatus(null);
    const ok = await api.checkServer(serverUrl);
    setStatus(ok ? 'success' : 'error');
    setTesting(false);
  };

  const saveUrl = async () => {
    if (!serverUrl.trim()) {
      Alert.alert('Error', 'Please enter a server URL');
      return;
    }
    try {
      await api.saveServerUrl(serverUrl);
      Alert.alert('Saved', `Server set to:\n${api.serverUrl}\n\nPlease log in again.`, [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (e) {
      Alert.alert('Error', 'Failed to save server URL');
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <View style={styles.iconWrap}>
          <Ionicons name="server" size={40} color={COLORS.primary} />
        </View>
        <Text style={styles.title}>Server Configuration</Text>
        <Text style={styles.subtitle}>
          Enter the URL of your SmartAttend server. This is typically your server's IP address or domain name.
        </Text>

        <Input
          label="Server URL"
          icon="globe-outline"
          placeholder="http://192.168.1.20/Attendance"
          value={serverUrl}
          onChangeText={setServerUrl}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />

        {status === 'success' && (
          <View style={styles.statusBox}>
            <Ionicons name="checkmark-circle" size={20} color={COLORS.success} />
            <Text style={[styles.statusText, { color: COLORS.success }]}>Connection successful!</Text>
          </View>
        )}
        {status === 'error' && (
          <View style={styles.statusBox}>
            <Ionicons name="close-circle" size={20} color={COLORS.danger} />
            <Text style={[styles.statusText, { color: COLORS.danger }]}>Cannot connect to server</Text>
          </View>
        )}

        <Button title="Test Connection" variant="outline" onPress={testConnection} loading={testing} style={{ marginBottom: 12 }} />
        <Button title="Save & Apply" onPress={saveUrl} />
        <Button title="Cancel" variant="secondary" onPress={() => router.back()} style={{ marginTop: 12 }} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: 24, justifyContent: 'center', flexGrow: 1 },
  card: { backgroundColor: COLORS.white, borderRadius: SIZES.radiusLg, padding: 24, ...SHADOWS.md },
  iconWrap: { alignItems: 'center', marginBottom: 16 },
  title: { ...FONTS.h2, textAlign: 'center', marginBottom: 8 },
  subtitle: { ...FONTS.regular, color: COLORS.textSecondary, textAlign: 'center', marginBottom: 24, lineHeight: 20 },
  statusBox: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  statusText: { fontSize: 14, fontWeight: '500', marginLeft: 8 },
});
