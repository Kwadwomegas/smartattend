import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, RefreshControl, TouchableOpacity, TextInput,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import api from '../src/services/api';
import Card from '../src/components/Card';
import LoadingScreen from '../src/components/LoadingScreen';
import { COLORS, FONTS, SIZES } from '../src/constants/theme';

export default function EmployeesScreen() {
  const router = useRouter();
  const [employees, setEmployees] = useState([]);
  const [filtered, setFiltered] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchEmployees = useCallback(async () => {
    try {
      const res = await api.getEmployees();
      const data = res.data;
      const list = Array.isArray(data) ? data : data?.employees || [];
      setEmployees(list);
      setFiltered(list);
    } catch (e) {
      console.warn('Employees error:', e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { fetchEmployees(); }, [fetchEmployees]);

  useEffect(() => {
    if (!search.trim()) {
      setFiltered(employees);
    } else {
      const q = search.toLowerCase();
      setFiltered(employees.filter((e) =>
        (e.first_name + ' ' + e.last_name).toLowerCase().includes(q) ||
        e.staff_id?.toLowerCase().includes(q) ||
        e.dept_name?.toLowerCase().includes(q)
      ));
    }
  }, [search, employees]);

  if (loading) return <LoadingScreen />;

  const renderItem = ({ item }) => (
    <TouchableOpacity onPress={() => router.push(`/employee/${item.id}`)}>
      <Card style={styles.empCard}>
        <View style={styles.empRow}>
          <View style={styles.empAvatar}>
            <Text style={styles.empInitial}>{(item.first_name || 'E').charAt(0)}</Text>
          </View>
          <View style={styles.empInfo}>
            <Text style={styles.empName}>{item.first_name} {item.last_name}</Text>
            <Text style={styles.empDept}>{item.dept_name || 'No Department'}</Text>
            <Text style={styles.empId}>ID: {item.staff_id || 'N/A'}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={COLORS.textLight} />
        </View>
      </Card>
    </TouchableOpacity>
  );

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color={COLORS.white} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Employees</Text>
        <Text style={styles.count}>{filtered.length}</Text>
      </View>

      <View style={styles.searchBar}>
        <Ionicons name="search" size={18} color={COLORS.textSecondary} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search by name, ID, or department..."
          value={search}
          onChangeText={setSearch}
          placeholderTextColor={COLORS.textLight}
        />
        {search.length > 0 && (
          <TouchableOpacity onPress={() => setSearch('')}>
            <Ionicons name="close-circle" size={18} color={COLORS.textLight} />
          </TouchableOpacity>
        )}
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderItem}
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchEmployees(); }} colors={[COLORS.primary]} />}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name="people-outline" size={48} color={COLORS.textLight} />
            <Text style={styles.emptyText}>{search ? 'No matching employees' : 'No employees found'}</Text>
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
  headerTitle: { color: COLORS.white, fontSize: 20, fontWeight: '700', flex: 1 },
  count: { color: 'rgba(255,255,255,0.8)', fontSize: 14 },
  searchBar: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.white,
    marginHorizontal: 16, marginTop: 12, marginBottom: 4, borderRadius: SIZES.radiusSm,
    paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: COLORS.border,
  },
  searchInput: { flex: 1, marginLeft: 8, fontSize: 14, color: COLORS.text },
  listContent: { padding: 16, paddingBottom: 32 },
  empCard: { marginBottom: 8, padding: 14 },
  empRow: { flexDirection: 'row', alignItems: 'center' },
  empAvatar: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: COLORS.primaryLight,
    justifyContent: 'center', alignItems: 'center', marginRight: 12,
  },
  empInitial: { fontSize: 18, fontWeight: '700', color: COLORS.white },
  empInfo: { flex: 1 },
  empName: { fontSize: 15, fontWeight: '600', color: COLORS.text },
  empDept: { fontSize: 13, color: COLORS.textSecondary, marginTop: 2 },
  empId: { fontSize: 11, color: COLORS.textLight, marginTop: 1 },
  emptyBox: { alignItems: 'center', paddingTop: 60 },
  emptyText: { color: COLORS.textLight, fontSize: 15, marginTop: 12 },
});
