import importlib

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def make(monkeypatch, tmp_path):
    def f(on, host):
        monkeypatch.setenv("CUTDOWN_DATA", str(tmp_path))
        monkeypatch.setenv("CUTDOWN_PHONE", "1" if on else "0")
        from app import main, phone
        importlib.reload(phone)
        importlib.reload(main)
        tmp_path.mkdir(exist_ok=True)
        return TestClient(main.app, client=(host, 5000)), phone
    return f


def test_computer_needs_no_code(make):
    c, _ = make(False, "127.0.0.1")
    assert c.get("/api/projects").status_code == 200
    assert c.get("/api/pair").json() == {"code": None}


def test_phone_is_shut_out_until_paired(make):
    c, phone = make(True, "192.168.1.9")
    for path in ("/api/projects", "/api/pair", "/", "/app.js", "/api/projects?token=", "/api/projects?token=nope"):
        assert c.get(path).status_code == 401, path
    assert c.post("/api/pair", json={"code": "x"}).status_code == 403
    token = c.post("/api/pair", json={"code": phone._code}).json()["token"]
    assert c.get("/api/projects", headers={"Authorization": f"Bearer {token}"}).status_code == 200
    assert c.get(f"/api/projects?token={token}").status_code == 200


def test_guessing_is_limited(make):
    c, phone = make(True, "192.168.1.9")
    for _ in range(10):
        c.post("/api/pair", json={"code": "wrong"})
    assert c.post("/api/pair", json={"code": phone._code}).status_code == 429


def test_phone_mode_off_blocks_everything_remote(make):
    c, phone = make(False, "192.168.1.9")
    assert c.post("/api/pair", json={"code": phone._code}).status_code == 401
