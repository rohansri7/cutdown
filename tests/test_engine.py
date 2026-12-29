import numpy as np
from app import engine


def W(text, gaps=None, dur=0.3):
    """Words 0.3s each, back to back, with extra silence before the indexes in gaps."""
    out, t = [], 0.0
    for i, x in enumerate(text.split()):
        t += (gaps or {}).get(i, 0)
        out.append({"text": x, "start": round(t, 3), "end": round(t + dur, 3)})
        t += dur
    return engine.mark(out)


def cut(ws, **s):
    return " ".join(w["text"] for w in ws if engine.is_cut(w, {**engine.DEFAULTS, **s}))


def test_fillers():
    assert cut(W("so um, this is uh good")) == "um, uh"


def test_abandoned_take_is_cut_and_last_one_kept():
    assert cut(W("the first thing you need is a good the first thing you need is a good mic", {8: 0.9})) == "the first thing you need is a good"
    ws = W("today we will try today we will today we will cook rice", {4: 1, 7: 1})
    assert cut(ws) == "today we will try today we will"


def test_filler_inside_retake():
    assert cut(W("open the big um open the big door", {4: .5})) == "open the big um"


def test_deliberate_repetition_is_kept():
    for s in ("that is really really good", "it goes on and on and on", "I want to go to the store and I want to go home", "had had enough", "no no no"):
        assert cut(W(s)) == "", s


def test_stutter():
    assert cut(W("I I think the the point")) == "I the"


def test_soft_only_when_set_off():
    assert cut(W("it was, like, huge"), soft=True) == "like,"
    assert cut(W("I like it and you know it"), soft=True) == ""
    assert cut(W("it was, like, huge")) == ""


def test_plan_invariants():
    rng = np.random.default_rng(1)
    for _ in range(200):
        n = int(rng.integers(1, 25))
        ws = W(" ".join(rng.choice(["um", "the", "cat", "sat", "you", "know"], n)), {int(i): float(rng.random() * 2) for i in range(n)})
        for w in ws:
            w["manual"] = [None, True, False][rng.integers(3)]
        dur = ws[-1]["end"] + float(rng.random() * 2)
        s = {"pauses": bool(rng.integers(2)), "max_pause": float(rng.uniform(.2, 1.5))}
        p = engine.plan(ws, s, dur, 30, [int(x) for x in rng.integers(-1, n, 2)])
        flat = [x for seg in p["frames"] for x in seg]
        assert flat == sorted(flat) and all(a < b for a, b in p["frames"])
        assert not flat or (flat[0] >= 0 and flat[-1] <= dur * 30)
        for w, c in zip(ws, p["cut"]):
            m = (w["start"] + w["end"]) / 2
            assert any(a <= m < b for a, b in p["segments"]) != c
        assert sum(len(c["words"]) for c in p["captions"]) == p["cut"].count(False)
        for a, b in zip(p["captions"], p["captions"][1:]):
            assert a["start"] < a["end"] <= b["start"] + 1e-6


def test_pause_trim_and_keep():
    ws = W("hello there friend", {1: 2.0})
    assert engine.plan(ws, {}, .9 + 2, 30)["duration"] < 1.3
    assert engine.plan(ws, {}, .9 + 2, 30, [0])["duration"] > 2.8
    assert engine.plan(ws, {"pauses": False}, .9 + 2, 30)["duration"] > 2.8


def test_everything_cut():
    ws = W("um uh")
    p = engine.plan(ws, {}, 1, 30)
    assert p["segments"] == [] and p["captions"] == [] and p["duration"] == 0


def test_refine_uses_real_silence_when_model_times_drift():
    db = np.full(600, -60.0)
    db[100:300] = -15  # speech 1.0-3.0
    db[450:550] = -15  # speech 4.5-5.5
    ws = [{"text": t, "start": a, "end": b} for t, a, b in
          [("one", .8, 1.4), ("two", 1.6, 2.4), ("three", 2.7, 3.5), ("four", 4.35, 5.0), ("five", 5.1, 5.7)]]
    r = engine.refine(ws, db, -40, 6.0)
    assert (r[0]["start"], r[2]["end"], r[3]["start"], r[4]["end"]) == (1.0, 3.0, 4.5, 5.5)
    assert all(w["end"] - w["start"] > .1 for w in r)
    assert all(a["end"] <= b["start"] for a, b in zip(r, r[1:]))


def test_export_sizes():
    from app.media import frame_size as f
    hd, uhd, small = ({"width": w, "height": h} for w, h in ((1920, 1080), (3840, 2160), (1280, 720)))
    assert f(hd, "original") == (1920, 1080) and f(uhd, "original") == (1920, 1080)
    assert f(uhd, "original", "4k") == (3840, 2160) and f(small, "original", "4k") == (1280, 720)
    assert f(small, "9:16") == (1080, 1920) and f(uhd, "9:16", "4k") == (1214, 2160)
