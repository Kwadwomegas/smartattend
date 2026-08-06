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

const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };

export default function FieldWorkScreen() {
  const router = useRouter();
  const { isAdmin, isHR } = useAuth();
  const canReview = isAdmin || isHR;

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState(canReview ? 'review' : 'my');
  const [showModal, setShowModal] = useState(false);

  const [date, setDate] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [location, setLocation] = useState('');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const fetchData = useCallback(async () => {
    try {
      const params = tab === 'review' ? 'status=pending&limit=50' : 'limit=50';
      const res = await api.getFieldAttendance(params);
      setRows(Array.isArray(res?.data) ? res.data : []);
    } catch (e) { console.warn('Field:', e.message); }
    finally { setLoading(false); setRefreshing(false); }
  }, [tab]);

  useEffect(() => { setLoading(true); fetchData(); }, [fetchData]);

  const submit = async () => {
    if (!date) return Alert.alert('Required', 'Select the date');
    if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) return Alert.alert('Required', 'Enter start and end time (HH:MM)');
    if (end <= start) return Alert.alert('Invalid', 'End time must be after start time');
    if (location.trim().length < 3) return Alert.alert('Required', 'Enter the expected work location');
    if (reason.trim().length < 10) return Alert.alert('Required', 'Reason must be at least 10 characters');
    setSubmitting(true);
    try {
      await api.createFieldAttendance({
        request_date: date, start_time: start, end_time: end,
        expected_location: location.trim(), reason: reason.trim(), notes: notes.trim() || undefined,
      });
      Alert.alert('Submitted', 'Your field work request was sent to HR for approval.');
      setShowModal(false); setDate(''); setStart(''); setEnd(''); setLocation(''); setReason(''); setNotes('');
      fetchData();
    } catch (e) { Alert.alert('Error', e.message); }
    finally { setSubmitting(false); }
  };

  const doReview = (id, status) => {
    if (status === 'info_requested') {
      // collect a note then submit
      Alert.prompt
        ? Alert.prompt('Request Info', 'What do you need from the employee?', (note) => note && api.reviewFieldAttendance(id, { status, note }).then(fetchData).catch(e => Alert.alert('Error', e.message)))
        : Alert.alert('Not supported', 'Use the web to request info on this device.');
      return;
    }
    Alert.alert(status === 'approved' ? 'Approve' : 'Reject', 'Are you sure?',
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Yes', onPress: async () => {
        try { await api.reviewFieldAttendance(id, { status }); fetchData(); } catch (e) { Alert.alert('Error', e.message); }
      }}]);
  };

  const cancel = (id) => Alert.alert('Cancel request', 'Cancel this field work request?',
    [{ text: 'No', style: 'cancel' }, { text: 'Yes', onPress: async () => {
      try { await api.cancelFieldAttendance(id); fetchData(); } catch (e) { Alert.alert('Error', e.message); }
    }}]);

  if (loading) return <LoadingScreen />;

  const renderItem = ({ item }) => {
    const win = `${(item.start_time||'').slice(0,5)} – ${(item.end_time||'').slice(0,5)}`;
    return (
      <Card style={styles.card}>
        <View style={styles.cardHead}>
          <Text style={styles.cardDate}>{item.request_date} <Text style={styles.win}>• {win}</Text></Text>
          <StatusBadge status={item.status} />
        </View>
        {tab === 'review' && (item.first_name || item.last_name) && (
          <Text style={styles.emp}>{item.first_name} {item.last_name}{item.staff_id ? ` • ${item.staff_id}` : ''}</Text>
        )}
        <Text style={styles.loc}><Ionicons name="location-outline" size={13} color={COLORS.textSecondary} /> {item.expected_location}</Text>
        <Text style={styles.reason} numberOfLines={3}>{item.reason}</Text>
        {!!item.review_note && <Text style={styles.note}>HR note: {item.review_note}</Text>}
        {tab === 'review' && item.status === 'pending' && (
          <View style={styles.reviewBtns}>
            <TouchableOpacity style={[styles.rBtn, { backgroundColor: COLORS.warning }]} onPress={() => doReview(item.id, 'info_requested')}><Text style={styles.rTxt}>Info</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.rBtn, { backgroundColor: COLORS.danger }]} onPress={() => doReview(item.id, 'rejected')}><Text style={styles.rTxt}>Reject</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.rBtn, { backgroundColor: COLORS.success }]} onPress={() => doReview(item.id, 'approved')}><Text style={styles.rTxt}>Approve</Text></TouchableOpacity>
          </View>
        )}
        {tab === 'my' && ['pending','info_requested','approved'].includes(item.status) && (
          <TouchableOpacity style={styles.cancelBtn} onPress={() => cancel(item.id)}><Text style={styles.cancelTxt}>Cancel request</Text></TouchableOpacity>
        )}
      </Card>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.back}><Ionicons name="arrow-back" size={24} color="#fff" /></TouchableOpacity>
        <Text style={styles.headerTitle}>Field Work</Text>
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
        ListEmptyComponent={<View style={styles.empty}><Ionicons name="map-outline" size={48} color={COLORS.textLight} /><Text style={styles.emptyT}>No field work requests</Text></View>}
      />

      {tab === 'my' && (
        <TouchableOpacity style={styles.fab} onPress={()=>setShowModal(true)}><Ionicons name="add" size={28} color="#fff" /></TouchableOpacity>
      )}

      <Modal visible={showModal} animationType="slide" transparent>
        <View style={styles.mOverlay}><View style={styles.mContent}>
          <View style={styles.mHead}>
            <Text style={styles.mTitle}>Request Field Attendance</Text>
            <TouchableOpacity onPress={()=>setShowModal(false)}><Ionicons name="close" size={24} color={COLORS.text} /></TouchableOpacity>
          </View>
          <ScrollView style={styles.mBody}>
            <Text style={styles.lbl}>Date <Text style={{color:COLORS.danger}}>*</Text></Text>
            <TextInput style={styles.input} placeholder={`YYYY-MM-DD (today or later)`} value={date} onChangeText={setDate} placeholderTextColor={COLORS.textLight} />
            <View style={styles.row}>
              <View style={{flex:1,marginRight:8}}><Text style={styles.lbl}>Start <Text style={{color:COLORS.danger}}>*</Text></Text>
                <TextInput style={styles.input} placeholder="HH:MM" value={start} onChangeText={setStart} placeholderTextColor={COLORS.textLight} /></View>
              <View style={{flex:1}}><Text style={styles.lbl}>End <Text style={{color:COLORS.danger}}>*</Text></Text>
                <TextInput style={styles.input} placeholder="HH:MM" value={end} onChangeText={setEnd} placeholderTextColor={COLORS.textLight} /></View>
            </View>
            <Text style={styles.lbl}>Expected Location <Text style={{color:COLORS.danger}}>*</Text></Text>
            <TextInput style={styles.input} placeholder="e.g. Client site – 12 Marina Rd" value={location} onChangeText={setLocation} placeholderTextColor={COLORS.textLight} />
            <Text style={styles.lbl}>Reason <Text style={{color:COLORS.danger}}>*</Text></Text>
            <TextInput style={[styles.input,{height:80,textAlignVertical:'top'}]} placeholder="Why are you working off-site? (min 10 chars)" value={reason} onChangeText={setReason} multiline placeholderTextColor={COLORS.textLight} />
            <Text style={styles.lbl}>Notes (optional)</Text>
            <TextInput style={[styles.input,{height:60,textAlignVertical:'top'}]} placeholder="Any extra details" value={notes} onChangeText={setNotes} multiline placeholderTextColor={COLORS.textLight} />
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
  win: { fontWeight: '500', color: COLORS.textSecondary },
  emp: { fontSize: 13, fontWeight: '600', color: COLORS.text, marginBottom: 4 },
  loc: { fontSize: 13, color: COLORS.textSecondary, marginBottom: 4 },
  reason: { fontSize: 13, color: COLORS.textSecondary },
  note: { fontSize: 12, color: '#92400e', backgroundColor: 'rgba(245,158,11,0.1)', borderRadius: 6, padding: 6, marginTop: 6 },
  reviewBtns: { flexDirection: 'row', marginTop: 12, gap: 8 },
  rBtn: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 10, borderRadius: SIZES.radiusSm },
  rTxt: { color: '#fff', fontWeight: '600', fontSize: 13 },
  cancelBtn: { marginTop: 10, alignItems: 'flex-end' },
  cancelTxt: { color: COLORS.danger, fontWeight: '600', fontSize: 13 },
  empty: { alignItems: 'center', paddingTop: 60 },
  emptyT: { color: COLORS.textLight, fontSize: 15, marginTop: 12 },
  fab: { position: 'absolute', bottom: 24, right: 24, width: 56, height: 56, borderRadius: 28, backgroundColor: COLORS.primary, justifyContent: 'center', alignItems: 'center', elevation: 6, shadowColor: '#000', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.15, shadowRadius: 6 },
  mOverlay: { flex: 1, backgroundColor: COLORS.overlay, justifyContent: 'flex-end' },
  mContent: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '88%' },
  mHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  mTitle: { ...FONTS.h3 },
  mBody: { padding: 20 },
  mFoot: { padding: 20, borderTopWidth: 1, borderTopColor: COLORS.border },
  lbl: { fontSize: 14, fontWeight: '500', color: COLORS.text, marginBottom: 8, marginTop: 12 },
  row: { flexDirection: 'row' },
  input: { borderWidth: 1, borderColor: COLORS.border, borderRadius: SIZES.radiusSm, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: COLORS.text, backgroundColor: '#fff' },
});
