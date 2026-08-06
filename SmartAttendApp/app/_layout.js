import React, { useEffect } from 'react';
import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import { AuthProvider } from '../src/context/AuthContext';

export default function RootLayout() {
  // Tapping a push notification opens the Alerts screen.
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(() => {
      try { router.push('/(tabs)/notifications'); } catch (_) {}
    });
    return () => sub.remove();
  }, []);

  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(auth)" />
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="history" />
          <Stack.Screen name="employees" />
          <Stack.Screen name="employee/[id]" />
          <Stack.Screen name="employee-detail" />
          <Stack.Screen name="reports" />
          <Stack.Screen name="corrections" />
          <Stack.Screen name="field-work" />
          <Stack.Screen name="early-checkout" />
          <Stack.Screen name="face-scan" />
        </Stack>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
