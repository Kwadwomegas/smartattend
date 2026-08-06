import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../../src/services/api';
import LoadingScreen from '../../src/components/LoadingScreen';
import { COLORS, FONTS, SIZES } from '../../src/constants/theme';

const ICON_MAP = {
  attendance: 'finger-print',
  leave: 'calendar',
  system: 'settings',
  birthday: 'gift',
  announcement: 'megaphone',
  default: 'notifications',
};

export default function NotificationsScreen() {
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchNotifications = useCallback(async () => {
    try {
      const res = await api.getNotifications();
      const data = res.data;
      setNotifications(Array.isArray(data) ? data : data?.notifications || []);
    } catch (e) {
      console.warn('Notifications fetch error:', e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { fetchNotifications(); }, [fetchNotifications]);

  const onRefresh = () => { setRefreshing(true); fetchNotifications(); };

  const markRead = async (id) => {
    try {
      await api.markNotificationRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n))
      );
    } catch (e) {
      console.warn('Mark read error:', e);
    }
  };

  const markAllRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    } catch (e) {
      console.warn('Mark all read error:', e);
    }
  };

  const timeAgo = (dateStr) => {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(dateStr).toLocaleDateString();
  };

  if (loading) return <LoadingScreen />;

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const renderItem = ({ item }) => {
    const iconName = ICON_MAP[item.type] || ICON_MAP.default;
    const isUnread = !item.is_read;
    return (
      <TouchableOpacity
        style={[styles.notifItem, isUnread && styles.unreadItem]}
        onPress={() => isUnread && markRead(item.id)}
        activeOpacity={0.7}
      >
        <View style={[styles.iconCircle, isUnread && styles.iconCircleUnread]}>
          <Ionicons name={iconName} size={20} color={isUnread ? COLORS.primary : COLORS.textSecondary} />
        </View>
        <View style={styles.notifBody}>
          <Text style={[styles.notifTitle, isUnread && styles.unreadText]}>{item.title}</Text>
          <Text style={styles.notifMessage} numberOfLines={2}>{item.message}</Text>
          <Text style={styles.notifTime}>{timeAgo(item.created_at)}</Text>
        </View>
        {isUnread && <View style={styles.unreadDot} />}
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Notifications</Text>
        {unreadCount > 0 && (
          <TouchableOpacity onPress={markAllRead} style={styles.markAllBtn}>
            <Text style={styles.markAllText}>Mark all read</Text>
          </TouchableOpacity>
        )}
      </View>

      <FlatList
        data={notifications}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderItem}
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[COLORS.primary]} />}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name="notifications-off-outline" size={48} color={COLORS.textLight} />
            <Text style={styles.emptyText}>No notifications</Text>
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
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end',
  },
  headerTitle: { color: COLORS.white, fontSize: 20, fontWeight: '700' },
  markAllBtn: { paddingVertical: 4, paddingHorizontal: 10, backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 12 },
  markAllText: { color: COLORS.white, fontSize: 12, fontWeight: '500' },
  listContent: { paddingBottom: 24 },
  notifItem: {
    flexDirection: 'row', alignItems: 'flex-start', padding: 16,
    borderBottomWidth: 1, borderBottomColor: COLORS.grayLight,
    backgroundColor: COLORS.white,
  },
  unreadItem: { backgroundColor: '#F0F4FF' },
  iconCircle: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: COLORS.grayLight,
    justifyContent: 'center', alignItems: 'center', marginRight: 12,
  },
  iconCircleUnread: { backgroundColor: '#E0E8FF' },
  notifBody: { flex: 1 },
  notifTitle: { fontSize: 14, fontWeight: '500', color: COLORS.text, marginBottom: 2 },
  unreadText: { fontWeight: '700' },
  notifMessage: { fontSize: 13, color: COLORS.textSecondary, lineHeight: 18 },
  notifTime: { fontSize: 11, color: COLORS.textLight, marginTop: 4 },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.primary, marginTop: 6 },
  emptyBox: { alignItems: 'center', paddingTop: 80 },
  emptyText: { color: COLORS.textLight, fontSize: 15, marginTop: 12 },
});
