"""Everything that touches ffmpeg or the speech model."""
import json
import os
import re
import subprocess
import threading
import wave
from pathlib import Path

import numpy as np

from . import engine

ROOT = Path(__file__).resolve().parent.parent
FONTS = ROOT / "static" / "fonts"
MODEL = Path(os.environ.get("CUTDOWN_MODEL", ROOT / "models" / "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8"))
# libass sizes a font by its ascent+descent box; CSS sizes it by the em. Poppins' box is 1.762 em (OS/2 win metrics).
ASS_EM = 1.762

_rec, _rec_lock = None, threading.Lock()


class MediaError(Exception):
    """Message is safe to show to the user."""


def run(args, total=None, progress=None, cwd=None):
    """Run ffmpeg, reporting 0..1 progress. Raises MediaError on failure."""
    p = subprocess.Popen(["ffmpeg", "-y", "-hide_banner", "-nostats", "-loglevel", "error", "-progress", "pipe:1", *map(str, args)],
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL, text=True, cwd=cwd)
    err = []
    t = threading.Thread(target=lambda: err.extend(p.stderr))
    t.start()
    for line in p.stdout:
        m = re.match(r"out_time_us=(\d+)", line)
        if m and total and progress:
            progress(min(1.0, int(m[1]) / 1e6 / total))
    p.wait()
    t.join()
    if p.returncode:
        print("ffmpeg failed:", "".join(err)[-2000:])
        raise MediaError("ffmpeg could not process this video: " + (err[-1].strip() if err else "unknown error"))


def probe(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)],
                       capture_output=True, text=True)
    try:
        info = json.loads(r.stdout)
    except ValueError:
        info = {}
    streams = info.get("streams", [])
    v = next((x for x in streams if x["codec_type"] == "video" and not x.get("disposition", {}).get("attached_pic")), None)
    if not v:
        raise MediaError("That file isn't a video ffmpeg can read.")
    if not any(x["codec_type"] == "audio" for x in streams):
        raise MediaError("This video has no audio track, so there is no speech to edit.")
    w, h = v["width"], v["height"]
    rot = next((abs(int(float(d["rotation"]))) for d in v.get("side_data_list", []) if "rotation" in d), 0)
    if rot in (90, 270):
        w, h = h, w
    num, den = (int(x) for x in v.get("avg_frame_rate", "0/0").split("/"))
    fps = num / den if num and den else 30
    # constant, sane frame rate: phones and screen recorders are often variable
    fps = min((24, 25, 30, 50, 60), key=lambda f: abs(f - fps)) if 20 <= fps <= 70 else 30
    return {"width": w, "height": h, "fps": fps, "stream": v["index"],
            "hdr": v.get("color_transfer") in ("arib-std-b67", "smpte2084")}


def _sdr(info):
    if not info["hdr"]:
        return ""
    return "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,"


def make_proxy(src, info, dst, total, progress):
    """A small H.264 copy: plays in every browser (iPhone HEVC doesn't) and seeks fast."""
    run(["-i", src, "-map", f"0:{info['stream']}", "-map", "0:a:0", "-vf",
         f"fps={info['fps']}:start_time=0,scale='if(gt(iw,ih),-2,min(540,iw))':'if(gt(iw,ih),min(540,ih),-2)',scale=trunc(iw/2)*2:trunc(ih/2)*2,{_sdr(info)}format=yuv420p",
         "-af", "aresample=async=1:first_pts=0", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "26", "-g", "15",
         "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-movflags", "+faststart", dst], total, progress)


def extract_audio(src, dst, sr=48000, ch=2):
    run(["-i", src, "-map", "0:a:0", "-vn", "-af", "aresample=async=1:first_pts=0", "-ar", sr, "-ac", ch, "-c:a", "pcm_s16le", dst])


