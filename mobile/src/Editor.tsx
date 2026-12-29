import Slider from '@react-native-community/slider';
import { useVideoPlayer } from 'expo-video';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { api, mediaUrl, saveToPhotos } from './api';
import { clock, outside, step, toOutput, toSource } from './logic';
import Preview from './Preview';
import Transcript from './Transcript';
import type { Aspect, CaptionStyle, Highlight, Plan, Project, Settings } from './types';
import { Button, C, Loading, Progress, Range, s, Section, Segments, Toggle } from './ui';
import { useEdit } from './useEdit';

/** Waits for the video to be ready, then opens the editor. */
export default function ProjectScreen({ id, onBack, onLost }: { id: string; onBack: () => void; onLost: () => void }) {
  const [p, setP] = useState<Project | null>(null), [error, setError] = useState('');
  useEffect(() => {
    let alive = true, timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const next = await api<Project>('/projects/' + id);
        if (!alive) return;
        setP(next); setError('');
        if (next.status === 'processing') timer = setTimeout(load, 900);
      } catch (e: any) {
        if (!alive) return;
        if (e.status === 401) return onLost();
        setError(e.message);
        if (e.status === 0) timer = setTimeout(load, 3000);
      }
    };
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [id, onLost]);
  if (p?.status === 'ready') return <Editor project={p} onBack={onBack} />;
  if (!p && !error) return <Loading />;
  return (
    <View style={{ flex: 1, justifyContent: 'center', padding: 28, gap: 14 }}>
      <Text style={[s.title, { fontSize: 24 }]}>{error ? 'Something’s wrong' : p?.status === 'failed' ? 'Couldn’t edit this video' : p?.live?.step ?? 'Waiting to start'}</Text>
      {p?.status === 'processing' && !error && <Progress value={p.live?.progress ?? 0} />}
      <Text style={[s.text, { color: C.soft }]}>{error || (p?.status === 'failed' ? p.error : 'You can leave this screen. Your computer keeps working.')}</Text>
      <Button label="Back to projects" onPress={onBack} />
    </View>
  );
}

type Tab = 'words' | 'highlights' | 'cuts' | 'look';
const COLORS = ['#FFD84D', '#7CF29A', '#6FD3FF', '#FF9BD2', '#FF7A59'];

