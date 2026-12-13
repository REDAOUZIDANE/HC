"""Simulation routes: Monte-Carlo cycle simulation and the 3D scene package."""
from __future__ import annotations

from flask import jsonify, request

from engine.simulation import build_sim_input, simulate
from extensions import db
from models import Scenario
from services.importer import load_referentiel

from . import ApiError, bp
from .helpers import as_float, as_int, baseline, body, nominal_jph, require_model


def _result_for(model, scenario_id):
    if scenario_id in (None, "", "baseline", "0", 0):
        return baseline(model), {"id": None, "name": "État actuel (EQUINOX)", "code": "S0"}
    sc = db.session.get(Scenario, int(scenario_id))
    if sc is None:
        raise ApiError("Scénario introuvable", 404)
    if sc.line_code != model.code:
        raise ApiError("Le scénario ne correspond pas à la ligne demandée.")
    return sc.result, {"id": sc.id, "name": sc.name, "code": sc.code}


@bp.post("/simulate")
def simulate_route():
    data = body()
    model = require_model(data.get("line", "HC1"))
    result, info = _result_for(model, data.get("scenario_id"))
    inp = build_sim_input(model, result, nominal_jph())
    tdef = result.get("tdef") or model.tdef
    res = simulate(
        inp,
        n_cars=as_int(data.get("n_cars"), 600, 50, 20000),
        drift=as_float(data.get("drift"), 0.1 * tdef, 0.0, tdef),
        cv=as_float(data.get("cv"), 0.05, 0.0, 0.5),
        seed=as_int(data.get("seed"), 42),
        sequencing="lisse" if data.get("sequencing") == "lisse" else "aleatoire",
        use_peak=bool(data.get("use_peak", False)),
    )
    res["scenario"] = info
    return jsonify(res)


@bp.get("/sim3d")
def sim3d():
    model = require_model(request.args.get("line", "HC1"))
    result, info = _result_for(model, request.args.get("scenario"))
    inp = build_sim_input(model, result, nominal_jph())
    ref = load_referentiel(model.code)
    equipment = ref.get("equipment") or {}
    if not equipment:
        for st in model.stations:
            for e in st.equipment or []:
                equipment.setdefault(str(st.pitch), []).append(e)
            equipment.setdefault(str(st.pitch), [])
        for p in list(equipment):
            if not any(e.get("type") == "kit" for e in equipment[p]):
                equipment[p].insert(0, {"type": "kit", "side": "D"})
    off = [
        {"id": s["id"], "short": s["short"], "code": s["code"], "pitch": s["pitch"], "side": s["side"], "label": s["label"],
         "ttm": s["ttm"], "criticite": s["criticite"], "status": s["status"]}
        for s in result["stations"] if not s["in_perimeter"] or s["k"] < 1
    ]
    inp.update({
        "scenario": info,
        "kpis": result.get("kpis"),
        "equipment": equipment,
        "inactive": off,
        "name": model.name,
    })
    return jsonify(inp)


# ------------------------------------------------------------------ best solution search
def _best_job(progress, lines, settings, scenario_filter):
    from engine.best import run_best
    from engine.cache import get_model
    from models import Analysis

    from .helpers import require_dataset

    ds = require_dataset()
    models = [get_model(code) for code in lines]
    models = [m for m in models if m is not None]
    saved = {}
    for m in models:
        q = Scenario.query.filter_by(dataset_id=ds.id, line_code=m.code).order_by(Scenario.id)
        rows = []
        for sc in q.all():
            if scenario_filter == "catalogue" and sc.origin != "auto":
                continue
            rows.append((sc.id, sc.code, sc.name, sc.origin, sc.result))
        saved[m.code] = rows
    out = run_best(progress, models, saved, settings, nominal_jph())
    db.session.add(Analysis(dataset_id=ds.id, kind="optimum", line_code="ALL", params=settings, result=out))
    db.session.commit()
    return out


@bp.post("/optimum")
def optimum_start():
    from flask import current_app

    from engine.jobs import start_job

    from .helpers import require_dataset

    ds = require_dataset()
    data = body()
    lines = [str(x).upper() for x in (data.get("lines") or [l.code for l in ds.lines])]
    settings = {
        "drift_ratio": as_float(data.get("drift_ratio"), 0.10, 0.0, 1.0),
        "cv": as_float(data.get("cv"), 0.05, 0.0, 0.5),
        "n_cars": as_int(data.get("n_cars"), 500, 100, 5000),
        "reps": as_int(data.get("reps"), 5, 1, 20),
        "sequencing": "lisse" if data.get("sequencing") == "lisse" else "aleatoire",
        "lines": lines,
    }
    scenario_filter = "catalogue" if data.get("scenarios") == "catalogue" else "all"
    jid = start_job(current_app._get_current_object(), "optimum", _best_job, lines, settings, scenario_filter)
    return jsonify({"job": jid}), 202
