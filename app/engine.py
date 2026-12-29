"""The edit engine: turns words + audio levels into a list of keep-segments.

Pure functions, no I/O. Preview and export both use plan(), so what you see
is what gets rendered.
"""
import re

import numpy as np

HOP = 0.01  # seconds per loudness frame

FILLERS = {"um", "umm", "uh", "uhh", "uhm", "erm", "er", "hmm", "hm", "mm", "mmm"}
SOFT_PHRASES = [("you", "know"), ("i", "mean"), ("sort", "of"), ("kind", "of"), ("like",), ("basically",)]
STUTTERS = set("i the a an and to we it is so but you my in of he she they that's it's i'm for with".split())

DEFAULTS = {
    "pauses": True, "max_pause": 0.4, "fillers": True, "soft": False, "retakes": True,
    "aspect": "original", "focus": 0.5, "punch": False, "level": True, "size": "1080",
    "caption": "bold", "caption_y": 0.78, "accent": "#FFD84D",
}

STYLES = {
    # chars per caption, size relative to the frame's short side, uppercase, highlight spoken word
    "bold": {"chars": 16, "words": 3, "size": 0.085, "upper": True, "highlight": True, "box": False},
    "clean": {"chars": 32, "words": 7, "size": 0.05, "upper": False, "highlight": False, "box": False},
    "box": {"chars": 24, "words": 5, "size": 0.055, "upper": False, "highlight": True, "box": True},
}


def norm(text):
    return re.sub(r"[^\w']", "", text.lower())


# ---------- audio analysis ----------

def loudness(samples, sr):
    n = int(sr * HOP)
    frames = len(samples) // n
    if not frames:
        return np.full(1, -90.0)
    rms = np.sqrt(np.mean(samples[: frames * n].reshape(frames, n) ** 2, axis=1) + 1e-9)
    db = 20 * np.log10(rms)
    return np.convolve(np.pad(db, 2, mode="edge"), np.ones(5) / 5, mode="valid")


def threshold(db):
    floor, speech = np.percentile(db, 10), np.percentile(db, 95)
    return float(max(floor + 0.35 * (speech - floor), speech - 40))


def quiet_runs(db, thr, min_len=0.06):
    q = np.concatenate([[0], (db < thr).astype(int), [0]])
    d = np.diff(q)
    return [(a * HOP, b * HOP) for a, b in zip(np.where(d == 1)[0], np.where(d == -1)[0]) if (b - a) * HOP >= min_len]


def chunks(db, thr, total, target=30.0):
    """Split points for transcription, placed inside pauses where possible."""
    runs, out, pos = quiet_runs(db, thr, 0.15), [], 0.0
    while total - pos > target:
        mids = [(a + b) / 2 for a, b in runs if pos + 5 < (a + b) / 2 <= pos + target]
        cut = mids[-1] if mids else pos + target
        out.append((pos, cut))
        pos = cut
    out.append((pos, total))
    return out


def tokens_to_words(tokens, stamps, durations, offset=0.0):
    words = []
    for i, (tok, t) in enumerate(zip(tokens, stamps)):
        end = t + (durations[i] if i < len(durations) else 0.16)
        body = tok.replace("\u2581", " ")
        if body.startswith(" ") or not words:
            words.append({"text": body.strip(), "start": t + offset, "end": end + offset})
        else:
            words[-1]["text"] += body
            if norm(body):
                words[-1]["end"] = end + offset
    return [w for w in words if norm(w["text"])]


