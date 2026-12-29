import Slider from '@react-native-community/slider';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View, type ViewStyle } from 'react-native';

export const C = { desk: '#dfe4e1', paper: '#fbfcfb', ink: '#17211d', soft: '#56635d', line: '#c3ccc7', red: '#c9301b', wash: '#f8dfda', blue: '#1c5fc4', pick: '#cfe0fb', faint: '#7f8b85' };

export function Button({ label, onPress, primary, disabled, small, style }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean; small?: boolean; style?: ViewStyle }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} hitSlop={small ? 6 : 0}
      style={({ pressed }) => [s.button, small && s.small, primary && s.primary, pressed && { opacity: .7 }, disabled && { opacity: .4 }, style]}>
      <Text style={[s.buttonText, primary && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  );
}

export function Segments<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <View style={s.segments}>
      {options.map(([v, label]) => (
        <Pressable key={v} accessibilityRole="button" accessibilityState={{ selected: v === value }} onPress={() => onChange(v)} style={[s.segment, v === value && s.primary]}>
          <Text numberOfLines={1} style={[s.buttonText, { fontSize: 14 }, v === value && { color: '#fff' }]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Toggle({ label, note, value, onChange }: { label: string; note?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={s.row}>
      <Text style={[s.text, { flex: 1 }]}>{label}</Text>
      {!!note && <Text style={s.note}>{note}</Text>}
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: C.ink, false: C.line }} thumbColor="#fff" ios_backgroundColor={C.line} />
    </View>
  );
}

export function Range({ label, note, value, min, max, step, disabled, onChange }: { label: string; note?: string; value: number; min: number; max: number; step: number; disabled?: boolean; onChange: (v: number) => void }) {
  return (
    <View style={[s.row, disabled && { opacity: .4 }]}>
      <Text style={[s.text, { width: 104 }]}>{label}</Text>
      <Slider accessibilityLabel={label} style={{ flex: 1, height: 40 }} value={value} minimumValue={min} maximumValue={max} step={step} disabled={disabled}
        onSlidingComplete={v => onChange(Math.round(v * 100) / 100)} minimumTrackTintColor={C.ink} maximumTrackTintColor={C.line} thumbTintColor={C.ink} />
      {!!note && <Text style={[s.note, { width: 38, textAlign: 'right' }]}>{note}</Text>}
    </View>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <View style={s.section}><Text accessibilityRole="header" style={s.sectionTitle}>{title}</Text>{children}</View>;
}

export function Progress({ value }: { value: number }) {
  return <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }} style={s.track}><View style={[s.fill, { width: `${Math.min(100, value * 100)}%` }]} /></View>;
}

export const Loading = () => <View style={s.center}><ActivityIndicator color={C.ink} size="large" /></View>;

export const s = StyleSheet.create({
  button: { minHeight: 46, paddingHorizontal: 18, borderRadius: 9, borderWidth: 1, borderColor: C.line, backgroundColor: C.paper, alignItems: 'center', justifyContent: 'center' },
  small: { minHeight: 36, paddingHorizontal: 12 },
  primary: { backgroundColor: C.ink, borderColor: C.ink },
  buttonText: { fontSize: 16, fontWeight: '600', color: C.ink },
  segments: { flexDirection: 'row', gap: 5, flexWrap: 'wrap' },
  segment: { minHeight: 40, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: C.line, backgroundColor: C.paper, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  text: { fontSize: 16, color: C.ink }, note: { fontSize: 14, color: C.soft, fontVariant: ['tabular-nums'] },
  section: { paddingVertical: 14, borderBottomWidth: 1, borderColor: C.line, gap: 4 },
  sectionTitle: { fontSize: 17, fontWeight: '700', color: C.ink, marginBottom: 6 },
  track: { height: 8, borderRadius: 4, backgroundColor: C.line, overflow: 'hidden' }, fill: { height: 8, backgroundColor: C.red },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 30, lineHeight: 34, fontWeight: '700', letterSpacing: -.6, color: C.ink },
  error: { fontSize: 15, color: C.red, fontWeight: '600' },
  input: { minHeight: 50, borderWidth: 1, borderColor: C.line, borderRadius: 9, backgroundColor: C.paper, paddingHorizontal: 14, fontSize: 18, color: C.ink },
});
