import { memo, useMemo } from 'react';
import { FlatList, StyleSheet, Text } from 'react-native';
import { outside, paragraphs } from './logic';
import type { Edit, Plan, Word } from './types';
import { C } from './ui';

type Props = { words: Word[]; edit: Edit; plan: Plan; active: number; picked: [number, number] | null; onWord: (i: number) => void; onGap: (after: number, trimmed: boolean) => void };

export default function Transcript({ words, edit, plan, active, picked, onWord, onGap }: Props) {
  const blocks = useMemo(() => paragraphs(words), [words]);
  const gaps = useMemo(() => new Map(edit.settings.pauses ? plan.gaps.map(g => [g.after, g]) : []), [plan, edit.settings.pauses]);
  const within = (i: number, [a, b]: [number, number]) => i >= a && i <= b;
  return (
    <FlatList
      style={{ flex: 1, backgroundColor: C.paper }} contentContainerStyle={{ padding: 18, paddingBottom: 90 }}
      data={blocks} keyExtractor={b => String(b[0])} initialNumToRender={8} windowSize={7}
      extraData={[edit, plan, active, picked]}
      renderItem={({ item: b }) => (
        <Paragraph from={b[0]} to={b[1]} words={words} edit={edit} plan={plan} gaps={gaps} onWord={onWord} onGap={onGap}
          active={within(active, b) ? active : -1} picked={picked && picked[0] <= b[1] && picked[1] >= b[0] ? picked : null} />)}
    />
  );
}

type Gap = Plan['gaps'][number];
const Paragraph = memo(function Paragraph({ from, to, words, edit, plan, gaps, active, picked, onWord, onGap }: Omit<Props, 'active'> & { from: number; to: number; active: number; gaps: Map<number, Gap> }) {
  const chip = (after: number) => {
    const g = gaps.get(after);
    return g && <Text key={'g' + after} accessibilityRole="button" accessibilityLabel={`${g.duration.toFixed(1)} second pause, ${g.trimmed ? 'trimmed' : 'kept'}`} onPress={() => onGap(after, g.trimmed)} style={[st.gap, g.trimmed && st.trimmed]}>{`\u00a0${g.duration.toFixed(1)}s\u00a0`}</Text>;
  };
  return (
    <Text style={st.body}>
      {from === 0 && chip(-1)}{from === 0 && gaps.has(-1) && ' '}
      {words.slice(from, to + 1).map((w, n) => {
        const i = from + n, out = outside(edit.clip, i), cut = plan.cut[i] && !out, on = picked && i >= picked[0] && i <= picked[1];
        return (
          <Text key={i}>
            <Text testID={'w' + i} onPress={() => onWord(i)} style={[cut && st.cut, out && { color: C.faint }, i === active && st.active, on && st.picked]}>{edit.text[i] ?? w.text}</Text>
            {' '}{chip(i)}{gaps.has(i) && ' '}
          </Text>);
      })}
    </Text>
  );
});

const st = StyleSheet.create({
  body: { fontSize: 20, lineHeight: 36, color: C.ink, marginBottom: 14 },
  cut: { color: '#8a4a40', textDecorationLine: 'line-through', textDecorationColor: C.red },
  active: { backgroundColor: C.ink, color: '#fff' }, picked: { backgroundColor: C.pick, color: C.ink },
  gap: { fontSize: 14, fontWeight: '600', color: C.soft }, trimmed: { color: C.red, backgroundColor: C.wash, textDecorationLine: 'line-through' },
});
