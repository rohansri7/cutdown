import json
import os
import re
import shutil
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from . import engine, highlights, media, phone

DATA = Path(os.environ.get("CUTDOWN_DATA", media.ROOT / "data"))
MAX_BYTES = int(float(os.environ.get("CUTDOWN_MAX_GB", 8)) * 1e9)
jobs = ThreadPoolExecutor(max_workers=1)  # one heavy job at a time
lock = threading.RLock()
live = {}  # id -> progress, kept in memory so it isn't written to disk constantly


@asynccontextmanager
async def lifespan(_):
    DATA.mkdir(parents=True, exist_ok=True)
    for d in DATA.iterdir():  # pick up work interrupted by a restart
        if (d / "project.json").exists():
            p = load(d.name)
            if p["status"] == "processing":
                jobs.submit(process, d.name)
            if p["export"]["status"] == "running":
                update(d.name, export={"status": "none"})
    yield
    jobs.shutdown(wait=False, cancel_futures=True)


app = FastAPI(title="Cutdown", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


def owner_of(pid):
    try:
        return load(pid).get("owner")
    except HTTPException:
        return None


app.middleware("http")(phone.guard(DATA, owner_of))
app.include_router(phone.add_routes(DATA))


def folder(pid):
    if not re.fullmatch(r"[0-9a-f]{32}", pid) or not (DATA / pid / "project.json").exists():
        raise HTTPException(404, "That project doesn't exist.")
    return DATA / pid


def load(pid):
    with lock:
        return json.loads((folder(pid) / "project.json").read_text())


def save(p):
    d = DATA / p["id"]
    tmp = d / "project.tmp"
    tmp.write_text(json.dumps(p))
    tmp.replace(d / "project.json")


def update(pid, **kw):
    with lock:
        p = load(pid)
        p.update(kw)
        save(p)
        return p


def source(pid):
    return next(folder(pid).glob("source.*"))


def step(pid, label, lo=0.0, hi=1.0):
    def f(x):
        live[pid] = {"step": label, "progress": round(lo + (hi - lo) * x, 3)}
    f(0)
    return f


def process(pid):
    try:
        d, src = folder(pid), source(pid)
        step(pid, "Reading video")
        info = media.probe(src)
        wav = d / "speech.wav"
        media.extract_audio(src, wav, 16000, 1)
        length = wav.stat().st_size / 32000
        words, peaks, _ = media.transcribe(wav, step(pid, "Transcribing", 0.05, 0.6))
        wav.unlink()
        if not words:
            raise media.MediaError("No speech found in this video.")
        media.make_proxy(src, info, d / "proxy.mp4", length, step(pid, "Preparing preview", 0.6, 1))
        update(pid, status="ready", info=info, words=words, peaks=peaks, duration=length)
    except HTTPException:
        pass  # deleted while queued
    except Exception as e:
        fail(pid, e, "status")
    finally:
        live.pop(pid, None)


def fail(pid, e, where):
    if not isinstance(e, media.MediaError):
        import traceback
        traceback.print_exc()
    msg = str(e) if isinstance(e, media.MediaError) else "Something went wrong. The server log has the details."
    try:
        if where == "status":
            update(pid, status="failed", error=msg)
        else:
            update(pid, export={"status": "failed", "error": msg})
    except HTTPException:
        pass


def plan_for(p):
    return engine.plan(p["words"], p["settings"], p["duration"], p["info"]["fps"], p["kept_gaps"], p.get("clip"))


def public(p):
    out = {**p, "live": live.get(p["id"])}
    if p["status"] == "ready":
        out["plan"] = plan_for(p)
        out["styles"] = engine.STYLES
    return out


@app.post("/api/projects")
async def create(request: Request, name: str = "Recording.webm"):
    pid = uuid.uuid4().hex
    d = DATA / pid
    d.mkdir(parents=True)
    ext = re.sub(r"[^a-z0-9]", "", Path(name).suffix.lower())[:5] or "mp4"
    size = 0
    try:
        with open(d / f"source.{ext}", "wb") as f:
            async for chunk in request.stream():
                size += len(chunk)
                if size > MAX_BYTES:
                    raise HTTPException(413, f"That file is over the {MAX_BYTES / 1e9:.0f} GB limit.")
                await run_in_threadpool(f.write, chunk)
        if not size:
            raise HTTPException(400, "The upload was empty.")
    except BaseException:
        shutil.rmtree(d, ignore_errors=True)
        raise
    guest = request.state.guest or {}
    save({"id": pid, "owner": guest.get("id"), "by": guest.get("name"), "name": Path(name).stem[:120] or "Untitled", "created": time.time(), "status": "processing",
          "settings": engine.DEFAULTS, "kept_gaps": [], "export": {"status": "none"}})
    live[pid] = {"step": "Waiting to start", "progress": 0}
    jobs.submit(process, pid)
    return {"id": pid}


@app.get("/api/projects")
def index(request: Request):
    guest, out = request.state.guest, []
    for d in DATA.iterdir():
        if (d / "project.json").exists():
            p = load(d.name)
            if guest and p.get("owner") != guest["id"]:
                continue
            out.append({**{k: p.get(k) for k in ("id", "name", "by", "created", "status", "duration", "error")}, "live": live.get(d.name)})
    return sorted(out, key=lambda p: -p["created"])


@app.get("/api/projects/{pid}")
def get(pid: str):
    return public(load(pid))


@app.delete("/api/projects/{pid}")
def delete(pid: str):
    with lock:
        shutil.rmtree(folder(pid))
    return {"ok": True}


class Settings(BaseModel):
    pauses: bool
    max_pause: float = Field(ge=0.2, le=3)
    fillers: bool
    soft: bool
    retakes: bool
    aspect: Literal["original", "9:16", "1:1", "4:5", "16:9"]
    focus: float = Field(ge=0, le=1)
    punch: bool
    level: bool
    size: Literal["1080", "4k"] = "1080"
    caption: Literal["none", "bold", "clean", "box"]
    caption_y: float = Field(ge=0.08, le=0.92)
    accent: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")


class Edit(BaseModel):
    settings: Settings
    manual: dict[int, bool]  # word index -> cut?
    text: dict[int, str]  # word index -> corrected text
    kept_gaps: list[int]
    clip: tuple[int, int] | None = None  # first and last word of the chosen highlight


@app.put("/api/projects/{pid}")
def edit(pid: str, e: Edit):
    with lock:
        p = load(pid)
        if p["status"] != "ready":
            raise HTTPException(409, "This project isn't ready yet.")
        if e.clip and not 0 <= e.clip[0] <= e.clip[1] < len(p["words"]):
            raise HTTPException(422, "That highlight is outside the video.")
        for i, w in enumerate(p["words"]):
            w["manual"] = e.manual.get(i)
            t = " ".join(e.text.get(i, "").split())[:60]
            if t and t != w["text"]:
                w.setdefault("heard", w["text"])
                w["text"] = t
        p["settings"], p["kept_gaps"], p["clip"] = e.settings.model_dump(), e.kept_gaps, e.clip
        save(p)
    return plan_for(p)


@app.get("/api/projects/{pid}/highlights")
def find_highlights(pid: str, longest: Literal["30", "60", "90"] = "60"):
    p = load(pid)
    if p["status"] != "ready":
        raise HTTPException(409, "This project isn't ready yet.")
    whole = engine.plan(p["words"], p["settings"], p["duration"], p["info"]["fps"], p["kept_gaps"])
    if whole["duration"] <= int(longest):
        return {"short": True, "found": []}
    return {"short": False, "found": highlights.find(p["words"], whole["cut"], p["peaks"], p["duration"], int(longest))}


@app.post("/api/projects/{pid}/export")
def start_export(pid: str):
    with lock:
        p = load(pid)
        if p["status"] != "ready":
            raise HTTPException(409, "This project isn't ready yet.")
        if p["export"]["status"] == "running":
            return {"ok": True}
        update(pid, export={"status": "running"})
    live[pid] = {"step": "Waiting to start", "progress": 0}

    def job():
        try:
            d = folder(pid)
            media.export(source(pid), p["info"], plan_for(p), p["settings"], d, d / "export.mp4", step(pid, "Exporting"))
            update(pid, export={"status": "done", "at": time.time(), "clip": bool(p.get("clip"))})
        except Exception as err:
            fail(pid, err, "export")
        finally:
            live.pop(pid, None)
    jobs.submit(job)
    return {"ok": True}


@app.get("/api/projects/{pid}/proxy.mp4")
def proxy(pid: str):
    return FileResponse(folder(pid) / "proxy.mp4")


@app.get("/api/projects/{pid}/export.mp4")
def download(pid: str):
    f = folder(pid) / "export.mp4"
    if not f.exists():
        raise HTTPException(404, "Nothing has been exported yet.")
    return FileResponse(f, filename=load(pid)["name"] + (" - highlight.mp4" if load(pid)["export"].get("clip") else " - cut.mp4"), headers={"Cache-Control": "no-store"})


@app.get("/join")
def join():
    return FileResponse(media.ROOT / "static" / "join.html")


app.mount("/", StaticFiles(directory=media.ROOT / "static", html=True))
