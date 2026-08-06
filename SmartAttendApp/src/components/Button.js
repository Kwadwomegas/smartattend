import React from 'react';
import { TouchableOpacity, Text, ActivityIndicator, StyleSheet } from 'react-native';
import { COLORS, SIZES } from '../constants/theme';

export default function Button({ title, onPress, variant = 'primary', loading = false, disabled = false, icon, style, textStyle }) {
  const isOutline = variant === 'outline';
  const isDanger = variant === 'danger';
  const isSecondary = variant === 'secondary';

  const bgColor = disabled ? COLORS.grayLight
    : isDanger ? COLORS.danger
    : isSecondary ? COLORS.secondary
    : isOutline ? 'transparent'
    : COLORS.primary;

  const txtColor = disabled ? COLORS.textLight
    : isOutline ? COLORS.primary
    : COLORS.white;

  return (
    <TouchableOpacity
      style={[styles.btn, { backgroundColor: bgColor }, isOutline && styles.outline, style]}
      onPress={onPress}
      disabled={disabled || loading}
      activeOpacity={0.7}
    >
      {loading ? (
        <ActivityIndicator color={txtColor} size="small" />
      ) : (
        <>
          {icon}
          <Text style={[styles.text, { color: txtColor }, textStyle]}>{title}</Text>
        </>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: SIZES.radius,
    gap: 8,
  },
  outline: {
    borderWidth: 1.5,
    borderColor: COLORS.primary,
  },
  text: {
    fontSize: 16,
    fontWeight: '600',
  },
});
