"""Data routes: dataset, lines, layout, synoptic order, stations, operations, imports."""
from __future__ import annotations

from collections import defaultdict

from flask import current_app, jsonify, request

from engine.cache import active_dataset, invalidate_models
from engine.linemodel import SIDE_ORDER, is_unit_op
from engine.optimizer import OBJECTIVES, BalanceParams
from equinox.conditions import format_terms, parse_condition
from equinox.inference import ATTRIBUTE_LABELS, VALUE_LABELS
from extensions import db
from models import ImportLog, Line, Operation, Station
from services.importer import import_directory, import_uploads, load_referentiel, merge_uploads

from . import ApiError, bp
from .glossary import (EQUINOX_FIELDS, KIND_LABELS, KPI_DEFINITIONS, SIDE_LABELS, SR_LABELS,
                       STATUS_LABELS, SUBKIND_LABELS)
from .helpers import baseline, nominal_jph, require_dataset, require_model


@bp.get("/health")
def health():
    ds = active_dataset()
    return jsonify({"status": "ok", "dataset": ds.id if ds else None})


@bp.get("/meta")
def meta():
    ds = active_dataset()
    lines = []
    if ds:
        lines = [{"code": l.code, "name": l.name, "tdef": l.tdef} for l in ds.lines]
    return jsonify({
        "app": {"name": "EquiLigne", "version": "1.0.0"},
        "dataset": None if ds is None else {
            "id": ds.id, "plant": ds.plant, "hypothese": ds.hypothese, "programme": ds.programme,
            "author": ds.author, "exported_at": ds.exported_at,
            "imported_at": ds.imported_at.isoformat() if ds.imported_at else None,
            "source": ds.source, "calibrated": ds.calibrated,
        },
        "lines": lines,
        "nominal_jph": nominal_jph(),
        "objectives": [{"code": k, **v} for k, v in OBJECTIVES.items()],
        "default_params": BalanceParams().to_dict(),
        "fields": EQUINOX_FIELDS,
        "kpis": KPI_DEFINITIONS,
        "kinds": KIND_LABELS,
        "subkinds": SUBKIND_LABELS,
        "sr": SR_LABELS,
        "sides": SIDE_LABELS,
        "statuses": STATUS_LABELS,
        "attributes": ATTRIBUTE_LABELS,
        "values": VALUE_LABELS,
    })


def _zone_summary(stations: list) -> list:
    zones = defaultdict(lambda: {"stations": 0, "operators": 0, "ttm": 0.0, "over": 0})
    for s in stations:
        if not s["in_perimeter"]:
            continue
        z = zones[s["zone"]]
        z["stations"] += 1
        z["operators"] += s["k"]
        z["ttm"] += s["ttm"]
        z["over"] += 1 if s["status"] == "over" else 0
    out = []
    for code in sorted(zones):
        z = zones[code]
        out.append({"zone": code, **z, "ttm": round(z["ttm"], 2),
                    "mean_load": round(z["ttm"] / z["operators"], 2) if z["operators"] else 0.0})
    return out


@bp.get("/lines")
def lines():
    ds = require_dataset()
    out = []
    for line in ds.lines:
        model = require_model(line.code)
        base = baseline(model)
        out.append({
            "code": line.code,
            "name": line.name,
            "tdef": line.tdef,
            "volume_total": line.volume_total,
            "families": line.families,
            "groups": line.groups,
            "stations": len(model.stations),
            "units": len(model.unit_list),
            "operations": sum(len(st.ops) for st in model.stations),
            "lanes": {L: len(v) for L, v in model.lanes.items()},
            "kpis": base["kpis"],
            "zones": _zone_summary(base["stations"]),
        })
    return jsonify(out)