function Editor({ project: p, onBack }: { project: Project; onBack: () => void }) {
  const { edit, plan, change, undo, canUndo, flush, error } = useEdit(p);
  const { width, height } = useWindowDimensions();
  const [tab, setTab] = useState<Tab>('words'), [t, setT] = useState(plan.segments[0]?.[0] ?? 0), [playing, setPlaying] = useState(false), [original, setOriginal] = useState(false);
  const [picked, setPicked] = useState<[number, number] | null>(null), [fixing, setFixing] = useState<{ i: number; text: string } | null>(null);
  const [found, setFound] = useState<Highlight[] | null>(null), [longest, setLongest] = useState<'30' | '60' | '90'>('60'), [note, setNote] = useState('');
  const [exporting, setExporting] = useState(false);
  const player = useVideoPlayer(mediaUrl(p.id, 'proxy.mp4'), v => { v.loop = false; v.currentTime = plan.segments[0]?.[0] ?? 0; });

  // ---------- playback: skip the cuts ----------
  const live = useRef({ plan, original }); live.current = { plan, original };
  const target = useRef<{ to: number; until: number } | null>(null);
  const seek = useCallback((to: number) => { target.current = { to, until: Date.now() + 700 }; player.currentTime = to; setT(to); }, [player]);
  useEffect(() => {
    const sub = player.addListener('playingChange', e => setPlaying(e.isPlaying));
    const end = player.addListener('playToEnd', () => setPlaying(false));
    return () => { sub.remove(); end.remove(); };
  }, [player]);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const at = player.currentTime, wait = target.current;
      if (wait) { // a jump takes a moment; ignore the old position until it lands
        if (Math.abs(at - wait.to) > .3 && Date.now() < wait.until) return;
        target.current = null;
      }
      if (!live.current.original) {
        const next = step(live.current.plan.segments, at);
        if (next.end) { player.pause(); const first = live.current.plan.segments[0]; if (first) seek(first[0]); return; }
        if (next.seek !== undefined) return seek(next.seek);
      }
      setT(at);
    }, 33);
    return () => clearInterval(timer);
  }, [playing, player, seek]);
  const play = useCallback(() => {
    if (live.current.original && player.currentTime >= p.duration - .1) seek(0);
    player.play();
  }, [player, p.duration, seek]);

  // ---------- editing ----------
  const set = useCallback((x: Partial<Settings>) => change(e => ({ settings: { ...e.settings, ...x } })), [change]);
  const pickedRef = useRef(picked); pickedRef.current = picked;
  const onWord = useCallback((i: number) => {
    const now = pickedRef.current;
    if (now && now[0] === i && now[1] === i) return setPicked(null);
    setPicked(now ? [Math.min(now[0], i), Math.max(now[1], i)] : [i, i]);
    if (!now && !player.playing) seek(p.words[i].start);
  }, [p.words, player, seek]);
  const onGap = useCallback((after: number, trimmed: boolean) => change(e => ({ kept_gaps: trimmed ? [...e.kept_gaps, after] : e.kept_gaps.filter(x => x !== after) })), [change]);
  const pickedOut = !!picked && (outside(edit.clip, picked[0]) || outside(edit.clip, picked[1]));
  const allCut = !!picked && plan.cut.slice(picked[0], picked[1] + 1).every(Boolean);
  const act = () => {
    if (!picked) return;
    const [a, b] = picked;
    change(e => {
      if (pickedOut && e.clip) return { clip: [Math.min(a, e.clip[0]), Math.max(b, e.clip[1])] };
      const manual = { ...e.manual };
      for (let i = a; i <= b; i++) manual[i] = !allCut;
      return { manual };
    });
    setPicked(null);
  };
  const saveText = () => {
    if (!fixing) return;
    const { i } = fixing, text = fixing.text.replace(/\s+/g, ' ').trim().slice(0, 60);
    if (text && text !== (edit.text[i] ?? p.words[i].text)) change(e => ({ text: { ...e.text, [i]: text } }));
    setFixing(null); setPicked(null);
  };
  const active = useMemo(() => p.words.findIndex(w => t >= w.start && t < w.end), [p.words, t]);

  // ---------- highlights ----------
  const find = async () => {
    setNote(''); await flush();
    try {
      const r = await api<{ short: boolean; found: Highlight[] }>(`/projects/${p.id}/highlights?longest=${longest}`);
      setFound(r.found);
      if (r.short) setNote(`The edited video is already under ${longest} seconds.`); else if (!r.found.length) setNote('No clear highlights. Try a longer length.');
    } catch (e: any) { setNote(e.message); }
  };
  const useClip = async (clip: [number, number] | null) => {
    player.pause(); change(() => ({ clip })); setPicked(null);
    const next = await flush();
    if (!next?.segments[0]) return;
    setOriginal(false); live.current = { plan: next, original: false };
    seek(next.segments[0][0]); if (clip) player.play();
  };

  const count = (a: string) => p.words.filter(w => w.auto === a).length;
  const st1 = edit.settings, out = toOutput(plan.segments, t), total = original ? p.duration : plan.duration;
  const canCrop = st1.aspect !== 'original' && p.info.width / p.info.height > (([a, b]) => a / b)(st1.aspect.split(':').map(Number)) + .01;

  return (
    <View style={{ flex: 1 }}>
      <View style={st.bar}>
        <Button small label="Back" onPress={async () => { player.pause(); await flush(); onBack(); }} />
        <Text numberOfLines={1} style={[s.text, { flex: 1, fontWeight: '600' }]}>{p.name}</Text>
        <Button small label="Undo" disabled={!canUndo} onPress={() => { undo(); setPicked(null); }} />
        <Button small primary label="Export" disabled={!plan.segments.length} onPress={() => { player.pause(); setExporting(true); }} />
      </View>
      {!!error && <Text accessibilityRole="alert" style={[s.error, { paddingHorizontal: 14, paddingBottom: 8 }]}>{error}</Text>}
      <Preview project={p} edit={edit} plan={plan} player={player} t={t} original={original} maxW={width - 24} maxH={height * .34} />
      <View style={st.transport}>
        <Button small label={playing ? 'Pause' : 'Play'} onPress={() => playing ? player.pause() : play()} style={{ width: 72 }} />
        <Slider accessibilityLabel="Position" style={{ flex: 1, height: 40 }} minimumValue={0} maximumValue={Math.max(.1, total)} value={original ? t : out}
          onValueChange={v => { if (!playing || Math.abs(v - (original ? t : out)) > .3) seek(original ? v : toSource(plan.segments, v)); }}
          minimumTrackTintColor={C.ink} maximumTrackTintColor={C.line} thumbTintColor={C.ink} />
        <Text style={s.note}>{clock(original ? t : out)} / {clock(total)}</Text>
      </View>
      <View style={{ paddingHorizontal: 12, paddingBottom: 10 }}>
        <Segments<Tab> value={tab} onChange={v => { setTab(v); setPicked(null); }} options={[['words', 'Words'], ['highlights', 'Highlights'], ['cuts', 'Cuts'], ['look', 'Look']]} />
      </View>

      {tab === 'words' && <Transcript words={p.words} edit={edit} plan={plan} active={active} picked={picked} onWord={onWord} onGap={onGap} />}

      {tab === 'highlights' && (
        <ScrollView style={st.panel} contentContainerStyle={st.panelIn}>
          <View style={{ gap: 12, paddingVertical: 14 }}>
            <Text style={s.text}>Longest clip</Text>
            <Segments value={longest} onChange={setLongest} options={[['30', '30 sec'], ['60', '60 sec'], ['90', '90 sec']]} />
            <Button primary label="Find highlights" onPress={find} />
            {!!note && <Text style={[s.text, { color: C.soft }]}>{note}</Text>}
          </View>
          {found?.map(h => {
            const on = !!edit.clip && edit.clip[0] <= h.first && edit.clip[1] >= h.last;
            return (
              <Pressable key={h.first} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => useClip([h.first, h.last])} style={[st.card, on && s.primary]}>
                <View style={{ flexDirection: 'row', gap: 10 }}><Text style={[s.text, { flex: 1, fontWeight: '600' }, on && { color: '#fff' }]}>{h.title}</Text><Text style={[s.note, on && { color: '#fff' }]}>{clock(h.duration)}</Text></View>
                <Text style={[s.note, on && { color: C.line }]}>{h.why.join(', ')}</Text>
              </Pressable>);
          })}
          {!!edit.clip && <Button label="Back to the whole video" onPress={() => useClip(null)} />}
        </ScrollView>)}

      {tab === 'cuts' && (
        <ScrollView style={st.panel} contentContainerStyle={st.panelIn}>
          <Section title="Remove">
            <Toggle label="Pauses" note={String(plan.gaps.length || '')} value={st1.pauses} onChange={pauses => set({ pauses })} />
            <Range label="Longer than" note={st1.max_pause.toFixed(1) + 's'} value={st1.max_pause} min={.2} max={1.5} step={.1} disabled={!st1.pauses} onChange={max_pause => set({ max_pause })} />
            <Toggle label="Filler words" note={String(count('filler') || '')} value={st1.fillers} onChange={fillers => set({ fillers })} />
            <Toggle label="Retakes and stumbles" note={count('retake') ? count('retake') + ' words' : ''} value={st1.retakes} onChange={retakes => set({ retakes })} />
            <Toggle label="“You know”, “like”, “I mean”" note={String(count('soft') || '')} value={st1.soft} onChange={soft => set({ soft })} />
          </Section>
          <Section title="Compare"><Toggle label="Play the original" value={original} onChange={setOriginal} /></Section>
        </ScrollView>)}

      {tab === 'look' && (
        <ScrollView style={st.panel} contentContainerStyle={st.panelIn}>
          <Section title="Captions">
            <Segments<CaptionStyle> value={st1.caption} onChange={caption => set({ caption })} options={[['bold', 'Bold'], ['clean', 'Clean'], ['box', 'Boxed'], ['none', 'Off']]} />
            <Range label="Height" value={st1.caption_y} min={.08} max={.92} step={.01} disabled={st1.caption === 'none'} onChange={caption_y => set({ caption_y })} />
            {p.styles[st1.caption]?.highlight && (
              <View style={s.row}><Text style={[s.text, { width: 104 }]}>Highlight</Text>
                {COLORS.map((c, i) => <Pressable key={c} accessibilityRole="button" accessibilityLabel={`Highlight color ${i + 1}`} accessibilityState={{ selected: c === st1.accent.toUpperCase() }} hitSlop={5} onPress={() => set({ accent: c })} style={[st.color, { backgroundColor: c }, c === st1.accent.toUpperCase() && { borderColor: C.ink }]} />)}
              </View>)}
          </Section>
          <Section title="Frame">
            <Segments<Aspect> value={st1.aspect} onChange={aspect => set({ aspect })} options={[['original', 'Original'], ['9:16', '9:16'], ['4:5', '4:5'], ['1:1', '1:1'], ['16:9', '16:9']]} />
            {canCrop && <Range label="Crop position" value={st1.focus} min={0} max={1} step={.01} onChange={focus => set({ focus })} />}
            <Toggle label="Zoom in on every other cut" value={st1.punch} onChange={punch => set({ punch })} />
            <Toggle label="Even out the volume" value={st1.level} onChange={level => set({ level })} />
            {Math.min(p.info.width, p.info.height) > 1080 && <Toggle label="Export up to 4K (slower)" value={st1.size === '4k'} onChange={on => set({ size: on ? '4k' : '1080' })} />}
          </Section>
        </ScrollView>)}

      {picked && tab === 'words' && (
        <View style={st.actions}>
          <Text style={{ color: C.line, fontSize: 13 }}>Tap another word to select up to it.</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button small label={pickedOut ? 'Extend highlight to here' : allCut ? 'Bring back' : 'Cut'} onPress={act} style={{ flex: 1 }} />
            {picked[0] === picked[1] && !pickedOut && <Button small label="Fix text" onPress={() => setFixing({ i: picked[0], text: edit.text[picked[0]] ?? p.words[picked[0]].text })} />}
            <Button small label="Play" onPress={() => { if (plan.cut[picked[0]]) { setOriginal(true); live.current.original = true; } seek(p.words[picked[0]].start); player.play(); setPicked(null); }} />
            <Button small label="Cancel" onPress={() => setPicked(null)} />
          </View>
        </View>)}

      <Modal visible={!!fixing} transparent animationType="fade" onRequestClose={() => setFixing(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={st.shade}>
          <View style={st.sheet}>
            <Text style={s.sectionTitle}>Fix the caption text</Text>
            <TextInput accessibilityLabel="Caption text" autoFocus selectTextOnFocus style={s.input} value={fixing?.text ?? ''} onChangeText={text => setFixing(f => f && { ...f, text })} onSubmitEditing={saveText} />
            <View style={{ flexDirection: 'row', gap: 10 }}><Button label="Cancel" onPress={() => setFixing(null)} style={{ flex: 1 }} /><Button primary label="Save" onPress={saveText} style={{ flex: 1 }} /></View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      {exporting && <Export id={p.id} length={plan.duration} flush={flush} onClose={() => setExporting(false)} />}
    </View>
  );
}

