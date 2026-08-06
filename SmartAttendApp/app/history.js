import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, RefreshControl, TouchableOpacity,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import api from '../src/services/api';
import { useAuth } from '../src/context/AuthContext';
import Card from '../src/components/Card';
import StatusBadge from '../src/components/StatusBadge';
import LoadingScreen from '../src/components/LoadingScreen';
import { COLORS, FONTS, SIZES } from '../src/constants/theme';

// "YYYY-MM-DD HH:MM:SS" -> "HH:MM"
const fmtTime = (dt) => {
  if (!dt) return null;
  const m = String(dt).match(/(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
};

export default function HistoryScreen() {
  const router = useRouter();
  const { employee } = useAuth();
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });

  const fetchHistory = useCallback(async () => {
    if (!employee?.id) { setLoading(false); setRefreshing(false); return; }
    try {
      const [y, m] = month.split('-').map(Number);
      const from = `${month}-01`;
      const to = `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
      // Use the employee's own attendance endpoint (the /attendance list is
      // supervisor-only and would 403 for staff).
      const res = await api.getEmployeeAttendance(employee.id, `from=${from}&to=${to}&limit=100`);
      const data = res?.data;
      setRecords(Array.isArray(data) ? data : (data?.records || data?.attendance || []));
    } catch (e) {
      console.warn('History error:', e.message);
      setRecords([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [month, employee?.id]);

  useEffect(() => { setLoading(true); fetchHistory(); }, [fetchHistory]);

  const changeMonth = (dir) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + dir, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };

  const formatDate = (dateStr) => {
    const d = new Date(dateStr + 'T00:00:00');
    return d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' });
  };

  const renderItem = ({ item }) => (
    <Card style={styles.recordCard}>
      <View style={styles.recordRow}>
        <View style={styles.dateCol}>
          <Text style={styles.dateText}>{formatDate(item.date)}</Text>
        </View>
        <View style={styles.timesCol}>
          <View style={styles.timeRow}>
            <Ionicons name="log-in-outline" size={14} color={COLORS.success} />
            <Text style={styles.timeText}>{fmtTime(item.check_in) || '--:--'}</Text>
          </View>
          <View style={styles.timeRow}>
            <Ionicons name="log-out-outline" size={14} color={COLORS.danger} />
            <Text style={styles.timeText}>{fmtTime(item.check_out) || '--:--'}</Text>
          </View>
        </View>
        <View style={styles.hoursCol}>
          <Text style={styles.hoursText}>{item.work_hours ? item.work_hours + 'h' : '-'}</Text>
        </View>
        <StatusBadge status={item.status} />
      </View>
    </Card>
  );

  if (loading) return <LoadingScreen />;

  const monthLabel = new Date(month + '-01').toLocaleDateString('en-US', { year: 'numeric', month: 'long' });

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color={COLORS.white} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Attendance History</Text>
      </View>

      {/* Month Selector */}
      <View style={styles.monthSelector}>
        <TouchableOpacity onPress={() => changeMonth(-1)} style={styles.monthBtn}>
          <Ionicons name="chevron-back" size={20} color={COLORS.primary} />
        </TouchableOpacity>
        <Text style={styles.monthLabel}>{monthLabel}</Text>
        <TouchableOpacity onPress={() => changeMonth(1)} style={styles.monthBtn}>
          <Ionicons name="chevron-forward" size={20} color={COLORS.primary} />
        </TouchableOpacity>
      </View>

      <FlatList
        data={records}
        keyExtractor={(item, i) => item.id ? String(item.id) : `${item.date}-${i}`}
        renderItem={renderItem}
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchHistory(); }} colors={[COLORS.primary]} />}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name="calendar-outline" size={48} color={COLORS.textLight} />
            <Text style={styles.emptyText}>No records for this month</Text>
          </View>
        }
      />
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
  monthSelector: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: 12, backgroundColor: COLORS.white, borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  monthBtn: { padding: 8 },
  monthLabel: { fontSize: 16, fontWeight: '600', color: COLORS.text, marginHorizontal: 16 },
  listContent: { padding: 16, paddingBottom: 32 },
  recordCard: { marginBottom: 8, padding: 12 },
  recordRow: { flexDirection: 'row', alignItems: 'center' },
  dateCol: { width: 80 },
  dateText: { fontSize: 12, fontWeight: '500', color: COLORS.text },
  timesCol: { flex: 1, marginHorizontal: 8 },
  timeRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 2 },
  timeText: { fontSize: 12, color: COLORS.textSecondary, marginLeft: 4 },
  hoursCol: { marginRight: 8 },
  hoursText: { fontSize: 13, fontWeight: '600', color: COLORS.primary },
  emptyBox: { alignItems: 'center', paddingTop: 60 },
  emptyText: { color: COLORS.textLight, fontSize: 15, marginTop: 12 },
});
