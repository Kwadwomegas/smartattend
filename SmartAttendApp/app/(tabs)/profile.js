import React, { useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import Card from '../../src/components/Card';
import { COLORS, FONTS, SIZES } from '../../src/constants/theme';
import { APP_VERSION } from '../../src/constants/config';

export default function ProfileScreen() {
  const router = useRouter();
  const { user, employee, logout, isAdmin, isHR } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);

  const fullName = employee && (employee.first_name || employee.last_name)
    ? `${employee.first_name || ''} ${employee.last_name || ''}`.trim()
    : (user?.email ? user.email.split('@')[0] : 'User');
  const initial = (fullName || 'U').charAt(0).toUpperCase();

  const handleLogout = () => {
    Alert.alert('Logout', 'Are you sure you want to logout?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Logout',
        style: 'destructive',
        onPress: async () => {
          setLoggingOut(true);
          await logout();
          router.replace('/(auth)/login');
        },
      },
    ]);
  };

  const menuItems = [
    { icon: 'person-outline', label: 'My Information', onPress: () => router.push('/employee-detail') },
    { icon: 'time-outline', label: 'Attendance History', onPress: () => router.push('/history') },
    { icon: 'lock-closed-outline', label: 'Change Password', onPress: () => router.push('/(auth)/change-password') },
    ...(isAdmin || isHR ? [
      { icon: 'people-outline', label: 'Manage Employees', onPress: () => router.push('/employees') },
      { icon: 'bar-chart-outline', label: 'Reports', onPress: () => router.push('/reports') },
    ] : []),
    { icon: 'server-outline', label: 'Server Settings', onPress: () => router.push('/(auth)/server-config') },
  ];

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initial}</Text>
        </View>
        <Text style={styles.name}>{fullName}</Text>
        <Text style={styles.email}>{user?.email}</Text>
        <View style={styles.roleBadge}>
          <Text style={styles.roleText}>{user?.role?.replace('_', ' ')?.toUpperCase()}</Text>
        </View>
      </View>

      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
        {/* Employee Info Card */}
        {employee && (
          <Card style={styles.infoCard}>
            <View style={styles.infoRow}>
              <Ionicons name="business-outline" size={16} color={COLORS.textSecondary} />
              <Text style={styles.infoLabel}>Department</Text>
              <Text style={styles.infoValue}>{employee.dept_name || 'N/A'}</Text>
            </View>
            <View style={styles.infoRow}>
              <Ionicons name="location-outline" size={16} color={COLORS.textSecondary} />
              <Text style={styles.infoLabel}>Branch</Text>
              <Text style={styles.infoValue}>{employee.branch_name || 'N/A'}</Text>
            </View>
            <View style={styles.infoRow}>
              <Ionicons name="briefcase-outline" size={16} color={COLORS.textSecondary} />
              <Text style={styles.infoLabel}>Position</Text>
              <Text style={styles.infoValue}>{employee.position || 'N/A'}</Text>
            </View>
            {employee.shift_name && (
              <View style={styles.infoRow}>
                <Ionicons name="alarm-outline" size={16} color={COLORS.textSecondary} />
                <Text style={styles.infoLabel}>Shift</Text>
                <Text style={styles.infoValue}>{employee.shift_name}</Text>
              </View>
            )}
          </Card>
        )}

        {/* Menu Items */}
        <Card style={styles.menuCard}>
          {menuItems.map((item, i) => (
            <TouchableOpacity key={i} style={[styles.menuItem, i < menuItems.length - 1 && styles.menuBorder]} onPress={item.onPress}>
              <Ionicons name={item.icon} size={20} color={COLORS.text} />
              <Text style={styles.menuLabel}>{item.label}</Text>
              <Ionicons name="chevron-forward" size={18} color={COLORS.textLight} />
            </TouchableOpacity>
          ))}
        </Card>

        {/* Logout */}
        <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout} disabled={loggingOut}>
          <Ionicons name="log-out-outline" size={20} color={COLORS.danger} />
          <Text style={styles.logoutText}>{loggingOut ? 'Logging out...' : 'Logout'}</Text>
        </TouchableOpacity>

        <Text style={styles.version}>SmartAttend v{APP_VERSION}</Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: {
    backgroundColor: COLORS.primary, paddingTop: 50, paddingBottom: 24,
    alignItems: 'center', borderBottomLeftRadius: 24, borderBottomRightRadius: 24,
  },
  avatar: {
    width: 72, height: 72, borderRadius: 36, backgroundColor: 'rgba(255,255,255,0.2)',
    justifyContent: 'center', alignItems: 'center', marginBottom: 12,
  },
  avatarText: { fontSize: 28, fontWeight: '700', color: COLORS.white },
  name: { color: COLORS.white, fontSize: 20, fontWeight: '700' },
  email: { color: 'rgba(255,255,255,0.8)', fontSize: 14, marginTop: 2 },
  roleBadge: {
    backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 4, marginTop: 8,
  },
  roleText: { color: COLORS.white, fontSize: 11, fontWeight: '600', letterSpacing: 0.5 },
  body: { flex: 1 },
  bodyContent: { padding: 16, paddingBottom: 32 },
  infoCard: { marginBottom: 16, padding: 16 },
  infoRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  infoLabel: { fontSize: 13, color: COLORS.textSecondary, marginLeft: 10, flex: 1 },
  infoValue: { fontSize: 14, fontWeight: '500', color: COLORS.text },
  menuCard: { marginBottom: 16, padding: 0 },
  menuItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16 },
  menuBorder: { borderBottomWidth: 1, borderBottomColor: COLORS.grayLight },
  menuLabel: { flex: 1, fontSize: 15, color: COLORS.text, marginLeft: 12 },
  logoutBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: 14, borderRadius: SIZES.radius,
    backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.danger,
  },
  logoutText: { color: COLORS.danger, fontSize: 15, fontWeight: '600', marginLeft: 8 },
  version: { textAlign: 'center', color: COLORS.textLight, fontSize: 12, marginTop: 20 },
});
