from app import engine, highlights
from tests.test_engine import W

FILL = "we then moved along and it was okay for a while with it all being there."
STRONG = "Why do most people never finish? The biggest mistake costs three thousand dollars every single year because planning collapses early."


def talk():
    parts = ["Hey everyone welcome back to my channel."] + [FILL] * 4 + [STRONG] + [FILL] * 4 + ["Please subscribe and thanks for watching."]
    gaps, n = {}, 0
    for p in parts:
        gaps[n] = 1.0
        n += len(p.split())
    ws = W(" ".join(parts), gaps)
    for w in ws:
        w["auto"] = None  # the filler text repeats on purpose
    return ws


def find(ws, longest=30, cut=None):
    return highlights.find(ws, cut or [False] * len(ws), [0.5] * 500, ws[-1]["end"], longest)


def test_finds_the_strong_moment_and_skips_chatter():
    ws = talk()
    top = find(ws)[0]
    assert top["title"].startswith("Why do most people")
    for h in find(ws):
        said = " ".join(w["text"] for w in ws[h["first"]:h["last"] + 1])
        assert "subscribe" not in said and "welcome" not in said


def test_no_overlap_and_within_length():
    ws = talk()
    for longest in (30, 60):
        hs = sorted(find(ws, longest), key=lambda h: h["first"])
        assert hs and all(8 <= h["duration"] <= longest for h in hs)
        assert all(a["last"] < b["first"] for a, b in zip(hs, hs[1:]))
        for h in hs:
            real = engine.plan(ws, {}, ws[-1]["end"], 30, clip=[h["first"], h["last"]])["duration"]
            assert abs(real - h["duration"]) < 2


def test_never_starts_on_a_cut_word():
    ws = talk()
    cut = [i % 7 == 0 for i in range(len(ws))]
    assert all(not cut[h["first"]] and not cut[h["last"]] for h in find(ws, cut=cut))


def test_nothing_kept():
    assert find(W("a b"), cut=[True, True]) == []


def test_clip_limits_the_plan_even_with_pauses_kept():
    ws = W("one two three four five", {i: 2.0 for i in range(5)})
    for pauses in (True, False):
        p = engine.plan(ws, {"pauses": pauses}, 13, 30, clip=[1, 2])
        assert p["cut"] == [True, False, False, True, True]
        assert p["segments"][0][0] >= ws[1]["start"] - .12 and p["segments"][-1][1] <= ws[2]["end"] + .2