@bp.get("/lines/<code>")
def line_detail(code):
    model = require_model(code)
    base = baseline(model)
    return jsonify({
        "code": model.code,
        "name": model.name,
        "tdef": model.tdef,
        "volume_total": model.V,
        "families": model.families,
        "groups": model.groups,
        "attr_mix": model.attr_mix,
        "dataset": model.dataset,
        "lanes": [
            {"side": L, "label": SIDE_LABELS.get(L, L),
             "stations": [model.stations[i].short for i in model.lanes[L]]}
            for L in model.lane_codes
        ],
        "kpis": base["kpis"],
        "stations": base["stations"],
        "zones": _zone_summary(base["stations"]),
    })


@bp.get("/lines/<code>/layout")
def line_layout(code):
    model = require_model(code)
    base = baseline(model)
    ref = load_referentiel(model.code)
    pitches = sorted({st.pitch for st in model.stations})
    cells = [s for s in base["stations"]]
    equipment = ref.get("equipment") or {}
    if not equipment:
        for st in model.stations:
            for e in st.equipment or []:
                equipment.setdefault(str(st.pitch), []).append(e)
        for p in pitches:
            equipment.setdefault(str(p), []).insert(0, {"type": "kit", "side": "D"})
    return jsonify({
        "line": model.code,
        "pitch_min": min(pitches) if pitches else 1,
        "pitch_max": max(pitches) if pitches else 1,
        "sides": [L for L in ["D", "A", "I", "G", "R"] if L in model.lanes],
        "cells": cells,
        "equipment": equipment,
        "referentiel": {"source": ref.get("source"), "notes": ref.get("notes")} if ref else None,
        "tdef": model.tdef,
    })


@bp.get("/lines/<code>/synoptique")
def line_synoptique(code):
    """Synoptic order of the routings: ordered operations and assignable units per lane/group."""
    model = require_model(code)
    base = baseline(model)
    st_res = {s["id"]: s for s in base["stations"]}
    p = BalanceParams()
    flags = set(p.lock_flags)
    lanes = []
    for L in model.lane_codes:
        lane = {
            "side": L,
            "label": SIDE_LABELS.get(L, L),
            "stations": [
                {"id": model.stations[i].id, "short": model.stations[i].short, "pitch": model.stations[i].pitch,
                 "label": model.stations[i].label, "effectif": model.stations[i].effectif,
                 "ttm": st_res[model.stations[i].id]["ttm"], "status": st_res[model.stations[i].id]["status"],
                 "criticite": model.stations[i].criticite}
                for i in model.lanes[L]
            ],
            "groups": {},
        }
        for g in model.group_codes:
            seq = model.units.get((L, g), [])
            cum = 0.0
            items = []
            for u in seq:
                cum += u.mix
                st = model.stations[u.orig]
                items.append({
                    "key": u.key, "order": u.order, "station": st.short, "station_id": st.id, "pitch": st.pitch,
                    "time": round(u.time, 2), "mix": round(u.mix, 3), "avg": round(u.avg, 3), "cum": round(cum, 2),
                    "sr": sorted(u.sr_flags), "lock": u.lock_reason(flags, True),
                    "ops": [{"id": op.id, "code": op.code, "label": op.label, "time": round(op.time, 2),
                             "kind": op.kind, "rank": op.rank} for op in u.ops],
                })
            lane["groups"][g] = items
        lanes.append(lane)
    gamme = []
    for st in sorted(model.stations, key=lambda s: (s.pitch, SIDE_ORDER.get(s.side, 9), s.code)):
        for op in sorted(st.ops, key=lambda o: ((o.rank if o.rank is not None else 10 ** 6), o.seq)):
            gamme.append({
                "id": op.id, "station": st.short, "station_id": st.id, "pitch": st.pitch, "side": st.side,
                "zone": st.zone, "rank": op.rank, "rank_raw": None if op.rank is not None else "-",
                "code": op.code, "kind": op.kind, "subkind": op.subkind, "label": op.label,
                "time": round(op.time, 2), "time_raw": op.time_raw, "volume": op.volume,
                "freq": round(op.volume / model.V, 4) if model.V else 0, "sr": op.sr,
                "families": sorted(op.fam_vol.keys()), "condition": op.condition,
                "movable": st.in_perimeter and is_unit_op(op), "user_lock": op.user_lock,
            })
    return jsonify({"line": model.code, "tdef": model.tdef, "groups": model.groups, "lanes": lanes,
                    "gamme": gamme})


