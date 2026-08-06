import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { COLORS } from '../constants/theme';

const STATUS_MAP = {
  present: { bg: '#E8F5E9', text: COLORS.present, label: 'Present' },
  late: { bg: '#FFF3E0', text: COLORS.late, label: 'Late' },
  absent: { bg: '#FFEBEE', text: COLORS.absent, label: 'Absent' },
  on_leave: { bg: '#E0F7FA', text: COLORS.onLeave, label: 'On Leave' },
  remote: { bg: '#F3E5F5', text: COLORS.remote, label: 'Remote' },
  holiday: { bg: '#E8EAF6', text: '#3F51B5', label: 'Holiday' },
  half_day: { bg: '#FFF8E1', text: '#F9A825', label: 'Half Day' },
  pending: { bg: '#FFF8E1', text: '#F9A825', label: 'Pending' },
  pending_supervisor: { bg: '#FFF8E1', text: '#FF8F00', label: 'Pending Supervisor' },
  approved: { bg: '#E8F5E9', text: COLORS.present, label: 'Approved' },
  rejected: { bg: '#FFEBEE', text: COLORS.absent, label: 'Rejected' },
  cancelled: { bg: '#ECEFF1', text: '#607D8B', label: 'Cancelled' },
};

export default function StatusBadge({ status, style }) {
  const s = STATUS_MAP[status] || { bg: COLORS.grayLight, text: COLORS.textSecondary, label: status };
  return (
    <View style={[styles.badge, { backgroundColor: s.bg }, style]}>
      <Text style={[styles.text, { color: s.text }]}>{s.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, alignSelf: 'flex-start' },
  text: { fontSize: 12, fontWeight: '600' },
});
