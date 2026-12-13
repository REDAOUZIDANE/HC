"""Fiches JES: registry per station (optionally under a balancing scenario), editor, photos."""
from __future__ import annotations

from flask import current_app, jsonify, request, send_from_directory

from engine.jobs import start_job
from extensions import db
from models import Jes, JesPhoto, Scenario, Station
from services import jes as svc

from . import ApiError, bp
from .helpers import body, require_dataset, require_model

EDITABLE = {
    "title": str, "vehicle_type": str, "silhouette": str, "option": str, "alert_posture": str, "alert_charge": str,
    "time_standard": float, "time_physical": float, "work_height_target": float, "work_height_real": float,
    "epi": list, "epi_precision": str, "particular_points": str, "phases": list, "key_points": list,
    "illustrations": list, "signatures": dict, "ref": str, "number": str, "history": list,
}


def _jes_or_404(jid: int) -> Jes:
    j = db.session.get(Jes, jid)
    if j is None:
        raise ApiError("JES introuvable", 404)
    return j


def _station_or_404(sid: int) -> Station:
    st = db.session.get(Station, sid)
    if st is None:
        raise ApiError("Poste introuvable", 404)
    return st


def _scenario_result(line_code: str, scenario_id):
    if scenario_id in (None, "", "0", 0, "baseline"):
        return None, None
    sc = db.session.get(Scenario, int(scenario_id))
    if sc is None or sc.line_code != line_code:
        raise ApiError("Scénario introuvable pour cette ligne", 404)
    return sc.result, sc


@bp.get("/jes/summary")
def jes_summary():
    """Count of JES per station of a line (registry overview)."""
    require_dataset()
    line_code = (request.args.get("line") or "HC1").upper()
    line = svc.active_line(line_code)
    if line is None:
        raise ApiError("Ligne inconnue", 404)
    rows = Jes.query.filter_by(line_code=line_code).all()
    index = svc.JesIndex(line_code)
    by_station: dict = {}
    for j in rows:
        d = by_station.setdefault(j.station_code, {"total": 0, "valide": 0, "photos": 0})
        d["total"] += 1
        d["valide"] += 1 if j.status == "valide" else 0
        d["photos"] += sum(1 for it in (j.illustrations or []) if it.get("photo_id"))
    out = []
    n_ops = n_covered = 0
    for st in line.stations:
        blocks = svc.station_blocks(st)
        d = by_station.get(st.code, {"total": 0, "valide": 0, "photos": 0})
        covered = sum(1 for b in blocks if index.find(st.code, b["main"].code, b["main"].seq) is not None)
        plant = sum(1 for b in blocks if index.plant(st.code, b["main"].code) is not None)
        n_ops += len(blocks)
        n_covered += covered
        out.append({"id": st.id, "code": st.code, "short": st.short, "zone": st.zone, "pitch": st.pitch, "side": st.side,
                    "label": st.label, "effectif": st.effectif, "operations": len(blocks), "covered": covered,
                    "usine_ops": plant, **d})
    return jsonify({"line": line_code, "stations": out, "total": len(rows),
                    "valide": sum(1 for j in rows if j.status == "valide"),
                    "usine": sum(1 for j in rows if j.source == "usine"),
                    "operations": n_ops, "covered": n_covered})


@bp.get("/jes/station/<int:sid>")
def jes_station(sid):
    st = _station_or_404(sid)
    line = st.line
    model = require_model(line.code)
    result, sc = _scenario_result(line.code, request.args.get("scenario"))
    rows = svc.scenario_station_view(model, line, st, result)
    # plant sheets of this station whose operations are no longer in the gamme
    shown = {r["jes"]["id"] for r in rows if r.get("jes")}
    extra = [svc.jes_brief(j) for j in Jes.query.filter_by(line_code=line.code, station_code=st.code, source="usine")
             .order_by(Jes.jes_index, Jes.id).all() if j.id not in shown]
    return jsonify({
        "station": {"id": st.id, "code": st.code, "short": st.short, "zone": st.zone, "pitch": st.pitch, "side": st.side,
                    "label": st.label, "effectif": st.effectif, "hauteur": st.hauteur, "poids_ergo": st.poids_ergo,
                    "line": line.code},
        "scenario": {"id": sc.id, "code": sc.code, "name": sc.name} if sc else None,
        "operations": rows,
        "unmatched": extra,
    })


