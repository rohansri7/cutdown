// Pure helpers, kept apart from the screens so they can be tested.
import type { Caption, Edit, Plan, Project, Word } from './types';

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Source time -> time in the finished video. */
export function toOutput(segments: Plan['segments'], t: number) {
  let out = 0;
  for (const [a, b] of segments) {
    if (t < a) return out;
    if (t < b) return out + t - a;
    out += b - a;
  }
  return out;
}

/** Time in the finished video -> source time. */
export function toSource(segments: Plan['segments'], out: number) {
  for (const [a, b] of segments) {
    if (out < b - a) return a + Math.max(0, out);
    out -= b - a;
  }
  const last = segments.at(-1);
  return last ? last[1] - 0.05 : 0;
}

/** What the player should do at time t: carry on, jump over a cut, or stop at the end. */
export function step(segments: Plan['segments'], t: number): { seek?: number; end?: boolean; index: number } {
  const index = segments.findIndex(([, b]) => t < b - 0.03);
  if (index < 0) return { end: true, index };
  return t < segments[index][0] - 0.05 ? { seek: segments[index][0], index } : { index };
}

export function captionAt(captions: Caption[], out: number, highlight: boolean) {
  const caption = captions.find(c => out >= c.start - 0.001 && out < c.end);
  if (!caption) return null;
  let hot = -1;
  if (highlight) caption.words.forEach((w, i) => { if (i === 0 || out >= w.start - 0.001) hot = i; });
  return { caption, hot };
}

/** Break the transcript into paragraphs at pauses, so long talks scroll smoothly. */
export function paragraphs(words: Word[]) {
  const out: [number, number][] = [];
  let from = 0;
  words.forEach((w, i) => {
    const next = words[i + 1], size = i - from + 1;
    if (!next || size >= 60 || (size >= 12 && next.start - w.end > 0.8)) { out.push([from, i]); from = i + 1; }
  });
  return out;
}

export function initialEdit(p: Project): Edit {
  const manual: Edit['manual'] = {};
  p.words.forEach((w, i) => { if (w.manual != null) manual[i] = w.manual; });
  return { settings: p.settings, manual, text: {}, kept_gaps: p.kept_gaps, clip: p.clip ?? null };
}

/** Going back a step must also put back wording the server has already stored. */
export function undoEdit(now: Edit, before: Edit, words: Word[]): Edit {
  const text = { ...before.text };
  for (const i of Object.keys(now.text)) if (!(i in text)) text[+i] = words[+i].text;
  return { ...before, text };
}

export const outside = (clip: Edit['clip'], i: number) => !!clip && (i < clip[0] || i > clip[1]);

export function frameShape(p: Project, aspect: string): [number, number] {
  if (aspect === 'original') return [p.info.width, p.info.height];
  const [a, b] = aspect.split(':').map(Number);
  return [a, b];
}
