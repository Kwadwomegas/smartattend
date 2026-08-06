import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, RefreshControl, TouchableOpacity,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import api from '../../src/services/api';
import Card from '../../src/components/Card';
import StatusBadge from '../../src/components/StatusBadge';
import LoadingScreen from '../../src/components/LoadingScreen';
import { COLORS, FONTS, SIZES, SHADOWS } from '../../src/constants/theme';

// ── date helpers (local calendar day, not UTC) ──────────────────────────
function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function fmtTime(dt) {
  if (!dt) return null;
  const m = String(dt).match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = m[2];
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${min} ${ampm}`;
}
function elapsedSince(dt) {
  if (!dt) return '';
  const ms = Date.now() - new Date(String(dt).replace(' ', 'T')).getTime();
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export default function HomeScreen() {
  const { user, employee, isAdmin, isHR } = useAuth();
  const router = useRouter();

  const [todayLog, setTodayLog] = useState(null);
  const [yesterdayLog, setYesterdayLog] = useState(null);
  const [onLeaveToday, setOnLeaveToday] = useState(null);
  const [monthStats, setMonthStats] = useState({ present: 0, late: 0, absent: 0, hours: '0.0' });
  const [recent, setRecent] = useState([]);
  const [orgStats, setOrgStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [clock, setClock] = useState(new Date());

  // Live clock, mirrors the web dashboard's ticking time-of-day display.
  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const fetchData = useCallback(async () => {
    try {
      // Org-wide summary — shown to admin/HR in addition to (or instead of,
      // if they have no personal employee profile) the personal dashboard.
      if (isAdmin || isHR) {
        api.getDashboardStats().then(res => { if (res?.data) setOrgStats(res.data); }).catch(() => {});
      }

      if (!employee?.id) { setLoading(false); setRefreshing(false); return; }

      const now = new Date();
      const today = ymd(now);
      const yesterday = ymd(new Date(now.getTime() - 86400000));
      const monthStart = ymd(new Date(now.getFullYear(), now.getMonth(), 1));

      const [todayRes, yestRes, monthRes, leavesRes] = await Promise.all([
        api.getEmployeeAttendance(employee.id, `from=${today}&to=${today}&limit=1`),
        api.getEmployeeAttendance(employee.id, `from=${yesterday}&to=${yesterday}&limit=1`),
        api.getEmployeeAttendance(employee.id, `from=${monthStart}&to=${today}&limit=100`),
        api.getLeaveRequests('status=approved&per_page=50').catch(() => null),
      ]);

      const todayRow = Array.isArray(todayRes?.data) && todayRes.data.length ? todayRes.data[0] : null;
      const yestRow  = Array.isArray(yestRes?.data)  && yestRes.data.length  ? yestRes.data[0]  : null;
      setTodayLog(todayRow);
      setYesterdayLog(yestRow);

      const monthLogs = Array.isArray(monthRes?.data) ? monthRes.data : [];
      const present = monthLogs.filter(l => ['present', 'late'].includes(l.status)).length;
      const late    = monthLogs.filter(l => l.status === 'late').length;
      const absent  = monthLogs.filter(l => l.status === 'absent').length;
      const hours   = monthLogs.reduce((s, l) => s + parseFloat(l.work_hours || l.working_hours || 0), 0).toFixed(1);
      setMonthStats({ present, late, absent, hours });
      setRecent([...monthLogs].reverse().slice(0, 5));

      const leaveRows = Array.isArray(leavesRes?.data) ? leavesRes.data : [];
      const activeLeave = leaveRows.find(l =>
        String(l.status).toLowerCase() === 'approved' &&
        l.start_date <= today && today <= l.end_date
      ) || null;
      setOnLeaveToday(activeLeave);
    } catch (e) {
      console.warn('Dashboard fetch error:', e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [employee?.id, isAdmin, isHR]);

  useFocusEffect(useCallback(() => { fetchData(); }, [fetchData]));

  const onRefresh = () => { setRefreshing(true); fetchData(); };

  if (loading) return <LoadingScreen />;

  const hour = clock.getHours();
  const greeting = hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';
  const firstName = employee?.first_name || (user?.email ? user.email.split('@')[0] : 'there');
  const dateStr = clock.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const timeStr = clock.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

  // ── Hero state (mirrors employee-portal.js's dashboard state machine) ──
  let hero = { variant: 'idle', icon: 'time-outline', title: 'Not Yet Clocked In', sub: dateStr, badge: null };
  let actionLabel = 'CLOCK IN';
  let actionSub = 'Tap to start face verification';
  let actionDisabled = false;
  let actionColor = COLORS.success;
  let actionIcon = 'log-in-outline';

  if (onLeaveToday) {
    const lt = String(onLeaveToday.leave_type || 'leave').replace(/_/g, ' ');
    hero = {
      variant: 'leave', icon: 'leaf-outline', title: 'On Leave Today',
      sub: `Approved ${lt} leave · ${onLeaveToday.start_date} → ${onLeaveToday.end_date}`,
      badge: { text: 'On Leave', color: COLORS.onLeave },
    };
    actionLabel = 'ON LEAVE'; actionSub = "Clock-in is disabled while you're on approved leave";
    actionDisabled = true; actionColor = COLORS.grayLight; actionIcon = 'leaf-outline';
  } else if (!todayLog || !todayLog.check_in) {
    // idle defaults above are correct
  } else if (todayLog.check_in && !todayLog.check_out) {
    hero = {
      variant: 'active', icon: 'checkmark-circle', title: 'Currently Clocked In',
      sub: `Since ${fmtTime(todayLog.check_in)} · ${elapsedSince(todayLog.check_in)} elapsed`,
      badge: todayLog.is_late ? { text: 'Late', color: COLORS.late } : { text: 'On Time', color: COLORS.present },
    };
    actionLabel = 'CLOCK OUT'; actionSub = 'Tap to end your shift';
    actionColor = COLORS.danger; actionIcon = 'log-out-outline';
  } else {
    const hrs = parseFloat(todayLog.work_hours || todayLog.working_hours || 0).toFixed(1);
    hero = {
      variant: 'done', icon: 'flag-outline', title: 'Shift Complete',
      sub: `${fmtTime(todayLog.check_in)} → ${fmtTime(todayLog.check_out)} · ${hrs}h worked`,
      badge: null,
    };
    actionLabel = 'SHIFT COMPLETE'; actionSub = "You've clocked out for today";
    actionDisabled = true; actionColor = COLORS.grayLight; actionIcon = 'checkmark-done-circle-outline';
  }

  const heroBg = {
    idle: '#EEF2FF', active: '#E8F5E9', done: '#E3F2FD', leave: '#E0F7FA', warn: '#FFF3E0',
  }[hero.variant];
  const heroIconColor = {
    idle: COLORS.primary, active: COLORS.success, done: COLORS.primary, leave: COLORS.onLeave, warn: COLORS.warning,
  }[hero.variant];

  const yesterdayIncomplete = yesterdayLog && yesterdayLog.check_in && !yesterdayLog.check_out;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.greeting}>{greeting}, {firstName} 👋</Text>
          <Text style={styles.dateText}>{dateStr}</Text>
        </View>
        <TouchableOpacity onPress={() => router.push('/(tabs)/notifications')} style={styles.bellBtn}>
          <Ionicons name="notifications-outline" size={22} color={COLORS.white} />
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[COLORS.primary]} />}
      >
        {employee?.id ? (
        <>
        {/* Missing clock-out warning — mirrors the web dashboard's yesterday banner */}
        {yesterdayIncomplete && (
          <TouchableOpacity onPress={() => router.push('/corrections')} activeOpacity={0.8}>
            <View style={styles.warnBanner}>
              <Ionicons name="alert-circle" size={20} color="#D97706" />
              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text style={styles.warnTitle}>Missing clock-out yesterday</Text>
                <Text style={styles.warnText}>
                  You clocked in at {fmtTime(yesterdayLog.check_in)} but did not clock out.
                  Submit a correction request →
                </Text>
              </View>
            </View>
          </TouchableOpacity>
        )}

        {/* Hero status card */}
        <View style={[styles.hero, { backgroundColor: heroBg }]}>
          <View style={styles.heroTop}>
            <View style={[styles.heroIconWrap, { backgroundColor: COLORS.white }]}>
              <Ionicons name={hero.icon} size={28} color={heroIconColor} />
            </View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <View style={styles.heroTitleRow}>
                <Text style={styles.heroTitle}>{hero.title}</Text>
                {hero.badge && (
                  <View style={[styles.heroBadge, { backgroundColor: hero.badge.color }]}>
                    <Text style={styles.heroBadgeText}>{hero.badge.text}</Text>
                  </View>
                )}
              </View>
              <Text style={styles.heroSub}>{hero.sub}</Text>
            </View>
            <Text style={styles.heroClock}>{timeStr}</Text>
          </View>

          {/* Shift strip */}
          {employee && (
            <View style={styles.shiftStrip}>
              <View style={styles.shiftItem}>
                <Ionicons name="time-outline" size={13} color={COLORS.textSecondary} />
                <Text style={styles.shiftText}>{employee.shift_name || 'No shift assigned'}</Text>
              </View>
              {employee.start_time && employee.end_time && (
                <View style={styles.shiftItem}>
                  <Ionicons name="timer-outline" size={13} color={COLORS.textSecondary} />
                  <Text style={styles.shiftText}>{employee.start_time.slice(0, 5)} – {employee.end_time.slice(0, 5)}</Text>
                </View>
              )}
              {employee.dept_name && (
                <View style={styles.shiftItem}>
                  <Ionicons name="layers-outline" size={13} color={COLORS.textSecondary} />
                  <Text style={styles.shiftText}>{employee.dept_name}</Text>
                </View>
              )}
              {employee.branch_name && (
                <View style={styles.shiftItem}>
                  <Ionicons name="business-outline" size={13} color={COLORS.textSecondary} />
                  <Text style={styles.shiftText}>{employee.branch_name}</Text>
                </View>
              )}
            </View>
          )}
        </View>

        {/* Big clock action — routes to the NATIVE face-scan screen (never a browser) */}
        <TouchableOpacity
          activeOpacity={actionDisabled ? 1 : 0.85}
          disabled={actionDisabled}
          onPress={() => router.push(`/face-scan?action=${todayLog?.check_in && !todayLog?.check_out ? 'out' : 'in'}`)}
          style={[styles.actionBtn, { backgroundColor: actionDisabled ? COLORS.grayLight : actionColor }]}
        >
          <Ionicons name={actionIcon} size={26} color={actionDisabled ? COLORS.textLight : COLORS.white} />
          <View style={{ marginLeft: 14 }}>
            <Text style={[styles.actionLabel, { color: actionDisabled ? COLORS.textLight : COLORS.white }]}>{actionLabel}</Text>
            <Text style={[styles.actionSub, { color: actionDisabled ? COLORS.textLight : 'rgba(255,255,255,0.85)' }]}>{actionSub}</Text>
          </View>
        </TouchableOpacity>

        {employee && (
          <View style={styles.hints}>
            <Text style={styles.hint}>📍 GPS recorded</Text>
            <Text style={styles.hint}>📸 Face required</Text>
            {!!employee.is_field_worker && <Text style={[styles.hint, { color: COLORS.primary }]}>🗺️ Field Worker — location tracked</Text>}
          </View>
        )}

        {/* This Month */}
        <Text style={styles.sectionTitle}>This Month</Text>
        <View style={styles.statsGrid}>
          <Card style={styles.statCard}>
            <Text style={[styles.statValue, { color: COLORS.success }]}>{monthStats.present}</Text>
            <Text style={styles.statLabel}>Present</Text>
          </Card>
          <Card style={styles.statCard}>
            <Text style={[styles.statValue, { color: COLORS.late }]}>{monthStats.late}</Text>
            <Text style={styles.statLabel}>Late</Text>
          </Card>
          <Card style={styles.statCard}>
            <Text style={[styles.statValue, { color: COLORS.absent }]}>{monthStats.absent}</Text>
            <Text style={styles.statLabel}>Absent</Text>
          </Card>
          <Card style={styles.statCard}>
            <Text style={[styles.statValue, { color: COLORS.primary }]}>{monthStats.hours}</Text>
            <Text style={styles.statLabel}>Hours</Text>
          </Card>
        </View>

        {/* Recent Attendance */}
        <View style={styles.recentHeader}>
          <Text style={styles.sectionTitle}>Recent Attendance</Text>
          <TouchableOpacity onPress={() => router.push('/history')}>
            <Text style={styles.viewAll}>View All →</Text>
          </TouchableOpacity>
        </View>
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          {recent.length === 0 ? (
            <Text style={styles.noData}>No records this month</Text>
          ) : recent.map((r, i) => {
            const d = new Date(String(r.date || r.check_in || '').replace(' ', 'T'));
            return (
              <View key={r.id ?? i} style={[styles.recentRow, i > 0 && styles.recentRowBorder]}>
                <View style={styles.recentDateBlock}>
                  <Text style={styles.recentDay}>{d.getDate()}</Text>
                  <Text style={styles.recentMon}>{d.toLocaleString('en', { month: 'short' })}</Text>
                </View>
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={styles.recentDow}>{d.toLocaleString('en', { weekday: 'long' })}</Text>
                  <Text style={styles.recentTimes}>
                    {r.check_in ? fmtTime(r.check_in) : '—'}
                    {r.check_out ? ` → ${fmtTime(r.check_out)}` : (r.check_in ? ' (active)' : '')}
                    {(r.work_hours || r.working_hours) ? ` · ${parseFloat(r.work_hours || r.working_hours).toFixed(1)}h` : ''}
                  </Text>
                </View>
                <StatusBadge status={r.status} />
              </View>
            );
          })}
        </Card>
        </>
        ) : (
          <View style={styles.noProfileBox}>
            <Ionicons name="person-circle-outline" size={48} color={COLORS.textLight} />
            <Text style={styles.noProfileText}>No personal attendance profile linked to this account.</Text>
          </View>
        )}

        {/* Organization Overview — admin/HR only, shown alongside (or, for
            accounts with no employee profile, instead of) the personal dashboard. */}
        {orgStats && (isAdmin || isHR) && (
          <>
            <Text style={[styles.sectionTitle, { marginTop: employee?.id ? 24 : 0 }]}>Organization Overview</Text>
            <View style={styles.statsGrid}>
              <Card style={styles.statCard}>
                <Text style={styles.statValue}>{orgStats.total_employees ?? 0}</Text>
                <Text style={styles.statLabel}>Employees</Text>
              </Card>
              <Card style={styles.statCard}>
                <Text style={[styles.statValue, { color: COLORS.success }]}>{orgStats.present_today ?? 0}</Text>
                <Text style={styles.statLabel}>Present</Text>
              </Card>
              <Card style={styles.statCard}>
                <Text style={[styles.statValue, { color: COLORS.absent }]}>{orgStats.absent_today ?? 0}</Text>
                <Text style={styles.statLabel}>Absent</Text>
              </Card>
              <Card style={styles.statCard}>
                <Text style={[styles.statValue, { color: COLORS.late }]}>{orgStats.late_today ?? 0}</Text>
                <Text style={styles.statLabel}>Late</Text>
              </Card>
            </View>
            {orgStats.pending_leaves > 0 && (
              <TouchableOpacity onPress={() => router.push('/(tabs)/leave')}>
                <View style={styles.alertCard}>
                  <Ionicons name="alert-circle" size={20} color={COLORS.warning} />
                  <Text style={styles.alertText}>{orgStats.pending_leaves} leave request(s) pending review</Text>
                  <Ionicons name="chevron-forward" size={16} color={COLORS.textSecondary} />
                </View>
              </TouchableOpacity>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: {
    backgroundColor: COLORS.primary, paddingTop: 50, paddingBottom: 24,
    paddingHorizontal: 20, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start',
    borderBottomLeftRadius: 24, borderBottomRightRadius: 24,
  },
  greeting: { color: COLORS.white, fontSize: 18, fontWeight: '700' },
  dateText: { color: 'rgba(255,255,255,0.8)', fontSize: 13, marginTop: 4 },
  bellBtn: { padding: 6 },
  body: { flex: 1 },
  bodyContent: { padding: 16, paddingBottom: 32 },

  warnBanner: {
    flexDirection: 'row', alignItems: 'flex-start', backgroundColor: '#FFF8E1',
    borderWidth: 1, borderColor: '#FFE082', borderRadius: SIZES.radius, padding: 14, marginBottom: 16,
  },
  warnTitle: { fontWeight: '700', color: '#92400E', fontSize: 13, marginBottom: 2 },
  warnText: { fontSize: 12.5, color: '#78350F', lineHeight: 17 },

  hero: { borderRadius: SIZES.radiusLg, padding: 16, marginBottom: 14, ...SHADOWS.sm },
  heroTop: { flexDirection: 'row', alignItems: 'center' },
  heroIconWrap: { width: 52, height: 52, borderRadius: 26, justifyContent: 'center', alignItems: 'center', ...SHADOWS.sm },
  heroTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  heroTitle: { fontSize: 16, fontWeight: '700', color: COLORS.text },
  heroBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
  heroBadgeText: { color: COLORS.white, fontSize: 10, fontWeight: '700' },
  heroSub: { fontSize: 12.5, color: COLORS.textSecondary, marginTop: 3 },
  heroClock: { fontSize: 15, fontWeight: '700', color: COLORS.text, fontVariant: ['tabular-nums'] },
  shiftStrip: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 14, paddingTop: 12,
    borderTopWidth: 1, borderTopColor: 'rgba(0,0,0,0.06)',
  },
  shiftItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  shiftText: { fontSize: 12, color: COLORS.textSecondary },

  actionBtn: {
    flexDirection: 'row', alignItems: 'center', borderRadius: SIZES.radiusLg,
    padding: 18, marginBottom: 12, ...SHADOWS.md,
  },
  actionLabel: { fontSize: 17, fontWeight: '800', letterSpacing: 0.5 },
  actionSub: { fontSize: 12, marginTop: 2 },

  hints: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginBottom: 22, paddingHorizontal: 2 },
  hint: { fontSize: 12, color: COLORS.textSecondary },

  sectionTitle: { ...FONTS.h4, marginBottom: 12 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginBottom: 22 },
  statCard: { width: '48%', alignItems: 'center', marginBottom: 12, padding: 16 },
  statValue: { fontSize: 26, fontWeight: '700' },
  statLabel: { fontSize: 12, color: COLORS.textSecondary, marginTop: 4 },

  recentHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  viewAll: { fontSize: 13, color: COLORS.primary, fontWeight: '600' },
  noData: { textAlign: 'center', color: COLORS.textLight, padding: 24 },
  recentRow: { flexDirection: 'row', alignItems: 'center', padding: 14 },
  recentRowBorder: { borderTopWidth: 1, borderTopColor: COLORS.border },
  recentDateBlock: { width: 44, alignItems: 'center' },
  recentDay: { fontSize: 18, fontWeight: '700', color: COLORS.text },
  recentMon: { fontSize: 11, color: COLORS.textSecondary, textTransform: 'uppercase' },
  recentDow: { fontSize: 13.5, fontWeight: '600', color: COLORS.text },
  recentTimes: { fontSize: 12, color: COLORS.textSecondary, marginTop: 2 },

  noProfileBox: { alignItems: 'center', padding: 32 },
  noProfileText: { textAlign: 'center', color: COLORS.textSecondary, fontSize: 13, marginTop: 10 },
  alertCard: {
    flexDirection: 'row', alignItems: 'center', padding: 14, borderRadius: SIZES.radius,
    backgroundColor: '#FFF8E1', borderWidth: 1, borderColor: '#FFECB3', marginBottom: 12,
  },
  alertText: { flex: 1, marginLeft: 10, fontSize: 13, fontWeight: '500', color: COLORS.text },
});