def refine(words, db, thr, total):
    """The model's times can drift by up to ~0.3s, so real silence in the audio wins.

    1. Match each clear pause to the word boundary it belongs to.
    2. Within each stretch of speech between pauses, place word edges at the quietest nearby instant.
    """
    if not words:
        return words
    n = len(words)
    lo = [0.0] + [w["end"] for w in words]  # expected pause at boundary i is lo[i]..hi[i]
    hi = [w["start"] for w in words] + [total]
    pauses = {}
    for a, b in quiet_runs(db, thr, 0.2):
        def score(i):
            overlap = min(b, max(hi[i], lo[i])) - max(a, min(hi[i], lo[i]))
            return (max(0.0, overlap), -abs((a + b) - (lo[i] + hi[i])))
        i = max(range(n + 1), key=score)
        overlap, dist = score(i)
        # a hush inside a word overlaps no boundary and is ignored
        if overlap <= 0 and -dist / 2 > 0.35:
            continue
        if i not in pauses or b - a > pauses[i][1] - pauses[i][0]:
            pauses[i] = (a, b)
    # pauses must stay in word order
    order, last = {}, -1.0
    for i in sorted(pauses):
        if pauses[i][0] >= last:
            order[i] = pauses[i]
            last = pauses[i][1]
    pauses = order

    marks = sorted(set(pauses) | {0, n})
    for p, q in zip(marks, marks[1:]):
        r0 = pauses[p][1] if p in pauses else max(0.0, words[0]["start"])
        r1 = pauses[q][0] if q in pauses else min(total, words[-1]["end"] + 0.1)
        r1 = max(r1, r0 + 0.02)
        starts = [w["start"] for w in words[p:q]]
        tail = max(words[q - 1]["end"], starts[-1] + 0.05)
        if starts[-1] > r1 - 0.12 or (q - p > 1 and starts[1] < r0 + 0.04):  # drifted out of the speech: scale to fit
            k = (r1 - r0) / max(0.05, tail - starts[0])
            starts = [r0 + (t - starts[0]) * k for t in starts]
        edges = [r0]
        for j, t in enumerate(starts[1:], 1):
            nxt = starts[j + 1] if j + 1 < len(starts) else r1
            x = max((starts[j - 1] + t) / 2, t - 0.1, edges[-1] + 0.03)
            y = min((t + nxt) / 2, t + 0.1, r1 - 0.03)
            f, g = int(x / HOP), int(y / HOP)
            edges.append((f + int(np.argmin(db[f:g]))) * HOP if f < g <= len(db) else max(edges[-1], min(t, r1)))
        edges.append(r1)
        for w, a, b in zip(words[p:q], edges, edges[1:]):
            w["start"], w["end"] = round(float(a), 3), round(float(b), 3)
    return words


# ---------- what to cut ----------

def mark(words):
    """Tag each word with why it might go: filler, soft, retake or None."""
    for w in words:
        w["auto"] = "filler" if norm(w["text"]) in FILLERS else None

    live = [i for i, w in enumerate(words) if not w["auto"]]
    toks = [norm(words[i]["text"]) for i in live]
    p = 0
    while p < len(live):
        j = _restart(words, live, toks, p)
        if j:
            for k in range(live[p], live[j]):
                words[k]["auto"] = words[k]["auto"] or "retake"
            p = j
        else:
            p += 1

    for i in range(len(words)):
        for ph in SOFT_PHRASES:
            seg = words[i:i + len(ph)]
            if tuple(norm(w["text"]) for w in seg) != ph or any(w["auto"] for w in seg):
                continue
            # only when set off by commas or pauses: "it was, like, huge" but not "I like it"
            before = i == 0 or words[i - 1]["text"][-1] in ",.?!" or seg[0]["start"] - words[i - 1]["end"] > 0.2
            nxt = i + len(ph)
            after = seg[-1]["text"].endswith(",") or (nxt < len(words) and words[nxt]["start"] - seg[-1]["end"] > 0.2)
            if before and after:
                for w in seg:
                    w["auto"] = "soft"
    return words


def _restart(words, live, toks, p):
    """If the speaker starts over, return the position (in live) of the later take."""
    for j in range(min(len(live) - 1, p + 40), p, -1):
        if toks[j] != toks[p] or words[live[j]]["start"] - words[live[p]]["start"] > 30:
            continue
        span, n = j - p, 0
        while n < span and j + n < len(toks) and toks[p + n] == toks[j + n]:
            n += 1
        pause = words[live[j]]["start"] - words[live[j - 1]]["end"]
        if span == 1 and toks[p] in STUTTERS:
            return j
        if n == span and n >= 2 and pause >= 0.15:
            return j
        # abandoned attempt: most of it is said again, after a pause
        if n >= 3 and n / span >= 0.6 and pause >= 0.2:
            return j
    return None


def is_cut(w, s):
    if w.get("manual") is not None:
        return w["manual"]
    return bool(w["auto"]) and s[{"filler": "fillers", "soft": "soft", "retake": "retakes"}[w["auto"]]]


