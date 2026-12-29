"""Finds moments that could stand alone as short clips. Rules only: no model, nothing leaves the machine."""
import re

import numpy as np

from .engine import norm

MAX_PAUSE = 0.23  # what a trimmed pause leaves behind, for estimating length
HOOKS = re.compile(
    r"\b(secrets?|mistakes?|never|nobody|no one|biggest|worst|best|stop|truth|actually|surpris\w+|crazy|insane|shock\w+|"
    r"here's (why|how|what|the)|this is (why|how)|how to|the reason|the problem|the key|most people|everyone thinks|"
    r"the (one|only|first) thing|changed my|i learned|i was wrong|turns out|imagine|what if|the difference|game changer|don't)\b", re.I)
NUMBER = re.compile(r"\d|\b(two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|billion|percent|half|double|twice)\b", re.I)
ASKS = re.compile(r"^(so |and |but )?(why|how|what|who|when|where|which|did you|do you|have you|are you|can you|is it|would you)\b", re.I)
WEAK = set("and but so because then or also it he she they that this those these which him her them anyway".split())
CHATTER = re.compile(r"\b(subscribe|like button|comment below|link in|sponsor\w*|welcome back|thanks for watching|see you (in|next)|hey (everyone|guys)|hi (everyone|guys)|hello everyone)\b", re.I)
STOP = set("about after again also because been before being could does doing from have having here into just like more most much only other over really said same should some such than that their them then there these they thing things this those through very want well were what when where which while will with would your you're it's that's going know".split())


def sentences(words, kept):
    out, cur = [], []
    for k, i in enumerate(kept):
        cur.append(i)
        nxt = kept[k + 1] if k + 1 < len(kept) else None
        pause = nxt is None or (nxt == i + 1 and words[nxt]["start"] - words[i]["end"] > 0.6 and len(cur) >= 3)
        if pause or words[i]["text"][-1] in ".?!" or len(cur) >= 45:
            out.append(cur)
            cur = []
    return out


def _z(x):
    x = np.asarray(x, float)
    return np.clip((x - x.mean()) / (x.std() or 1), -2, 2)


def find(words, cut, peaks, duration, longest=60, count=5):
    """Best non-overlapping moments, strongest first: [{first, last, title, duration, why}] (word indexes)."""
    kept = [i for i, c in enumerate(cut) if not c and words[i]["text"].strip()]
    sents = sentences(words, kept)
    if not sents:
        return []

    def level(w):
        a = int(w["start"] / duration * len(peaks))
        b = max(a + 1, int(w["end"] / duration * len(peaks)))
        part = peaks[a:b]
        return sum(part) / len(part) if part else 0

    text = [" ".join(words[i]["text"] for i in s) for s in sents]
    length, prev = [], None
    for s in sents:
        t = 0
        for i in s:
            gap = min(MAX_PAUSE, max(0, words[i]["start"] - words[prev]["end"])) if prev is not None else 0
            t += words[i]["end"] - words[i]["start"] + gap
            prev = i
        length.append(t)
    energy = _z([np.mean([level(words[i]) for i in s]) for s in sents])
    # specific, content-rich sentences beat padding
    rich = _z([len({n for i in s if len(n := norm(words[i]["text"])) > 3 and n not in STOP}) / max(4, len(s)) for s in sents])
    chatter = [bool(CHATTER.search(t)) for t in text]

    def opening(k):
        t, first, s, why = text[k], norm(words[sents[k][0]]["text"]), 0.0, []
        if t.endswith("?") or ASKS.match(t):
            s += 1.0
            why.append("Opens with a question")
        hits = len(HOOKS.findall(t))
        if hits:
            s += min(2, hits) * 0.9
            why.append("Strong opening line")
        if NUMBER.search(t):
            s += 0.5
            why.append("Specific numbers")
        if re.search(r"\byou(r|'re)?\b", t, re.I):
            s += 0.3
        if first in WEAK:  # leans on something said earlier
            s -= 1.2
        if k and words[sents[k][0]]["start"] - words[sents[k - 1][-1]]["end"] > 0.6:
            s += 0.3  # speaker paused, likely a new point
        return s, why

    found = []
    for a in range(len(sents)):
        hook, why = opening(a)
        total = 0
        for b in range(a, len(sents)):
            total += length[b]
            if total > longest:
                break
            if total < 10:
                continue
            w = np.array(length[a:b + 1])
            e, r = float(np.average(energy[a:b + 1], weights=w)), float(np.average(rich[a:b + 1], weights=w))
            score = 1.6 * hook + 0.7 * e + 0.7 * r - 1.5 * sum(chatter[a:b + 1]) + 0.5 * total / longest
            if words[sents[b][-1]]["text"][-1] in ".?!":
                score += 0.3
            if b + 1 == len(sents) or words[sents[b + 1][0]]["start"] - words[sents[b][-1]]["end"] > 0.6:
                score += 0.5  # ends where the speaker finished the point
            tags = why + (["Lively delivery"] if e > 0.5 else []) + (["Packed with detail"] if r > 0.5 else [])
            found.append((score, a, b, total, tags))

    picked = []
    for score, a, b, total, tags in sorted(found, key=lambda f: -f[0]):
        if len(picked) == count or (picked and score < 0.5):
            break
        if any(a <= q and b >= p for p, q, _ in picked):
            continue
        t = text[a].split()
        picked.append((a, b, {
            "first": sents[a][0], "last": sents[b][-1], "duration": round(total, 1),
            "title": " ".join(t[:10]).rstrip(",.") + ("…" if len(t) > 10 else ""), "why": tags[:3] or ["Stands on its own"]}))
    return [p for *_, p in picked]