def _station_row(st: Station, res: dict) -> dict:
    return {
        "id": st.id, "code": st.code, "short": st.short, "zone": st.zone, "pitch": st.pitch, "side": st.side,
        "label": st.label, "effectif": st.effectif, "criticite": st.criticite, "tdef": st.tdef,
        "ttm_equinox": st.ttm, "ttm": res.get("ttm"), "peak": res.get("peak"), "saturation": res.get("saturation"),
        "status": res.get("status"), "dispo_glob": st.dispo_glob, "dispo_reelle": st.dispo_reelle,
        "pct_oc": st.pct_oc, "stabilite": st.stabilite, "poids_ergo": st.poids_ergo, "cr": st.cr,
        "n_vt": len(st.vts), "n_ops": len(st.operations), "calib_residual": st.calib_residual,
        "groups": res.get("groups"),
    }


@bp.get("/stations")
def stations():
    ds = require_dataset()
    line_code = (request.args.get("line") or "").upper()
    out = []
    for line in ds.lines:
        if line_code and line.code != line_code:
            continue
        model = require_model(line.code)
        res = {s["id"]: s for s in baseline(model)["stations"]}
        for st in line.stations:
            row = _station_row(st, res.get(st.id, {}))
            row["line"] = line.code
            out.append(row)
    out.sort(key=lambda r: (r["line"], r["pitch"], SIDE_ORDER.get(r["side"], 9)))
    return jsonify(out)


@bp.get("/stations/<int:sid>")
def station_detail(sid):
    st = db.session.get(Station, sid)
    if st is None:
        raise ApiError("Poste introuvable", 404)
    line = st.line
    model = require_model(line.code)
    base = baseline(model)
    res = next((s for s in base["stations"] if s["id"] == sid), {})
    sd = model.by_id[sid]
    flags = set(BalanceParams().lock_flags)
    units_by_op = defaultdict(list)
    units = []
    for u in model.unit_list:
        if u.orig != sd.index:
            continue
        for op in u.ops:
            units_by_op[op.id].append(u.key)
        units.append({"key": u.key, "group": u.group, "lane": u.lane, "order": u.order, "time": round(u.time, 2),
                      "mix": round(u.mix, 3), "avg": round(u.avg, 3), "lock": u.lock_reason(flags, True),
                      "ops": [op.id for op in u.ops]})
    vts = []
    for vt, vr in zip(sorted(st.vts, key=lambda v: v.idx), res.get("vts", [])):
        lits = vt.literals or {}
        vts.append({
            "idx": vt.idx, "label": f"VT{vt.idx + 1}", "charge": vt.charge, "charge_calc": vt.charge_calc,
            "volume": vt.volume, "pct": vt.pct, "families": vt.family_domain, "group": vt.group_code,
            "energy": next((o for o, v in lits.items() if v and o.startswith("DXD")), None),
            "drive": next((o for o, v in lits.items() if v and o.startswith("DCX")), None),
            "true_options": sorted(o for o, v in lits.items() if v),
            "false_options": sorted(o for o, v in lits.items() if not v),
            "load": vr.get("load"),
        })
    ops = []
    for op in sorted(st.operations, key=lambda o: o.seq):
        ops.append({
            "id": op.id, "seq": op.seq, "rank": op.rank, "rank_raw": op.rank_raw, "code": op.code,
            "kind": op.kind, "subkind": op.subkind, "time": op.time, "time_raw": op.time_raw,
            "label": op.label, "condition": op.condition,
            "condition_logic": format_terms(parse_condition(op.condition or "")),
            "sr": op.sr, "volume": op.volume, "freq": round((op.volume or 0) / (model.V or 1), 4),
            "families": op.families, "fam_volumes": op.fam_volumes, "marks": op.marks,
            "active": op.active, "user_lock": op.user_lock, "parse_error": op.parse_error,
            "units": units_by_op.get(op.id, []),
            "auto_lock": (op.sr or "") in flags,
        })
    header = {k: getattr(st, k) for k in [
        "code", "short", "zone", "pitch", "side", "label", "label_raw", "effectif", "nb_pas", "type", "tdef",
        "ttm", "volume", "volume_total", "dispo_glob", "pct_oc", "stabilite", "dispo_reelle", "pct_activite",
        "ratio_tpur_tc", "cr", "hauteur", "coeff_equil", "poids_ergo", "criticite", "ttm_calc",
        "calib_residual", "source_file", "exported_at", "warnings", "equipment"]}
    lane = model.lanes.get(sd.side, [])
    pos = lane.index(sd.index) if sd.index in lane else -1
    neighbours = {
        "prev": model.stations[lane[pos - 1]].short if pos > 0 else None,
        "next": model.stations[lane[pos + 1]].short if 0 <= pos < len(lane) - 1 else None,
    }
    return jsonify({"id": st.id, "line": line.code, "header": header, "result": res, "vts": vts, "operations": ops,
                    "units": units, "neighbours": neighbours, "groups": model.groups})


