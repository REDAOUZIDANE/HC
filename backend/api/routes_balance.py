"""Balancing, scenarios and background jobs."""
from __future__ import annotations

from flask import current_app, jsonify, request

from engine.cache import get_model
from engine.jobs import get_job, start_job
from engine.optimizer import OBJECTIVES, BalanceParams, manual_move, run_balance
from engine.scenarios import STANDARD_SCENARIOS, generate_standard, save_scenario, scenario_row, summarize
from extensions import db
from models import Scenario

from . import ApiError, bp
from .helpers import body, nominal_jph, require_dataset, require_model


@bp.get("/objectives")
def objectives():
    return jsonify([{"code": k, **v} for k, v in OBJECTIVES.items()])


@bp.post("/balance")
def balance():
    data = body()
    model = require_model(data.get("line", "HC1"))
    params = BalanceParams.from_dict(data.get("params"))
    result = run_balance(model, params, nominal_jph())
    return jsonify(result)


@bp.get("/scenarios")
def scenarios_list():
    ds = require_dataset()
    q = Scenario.query.filter_by(dataset_id=ds.id)
    line = (request.args.get("line") or "").upper()
    if line:
        q = q.filter_by(line_code=line)
    rows = [scenario_row(sc) for sc in q.order_by(Scenario.line_code, Scenario.id).all()]
    return jsonify(rows)


@bp.get("/scenarios/catalogue")
def scenarios_catalogue():
    return jsonify([{"code": c, "name": n, "spec": s, "note": note} for c, n, s, note in STANDARD_SCENARIOS])


@bp.post("/scenarios")
def scenarios_create():
    ds = require_dataset()
    data = body()
    model = require_model(data.get("line", "HC1"))
    params = BalanceParams.from_dict(data.get("params"))
    result = data.get("result")
    if not isinstance(result, dict) or result.get("line") != model.code:
        result = run_balance(model, params, nominal_jph())
    name = (data.get("name") or "").strip() or f"{OBJECTIVES[params.objective]['label']} — {model.code}"
    sc = save_scenario(ds.id, model.code, data.get("code") or "U", name[:160], result, origin="user",
                       note=data.get("note"))
    return jsonify(scenario_row(sc)), 201


@bp.get("/scenarios/<int:scid>")
def scenarios_get(scid):
    sc = db.session.get(Scenario, scid)
    if sc is None:
        raise ApiError("Scénario introuvable", 404)
    row = scenario_row(sc)
    row["result"] = sc.result
    return jsonify(row)


@bp.patch("/scenarios/<int:scid>")
def scenarios_update(scid):
    sc = db.session.get(Scenario, scid)
    if sc is None:
        raise ApiError("Scénario introuvable", 404)
    data = body()
    if "name" in data and str(data["name"]).strip():
        sc.name = str(data["name"]).strip()[:160]
    if "note" in data:
        sc.note = data["note"]
    db.session.commit()
    return jsonify(scenario_row(sc))


@bp.delete("/scenarios/<int:scid>")
def scenarios_delete(scid):
    sc = db.session.get(Scenario, scid)
    if sc is None:
        raise ApiError("Scénario introuvable", 404)
    db.session.delete(sc)
    db.session.commit()
    return jsonify({"deleted": scid})


@bp.post("/scenarios/<int:scid>/move")
def scenarios_move(scid):
    """Manual transfer of assignable units (keeps the synoptic order, respects locks)."""
    sc = db.session.get(Scenario, scid)
    if sc is None:
        raise ApiError("Scénario introuvable", 404)
    data = body()
    keys = data.get("unit_keys") or ([data["unit_key"]] if data.get("unit_key") else [])
    to_id = data.get("to_station_id")
    if not keys or to_id is None:
        raise ApiError("Paramètres 'unit_keys' et 'to_station_id' requis.")
    model = require_model(sc.line_code)
    params = BalanceParams.from_dict(sc.params)
    try:
        result = manual_move(model, params, sc.result, keys, int(to_id), nominal_jph())
    except ValueError as exc:
        raise ApiError(str(exc), 422)
    if sc.origin == "manual":
        sc.result = result
        sc.summary = summarize(result)
        db.session.commit()
        target = sc
    else:
        target = save_scenario(sc.dataset_id, sc.line_code, "M", f"{sc.name} · ajusté", result, origin="manual",
                               note=f"Ajustement manuel à partir de « {sc.name} ».")
    row = scenario_row(target)
    row["result"] = target.result
    return jsonify(row)


def _generate_job(progress, dataset_id, lines):
    ids = {}
    for i, code in enumerate(lines):
        model = get_model(code)
        if model is None:
            continue

        def sub(p, msg, i=i):
            progress((i + p) / len(lines), msg)

        ids[code] = generate_standard(dataset_id, model, sub, nominal_jph())
    return {"scenarios": ids}


@bp.post("/scenarios/generate")
def scenarios_generate():
    ds = require_dataset()
    data = body()
    lines = [l.upper() for l in (data.get("lines") or [l.code for l in ds.lines])]
    for code in lines:
        require_model(code)
    jid = start_job(current_app._get_current_object(), "generate", _generate_job, ds.id, lines)
    return jsonify({"job": jid}), 202


@bp.get("/jobs/<jid>")
def job_status(jid):
    job = get_job(jid)
    if job is None:
        raise ApiError("Tâche inconnue", 404)
    return jsonify(job)
