import type { VideoPlayer } from 'expo-video';
import { VideoView } from 'expo-video';
import { StyleSheet, Text, View } from 'react-native';
import { captionAt, frameShape, step, toOutput } from './logic';
import type { Edit, Plan, Project } from './types';

/** The video with the chosen crop, zoom and captions, laid out the way the export renders them. */
export default function Preview({ project: p, edit, plan, player, t, original, maxW, maxH }: { project: Project; edit: Edit; plan: Plan; player: VideoPlayer; t: number; original: boolean; maxW: number; maxH: number }) {
  const set = edit.settings, [a, b] = frameShape(p, set.aspect);
  const k = Math.min(maxW / a, maxH / b), w = a * k, h = b * k;
  const c = Math.max(w / p.info.width, h / p.info.height), vw = p.info.width * c, vh = p.info.height * c;
  const { index } = step(plan.segments, t), inside = index >= 0 && t >= plan.segments[index][0] - .05;
  const zoom = set.punch && !original && index % 2 === 1;
  const look = p.styles[set.caption];
  const now = look && inside ? captionAt(plan.captions, toOutput(plan.segments, t), look.highlight) : null;
  const size = look ? look.size * Math.min(w, h) : 0, edge = size * .11;
  const words = now?.caption.words.map(x => look.upper ? x.text.toUpperCase() : x.text) ?? [];
  const font = { fontFamily: 'Poppins', fontSize: size, lineHeight: size * 1.76, textAlign: 'center' as const, includeFontPadding: false };

  return (
    <View style={[st.frame, { width: w, height: h }]}>
      <View style={{ position: 'absolute', width: vw, height: vh, left: (w - vw) * set.focus, top: (h - vh) / 2, transform: [{ scale: zoom ? 1.12 : 1 }], transformOrigin: [w / 2 + (vw - w) * set.focus, h * .4 + (vh - h) / 2, 0] }}>
        <VideoView player={player} style={{ width: vw, height: vh }} contentFit="fill" nativeControls={false} surfaceType="textureView" playsInline />
      </View>
      {now && (
        <View pointerEvents="none" style={[st.caption, { top: h * set.caption_y - h / 2, height: h }]}>
          <View>
            {/* phones can't outline text, so draw it in black around itself */}
            {!look.box && OFFSETS.map(([x, y], i) => <Text key={i} style={[font, StyleSheet.absoluteFill, { color: '#000', transform: [{ translateX: x * edge }, { translateY: y * edge }] }]}>{words.join(' ')}</Text>)}
            <Text style={[font, { color: '#fff' }, look.box && { backgroundColor: '#151515', paddingHorizontal: size * .22 }]}>
              {words.map((x, i) => <Text key={i} style={i === now.hot ? { color: set.accent } : null}>{i ? ' ' : ''}{x}</Text>)}
            </Text>
          </View>
        </View>)}
    </View>
  );
}
const OFFSETS = Array.from({ length: 12 }, (_, i) => [Math.cos(i * Math.PI / 6), Math.sin(i * Math.PI / 6)]);
const st = StyleSheet.create({
  frame: { alignSelf: 'center', overflow: 'hidden', borderRadius: 10, backgroundColor: '#0c100e' },
  caption: { position: 'absolute', left: '6%', right: '6%', justifyContent: 'center', alignItems: 'center' },
});
