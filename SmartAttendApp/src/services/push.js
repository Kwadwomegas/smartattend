import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import api from './api';

// Show notifications while the app is in the foreground (SDK 56 shape).
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

let _currentToken = null;

/**
 * Ask permission, obtain the Expo push token, and register it with the backend.
 * Safe to call repeatedly (idempotent on the server). Returns the token or null.
 */
export async function registerForPush() {
  try {
    // Push only works on a physical device.
    if (!Device.isDevice) return null;

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'SmartAttend',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#4F6CF7',
      });
    }

    const { status: existing } = await Notifications.getPermissionsAsync();
    let status = existing;
    if (existing !== 'granted') {
      const req = await Notifications.requestPermissionsAsync();
      status = req.status;
    }
    if (status !== 'granted') return null;

    const projectId =
      Constants?.expoConfig?.extra?.eas?.projectId ??
      Constants?.easConfig?.projectId;

    const tokenData = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined
    );
    const token = tokenData?.data || null;
    if (token) {
      _currentToken = token;
      await api.post('/push/register', { token, platform: Platform.OS }).catch(() => {});
    }
    return token;
  } catch (e) {
    console.warn('Push registration failed:', e?.message);
    return null;
  }
}

/** Remove this device's token (call on logout). */
export async function unregisterForPush() {
  if (!_currentToken) return;
  try { await api.post('/push/unregister', { token: _currentToken }); } catch (_) {}
  _currentToken = null;
}
