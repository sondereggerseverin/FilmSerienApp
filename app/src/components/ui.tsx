import type { ReactNode } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, useColorScheme, View, type StyleProp, type ViewStyle } from 'react-native';
import { nextStarValue } from '../data/rating';
import { img } from '../lib/tmdb';

export function useTheme() {
  const dark = useColorScheme() === 'dark';
  return dark
    ? { bg: '#0b0b0c', card: '#18181b', text: '#f4f4f5', sub: '#a1a1aa', border: '#27272a', accent: '#f4f4f5', accentText: '#0b0b0c', danger: '#f87171', dark }
    : { bg: '#ffffff', card: '#f4f4f5', text: '#18181b', sub: '#52525b', border: '#e4e4e7', accent: '#18181b', accentText: '#ffffff', danger: '#b91c1c', dark };
}

export function Screen({ children, style }: { children?: ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return <View style={[{ flex: 1, backgroundColor: t.bg }, style]}>{children}</View>;
}

export function T({ children, variant = 'body', style, numberOfLines }: { children: ReactNode; variant?: 'h1' | 'h2' | 'h3' | 'body' | 'sub' | 'small'; style?: any; numberOfLines?: number }) {
  const t = useTheme();
  const s = {
    h1: { fontSize: 26, fontWeight: '700' as const, color: t.text },
    h2: { fontSize: 20, fontWeight: '700' as const, color: t.text },
    h3: { fontSize: 16, fontWeight: '600' as const, color: t.text },
    body: { fontSize: 15, color: t.text },
    sub: { fontSize: 14, color: t.sub },
    small: { fontSize: 12, color: t.sub },
  }[variant];
  return (
    <Text style={[s, style]} numberOfLines={numberOfLines}>
      {children}
    </Text>
  );
}

export function Button({ title, onPress, kind = 'primary', disabled, loading, small, accessibilityLabel }: {
  title: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'danger'; disabled?: boolean; loading?: boolean; small?: boolean; accessibilityLabel?: string;
}) {
  const t = useTheme();
  const bg = kind === 'primary' ? t.accent : 'transparent';
  const fg = kind === 'primary' ? t.accentText : kind === 'danger' ? t.danger : t.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        small && styles.buttonSmall,
        { backgroundColor: bg, borderColor: kind === 'primary' ? bg : t.border, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontWeight: '600', fontSize: small ? 13 : 15 }}>{title}</Text>}
    </Pressable>
  );
}

export function Chip({ label, active, onPress }: { label: string; active?: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!active }}
      onPress={onPress}
      style={[styles.chip, { borderColor: active ? t.accent : t.border, backgroundColor: active ? t.accent : 'transparent' }]}
    >
      <Text style={{ color: active ? t.accentText : t.text, fontSize: 13, fontWeight: '500' }}>{label}</Text>
    </Pressable>
  );
}

export function Poster({ path, width = 92, style }: { path: string | null | undefined; width?: number; style?: any }) {
  const t = useTheme();
  const uri = img(path, width > 154 ? 'w342' : 'w154');
  const box = { width, height: width * 1.5, borderRadius: 8, backgroundColor: t.border };
  return uri ? <Image source={{ uri }} style={[box, style]} accessibilityIgnoresInvertColors /> : <View style={[box, style]} />;
}

export function Empty({ title, note, action }: { title: string; note?: string; action?: ReactNode }) {
  return (
    <View style={styles.empty}>
      <T variant="h3" style={{ textAlign: 'center' }}>{title}</T>
      {note ? <T variant="sub" style={{ textAlign: 'center', marginTop: 6 }}>{note}</T> : null}
      {action ? <View style={{ marginTop: 16 }}>{action}</View> : null}
    </View>
  );
}

export function ProgressBar({ ratio }: { ratio: number }) {
  const t = useTheme();
  return (
    <View style={{ height: 4, borderRadius: 2, backgroundColor: t.border, overflow: 'hidden' }}>
      <View style={{ height: 4, width: `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`, backgroundColor: t.accent }} />
    </View>
  );
}

/**
 * Bewertung, intern 1–10. Sterne-Skala: fünf Sterne; Tippen auf Stern k gibt k Sterne,
 * erneutes Tippen auf denselben Stern einen halben weniger, ein drittes Mal löscht.
 */
export function RatingInput({ value, scale, onChange }: { value: number | null; scale: 'stars5' | 'ten'; onChange: (v: number | null) => void }) {
  const t = useTheme();
  if (scale === 'stars5') {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
        {[1, 2, 3, 4, 5].map((star) => {
          const v = value ?? 0;
          const fill = v >= star * 2 ? 1 : v === star * 2 - 1 ? 0.5 : 0;
          return (
            <Pressable key={star} accessibilityLabel={`${star} Sterne`} hitSlop={4} onPress={() => onChange(nextStarValue(value, star))} style={{ marginHorizontal: 3 }}>
              <Text style={{ fontSize: 30, color: t.border }}>★</Text>
              {fill ? (
                <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${fill * 100}%`, overflow: 'hidden' }}>
                  <Text style={{ fontSize: 30, color: '#f5b301' }}>★</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
        <T variant="sub" style={{ marginLeft: 8 }}>{value === null ? 'Nicht bewertet' : `${value / 2} / 5`}</T>
      </View>
    );
  }
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
      {Array.from({ length: 10 }, (_, i) => i + 1).map((v) => {
        const on = value !== null && v <= value;
        return (
          <Pressable
            key={v}
            accessibilityLabel={`Bewertung ${v}`}
            onPress={() => onChange(value === v ? null : v)}
            style={{ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? t.accent : t.card }}
          >
            <Text style={{ fontSize: 12, color: on ? t.accentText : t.sub }}>{v}</Text>
          </Pressable>
        );
      })}
      <T variant="sub" style={{ marginLeft: 6 }}>{value === null ? '–' : `${value} / 10`}</T>
    </View>
  );
}

export const styles = StyleSheet.create({
  button: { paddingVertical: 12, paddingHorizontal: 16, borderRadius: 10, alignItems: 'center', borderWidth: 1 },
  buttonSmall: { paddingVertical: 6, paddingHorizontal: 10 },
  chip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
