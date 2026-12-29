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
    assert c.get("/", follow_redirects=False).headers["location"] == "/join"
    for path in ("/api/projects", "/api/pair", "/index.html", "/app.js", "/api/guests/x", "/api/projects?token=", "/api/projects?token=nope"):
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


def test_guests_see_only_their_own_projects(make, monkeypatch):
    mac, phone = make(True, "127.0.0.1")
    from app import main
    monkeypatch.setattr(main.jobs, "submit", lambda *a: None)
    new = lambda: TestClient(main.app, client=("192.168.1.9", 5000))
    mac.post("/api/projects?name=mine.mp4", content=b"x")
    a, b = new(), new()
    for c, name in ((a, "Asha"), (b, "  Dad ")):
        assert c.post("/api/pair", json={"code": phone._guest_code, "name": name, "browser": True}).json() == {"ok": True}
    pid = a.post("/api/projects?name=a.mp4", content=b"x").json()["id"]
    assert [p["name"] for p in a.get("/api/projects").json()] == ["a"]
    assert b.get("/api/projects").json() == []
    for method, path in (("GET", ""), ("PUT", ""), ("DELETE", ""), ("POST", "/export"), ("GET", "/export.mp4"), ("GET", "/proxy.mp4"), ("GET", "/highlights")):
        assert b.request(method, f"/api/projects/{pid}{path}").status_code == 404, path
    assert b.get(f"/api/projects/{pid}/").status_code == 404
    assert b.get(f"/api/projects/%2e%2e/{pid}").status_code == 404
    assert a.get(f"/api/projects/{pid}").status_code == 200
    seen = {p["name"]: p["by"] for p in mac.get("/api/projects").json()}
    assert seen == {"mine": None, "a": "Asha"}
    # the owner's own phone sees everything
    own = new()
    own.headers["Authorization"] = "Bearer " + own.post("/api/pair", json={"code": phone._code}).json()["token"]
    assert len(own.get("/api/projects").json()) == 2
    # guests can't see codes or manage people; the computer can
    assert a.get("/api/pair").json() == {"code": None}
    people = mac.get("/api/pair").json()["guests"]
    assert [g["name"] for g in people] == ["Asha", "Dad"]
    assert b.delete(f"/api/guests/{people[0]['id']}").status_code == 403
    assert mac.delete(f"/api/guests/{people[0]['id']}").status_code == 200
    assert a.get("/api/projects").status_code == 401 and b.get("/api/projects").status_code == 200


def test_join_page_loads_before_pairing(make):
    c, _ = make(True, "192.168.1.9")
    for path in ("/join", "/join.js", "/style.css", "/fonts/InstrumentSans.ttf"):
        assert c.get(path).status_code == 200, path
    off, _ = make(False, "192.168.1.9")
    assert off.get("/join").status_code == 401
