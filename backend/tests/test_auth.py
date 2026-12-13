"""Login protection of the shared instance."""
from conftest import TEST_PASSWORD, TEST_USER

from services import auth


def _login(c, user=TEST_USER, password=TEST_PASSWORD, ip=None):
    headers = {"CF-Connecting-IP": ip} if ip else None
    return c.post("/api/auth/login", json={"username": user, "password": password}, headers=headers)


def test_api_requires_login(anon):
    for url in ("/api/meta", "/api/lines", "/api/scenarios?line=HC1", "/api/jes/summary?line=HC1", "/api/jes/photos/1"):
        r = anon.get(url)
        assert r.status_code == 401, url
        assert r.get_json()["auth"] is False
    assert anon.post("/api/balance", json={"line": "HC1"}).status_code == 401
    assert anon.get("/api/auth/me").get_json() == {"user": None}
    # the interface itself loads (it shows the login page)
    assert anon.get("/").status_code == 200


def test_login_logout_cycle(anon, ctx):
    auth.reset_throttle()
    bad = _login(anon, password="faux")
    assert bad.status_code == 401
    assert "incorrect" in bad.get_json()["error"]
    assert _login(anon, user="AUTRE").status_code == 401
    assert anon.get("/api/meta").status_code == 401

    ok = _login(anon, user=f"  {TEST_USER.lower()} ")  # identifier: case and spaces ignored
    assert ok.status_code == 200 and ok.get_json() == {"user": TEST_USER}
    cookie = ok.headers.get("Set-Cookie", "")
    assert "HttpOnly" in cookie and "SameSite=Lax" in cookie
    assert anon.get("/api/auth/me").get_json() == {"user": TEST_USER}
    assert anon.get("/api/meta").status_code == 200

    assert anon.post("/api/auth/logout").status_code == 200
    assert anon.get("/api/meta").status_code == 401


def test_password_is_case_sensitive(anon, ctx):
    auth.reset_throttle()
    assert _login(anon, password=TEST_PASSWORD.upper()).status_code == 401
    auth.reset_throttle()


def test_repeated_failures_are_throttled_per_address(app, anon, ctx):
    auth.reset_throttle()
    limit = app.config["AUTH_FAIL_LIMIT"]
    try:
        for _ in range(limit):
            assert _login(anon, password="faux", ip="203.0.113.7").status_code == 401
        locked = _login(anon, ip="203.0.113.7")  # even the right password is refused while locked
        assert locked.status_code == 429
        assert "Réessayez" in locked.get_json()["error"]
        assert _login(anon, ip="198.51.100.9").status_code == 200  # other visitors are not affected
    finally:
        auth.reset_throttle()


def test_sessions_end_when_credentials_change(app, client):
    assert client.get("/api/meta").status_code == 200
    old = app.config["AUTH_PASSWORD_HASH"]
    try:
        app.config["AUTH_PASSWORD_HASH"] = old + "x"
        assert client.get("/api/meta").status_code == 401
    finally:
        app.config["AUTH_PASSWORD_HASH"] = old
    assert client.get("/api/meta").status_code == 200


def test_security_headers(client):
    r = client.get("/api/meta")
    assert r.headers["X-Frame-Options"] == "DENY"
    assert r.headers["X-Content-Type-Options"] == "nosniff"
    assert r.headers["Cache-Control"] == "no-store"
    assert "Access-Control-Allow-Origin" not in r.headers


def test_secure_cookie_over_https(anon, ctx):
    auth.reset_throttle()
    r = anon.post("/api/auth/login", json={"username": TEST_USER, "password": TEST_PASSWORD},
                  base_url="https://localhost")
    assert r.status_code == 200
    assert "Secure" in r.headers.get("Set-Cookie", "")
