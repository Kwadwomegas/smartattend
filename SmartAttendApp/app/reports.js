import React, { useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, FlatList, Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import api from '../src/services/api';
import Card from '../src/components/Card';
import Button from '../src/components/Button';
import StatusBadge from '../src/components/StatusBadge';
import LoadingScreen from '../src/components/LoadingScreen';
import { COLORS, FONTS, SIZES } from '../src/constants/theme';

export default function ReportsScreen() {
  const router = useRouter();
  const [tab, setTab] = useState('daily');
  const [date, setDate] = useState(() => {
    const d = new Date();
    return d.toISOString().split('T')[0];
  });
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);

  const fetchReport = async () => {
    setLoading(true);
    try {
      let res;
      if (tab === 'daily') {
        res = await api.getDailyReport(`date=${date}`);
      } else {
        res = await api.getMonthlyReport(`month=${month}`);
      }
      setReport(res.data);
    } catch (e) {
      Alert.alert('Error', e.message);
    } finally {
      setLoading(false);
    }
  };

  const changeDate = (dir) => {
    const d = new Date(date);
    d.setDate(d.getDate() + dir);
    setDate(d.toISOString().split('T')[0]);
    setReport(null);
  };

  const changeMonth = (dir) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + dir, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    setReport(null);
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color={COLORS.white} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Reports</Text>
      </View>

      {/* Tabs */}
      <View style={styles.tabs}>
        <TouchableOpacity style={[styles.tab, tab === 'daily' && styles.tabActive]} onPress={() => { setTab('daily'); setReport(null); }}>
          <Text style={[styles.tabText, tab === 'daily' && styles.tabTextActive]}>Daily</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.tab, tab === 'monthly' && styles.tabActive]} onPress={() => { setTab('monthly'); setReport(null); }}>
          <Text style={[styles.tabText, tab === 'monthly' && styles.tabTextActive]}>Monthly</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {/* Date/Month Selector */}
        {tab === 'daily' ? (
          <View style={styles.selector}>
            <TouchableOpacity onPress={() => changeDate(-1)} style={styles.selectorBtn}>
              <Ionicons name="chevron-back" size={20} color={COLORS.primary} />
            </TouchableOpacity>
            <Text style={styles.selectorLabel}>
              {new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' })}
            </Text>
            <TouchableOpacity onPress={() => changeDate(1)} style={styles.selectorBtn}>
              <Ionicons name="chevron-forward" size={20} color={COLORS.primary} />
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.selector}>
            <TouchableOpacity onPress={() => changeMonth(-1)} style={styles.selectorBtn}>
              <Ionicons name="chevron-back" size={20} color={COLORS.primary} />
            </TouchableOpacity>
            <Text style={styles.selectorLabel}>
              {new Date(month + '-01').toLocaleDateString('en-US', { year: 'numeric', month: 'long' })}
            </Text>
            <TouchableOpacity onPress={() => changeMonth(1)} style={styles.selectorBtn}>
              <Ionicons name="chevron-forward" size={20} color={COLORS.primary} />
            </TouchableOpacity>
          </View>
        )}

        <Button title="Generate Report" onPress={fetchReport} loading={loading} style={{ marginHorizontal: 16 }} />

        {/* Summary Stats */}
        {report?.summary && (
          <View style={styles.summaryGrid}>
            {Object.entries(report.summary).map(([key, val]) => (
              <Card key={key} style={styles.summaryCard}>
                <Text style={styles.summaryValue}>{val}</Text>
                <Text style={styles.summaryLabel}>{key.replace(/_/g, ' ')}</Text>
              </Card>
            ))}
          </View>
        )}

        {/* Records */}
        {report?.records && report.records.length > 0 && (
          <Card style={styles.tableCard}>
            <Text style={styles.sectionTitle}>Details</Text>
            {report.records.map((r, i) => (
              <View key={i} style={[styles.tableRow, i % 2 === 0 && styles.tableRowAlt]}>
                <Text style={styles.tableName} numberOfLines={1}>{r.employee_name || r.name || `${r.first_name} ${r.last_name}`}</Text>
                <Text style={styles.tableTime}>{r.check_in_time || '--:--'}</Text>
                <Text style={styles.tableTime}>{r.check_out_time || '--:--'}</Text>
                {r.status && <StatusBadge status={r.status} />}
              </View>
            ))}
          </Card>
        )}

        {report && !report.records?.length && !report.summary && (
          <View style={styles.emptyBox}>
            <Ionicons name="document-outline" size={48} color={COLORS.textLight} />
            <Text style={styles.emptyText}>No data available for this period</Text>
          </View>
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
  tabs: { flexDirection: 'row', backgroundColor: COLORS.white, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  tab: { flex: 1, paddingVertical: 14, alignItems: 'center' },
  tabActive: { borderBottomWidth: 2, borderBottomColor: COLORS.primary },
  tabText: { fontSize: 14, color: COLORS.textSecondary, fontWeight: '500' },
  tabTextActive: { color: COLORS.primary },
  content: { padding: 0, paddingBottom: 32 },
  selector: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: 16,
  },
  selectorBtn: { padding: 8 },
  selectorLabel: { fontSize: 15, fontWeight: '600', color: COLORS.text, marginHorizontal: 12 },
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', padding: 16 },
  summaryCard: { width: '48%', alignItems: 'center', marginBottom: 12, padding: 16 },
  summaryValue: { fontSize: 24, fontWeight: '700', color: COLORS.primary },
  summaryLabel: { fontSize: 11, color: COLORS.textSecondary, marginTop: 4, textTransform: 'capitalize' },
  sectionTitle: { ...FONTS.h4, marginBottom: 8 },
  tableCard: { marginHorizontal: 16, padding: 16 },
  tableRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: COLORS.grayLight },
  tableRowAlt: { backgroundColor: '#FAFBFC' },
  tableName: { flex: 1, fontSize: 13, fontWeight: '500', color: COLORS.text },
  tableTime: { fontSize: 12, color: COLORS.textSecondary, marginHorizontal: 6, width: 50, textAlign: 'center' },
  emptyBox: { alignItems: 'center', paddingTop: 40 },
  emptyText: { color: COLORS.textLight, fontSize: 15, marginTop: 12 },
});