def read_wav(path):
    with wave.open(str(path)) as w:
        a = np.frombuffer(w.readframes(w.getnframes()), "<i2").reshape(-1, w.getnchannels())
        return a, w.getframerate()


def recognizer():
    global _rec
    with _rec_lock:
        if _rec is None:
            if not (MODEL / "tokens.txt").exists():
                raise MediaError("The speech model is missing. Run ./setup.sh first.")
            import sherpa_onnx
            f = {k: str(next(MODEL.glob(f"{k}*.onnx"))) for k in ("encoder", "decoder", "joiner")}
            _rec = sherpa_onnx.OfflineRecognizer.from_transducer(
                **f, tokens=str(MODEL / "tokens.txt"), num_threads=min(4, os.cpu_count() or 1), model_type="nemo_transducer")
        return _rec


def transcribe(wav16, progress):
    a, sr = read_wav(wav16)
    x = a[:, 0].astype("float32") / 32768
    total = len(x) / sr
    db = engine.loudness(x, sr)
    thr = engine.threshold(db)
    rec, words = recognizer(), []
    parts = engine.chunks(db, thr, total)
    for i, (s, e) in enumerate(parts):
        st = rec.create_stream()
        st.accept_waveform(sr, x[int(s * sr):int(e * sr)])
        rec.decode_stream(st)
        words += engine.tokens_to_words(st.result.tokens, st.result.timestamps, st.result.durations, s)
        progress((i + 1) / len(parts))
    words = engine.mark(engine.refine(words, db, thr, total))
    n = min(2000, len(db))
    edges = np.linspace(0, len(db), n + 1).astype(int)
    peaks = [float(db[a:b].max()) for a, b in zip(edges, edges[1:])]
    lo, hi = min(peaks), max(peaks)
    return words, [round((p - lo) / ((hi - lo) or 1), 2) for p in peaks], total


# ---------- export ----------

def frame_size(info, aspect, size="1080"):
    w, h = info["width"], info["height"]
    if aspect != "original":
        a, b = map(int, aspect.split(":"))
        w, h = (h * a / b, h) if w / h > a / b else (w, w * b / a)
    # chosen shapes come out at 1080 or more, as social apps expect; nothing is enlarged past that
    short = min(w, h)
    target = min(short, 2160 if size == "4k" else 1080)
    if aspect != "original":
        target = max(target, 1080)
    k = target / short
    return int(w * k / 2) * 2, int(h * k / 2) * 2


def _stamp(t):
    c = max(0, round(t * 100))
    return f"{c // 360000}:{c // 6000 % 60:02}:{c // 100 % 60:02}.{c % 100:02}"


def _bgr(hex_):
    return f"&H00{hex_[5:7]}{hex_[3:5]}{hex_[1:3]}".upper()


def make_ass(caps, settings, w, h):
    st, short = engine.STYLES[settings["caption"]], min(w, h)
    size, accent = st["size"] * short, _bgr(settings["accent"])
    edge = size * (0.22 if st["box"] else 0.11)
    border = 3 if st["box"] else 1
    outline = "&H00151515" if st["box"] else "&H00000000"
    lines = [
        "[Script Info]", "ScriptType: v4.00+", f"PlayResX: {w}", f"PlayResY: {h}", "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: C,Poppins ExtraBold,{size * ASS_EM:.1f},&H00FFFFFF,&H00FFFFFF,{outline},&H00000000,0,0,0,0,100,100,0,0,{border},{edge:.1f},0,5,{w * 0.06:.0f},{w * 0.06:.0f},0,1",
        "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"]
    pos = f"{{\\pos({w / 2:.0f},{h * settings['caption_y']:.0f})}}"
    for c in caps:
        txt = [re.sub(r"[{}\\\r\n]", "", x["text"]) for x in c["words"]]
        if st["upper"]:
            txt = [t.upper() for t in txt]
        if not st["highlight"]:
            spans = [(c["start"], c["end"], None)]
        else:
            starts = [c["start"]] + [x["start"] for x in c["words"][1:]] + [c["end"]]
            spans = [(a, b, i) for i, (a, b) in enumerate(zip(starts, starts[1:]))]
        for a, b, hot in spans:
            if _stamp(a) == _stamp(b):
                continue
            body = f"{{\\fsp{size * 0.12:.1f}}} {{\\fsp0}}".join(f"{{\\c{accent}}}{t}{{\\c&H00FFFFFF}}" if i == hot else t for i, t in enumerate(txt))
            lines.append(f"Dialogue: 0,{_stamp(a)},{_stamp(b)},C,,0,0,0,,{pos}{body}")
    return "\n".join(lines) + "\n"