@bp.post("/jes/generate")
def jes_generate():
    data = body()
    require_dataset()
    overwrite = bool(data.get("overwrite", False))
    if data.get("station_id"):
        st = _station_or_404(int(data["station_id"]))
        made = svc.create_draft(st.line, st, op_id=int(data["op_id"]) if data.get("op_id") else None, overwrite=overwrite)
        return jsonify({"created": len(made), "ids": [j.id for j in made]})
    line = svc.active_line((data.get("line") or "HC1").upper())
    if line is None:
        raise ApiError("Ligne inconnue", 404)
    return jsonify(svc.generate_line(line, overwrite=overwrite))


@bp.post("/jes/apply-scenario")
def jes_apply_scenario():
    data = body()
    line_code = (data.get("line") or "HC1").upper()
    model = require_model(line_code)
    line = svc.active_line(line_code)
    result, sc = _scenario_result(line_code, data.get("scenario_id"))
    label = f"{sc.code} {sc.name}" if sc else "État actuel EQUINOX"
    if data.get("generate_missing", True):
        svc.generate_line(line, overwrite=False)
    return jsonify(svc.apply_scenario(model, line, result, label[:80]))


@bp.get("/jes/<int:jid>")
def jes_get(jid):
    j = _jes_or_404(jid)
    out = svc.jes_full(j)
    # neighbours in the same station (navigation)
    siblings = Jes.query.filter_by(line_code=j.line_code, station_code=j.station_code).order_by(Jes.jes_index, Jes.id).all()
    out["siblings"] = [{"id": s.id, "number": s.number, "title": s.title} for s in siblings]
    st = Station.query.filter_by(code=j.station_code).order_by(Station.id.desc()).first()
    out["station"] = {"id": st.id, "short": st.short, "label": st.label, "hauteur": st.hauteur} if st else None
    return jsonify(out)


@bp.patch("/jes/<int:jid>")
def jes_update(jid):
    j = _jes_or_404(jid)
    data = body()
    for key, typ in EDITABLE.items():
        if key not in data:
            continue
        val = data[key]
        if val is None or val == "":
            setattr(j, key, None if typ in (float,) else ("" if typ is str else typ()))
            continue
        try:
            if typ is float:
                val = float(val)
            elif typ is str:
                val = str(val)[:2000]
            elif not isinstance(val, typ):
                raise TypeError
        except (TypeError, ValueError):
            raise ApiError(f"Valeur invalide pour {key}") from None
        setattr(j, key, val)
    if "status" in data and data["status"] in ("brouillon", "valide"):
        if data["status"] != j.status:
            j.status = data["status"]
            if j.status == "valide":
                hist = list(j.history or [])
                hist.append({"version": j.version or 0, "label": "Validation", "date": svc._today()})
                j.history = hist[-12:]
    if data.get("bump_version"):
        j.version = (j.version or 0) + 1
        hist = list(j.history or [])
        hist.append({"version": j.version, "label": str(data.get("bump_label") or "Mise à jour")[:120], "date": svc._today()})
        j.history = hist[-12:]
    if j.source == "auto" and any(k in data for k in ("phases", "key_points", "title")):
        j.source = "manuel"
    db.session.commit()
    return jes_get(jid)


@bp.post("/jes/<int:jid>/regenerate")
def jes_regenerate(jid):
    j = _jes_or_404(jid)
    if j.source == "usine":
        raise ApiError("JES usine : elle n'est pas régénérée depuis la gamme (réimportez le classeur Excel pour la mettre à jour).")
    st = Station.query.filter_by(code=j.origin_station_code).order_by(Station.id.desc()).first()
    if st is None:
        raise ApiError("Poste d'origine introuvable dans les données actuelles", 404)
    block = next((b for b in svc.station_blocks(st) if b["main"].code == j.op_code), None)
    if block is None:
        raise ApiError("Opération introuvable dans la gamme actuelle", 404)
    idx = svc.station_blocks(st).index(block) + 1
    payload = svc.draft_payload(st.line, st, block, idx)
    for key in ("title", "phases", "key_points", "time_standard", "time_physical", "vehicle_type", "silhouette", "option",
                "particular_points"):
        setattr(j, key, payload[key])
    j.status = "brouillon"
    db.session.commit()
    return jes_get(jid)


