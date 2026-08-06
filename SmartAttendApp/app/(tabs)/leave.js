import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl, Modal,
  TextInput, Alert, ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import api from '../../src/services/api';
import Card from '../../src/components/Card';
import Button from '../../src/components/Button';
import StatusBadge from '../../src/components/StatusBadge';
import LoadingScreen from '../../src/components/LoadingScreen';
import { COLORS, FONTS, SIZES } from '../../src/constants/theme';

const LEAVE_TYPES = [
  { value: 'annual', label: 'Annual Leave' },
  { value: 'sick', label: 'Sick Leave' },
  { value: 'personal', label: 'Personal Leave' },
  { value: 'emergency', label: 'Emergency Leave' },
  { value: 'unpaid', label: 'Unpaid Leave' },
];

export default function LeaveScreen() {
  const { isAdmin, isHR, isSupervisor, employee } = useAuth();
  const [leaves, setLeaves] = useState([]);
  const [balance, setBalance] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [tab, setTab] = useState('my'); // 'my' | 'review'

  // Form state
  const [leaveType, setLeaveType] = useState('annual');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const canReview = isAdmin || isHR || isSupervisor;

  const fetchData = useCallback(async () => {
    try {
      const params = tab === 'review' && canReview ? 'status=pending' : '';
      const [leavesRes, balRes] = await Promise.all([
        api.getLeaveRequests(params),
        employee?.id ? api.getLeaveBalance(employee.id).catch(() => null) : Promise.resolve(null),
      ]);
      if (leavesRes?.data) setLeaves(Array.isArray(leavesRes.data) ? leavesRes.data : leavesRes.data.leave_requests || []);
      if (balRes?.data) setBalance(balRes.data);
    } catch (e) {
      console.warn('Leave fetch error:', e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [tab, canReview, employee?.id]);

  useEffect(() => { setLoading(true); fetchData(); }, [fetchData]);

  const onRefresh = () => { setRefreshing(true); fetchData(); };

  const submitLeave = async () => {
    if (!startDate || !endDate || !reason.trim()) {
      Alert.alert('Error', 'Please fill in all fields');
      return;
    }
    // Basic date validation
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      Alert.alert('Error', 'Dates must be in YYYY-MM-DD format');
      return;
    }
    setSubmitting(true);
    try {
      await api.createLeaveRequest({
        leave_type: leaveType,
        start_date: startDate,
        end_date: endDate,
        reason: reason.trim(),
      });
      Alert.alert('Success', 'Leave request submitted');
      setShowModal(false);
      resetForm();
      fetchData();
    } catch (e) {
      Alert.alert('Error', e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReview = async (id, action) => {
    Alert.alert(
      `${action === 'approved' ? 'Approve' : 'Reject'} Leave`,
      'Are you sure?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Yes',
          onPress: async () => {
            try {
              await api.reviewLeave(id, { status: action });
              Alert.alert('Done', `Leave ${action}`);
              fetchData();
            } catch (e) {
              Alert.alert('Error', e.message);
            }
          },
        },
      ]
    );
  };

  const resetForm = () => {
    setLeaveType('annual');
    setStartDate('');
    setEndDate('');
    setReason('');
  };

  if (loading) return <LoadingScreen />;

  const renderLeaveItem = ({ item }) => (
    <Card style={styles.leaveCard}>
      <View style={styles.leaveHeader}>
        <Text style={styles.leaveType}>{item.leave_type?.replace('_', ' ')?.toUpperCase()}</Text>
        <StatusBadge status={item.status} />
      </View>
      <View style={styles.leaveBody}>
        <View style={styles.leaveInfo}>
          <Ionicons name="calendar-outline" size={14} color={COLORS.textSecondary} />
          <Text style={styles.leaveDate}>{item.start_date} — {item.end_date}</Text>
        </View>
        {tab === 'review' && item.employee_name && (
          <Text style={styles.empName}>{item.employee_name}</Text>
        )}
        <Text style={styles.leaveReason} numberOfLines={2}>{item.reason}</Text>
      </View>
      {tab === 'review' && (item.status === 'pending' || item.status === 'pending_supervisor') && (
        <View style={styles.reviewBtns}>
          <TouchableOpacity style={[styles.reviewBtn, styles.approveBtn]} onPress={() => handleReview(item.id, 'approved')}>
            <Ionicons name="checkmark" size={18} color={COLORS.white} />
            <Text style={styles.reviewBtnText}>Approve</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.reviewBtn, styles.rejectBtn]} onPress={() => handleReview(item.id, 'rejected')}>
            <Ionicons name="close" size={18} color={COLORS.white} />
            <Text style={styles.reviewBtnText}>Reject</Text>
          </TouchableOpacity>
        </View>
      )}
    </Card>
  );

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Leave Management</Text>
        {balance && (
          <View style={styles.balanceRow}>
            <View style={styles.balChip}><Text style={styles.balLabel}>Annual</Text><Text style={styles.balValue}>{balance.annual_remaining ?? balance.annual_total ?? '-'}</Text></View>
            <View style={styles.balChip}><Text style={styles.balLabel}>Sick</Text><Text style={styles.balValue}>{balance.sick_remaining ?? balance.sick_total ?? '-'}</Text></View>
            <View style={styles.balChip}><Text style={styles.balLabel}>Personal</Text><Text style={styles.balValue}>{balance.personal_remaining ?? balance.personal_total ?? '-'}</Text></View>
          </View>
        )}
      </View>

      {/* Tabs */}
      {canReview && (
        <View style={styles.tabs}>
          <TouchableOpacity style={[styles.tab, tab === 'my' && styles.tabActive]} onPress={() => setTab('my')}>
            <Text style={[styles.tabText, tab === 'my' && styles.tabTextActive]}>My Requests</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.tab, tab === 'review' && styles.tabActive]} onPress={() => setTab('review')}>
            <Text style={[styles.tabText, tab === 'review' && styles.tabTextActive]}>Review</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* List */}
      <FlatList
        data={leaves}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderLeaveItem}
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[COLORS.primary]} />}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name="document-text-outline" size={48} color={COLORS.textLight} />
            <Text style={styles.emptyText}>No leave requests</Text>
          </View>
        }
      />

      {/* FAB */}
      {tab === 'my' && (
        <TouchableOpacity style={styles.fab} onPress={() => setShowModal(true)}>
          <Ionicons name="add" size={28} color={COLORS.white} />
        </TouchableOpacity>
      )}

      {/* Create Modal */}
      <Modal visible={showModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>New Leave Request</Text>
              <TouchableOpacity onPress={() => { setShowModal(false); resetForm(); }}>
                <Ionicons name="close" size={24} color={COLORS.text} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalBody}>
              <Text style={styles.fieldLabel}>Leave Type</Text>
              <View style={styles.typeGrid}>
                {LEAVE_TYPES.map((t) => (
                  <TouchableOpacity
                    key={t.value}
                    style={[styles.typeChip, leaveType === t.value && styles.typeChipActive]}
                    onPress={() => setLeaveType(t.value)}
                  >
                    <Text style={[styles.typeChipText, leaveType === t.value && styles.typeChipTextActive]}>{t.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.fieldLabel}>Start Date</Text>
              <TextInput
                style={styles.dateInput}
                placeholder="YYYY-MM-DD"
                value={startDate}
                onChangeText={setStartDate}
                placeholderTextColor={COLORS.textLight}
              />

              <Text style={styles.fieldLabel}>End Date</Text>
              <TextInput
                style={styles.dateInput}
                placeholder="YYYY-MM-DD"
                value={endDate}
                onChangeText={setEndDate}
                placeholderTextColor={COLORS.textLight}
              />

              <Text style={styles.fieldLabel}>Reason</Text>
              <TextInput
                style={[styles.dateInput, { height: 80, textAlignVertical: 'top' }]}
                placeholder="Enter reason for leave"
                value={reason}
                onChangeText={setReason}
                multiline
                placeholderTextColor={COLORS.textLight}
              />
            </ScrollView>

            <View style={styles.modalFooter}>
              <Button title="Submit Request" onPress={submitLeave} loading={submitting} />
              <Button title="Cancel" variant="outline" onPress={() => { setShowModal(false); resetForm(); }} style={{ marginTop: 8 }} />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: { backgroundColor: COLORS.primary, paddingTop: 50, paddingBottom: 16, paddingHorizontal: 20 },
  headerTitle: { color: COLORS.white, fontSize: 20, fontWeight: '700' },
  balanceRow: { flexDirection: 'row', marginTop: 12, gap: 8 },
  balChip: { backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6, alignItems: 'center' },
  balLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 11 },
  balValue: { color: COLORS.white, fontSize: 18, fontWeight: '700' },
  tabs: { flexDirection: 'row', backgroundColor: COLORS.white, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  tab: { flex: 1, paddingVertical: 14, alignItems: 'center' },
  tabActive: { borderBottomWidth: 2, borderBottomColor: COLORS.primary },
  tabText: { fontSize: 14, color: COLORS.textSecondary, fontWeight: '500' },
  tabTextActive: { color: COLORS.primary },
  listContent: { padding: 16, paddingBottom: 80 },
  leaveCard: { marginBottom: 12, padding: 14 },
  leaveHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  leaveType: { fontSize: 13, fontWeight: '700', color: COLORS.primary, letterSpacing: 0.5 },
  leaveBody: {},
  leaveInfo: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  leaveDate: { fontSize: 13, color: COLORS.textSecondary, marginLeft: 6 },
  empName: { fontSize: 14, fontWeight: '600', color: COLORS.text, marginBottom: 4 },
  leaveReason: { fontSize: 13, color: COLORS.textSecondary },
  reviewBtns: { flexDirection: 'row', marginTop: 12, gap: 8 },
  reviewBtn: { flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingVertical: 10, borderRadius: SIZES.radiusSm },
  approveBtn: { backgroundColor: COLORS.success },
  rejectBtn: { backgroundColor: COLORS.danger },
  reviewBtnText: { color: COLORS.white, fontWeight: '600', marginLeft: 4, fontSize: 13 },
  emptyBox: { alignItems: 'center', paddingTop: 60 },
  emptyText: { color: COLORS.textLight, fontSize: 15, marginTop: 12 },
  fab: {
    position: 'absolute', bottom: 24, right: 24, width: 56, height: 56,
    borderRadius: 28, backgroundColor: COLORS.primary, justifyContent: 'center',
    alignItems: 'center', elevation: 6,
    shadowColor: '#000', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.15, shadowRadius: 6,
  },
  modalOverlay: { flex: 1, backgroundColor: COLORS.overlay, justifyContent: 'flex-end' },
  modalContent: { backgroundColor: COLORS.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '85%' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  modalTitle: { ...FONTS.h3 },
  modalBody: { padding: 20 },
  modalFooter: { padding: 20, borderTopWidth: 1, borderTopColor: COLORS.border },
  fieldLabel: { fontSize: 14, fontWeight: '500', color: COLORS.text, marginBottom: 8, marginTop: 12 },
  typeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  typeChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: COLORS.border },
  typeChipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  typeChipText: { fontSize: 13, color: COLORS.textSecondary },
  typeChipTextActive: { color: COLORS.white, fontWeight: '600' },
  dateInput: {
    borderWidth: 1, borderColor: COLORS.border, borderRadius: SIZES.radiusSm,
    paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: COLORS.text,
    backgroundColor: COLORS.white,
  },
});
