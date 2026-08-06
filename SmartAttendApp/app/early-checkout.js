import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl, Modal,
  TextInput, Alert, ScrollView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../src/context/AuthContext';
import api from '../src/services/api';
import Card from '../src/components/Card';
import Button from '../src/components/Button';
import StatusBadge from '../src/components/StatusBadge';
import LoadingScreen from '../src/components/LoadingScreen';
import { COLORS, FONTS, SIZES } from '../src/constants/theme';

export default function EarlyCheckoutScreen() {
  const router = useRouter();
  const { isAdmin, isHR } = useAuth();
  const canReview = isAdmin || isHR;

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState(canReview ? 'review' : 'my');
  const [showModal, setShowModal] = useState(false);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const fetchData = useCallback(async () => {
    try {
      const params = tab === 'review' ? 'status=pending&limit=50' : 'limit=50';
      const res = await api.getEarlyCheckouts(params);
      setRows(Array.isArray(res?.data) ? res.data : []);
    } catch (e) { console.warn('EarlyCheckout:', e.message); }
    finally { setLoading(false); setRefreshing(false); }
  }, [tab]);

  useEffect(() => { setLoading(true); fetchData(); }, [fetchData]);

  const submit = async () => {
    if (reason.trim().length < 5) return Alert.alert('Required', 'Enter a reason (at least 5 characters)');
    setSubmitting(true);
    try {
      await api.requestEarlyCheckout(reason.trim());
      Alert.alert('Submitted', 'Your early clock-out request was sent to HR. You can clock out once approved.');
      setShowModal(false); setReason('');
      fetchData();
    } catch (e) { Alert.alert('Error', e.message); }
    finally { setSubmitting(false); }
  };

  const review = (id, status) => Alert.alert(status === 'approved' ? 'Approve' : 'Reject', 'Are you sure?',
    [{ text: 'Cancel', style: 'cancel' }, { text: 'Yes', onPress: async () => {
      try { await api.reviewEarlyCheckout(id, { status }); fetchData(); } catch (e) { Alert.alert('Error', e.message); }
    }}]);

  const cancel = (id) => Alert.alert('Cancel request', 'Cancel this request?',
    [{ text: 'No', style: 'cancel' }, { text: 'Yes', onPress: async () => {
      try { await api.cancelEarlyCheckout(id); fetchData(); } catch (e) { Alert.alert('Error', e.message); }
    }}]);

  if (loading) return <LoadingScreen />;

  const renderItem = ({ item }) => (
    <Card style={styles.card}>
      <View style={styles.cardHead}>
        <Text style={styles.cardDate}>{item.request_date}</Text>
        <StatusBadge status={item.status} />
      </View>
      {tab === 'review' && (item.first_name || item.last_name) && (
        <Text style={styles.emp}>{item.first_name} {item.last_name}{item.staff_id ? ` • ${item.staff_id}` : ''}</Text>
      )}
      <Text style={styles.reason} numberOfLines={3}>{item.reason}</Text>
      {tab === 'review' && item.status === 'pending' && (
        <View style={styles.reviewBtns}>
          <TouchableOpacity style={[styles.rBtn, { backgroundColor: COLORS.success }]} onPress={() => review(item.id, 'approved')}>
            <Ionicons name="checkmark" size={16} color="#fff" /><Text style={styles.rTxt}>Approve</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.rBtn, { backgroundColor: COLORS.danger }]} onPress={() => review(item.id, 'rejected')}>
            <Ionicons name="close" size={16} color="#fff" /><Text style={styles.rTxt}>Reject</Text>
          </TouchableOpacity>
        </View>
      )}
      {tab === 'my' && ['pending','approved'].includes(item.status) && (
        <TouchableOpacity style={styles.cancelBtn} onPress={() => cancel(item.id)}><Text style={styles.cancelTxt}>Cancel request</Text></TouchableOpacity>
      )}
    </Card>
  );

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.back}><Ionicons name="arrow-back" size={24} color="#fff" /></TouchableOpacity>
        <Text style={styles.headerTitle}>Early Clock-Out</Text>
      </View>

      {canReview && (
        <View style={styles.tabs}>
          <TouchableOpacity style={[styles.tab, tab==='review'&&styles.tabA]} onPress={()=>setTab('review')}><Text style={[styles.tabT, tab==='review'&&styles.tabTA]}>Review</Text></TouchableOpacity>
          <TouchableOpacity style={[styles.tab, tab==='my'&&styles.tabA]} onPress={()=>setTab('my')}><Text style={[styles.tabT, tab==='my'&&styles.tabTA]}>All</Text></TouchableOpacity>
        </View>
      )}

      <FlatList
        data={rows} keyExtractor={(i)=>String(i.id)} renderItem={renderItem}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={()=>{setRefreshing(true);fetchData();}} colors={[COLORS.primary]} />}
        ListEmptyComponent={<View style={styles.empty}><Ionicons name="time-outline" size={48} color={COLORS.textLight} /><Text style={styles.emptyT}>No early clock-out requests</Text></View>}
      />

      {tab === 'my' && (
        <TouchableOpacity style={styles.fab} onPress={()=>setShowModal(true)}><Ionicons name="add" size={28} color="#fff" /></TouchableOpacity>
      )}

      <Modal visible={showModal} animationType="slide" transparent>
        <View style={styles.mOverlay}><View style={styles.mContent}>
          <View style={styles.mHead}>
            <Text style={styles.mTitle}>Request Early Clock-Out</Text>
            <TouchableOpacity onPress={()=>setShowModal(false)}><Ionicons name="close" size={24} color={COLORS.text} /></TouchableOpacity>
          </View>
          <ScrollView style={styles.mBody}>
            <Text style={styles.info}>Staff may only clock out after the allowed time. Submit a reason and HR will approve your early clock-out for today.</Text>
            <Text style={styles.lbl}>Reason <Text style={{color:COLORS.danger}}>*</Text></Text>
            <TextInput style={[styles.input,{height:90,textAlignVertical:'top'}]} placeholder="Why do you need to leave early?" value={reason} onChangeText={setReason} multiline placeholderTextColor={COLORS.textLight} />
          </ScrollView>
          <View style={styles.mFoot}>
            <Button title="Submit Request" onPress={submit} loading={submitting} />
            <Button title="Cancel" variant="outline" onPress={()=>setShowModal(false)} style={{marginTop:8}} />
          </View>
        </View></View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: { backgroundColor: COLORS.primary, paddingTop: 50, paddingBottom: 16, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center' },
  back: { marginRight: 12 },
  headerTitle: { color: '#fff', fontSize: 20, fontWeight: '700' },
  tabs: { flexDirection: 'row', backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: COLORS.border },
  tab: { flex: 1, paddingVertical: 14, alignItems: 'center' },
  tabA: { borderBottomWidth: 2, borderBottomColor: COLORS.primary },
  tabT: { fontSize: 14, color: COLORS.textSecondary, fontWeight: '500' },
  tabTA: { color: COLORS.primary },
  list: { padding: 16, paddingBottom: 80 },
  card: { marginBottom: 12, padding: 14 },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  cardDate: { fontSize: 14, fontWeight: '700', color: COLORS.text },
  emp: { fontSize: 13, fontWeight: '600', color: COLORS.text, marginBottom: 4 },
  reason: { fontSize: 13, color: COLORS.textSecondary },
  reviewBtns: { flexDirection: 'row', marginTop: 12, gap: 8 },
  rBtn: { flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingVertical: 10, borderRadius: SIZES.radiusSm },
  rTxt: { color: '#fff', fontWeight: '600', marginLeft: 4, fontSize: 13 },
  cancelBtn: { marginTop: 10, alignItems: 'flex-end' },
  cancelTxt: { color: COLORS.danger, fontWeight: '600', fontSize: 13 },
  empty: { alignItems: 'center', paddingTop: 60 },
  emptyT: { color: COLORS.textLight, fontSize: 15, marginTop: 12 },
  fab: { position: 'absolute', bottom: 24, right: 24, width: 56, height: 56, borderRadius: 28, backgroundColor: COLORS.primary, justifyContent: 'center', alignItems: 'center', elevation: 6, shadowColor: '#000', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.15, shadowRadius: 6 },
  mOverlay: { flex: 1, backgroundColor: COLORS.overlay, justifyContent: 'flex-end' },
  mContent: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '70%' },
  mHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  mTitle: { ...FONTS.h3 },
  mBody: { padding: 20 },
  mFoot: { padding: 20, borderTopWidth: 1, borderTopColor: COLORS.border },
  info: { fontSize: 13, color: COLORS.textSecondary, marginBottom: 6 },
  lbl: { fontSize: 14, fontWeight: '500', color: COLORS.text, marginBottom: 8, marginTop: 12 },
  input: { borderWidth: 1, borderColor: COLORS.border, borderRadius: SIZES.radiusSm, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: COLORS.text, backgroundColor: '#fff' },
});