def plan(words, settings, duration, fps, kept_gaps=(), clip=None):
    """-> {segments: [[src_start, src_end]...], gaps, captions, duration}. Segments sit on the frame grid.

    clip = [first, last] word index limits the edit to one highlight."""
    s = {**DEFAULTS, **settings}
    kept_gaps, n = set(kept_gaps), len(words)
    first, last_word = clip or (0, n - 1)
    cut = [is_cut(w, s) or not first <= i <= last_word for i, w in enumerate(words)]
    trim, limit = s["pauses"], max(0.2, s["max_pause"])
    pad_in, pad_out = (0.08, 0.15) if trim else (1e9, 1e9)
    gaps, raw, cur, prev = [], [], None, None

    def gap(after, a, b):
        """True if this pause should be trimmed; records it for the UI."""
        if b - a <= limit:
            return False
        t = trim and after not in kept_gaps
        gaps.append({"after": after, "duration": round(b - a, 2), "trimmed": t})
        return t

    def close(p):
        if p == n - 1:
            t = gap(p, words[p]["end"], duration)
            cur[1] = min(duration, words[p]["end"] + (pad_out if t else 1e9))
        else:
            out = 0.15 if clip and p == last_word else pad_out
            cur[1] = min(words[p]["end"] + out, words[p + 1]["start"])
        raw.append(cur)

    for i in range(n):
        if cut[i]:
            continue
        w = words[i]
        if prev is not None and prev == i - 1:
            if gap(prev, words[prev]["end"], w["start"]):
                half = (words[prev]["end"] + w["start"]) / 2
                cur[1] = min(words[prev]["end"] + pad_out, half)
                raw.append(cur)
                cur = [max(w["start"] - pad_in, half), 0]
        else:
            if prev is not None:
                close(prev)
            if i == 0:
                t = gap(-1, 0, w["start"])
                cur = [max(0, w["start"] - pad_in) if t else 0, 0]
            else:
                lead = 0.08 if clip and i == first else pad_in
                cur = [max(w["start"] - lead, words[i - 1]["end"]), 0]
        prev = i
    if prev is not None:
        close(prev)

    frames, last = [], int(duration * fps)
    for a, b in raw:
        a, b = round(a * fps), min(round(b * fps), last)
        if frames and a <= frames[-1][1]:
            frames[-1][1] = max(b, frames[-1][1])
        elif b > a:
            frames.append([a, b])

    return {
        "frames": frames,
        "segments": [[a / fps, b / fps] for a, b in frames],
        "gaps": gaps,
        "cut": cut,
        "duration": sum(b - a for a, b in frames) / fps,
        "captions": captions(words, cut, frames, fps, s["caption"]),
    }


def captions(words, cut, frames, fps, style):
    if style not in STYLES:
        return []
    st, out, base, k = STYLES[style], [], 0, 0
    timed = []
    for w, c in zip(words, cut):
        if c or not w["text"].strip():
            continue
        m = (w["start"] + w["end"]) / 2 * fps
        while k < len(frames) and frames[k][1] <= m:
            base += frames[k][1] - frames[k][0]
            k += 1
        if k == len(frames):
            break
        a, b = frames[k]
        at = lambda t: (base + min(max(t * fps, a), b) - a) / fps
        timed.append({"text": w["text"], "start": at(w["start"]), "end": at(w["end"]), "src": (w["start"], w["end"])})
    group = []
    for i, w in enumerate(timed):
        group.append(w)
        nxt = timed[i + 1] if i + 1 < len(timed) else None
        length = sum(len(x["text"]) + 1 for x in group)
        if (nxt is None or w["text"][-1] in ".?!" or nxt["src"][0] - w["src"][1] > 0.35
                or len(group) >= st["words"] or length + len(nxt["text"]) > st["chars"]):
            out.append({"start": group[0]["start"], "end": group[-1]["end"],
                        "words": [{k: x[k] for k in ("text", "start", "end")} for x in group]})
            group = []
    for a, b in zip(out, out[1:]):  # hold on screen through short gaps, never overlap
        a["end"] = b["start"] if b["start"] - a["end"] < 0.35 else a["end"] + 0.15
    return out
