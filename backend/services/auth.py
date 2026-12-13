"""Access control for a shared EquiLigne instance: one account, session cookie, login throttling.

Credentials come from the configuration (AUTH_USERNAME / AUTH_PASSWORD_HASH), overridden by the file
written by ``set_password.py`` (AUTH_FILE) and then by the environment (EQUILIGNE_USER + EQUILIGNE_PASSWORD).
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import threading
import time

from flask import Flask, current_app, request, session
from flask.sessions import SecureCookieSessionInterface
from werkzeug.security import check_password_hash, generate_password_hash

LOOPBACK = {"127.0.0.1", "::1"}

_lock = threading.Lock()
_failures: dict[str, list[float]] = {}


class _SessionInterface(SecureCookieSessionInterface):
    """Marks the cookie Secure when the browser reached the app over HTTPS (Cloudflare tunnel)."""

    def get_cookie_secure(self, app):
        if super().get_cookie_secure(app):
            return True
        try:
            return bool(request.is_secure)
        except RuntimeError:  # outside a request
            return False


def _load_secret_key(path: str) -> str:
    """Random key generated once and kept in the instance folder, so sessions survive restarts."""
    try:
        with open(path, encoding="utf-8") as fh:
            key = fh.read().strip()
        if len(key) >= 32:
            return key
    except OSError:
        pass
    key = secrets.token_hex(32)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(key)
    return key


def configure(app: Flask) -> None:
    cfg = app.config
    if not cfg.get("SECRET_KEY"):
        cfg["SECRET_KEY"] = os.environ.get("EQUILIGNE_SECRET_KEY") or _load_secret_key(cfg["SECRET_KEY_FILE"])
    path = cfg.get("AUTH_FILE")
    if path and os.path.isfile(path):
        try:
            with open(path, encoding="utf-8") as fh:
                data = json.load(fh)
            if data.get("username") and data.get("password_hash"):
                cfg["AUTH_USERNAME"] = str(data["username"])
                cfg["AUTH_PASSWORD_HASH"] = str(data["password_hash"])
        except (OSError, ValueError) as exc:
            app.logger.warning("Fichier d'identifiants illisible (%s) : identifiants par défaut utilisés", exc)
    if os.environ.get("EQUILIGNE_USER") and os.environ.get("EQUILIGNE_PASSWORD"):
        cfg["AUTH_USERNAME"] = os.environ["EQUILIGNE_USER"]
        cfg["AUTH_PASSWORD_HASH"] = generate_password_hash(os.environ["EQUILIGNE_PASSWORD"])
    app.session_interface = _SessionInterface()


# ------------------------------------------------------------------------------------ identity
def _norm_user(value: str) -> str:
    return (value or "").strip().upper()


def fingerprint() -> str:
    """Changes whenever the account changes, which invalidates sessions opened with the old one."""
    cfg = current_app.config
    raw = f"{_norm_user(cfg.get('AUTH_USERNAME'))}\n{cfg.get('AUTH_PASSWORD_HASH')}".encode()
    return hashlib.sha256(raw).hexdigest()[:16]


def current_user() -> str | None:
    cfg = current_app.config
    if not cfg.get("AUTH_ENABLED", True):
        return cfg.get("AUTH_USERNAME") or "local"
    user = session.get("user")
    if user and session.get("fp") == fingerprint():
        return user
    return None


def verify(username: str, password: str) -> bool:
    cfg = current_app.config
    user_ok = hmac.compare_digest(_norm_user(username).encode(), _norm_user(cfg.get("AUTH_USERNAME")).encode())
    pw_hash = str(cfg.get("AUTH_PASSWORD_HASH") or "")
    try:
        # the hash is always checked, so a wrong user name costs the same time as a wrong password
        pw_ok = bool(pw_hash) and check_password_hash(pw_hash, password)
    except (ValueError, TypeError):
        pw_ok = False
    return user_ok and pw_ok


def open_session() -> str:
    user = _norm_user(current_app.config.get("AUTH_USERNAME"))
    session.clear()
    session.permanent = True
    session["user"] = user
    session["fp"] = fingerprint()
    return user


# ------------------------------------------------------------------------------------ throttling
def client_key() -> str:
    addr = request.remote_addr or "?"
    if addr in LOOPBACK:
        # behind the Cloudflare tunnel every request arrives from the local connector:
        # Cloudflare sets the visitor address in this header (it cannot be forged through the tunnel)
        fwd = (request.headers.get("CF-Connecting-IP") or "").strip()
        if fwd:
            return fwd[:64]
    return addr


def retry_after(key: str) -> int:
    """Seconds before this address may try again (0 = allowed)."""
    cfg = current_app.config
    window = float(cfg.get("AUTH_FAIL_WINDOW", 900))
    limit = int(cfg.get("AUTH_FAIL_LIMIT", 8))
    now = time.time()
    with _lock:
        hits = [t for t in _failures.get(key, []) if now - t < window]
        if hits:
            _failures[key] = hits
        else:
            _failures.pop(key, None)
        if len(hits) >= limit:
            return int(window - (now - hits[0])) + 1
    return 0


def record_failure(key: str) -> None:
    now = time.time()
    with _lock:
        if len(_failures) > 5000:  # bound memory: forget the oldest addresses
            for k in sorted(_failures, key=lambda k: _failures[k][-1])[:2500]:
                _failures.pop(k, None)
        _failures.setdefault(key, []).append(now)


def clear_failures(key: str) -> None:
    with _lock:
        _failures.pop(key, None)


def reset_throttle() -> None:
    with _lock:
        _failures.clear()
