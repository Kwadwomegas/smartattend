import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import * as SecureStore from 'expo-secure-store';
import api from '../services/api';
import { registerForPush, unregisterForPush } from '../services/push';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [employee, setEmployee] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Handle unauthorized (token expired, etc.)
  useEffect(() => {
    api.onUnauthorized = () => {
      setUser(null);
      setEmployee(null);
      api.clearTokens();
    };
  }, []);

  // Load saved session on mount
  useEffect(() => {
    loadSession();
  }, []);

  const loadSession = async () => {
    try {
      await api.loadServerUrl();   // apply any saved custom server URL first
      await api.loadTokens();
      if (api.accessToken) {
        const res = await api.getMe();
        if (res.data) {
          setUser(res.data.user);
          setEmployee(res.data.employee);
          registerForPush(); // refresh this device's push token for the session
        }
      }
    } catch (e) {
      console.log('No saved session or session expired');
      await api.clearTokens();
    } finally {
      setLoading(false);
    }
  };

  const login = async (email, password) => {
    try {
      setError(null);
      const res = await api.login(email, password);
      if (res.data) {
        await api.saveTokens(res.data.access_token, res.data.refresh_token);
        setUser(res.data.user);
        setEmployee(res.data.user.employee || null);
        // The login payload carries only a minimal employee object. Pull the
        // full profile (department, position, phone, shift, etc.) via /auth/me
        // so the Profile screen shows complete information immediately.
        try {
          const me = await api.getMe();
          if (me?.data) {
            setUser({ ...res.data.user, ...me.data.user });
            setEmployee(me.data.employee || res.data.user.employee || null);
          }
        } catch (_) { /* non-fatal — minimal data already set */ }
        registerForPush(); // register this device for push notifications
        return res.data;
      }
    } catch (e) {
      setError(e.message);
      throw e;
    }
  };

  const logout = async () => {
    try {
      await unregisterForPush(); // stop push to this device
      await api.logout();
    } catch (e) {
      // Ignore logout errors
    } finally {
      await api.clearTokens();
      setUser(null);
      setEmployee(null);
    }
  };

  const refreshUser = async () => {
    try {
      const res = await api.getMe();
      if (res.data) {
        setUser(res.data.user);
        setEmployee(res.data.employee);
      }
    } catch (e) {
      console.warn('Failed to refresh user:', e);
    }
  };

  const value = {
    user,
    employee,
    loading,
    error,
    isAuthenticated: !!user,
    isAdmin: user?.role === 'org_admin' || user?.role === 'super_admin',
    isHR: ['hr_manager', 'org_admin', 'super_admin'].includes(user?.role),
    isSupervisor: ['supervisor', 'hr_manager', 'org_admin', 'super_admin'].includes(user?.role),
    login,
    logout,
    refreshUser,
    setError,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
