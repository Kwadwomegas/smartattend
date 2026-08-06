import React from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../src/context/AuthContext';
import Card from '../src/components/Card';
import { COLORS, FONTS, SIZES } from '../src/constants/theme';

export default function EmployeeDetailSelf() {
  const router = useRouter();
  const { user, employee } = useAuth();

  const fullName = employee && (employee.first_name || employee.last_name)
    ? `${employee.first_name || ''} ${employee.last_name || ''}`.trim()
    : (user?.email ? user.email.split('@')[0] : 'User');
  const initial = (fullName || 'U').charAt(0).toUpperCase();
  const cap = (s) => (s ? String(s).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : null);

  const InfoRow = ({ icon, label, value }) => (
    <View style={styles.infoRow}>
      <Ionicons name={icon} size={18} color={COLORS.textSecondary} />
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value || 'N/A'}</Text>
    </View>
  );

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color={COLORS.white} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>My Information</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.profileSection}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initial}</Text>
          </View>
          <Text style={styles.name}>{fullName}</Text>
          <Text style={styles.email}>{user?.email}</Text>
        </View>

        <Card style={styles.card}>
          <Text style={styles.sectionTitle}>Account</Text>
          <InfoRow icon="person-outline" label="Role" value={cap(user?.role)} />
          <InfoRow icon="mail-outline" label="Email" value={user?.email} />
        </Card>

        {employee ? (
          <>
            <Card style={styles.card}>
              <Text style={styles.sectionTitle}>Employment</Text>
              <InfoRow icon="id-card-outline" label="Staff ID" value={employee.staff_id} />
              <InfoRow icon="briefcase-outline" label="Position" value={employee.position} />
              <InfoRow icon="business-outline" label="Department" value={employee.dept_name} />
              <InfoRow icon="location-outline" label="Branch" value={employee.branch_name} />
              <InfoRow icon="alarm-outline" label="Shift" value={employee.shift_name} />
              <InfoRow icon="calendar-outline" label="Date Hired" value={employee.date_hired} />
            </Card>

            <Card style={styles.card}>
              <Text style={styles.sectionTitle}>Details</Text>
              <InfoRow icon="call-outline" label="Phone" value={employee.phone} />
              <InfoRow icon="people-outline" label="Employment Type" value={cap(employee.employment_type)} />
              <InfoRow icon="person-outline" label="Gender" value={cap(employee.gender)} />
            </Card>
          </>
        ) : (
          <Card style={styles.card}>
            <Text style={styles.infoValue}>No employee profile is linked to this account.</Text>
          </Card>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: {
    backgroundColor: COLORS.primary, paddingTop: 50, paddingBottom: 16, paddingHorizontal: 20,
    flexDirection: 'row', alignItems: 'center',
  },
  backBtn: { marginRight: 12 },
  headerTitle: { color: COLORS.white, fontSize: 20, fontWeight: '700' },
  content: { paddingBottom: 32 },
  profileSection: { alignItems: 'center', paddingVertical: 24 },
  avatar: {
    width: 80, height: 80, borderRadius: 40, backgroundColor: COLORS.primary,
    justifyContent: 'center', alignItems: 'center', marginBottom: 12,
  },
  avatarText: { fontSize: 28, fontWeight: '700', color: COLORS.white },
  name: { fontSize: 20, fontWeight: '700', color: COLORS.text },
  email: { fontSize: 14, color: COLORS.textSecondary, marginTop: 4 },
  card: { marginHorizontal: 16, marginBottom: 16, padding: 16 },
  sectionTitle: { ...FONTS.h4, marginBottom: 12 },
  infoRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: COLORS.grayLight },
  infoLabel: { flex: 1, fontSize: 14, color: COLORS.textSecondary, marginLeft: 10 },
  infoValue: { fontSize: 14, fontWeight: '500', color: COLORS.text },
});
