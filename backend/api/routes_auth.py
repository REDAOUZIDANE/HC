"""Login / logout. Every other /api route requires an open session."""
from __future__ import annotations

import math
import time

from flask import current_app, jsonify, request, session

from services import auth

from . import ApiError, bp
from .helpers import body

PUBLIC_ENDPOINTS = {"api.auth_login", "api.auth_me", "api.auth_logout"}


@bp.before_request
def _require_login():
    if request.method == "OPTIONS" or request.endpoint in PUBLIC_ENDPOINTS:
        return None
    if auth.current_user() is None:
        return jsonify({"error": "Session expirée ou non connectée : identifiez-vous.", "auth": False}), 401
    return None


@bp.post("/auth/login")
def auth_login():
    data = body()
    username = str(data.get("username") or "")[:64]
    password = str(data.get("password") or "")[:256]
    key = auth.client_key()
    wait = auth.retry_after(key)
    if wait:
        raise ApiError(f"Trop de tentatives incorrectes. Réessayez dans {math.ceil(wait / 60)} min.", 429)
    if not username.strip() or not password or not auth.verify(username, password):
        auth.record_failure(key)
        delay = float(current_app.config.get("AUTH_FAIL_DELAY") or 0)
        if delay:
            time.sleep(delay)
        current_app.logger.warning("Échec de connexion depuis %s", key)
        raise ApiError("Identifiant ou mot de passe incorrect.", 401)
    auth.clear_failures(key)
    user = auth.open_session()
    current_app.logger.info("Connexion de %s depuis %s", user, key)
    return jsonify({"user": user})


@bp.get("/auth/me")
def auth_me():
    return jsonify({"user": auth.current_user()})


@bp.post("/auth/logout")
def auth_logout():
    session.clear()
    return jsonify({"user": None})
