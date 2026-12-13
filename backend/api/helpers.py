"""Shared helpers for the API routes."""
from __future__ import annotations

from flask import current_app, request

from engine.cache import active_dataset, get_model
from engine.optimizer import BalanceParams, run_balance

from . import ApiError


def nominal_jph() -> float:
    return float(current_app.config.get("NOMINAL_JPH", 60))


def require_dataset():
    ds = active_dataset()
    if ds is None:
        raise ApiError("Aucune donnée importée. Importez les exports EQUINOX.", 404)
    return ds


def require_model(line_code: str):
    require_dataset()
    model = get_model((line_code or "").upper())
    if model is None:
        raise ApiError(f"Ligne inconnue : {line_code}", 404)
    return model


def baseline(model) -> dict:
    cached = getattr(model, "_baseline", None)
    if cached is None:
        cached = run_balance(model, BalanceParams.from_dict({"objective": "baseline"}), nominal_jph())
        model._baseline = cached
    return cached


def body() -> dict:
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def as_int(value, default: int, lo: int | None = None, hi: int | None = None) -> int:
    try:
        v = int(value)
    except (TypeError, ValueError):
        v = default
    if lo is not None:
        v = max(lo, v)
    if hi is not None:
        v = min(hi, v)
    return v


def as_float(value, default: float, lo: float | None = None, hi: float | None = None) -> float:
    try:
        v = float(value)
    except (TypeError, ValueError):
        v = default
    if lo is not None:
        v = max(lo, v)
    if hi is not None:
        v = min(hi, v)
    return v