@bp.patch("/operations/<int:oid>")
def operation_update(oid):
    op = db.session.get(Operation, oid)
    if op is None:
        raise ApiError("Opération introuvable", 404)
    data = request.get_json(silent=True) or {}
    if "user_lock" in data:
        op.user_lock = bool(data["user_lock"])
        ds = op.station.line.dataset
        ds.lock_version = (ds.lock_version or 0) + 1
    db.session.commit()
    invalidate_models()
    return jsonify({"id": op.id, "user_lock": op.user_lock})


@bp.get("/imports")
def imports():
    ds = active_dataset()
    logs = []
    if ds:
        logs = [{"id": l.id, "file": l.filename, "station": l.station_code, "status": l.status,
                 "message": l.message, "at": l.created_at.isoformat() if l.created_at else None}
                for l in ImportLog.query.filter_by(dataset_id=ds.id).order_by(ImportLog.id).all()]
    return jsonify({"logs": logs, "data_dir": current_app.config["DATA_DIR"]})


def _after_import(report: dict) -> dict:
    from engine.cache import get_model
    from engine.scenarios import generate_standard

    ds = active_dataset()
    if ds and report.get("ok"):
        for line in Line.query.filter_by(dataset_id=ds.id).all():
            generate_standard(ds.id, get_model(line.code), nominal_jph=nominal_jph())
        # every operation of the new gammes gets its JES (plant sheet when imported, else a draft)
        from services.jes import generate_all

        report["jes_created"] = sum(generate_all().values())
    return report


@bp.post("/import/reference")
def import_reference():
    report = import_directory(current_app.config["DATA_DIR"], calibrate=True)
    return jsonify(_after_import(report))


@bp.post("/import")
def import_files():
    files = request.files.getlist("files")
    if not files:
        raise ApiError("Aucun fichier reçu (champ 'files').")
    calibrate = request.form.get("calibrate", "true").lower() != "false"
    mode = request.form.get("mode", "merge")
    payload = [(f.filename, f.read()) for f in files if f.filename.lower().endswith(".csv")]
    if not payload:
        raise ApiError("Seuls les exports CSV EQUINOX sont acceptés.")
    if mode == "replace":
        report = import_uploads(payload, calibrate=calibrate)
    else:
        report = merge_uploads(payload, current_app.config["DATA_DIR"], calibrate=calibrate)
    if not report.get("ok"):
        raise ApiError("Import impossible", 400, report.get("errors"))
    return jsonify(_after_import(report))