def splice_audio(src_wav, frames, fps, dst):
    """Cut audio sample-accurately, with 5ms fades so joins don't click."""
    a, sr = read_wav(src_wav)
    n = int(sr * 0.005)
    ramp = np.linspace(0, 1, n, dtype="float32")[:, None]
    with wave.open(str(dst), "wb") as w:
        w.setnchannels(a.shape[1]); w.setsampwidth(2); w.setframerate(sr)
        for f0, f1 in frames:
            i, j = round(f0 * sr / fps), round(f1 * sr / fps)
            seg = np.zeros((j - i, a.shape[1]), "float32")
            part = a[i:j]
            seg[:len(part)] = part
            seg[:n] *= ramp
            seg[-n:] *= ramp[::-1]
            w.writeframes(seg.astype("<i2").tobytes())


def export(src, info, p, settings, work, dst, progress):
    frames, fps = p["frames"], info["fps"]
    if not frames:
        raise MediaError("Everything is cut. Keep at least one word before exporting.")
    w, h = frame_size(info, settings["aspect"], settings.get("size", "1080"))
    full, cut = work / "full.wav", work / "cut.wav"
    try:
        extract_audio(src, full)
        splice_audio(full, frames, fps, cut)
        keep = "+".join(f"between(n,{a},{b - 1})" for a, b in frames)
        vf = [f"fps={fps}:start_time=0", f"select='{keep}'", f"setpts=N/{fps}/TB"]
        vf += [f"scale={w}:{h}:force_original_aspect_ratio=increase:flags=bicubic",
               f"crop={w}:{h}:(iw-ow)*{settings['focus']}:(ih-oh)/2", "setsar=1"]
        if info["hdr"]:
            vf.append(_sdr(info).rstrip(","))
        if settings["punch"] and len(frames) > 1:
            pos, odd = 0, []
            for i, (a, b) in enumerate(frames):
                if i % 2:
                    odd.append(f"between(on,{pos},{pos + b - a - 1})")
                pos += b - a
            vf.append(f"zoompan=z='1+0.12*({'+'.join(odd)})':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)*0.4':d=1:s={w}x{h}:fps={fps}")
        if p["captions"]:
            (work / "captions.ass").write_text(make_ass(p["captions"], settings, w, h), encoding="utf-8")
            os.makedirs(work / "fonts", exist_ok=True)
            (work / "fonts" / "Poppins-ExtraBold.ttf").write_bytes((FONTS / "Poppins-ExtraBold.ttf").read_bytes())
            vf.append("ass=captions.ass:fontsdir=fonts")  # relative paths: nothing to escape
        vf.append("format=yuv420p")
        af = ["-af", "highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11"] if settings["level"] else []
        tmp = work / "export.part.mp4"
        run(["-i", Path(src).resolve(), "-i", "cut.wav", "-map", f"0:{info['stream']}", "-map", "1:a", "-vf", ",".join(vf), *af,
             "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-ar", "48000", "-c:a", "aac", "-b:a", "192k",
             "-movflags", "+faststart", tmp.resolve()], p["duration"], progress, cwd=work)
        tmp.replace(dst)
    finally:
        full.unlink(missing_ok=True)
        cut.unlink(missing_ok=True)
