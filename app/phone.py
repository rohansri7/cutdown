"""Lets a paired phone on the same Wi-Fi use the app. This computer itself needs no code.

Off unless CUTDOWN_PHONE=1. A phone sends the 6-digit code once and gets a long random token to use after that.
"""
import hmac
import os
import secrets
import threading

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

ON = os.environ.get("CUTDOWN_PHONE") == "1"
MAX_WRONG = 10
router = APIRouter()
_lock = threading.Lock()
_code = f"{secrets.randbelow(10**6):06}"  # new every start
_wrong = 0
_token = None


def token(data):
    """Kept between restarts so a phone pairs only once."""
    global _token
    with _lock:
        if _token is None:
            f = data / "phone-token"
            if not f.exists():
                data.mkdir(parents=True, exist_ok=True)
                fd = os.open(f, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "w") as h:
                    h.write(secrets.token_urlsafe(32))
            _token = f.read_text().strip()
        return _token


def is_local(request):
    return bool(request.client) and request.client.host in ("127.0.0.1", "::1")


def guard(data):
    async def middleware(request: Request, call_next):
        if is_local(request) or (ON and request.url.path == "/api/pair" and request.method == "POST"):
            return await call_next(request)
        given = request.headers.get("authorization", "").removeprefix("Bearer ") or request.query_params.get("token", "")
        if ON and hmac.compare_digest(given.encode(), token(data).encode()):
            return await call_next(request)
        return JSONResponse({"detail": "This phone isn't connected. Enter the code shown on your computer."}, 401)
    return middleware


class Code(BaseModel):
    code: str


def add_routes(data):
    @router.get("/api/pair")
    def show(request: Request):
        # only the computer may see the code
        return {"code": _code if ON and is_local(request) else None}

    @router.post("/api/pair")
    def pair(c: Code):
        global _wrong
        if not ON:
            raise HTTPException(404, "Phone access is off.")
        with _lock:
            if _wrong >= MAX_WRONG:
                raise HTTPException(429, "Too many wrong codes. Restart Cutdown on your computer to get a new one.")
            if not hmac.compare_digest(c.code.strip().encode(), _code.encode()):
                _wrong += 1
                raise HTTPException(403, "That code isn't right. Check your computer and try again.")
            _wrong = 0
        return {"token": token(data)}
    return router
