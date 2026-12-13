"""Thesis models (UNI-TC, MULTI-C) and cadence / staffing analyses."""
from __future__ import annotations

import math

from flask import current_app, jsonify, request

from engine.academic import line_curve, lanes_of, multic, multic_sensitivity, unitc_lane
from engine.cache import get_model
from engine.jobs import start_job
from engine.optimizer import BalanceParams, run_balance
from extensions import db
from models import Analysis

from . import ApiError, bp
from .helpers import as_float, as_int, body, nominal_jph, require_dataset, require_model


@bp.post("/academic/unitc")
def academic_unitc():
    data = body()
    model = require_model(data.get("line", "HC1"))
    lane = (data.get("lane") or "").upper()
    if lane not in lanes_of(model):
        raise ApiError(f"Voie inconnue pour {model.code} : {lane}")
    current = sum(1 for s in model.lanes[lane] if model.stations[s].in_perimeter)
    ne = as_int(data.get("ne"), current, 1, 60)
    nsmin = as_int(data.get("nsmin"), current, 1, 60)
    kmax = data.get("kmax")
    kmax = as_int(kmax, 2, 1, 10) if kmax not in (None, "", 0) else None
    res = unitc_lane(model, lane, ne, nsmin, kmax)
    # sensitivity on NSmin (thesis table 6) and NE (figure 15)
    sens_ns, sens_ne = [], []
    for ns in range(1, min(ne, current + 4) + 1):
        r = unitc_lane(model, lane, ne, ns, kmax)
        if r.get("feasible"):
            sens_ns.append({"nsmin": ns, "tc": r["tc"]})
    for e in range(max(1, nsmin), nsmin + 9):
        r = unitc_lane(model, lane, e, nsmin, kmax)
        if r.get("feasible"):
            sens_ne.append({"ne": e, "tc": r["tc"]})
    res["sensitivity_nsmin"] = sens_ns
    res["sensitivity_ne"] = sens_ne
    res["tdef"] = model.tdef
    return jsonify(res)


def _curves(lines: list, extra: int, nsmin_mode: str, progress=None) -> dict:
    out = {}
    for i, code in enumerate(lines):
        model = get_model(code)
        if model is None:
            continue

        def sub(p, msg, i=i):
            if progress:
                progress((i + p) / len(lines), msg)

        out[code] = line_curve(model, extra=extra, nsmin_mode=nsmin_mode, progress=sub)
    return out


def _cached_curves(ds, lines, extra, nsmin_mode):
    key = {"lines": sorted(lines), "extra": extra, "nsmin_mode": nsmin_mode}
    for a in Analysis.query.filter_by(dataset_id=ds.id, kind="curves").order_by(Analysis.id.desc()).all():
        if a.params == key:
            return a.result
    res = _curves(lines, extra, nsmin_mode)
    db.session.add(Analysis(dataset_id=ds.id, kind="curves", line_code="ALL", params=key, result=res))
    db.session.commit()
    return res


@bp.post("/academic/curves")
def academic_curves():
    ds = require_dataset()
    data = body()
    lines = [l.upper() for l in (data.get("lines") or [l.code for l in ds.lines])]
    extra = as_int(data.get("extra"), 6, 1, 12)
    mode = "libre" if data.get("nsmin_mode") == "libre" else "actuel"
    return jsonify(_cached_curves(ds, lines, extra, mode))


@bp.post("/academic/multic")
def academic_multic():
    ds = require_dataset()
    data = body()
    lines = [l.upper() for l in (data.get("lines") or [l.code for l in ds.lines])]
    extra = as_int(data.get("extra"), 6, 1, 12)
    mode_ns = "libre" if data.get("nsmin_mode") == "libre" else "actuel"
    curves = _cached_curves(ds, lines, extra, mode_ns)
    th = as_float(data.get("th"), 12.0, 0.01, 10000)
    nu_in = data.get("nu") or {}
    nu = {c: as_float(nu_in.get(c), get_model(c).V, 1, 1e9) for c in curves}
    necmin_in = data.get("necmin") or {}
    necmin = {c: as_int(necmin_in.get(c), 0, 0, 200) for c in curves}
    delai_in = data.get("delai") or {}
    delai = {c: (as_float(delai_in.get(c), 0, 0) or None) for c in curves}
    mode = "commun" if data.get("mode") == "commun" else "independant"
    l_min = sum(min(p["l"] for p in curves[c]["points"]) for c in curves)
    l_max = sum(max(p["l"] for p in curves[c]["points"]) for c in curves)
    ne = as_int(data.get("ne"), l_max, 1, 1000)
    best = multic(curves, nu, th, ne, necmin, delai, mode)
    sens = multic_sensitivity(curves, nu, th, list(range(l_min, l_max + 1)), necmin, delai, mode)
    return jsonify({"curves": curves, "result": best, "sensitivity": sens, "nu": nu, "th": th,
                    "range": [l_min, l_max]})


def _takt_job(progress, lines, tdefs, target, window):
    out = {}
    for li, code in enumerate(lines):
        model = get_model(code)
        rows = []
        eta = model.tdef / (3600.0 / nominal_jph())
        for i, td in enumerate(tdefs):
            progress((li + i / len(tdefs)) / len(lines), f"{code} · Tdef {td:.1f} s")
            p = BalanceParams.from_dict({"objective": "staff", "tdef": td, "target": target, "window": window})
            r = run_balance(model, p, nominal_jph())
            k = r["kpis"]
            rows.append({
                "tdef": td, "jph": round(3600.0 * eta / td, 2), "operators": k["operators"],
                "n_min": math.ceil(k["work_content"] / (td * target) - 1e-9), "efficiency": k["efficiency"],
                "overloaded": k["overloaded"], "overload_total": k["overload_total"], "max_load": k["max_load"],
                "moves": k["moves"],
            })
        out[code] = rows
    ds = require_dataset()
    db.session.add(Analysis(dataset_id=ds.id, kind="takt", line_code="ALL",
                            params={"lines": lines, "tdefs": tdefs, "target": target, "window": window}, result=out))
    db.session.commit()
    return out


@bp.post("/analysis/takt")
def analysis_takt():
    ds = require_dataset()
    data = body()
    lines = [l.upper() for l in (data.get("lines") or [l.code for l in ds.lines])]
    lo = as_float(data.get("tdef_min"), 46, 20, 200)
    hi = as_float(data.get("tdef_max"), 66, lo, 300)
    step = as_float(data.get("step"), 2, 0.5, 20)
    target = as_float(data.get("target"), 1.0, 0.5, 1.2)
    window = as_int(data.get("window"), 2, 0, 10)
    tdefs = []
    t = lo
    while t <= hi + 1e-9 and len(tdefs) < 60:
        tdefs.append(round(t, 2))
        t += step
    jid = start_job(current_app._get_current_object(), "takt", _takt_job, lines, tdefs, target, window)
    return jsonify({"job": jid}), 202


@bp.get("/analysis/latest")
def analysis_latest():
    ds = require_dataset()
    kind = request.args.get("kind", "takt")
    a = Analysis.query.filter_by(dataset_id=ds.id, kind=kind).order_by(Analysis.id.desc()).first()
    if a is None:
        return jsonify(None)
    return jsonify({"id": a.id, "params": a.params, "result": a.result,
                    "created_at": a.created_at.isoformat() if a.created_at else None})
