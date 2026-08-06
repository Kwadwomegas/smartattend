import React, { useState, useEffect } from 'react';
import {
  View, Text, StyleSheet, ScrollView, RefreshControl,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { TouchableOpacity } from 'react-native';
import api from '../../src/services/api';
import Card from '../../src/components/Card';
import LoadingScreen from '../../src/components/LoadingScreen';
import { COLORS, FONTS, SIZES } from '../../src/constants/theme';

export default function EmployeeDetailScreen() {
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const [emp, setEmp] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetchEmployee = async () => {
    try {
      const res = await api.getEmployee(id);
      if (res.data) setEmp(res.data);
    } catch (e) {
      console.warn('Employee detail error:', e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchEmployee(); }, [id]);

  if (loading) return <LoadingScreen />;
  if (!emp) {
    return (
      <View style={styles.centerContainer}>
        <Text style={styles.errorText}>Employee not found</Text>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={styles.linkText}>Go Back</Text>
        </TouchableOpacity>
      </View>
    );
  }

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
        <Text style={styles.headerTitle}>Employee Details</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {/* Profile Section */}
        <View style={styles.profileSection}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>
              {(emp.first_name || 'E').charAt(0)}{(emp.last_name || '').charAt(0)}
            </Text>
          </View>
          <Text style={styles.empName}>{emp.first_name} {emp.last_name}</Text>
          <Text style={styles.empPosition}>{emp.position || 'No Position'}</Text>
        </View>

        <Card style={styles.detailCard}>
          <Text style={styles.sectionTitle}>Personal Information</Text>
          <InfoRow icon="id-card-outline" label="Staff ID" value={emp.staff_id} />
          <InfoRow icon="mail-outline" label="Email" value={emp.email || emp.user_email} />
          <InfoRow icon="call-outline" label="Phone" value={emp.phone} />
          <InfoRow icon="calendar-outline" label="Date Hired" value={emp.date_hired} />
        </Card>

        <Card style={styles.detailCard}>
          <Text style={styles.sectionTitle}>Work Information</Text>
          <InfoRow icon="business-outline" label="Department" value={emp.dept_name} />
          <InfoRow icon="location-outline" label="Branch" value={emp.branch_name} />
          <InfoRow icon="alarm-outline" label="Shift" value={emp.shift_name} />
          <InfoRow icon="flag-outline" label="Status" value={emp.is_active ? 'Active' : 'Inactive'} />
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  centerContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  errorText: { fontSize: 16, color: COLORS.textSecondary, marginBottom: 12 },
  linkText: { color: COLORS.primary, fontWeight: '600' },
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
  empName: { fontSize: 20, fontWeight: '700', color: COLORS.text },
  empPosition: { fontSize: 14, color: COLORS.textSecondary, marginTop: 4 },
  detailCard: { marginHorizontal: 16, marginBottom: 16, padding: 16 },
  sectionTitle: { ...FONTS.h4, marginBottom: 12 },
  infoRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: COLORS.grayLight },
  infoLabel: { flex: 1, fontSize: 14, color: COLORS.textSecondary, marginLeft: 10 },
  infoValue: { fontSize: 14, fontWeight: '500', color: COLORS.text },
});