function Export({ id, length, flush, onClose }: { id: string; length: number; flush: () => Promise<Plan | null>; onClose: () => void }) {
  const [state, setState] = useState<{ title: string; note: string; value?: number; ready?: boolean; saved?: boolean }>({ title: 'Exporting', note: 'Your computer is making the video.', value: 0 });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    let timer: ReturnType<typeof setTimeout>;
    const fail = (e: any) => alive.current && setState({ title: 'Export failed', note: e.message });
    const poll = async () => {
      try {
        const p = await api<Project>('/projects/' + id);
        if (!alive.current) return;
        if (p.export.status === 'done') return setState({ title: 'Your video is ready', note: `${clock(length)} long, MP4.`, ready: true });
        if (p.export.status === 'failed') return fail(new Error(p.export.error));
        setState({ title: p.live?.step ?? 'Exporting', note: 'You can close this. The export keeps going.', value: p.live?.progress ?? 0 });
      } catch (e: any) { if (e.status) return fail(e); }
      timer = setTimeout(poll, 800);
    };
    (async () => {
      if (!(await flush())) return fail(new Error('Your last change couldn’t be saved. Check the connection and try again.'));
      try { await api(`/projects/${id}/export`, 'POST'); poll(); } catch (e) { fail(e); }
    })();
    return () => { alive.current = false; clearTimeout(timer); };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setState({ title: 'Saving to Photos', note: 'Copying the video to your phone.', value: 0 });
    try {
      const inPhotos = await saveToPhotos(id, value => alive.current && setState(x => ({ ...x, value })));
      if (alive.current) setState(inPhotos ? { title: 'Saved', note: 'The video is in your photo library.', saved: true }
        : { title: 'Your video is ready', note: 'Your phone didn’t let Cutdown save straight to Photos, so it opened the share menu instead.', ready: true });
    } catch (e: any) { if (alive.current) setState({ title: 'Couldn’t save the video', note: e.message, ready: true }); }
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={st.shade}><View style={st.sheet}>
        <Text style={[s.title, { fontSize: 22, lineHeight: 28 }]}>{state.title}</Text>
        {state.value !== undefined && <Progress value={state.value} />}
        <Text style={[s.text, { color: C.soft }]}>{state.note}</Text>
        {state.ready && <Button primary label="Save to Photos" onPress={save} />}
        <Button label={state.saved ? 'Done' : 'Close'} onPress={onClose} />
      </View></View>
    </Modal>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  transport: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6 },
  panel: { flex: 1, backgroundColor: C.paper }, panelIn: { paddingHorizontal: 18, paddingBottom: 40, gap: 8 },
  card: { borderWidth: 1, borderColor: C.line, borderRadius: 10, padding: 13, gap: 4, backgroundColor: C.paper },
  color: { width: 32, height: 32, borderRadius: 16, borderWidth: 3, borderColor: C.line },
  actions: { position: 'absolute', left: 10, right: 10, bottom: 12, backgroundColor: C.ink, borderRadius: 14, padding: 12, gap: 8 },
  shade: { flex: 1, backgroundColor: '#17211daa', justifyContent: 'center', padding: 22 },
  sheet: { backgroundColor: C.paper, borderRadius: 14, padding: 20, gap: 14, width: '100%', maxWidth: 460, alignSelf: 'center' },
});
