import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';

export const colors = {
  background: '#111214',
  surface: '#1C1E21',
  surfaceRaised: '#2A2D31',
  line: '#34373C',
  text: '#F5F5F3',
  muted: '#A6AAB1',
  accent: '#FFD400',
  onAccent: '#111214',
  success: '#4ADE80',
  danger: '#FF8A80',
};

export function Screen({ children }: { children: ReactNode }) {
  return <View style={styles.screen}>{children}</View>;
}

export function Header({ title, detail, action, onAction }: {
  title: string;
  detail?: ReactNode;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.header}>
      <View style={styles.headerText}>
        <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
        {detail}
      </View>
      {action && (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          style={({ pressed }) => [styles.headerAction, pressed && styles.pressed]}
        >
          <Text style={styles.headerActionText}>{action}</Text>
        </Pressable>
      )}
    </View>
  );
}

export function Button({ label, onPress, busy = false, disabled = false, secondary = false }: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  secondary?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      style={({ pressed }) => [
        styles.button,
        (disabled || secondary) && styles.buttonQuiet,
        pressed && styles.pressed,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={colors.onAccent} />
      ) : (
        <Text style={[styles.buttonText, secondary && styles.buttonTextSecondary, disabled && styles.buttonTextDisabled]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function Chip({ label, onPress, selected = false }: { label: string; onPress: () => void; selected?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && styles.pressed]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
    </Pressable>
  );
}

export function Notice({ message, action, onAction }: { message: string; action?: string; onAction?: () => void }) {
  return (
    <View style={styles.notice} accessibilityLiveRegion="polite">
      <Text style={styles.noticeText}>{message}</Text>
      {action && (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          style={({ pressed }) => [styles.noticeAction, pressed && styles.pressed]}
        >
          <Text style={styles.noticeActionText}>{action}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Viewfinder focus brackets around the parent. */
export function FocusBrackets() {
  return (
    <View style={styles.brackets} pointerEvents="none">
      <View style={[styles.bracket, { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3 }]} />
      <View style={[styles.bracket, { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3 }]} />
      <View style={[styles.bracket, { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3 }]} />
      <View style={[styles.bracket, { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3 }]} />
    </View>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, paddingTop: StatusBar.currentHeight ?? 48 },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 8, minHeight: 72 },
  headerText: { flex: 1, gap: 2 },
  title: { color: colors.text, fontSize: 22, fontWeight: '700' },
  headerAction: { minHeight: 48, paddingHorizontal: 12, justifyContent: 'center' },
  headerActionText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  // shortcut: fixed inset that clears the 48dp button bar, use safe-area-context if the layout gets tighter
  footer: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 60,
    gap: 16,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.background,
  },
  button: {
    minHeight: 54,
    borderRadius: 10,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonQuiet: { backgroundColor: colors.surfaceRaised },
  buttonText: { color: colors.onAccent, fontSize: 17, fontWeight: '700' },
  buttonTextSecondary: { color: colors.text },
  buttonTextDisabled: { color: colors.muted },
  chip: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipSelected: { backgroundColor: colors.accent },
  chipText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  chipTextSelected: { color: colors.onAccent },
  pressed: { opacity: 0.7 },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 20,
    minHeight: 52,
    paddingLeft: 16,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  noticeText: { flex: 1, color: colors.danger, fontSize: 14, lineHeight: 20, paddingVertical: 14, paddingRight: 16 },
  noticeAction: { minHeight: 48, paddingHorizontal: 16, justifyContent: 'center' },
  noticeActionText: { color: colors.accent, fontSize: 15, fontWeight: '700' },
  brackets: { position: 'absolute', top: 8, right: 8, bottom: 8, left: 8 },
  bracket: { position: 'absolute', width: 18, height: 18, borderColor: colors.accent },
});