@bp.delete("/jes/<int:jid>")
def jes_delete(jid):
    j = _jes_or_404(jid)
    for p in j.photos:
        svc.delete_photo_file(p)
    db.session.delete(j)
    db.session.commit()
    return jsonify({"deleted": jid})


def _import_job(progress, payload):
    from services.jes_import import import_uploads

    rep = import_uploads(payload, progress=progress)
    rep["items"] = rep["items"][:500]
    rep["warnings"] = rep["warnings"][:200]
    return rep


@bp.post("/jes/import")
def jes_import():
    """Plant JES workbooks (.xlsx / .xlsm, one per station) -> JES "usine" (background job)."""
    require_dataset()
    files = request.files.getlist("files") or request.files.getlist("file")
    payload = [(f.filename, f.read()) for f in files if f and (f.filename or "").lower().endswith((".xlsx", ".xlsm"))]
    if not payload:
        raise ApiError("Envoyez les classeurs JES Excel de l'usine (.xlsx ou .xlsm).")
    for name, data in payload:
        if data[:2] != b"PK":
            raise ApiError(f"{name} : ce n'est pas un classeur Excel (.xlsx / .xlsm) valide.")
    jid = start_job(current_app._get_current_object(), "jes-import", _import_job, payload)
    return jsonify({"job": jid}), 202


@bp.post("/jes/<int:jid>/photos")
def jes_photo_upload(jid):
    j = _jes_or_404(jid)
    f = request.files.get("file")
    if f is None:
        raise ApiError("Aucune photo reçue")
    try:
        p = svc.store_photo(j, f.stream, f.filename, request.form.get("width"), request.form.get("height"))
    except ValueError as exc:
        raise ApiError(str(exc)) from None
    slot = request.form.get("slot")
    if slot:
        ill = [dict(it) for it in (j.illustrations or [])]
        hit = next((it for it in ill if it.get("slot") == slot), None)
        if hit is None:
            label = "VUE D'ENSEMBLE" if slot == "overview" else slot.upper().replace("PHASE", "PHASE ")
            hit = {"slot": slot, "label": label, "photo_id": None, "annotations": []}
            ill.append(hit)
        hit["photo_id"] = p.id
        hit["annotations"] = []
        j.illustrations = ill
        db.session.commit()
    return jsonify({"photo": svc.photo_row(p), "illustrations": j.illustrations}), 201


@bp.get("/jes/photos/<int:pid>")
def jes_photo_get(pid):
    p = db.session.get(JesPhoto, pid)
    if p is None:
        raise ApiError("Photo introuvable", 404)
    resp = send_from_directory(svc.photo_dir(), p.filename, mimetype=p.mime, max_age=86400)
    resp.cache_control.public = False  # behind the login: never stored by shared caches
    resp.cache_control.private = True
    return resp


@bp.delete("/jes/photos/<int:pid>")
def jes_photo_delete(pid):
    p = db.session.get(JesPhoto, pid)
    if p is None:
        raise ApiError("Photo introuvable", 404)
    j = p.jes
    ill = [dict(it) for it in (j.illustrations or [])]
    for it in ill:
        if it.get("photo_id") == pid:
            it["photo_id"] = None
            it["annotations"] = []
    j.illustrations = ill
    svc.delete_photo_file(p)
    db.session.delete(p)
    db.session.commit()
    return jsonify({"deleted": pid, "illustrations": ill})


@bp.get("/jes/print")
def jes_print_bundle():
    """Full JES of a station (or explicit ids) for the print view."""
    ids = [int(x) for x in (request.args.get("ids") or "").split(",") if x.strip().isdigit()]
    if ids:
        rows = Jes.query.filter(Jes.id.in_(ids)).all()
        rows.sort(key=lambda j: ids.index(j.id))
    else:
        code = request.args.get("station") or ""
        rows = Jes.query.filter_by(station_code=code).order_by(Jes.jes_index, Jes.id).all()
    return jsonify([svc.jes_full(j) for j in rows])
