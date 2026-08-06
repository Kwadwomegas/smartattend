import React, { useState, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import api from '../../src/services/api';
import Button from '../../src/components/Button';
import LoadingScreen from '../../src/components/LoadingScreen';
import { COLORS, FONTS, SIZES } from '../../src/constants/theme';

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function fmtTime(dt) {
  if (!dt) return null;
  const m = String(dt).match(/(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}

export default function ClockScreen() {
  const router = useRouter();
  const { employee } = useAuth();
  const [todayLog, setTodayLog] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadTodayLog = useCallback(async () => {
    if (!employee?.id) { setTodayLog(null); setLoading(false); return; }
    try {
      const today = localToday();
      const res = await api.getEmployeeAttendance(employee.id, `from=${today}&to=${today}&limit=1`);
      const rows = res?.data;
      setTodayLog(Array.isArray(rows) && rows.length ? rows[0] : null);
    } catch (e) {
      console.warn('loadTodayLog:', e.message);
      setTodayLog(null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [employee?.id]);

  // Reload whenever the tab regains focus (e.g. returning from the face scan).
  useFocusEffect(useCallback(() => { loadTodayLog(); }, [loadTodayLog]));

  if (loading) return <LoadingScreen />;

  const checkInTime = fmtTime(todayLog?.check_in);
  const checkOutTime = fmtTime(todayLog?.check_out);
  const isCheckedIn = !!checkInTime && !checkOutTime;
  const isComplete = !!checkInTime && !!checkOutTime;

  const dateStr = new Date().toLocaleDateString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Attendance</Text>
        <Text style={styles.headerDate}>{dateStr}</Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadTodayLog(); }} colors={[COLORS.primary]} />}
      >
        {/* Face emblem */}
        <View style={styles.emblemWrap}>
          <View style={styles.emblem}>
            <Ionicons name="scan-circle-outline" size={88} color={COLORS.primary} />
          </View>
          <Text style={styles.emblemText}>Facial verification required</Text>
          <Text style={styles.emblemSub}>Your face is matched against your enrolled profile before attendance is recorded.</Text>
        </View>

        {/* Today status */}
        <View style={styles.statusRow}>
          <View style={styles.statusItem}>
            <Ionicons name="log-in" size={18} color={COLORS.success} />
            <Text style={styles.statusLabel}>In: </Text>
            <Text style={styles.statusValue}>{checkInTime || '--:--'}</Text>
          </View>
          <View style={styles.statusItem}>
            <Ionicons name="log-out" size={18} color={COLORS.danger} />
            <Text style={styles.statusLabel}>Out: </Text>
            <Text style={styles.statusValue}>{checkOutTime || '--:--'}</Text>
          </View>
        </View>

        {isComplete ? (
          <View style={styles.completeBox}>
            <Ionicons name="checkmark-done-circle" size={32} color={COLORS.success} />
            <Text style={styles.completeText}>Attendance completed for today</Text>
            <Text style={styles.hoursText}>Total: {todayLog?.work_hours || '0'} hours</Text>
          </View>
        ) : (
          <Button
            title={isCheckedIn ? 'Clock Out (Face Scan)' : 'Clock In (Face Scan)'}
            variant={isCheckedIn ? 'danger' : 'primary'}
            onPress={() => router.push(`/face-scan?action=${isCheckedIn ? 'out' : 'in'}`)}
            style={styles.clockBtn}
          />
        )}

        <Text style={styles.hint}>
          Opens a secure face scan. After you clock in/out, return here to see it updated.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: { backgroundColor: COLORS.primary, paddingTop: 50, paddingBottom: 16, paddingHorizontal: 20 },
  headerTitle: { color: COLORS.white, fontSize: 20, fontWeight: '700' },
  headerDate: { color: 'rgba(255,255,255,0.8)', fontSize: 13, marginTop: 4 },
  body: { padding: 20, paddingBottom: 40 },
  emblemWrap: { alignItems: 'center', marginTop: 16, marginBottom: 24 },
  emblem: {
    width: 140, height: 140, borderRadius: 70, backgroundColor: '#EEF2FF',
    justifyContent: 'center', alignItems: 'center', marginBottom: 16,
  },
  emblemText: { ...FONTS.h4, color: COLORS.text },
  emblemSub: { ...FONTS.regular, color: COLORS.textSecondary, textAlign: 'center', marginTop: 6, paddingHorizontal: 20 },
  statusRow: { flexDirection: 'row', justifyContent: 'space-around', marginBottom: 24 },
  statusItem: { flexDirection: 'row', alignItems: 'center' },
  statusLabel: { fontSize: 14, color: COLORS.textSecondary, marginLeft: 6 },
  statusValue: { fontSize: 14, fontWeight: '600', color: COLORS.text },
  clockBtn: { width: '100%' },
  completeBox: { alignItems: 'center', padding: 20, backgroundColor: '#E8F5E9', borderRadius: SIZES.radius },
  completeText: { fontSize: 15, fontWeight: '600', color: COLORS.success, marginTop: 8 },
  hoursText: { fontSize: 13, color: COLORS.textSecondary, marginTop: 4 },
  hint: { fontSize: 12, color: COLORS.textLight, textAlign: 'center', marginTop: 16 },
});
