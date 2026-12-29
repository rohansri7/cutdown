"""Lets other devices on the same Wi-Fi use the app. This computer itself needs no code.

Off unless CUTDOWN_PHONE=1. There are two 6-digit codes, new at every start:
  owner code  - the owner's own phone. Sees every project.
  guest code  - family and friends. Each person sees only the projects they add.
A device sends a code once and gets a long random token to use after that.
"""
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import socket
import threading

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, Field

ON = os.environ.get("CUTDOWN_PHONE") == "1"
PORT = os.environ.get("CUTDOWN_PORT", "8000")
COOKIE = "cutdown"
MAX_WRONG = 10
OPEN = re.compile(r"/join|/join\.js|/style\.css|/fonts/[\w.-]+")  # all an unknown device can load
router = APIRouter()
_lock = threading.RLock()
_code, _guest_code = (f"{n:06}" for n in secrets.SystemRandom().sample(range(10**6), 2))  # never equal
_wrong = 0
_token = None


def _write_private(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as h:
        h.write(text)
    tmp.replace(path)


def token(data):
    """The owner's token. Kept between restarts so a phone pairs only once."""
    global _token
    with _lock:
        if _token is None:
            f = data / "phone-token"
            if not f.exists():
                _write_private(f, secrets.token_urlsafe(32))
            _token = f.read_text().strip()
        return _token


def guests(data):
    """{hash of token: {id, name}}. Only hashes are stored."""
    with _lock:
        f = data / "guests.json"
        return json.loads(f.read_text()) if f.exists() else {}


def _hash(t):
    return hashlib.sha256(t.encode()).hexdigest()


def is_local(request):
    return bool(request.client) and request.client.host in ("127.0.0.1", "::1")


def guard(data, owner_of):
    """Every request passes here, so no route can forget to check who is asking."""
    async def middleware(request: Request, call_next):
        path = request.url.path
        request.state.guest = None
        allowed = is_local(request)
        if not allowed and ON:
            given = request.headers.get("authorization", "").removeprefix("Bearer ") or request.query_params.get("token") or request.cookies.get(COOKIE, "")
            if given and hmac.compare_digest(given.encode(), token(data).encode()):
                allowed = True
            elif given and (g := guests(data).get(_hash(given))):
                m = re.match(r"/api/projects/([^/]+)", path)
                if m and owner_of(m[1]) != g["id"]:
                    return JSONResponse({"detail": "That project doesn't exist."}, 404)
                request.state.guest = g
                allowed = True
            elif (path == "/api/pair" and request.method == "POST") or (request.method == "GET" and OPEN.fullmatch(path)):
                allowed = True
            elif request.method == "GET" and path == "/":
                return RedirectResponse("/join", 303)
        if not allowed:
            return JSONResponse({"detail": "This device isn't connected. Enter the code shown on the computer running Cutdown."}, 401)
        response = await call_next(request)
        if not path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-cache"  # pick up new versions straight away
        return response
    return middleware


def address():
    """This computer's address on the Wi-Fi, or None. Connecting a UDP socket sends nothing."""
    ip = "0."
    for target in ("8.8.8.8", "10.254.254.254"):  # the second works without internet
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            try:
                s.connect((target, 9))
                ip = s.getsockname()[0]
                break
            except OSError:
                continue
    return None if ip.startswith(("127.", "0.")) else f"http://{ip}:{PORT}"


def qr(text):
    import segno
    out = io.BytesIO()
    segno.make(text, error="m").save(out, kind="svg", scale=5, border=3, dark="#17211d", light="#ffffff", xmldecl=False)
    return out.getvalue().decode()


class Code(BaseModel):
    code: str = Field(max_length=20)
    name: str = Field("", max_length=40)
    browser: bool = False


def add_routes(data):
    def local_only(request):
        if not is_local(request):
            raise HTTPException(403, "Only the computer running Cutdown can do that.")

    @router.get("/api/pair")
    def show(request: Request):
        if not ON or not is_local(request):  # only the computer may see the codes
            return {"code": None}
        link = address()
        return {"code": _code, "guest_code": _guest_code, "link": link, "qr": qr(f"{link}/join#{_guest_code}") if link else None,
                "guests": list(guests(data).values())}

    @router.post("/api/pair")
    def pair(c: Code, response: Response):
        global _wrong
        if not ON:
            raise HTTPException(404, "Phone access is off.")
        with _lock:
            if _wrong >= MAX_WRONG:
                raise HTTPException(429, "Too many wrong codes. Restart Cutdown on the computer to get a new one.")
            given = c.code.strip().encode()
            if hmac.compare_digest(given, _code.encode()):
                t = token(data)
            elif hmac.compare_digest(given, _guest_code.encode()):
                t = secrets.token_urlsafe(32)
                name = " ".join(c.name.split()) or "Guest"
                _write_private(data / "guests.json", json.dumps({**guests(data), _hash(t): {"id": secrets.token_hex(8), "name": name}}))
            else:
                _wrong += 1
                raise HTTPException(403, "That code isn't right. Check the computer and try again.")
            _wrong = 0
        if c.browser:
            response.set_cookie(COOKIE, t, max_age=180 * 86400, httponly=True, samesite="lax")
            return {"ok": True}
        return {"token": t}

    @router.delete("/api/guests/{gid}")
    def remove(gid: str, request: Request):
        local_only(request)
        with _lock:
            _write_private(data / "guests.json", json.dumps({h: g for h, g in guests(data).items() if g["id"] != gid}))
        return {"ok": True}
    return router
