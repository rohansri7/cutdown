import assert from 'node:assert/strict';
import test from 'node:test';
import { captionAt, outside, paragraphs, step, toOutput, toSource, undoEdit } from '../src/logic.ts';

const segs = [[1, 3], [5, 6], [10, 12]];

test('times map both ways', () => {
  for (const out of [0, .5, 1.99, 2, 2.5, 3, 4.9]) assert.ok(Math.abs(toOutput(segs, toSource(segs, out)) - out) < 1e-9, String(out));
  assert.equal(toOutput(segs, 4), 2);
  assert.equal(toOutput(segs, 99), 5);
  assert.ok(toSource(segs, 5) < 12);
  assert.equal(toSource([], 3), 0);
});

test('playback jumps over cuts and stops at the end', () => {
  assert.equal(step(segs, 0).seek, 1);
  assert.equal(step(segs, 2).seek, undefined);
  assert.equal(step(segs, 3).seek, 5);
  assert.equal(step(segs, 11.99).end, true);
  assert.equal(step([], 0).end, true);
});

test('playing always reaches the end', () => {
  let t = 0, n = 0;
  while (n++ < 5000) { const s = step(segs, t); if (s.end) break; t = s.seek ?? t + .033; }
  assert.ok(n < 5000 && t > 11.9);
});

test('undo puts back corrected words', () => {
  const e = { settings: {}, manual: {}, text: {}, kept_gaps: [], clip: null };
  assert.deepEqual(undoEdit({ ...e, text: { 1: 'new' } }, e, [{ text: 'a' }, { text: 'b' }]).text, { 1: 'b' });
});

test('paragraphs cover every word once', () => {
  const words = Array.from({ length: 200 }, (_, i) => ({ start: i + (i > 50 ? 5 : 0), end: i + .9 + (i > 50 ? 5 : 0) }));
  const p = paragraphs(words);
  assert.equal(p[0][0], 0); assert.equal(p.at(-1)[1], 199);
  p.slice(1).forEach((b, i) => assert.equal(b[0], p[i][1] + 1));
});

test('captions and highlight range', () => {
  const c = [{ start: 0, end: 1, words: [{ start: 0 }, { start: .5 }] }];
  assert.equal(captionAt(c, .6, true).hot, 1); assert.equal(captionAt(c, .6, false).hot, -1); assert.equal(captionAt(c, 1, true), null);
  assert.ok(outside([2, 4], 5)); assert.ok(!outside(null, 5)); assert.ok(!outside([2, 4], 4));
});
