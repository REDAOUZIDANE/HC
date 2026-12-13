"""Import of EQUINOX exports into the SQLite database.

Steps for a batch of files:
 1. parse every file (parser.py);
 2. dataset-level knowledge: families, volumes of every diversity alternative, product
    groups (EQUINOX separators), attribute mix for the simulation;
 3. per station: calibration of operation times on the EQUINOX VT charges, inference of
    the VT signatures (family / option values), criticality and equipment;
 4. persistence (one active dataset — a new import replaces the previous one).
"""
from __future__ import annotations

import glob
import json
import os
from collections import Counter, defaultdict

from flask import current_app

from engine.cache import invalidate_models
from equinox.calibration import calibrate_station
from equinox.conditions import families_of, parse_condition_safe, split_lines
from equinox.inference import (
    attribute_mix,
    build_known_volumes,
    detect_groups,
    family_volumes,
    group_of_domain,
    infer_station_signatures,
    op_family_volumes,
)
from equinox.parser import EquinoxParseError, parse_equinox_bytes, parse_equinox_file
from extensions import db
from models import VT, Dataset, ImportLog, Line, Operation, Station

SIDE_ORDER = {"D": 0, "A": 1, "I": 2, "G": 3, "R": 4}


def load_referentiel(line_code: str) -> dict:
    path = os.path.join(current_app.config["REFERENTIEL_DIR"], f"layout_{line_code}.json")
    if not os.path.exists(path):
        return {}
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {}


def derive_criticite(st, ref: dict):
    from_ref = (ref.get("criticite") or {}).get(st.short)
    if from_ref:
        return from_ref
    label = (st.label or "").upper()
    if "PQG" in label:
        return "PQG"
    if "MCV" in label:
        return "MCV"
    if "VEA" in label:
        return "VEA"
    return None


def derive_equipment(st, criticite) -> list:
    eq = []
    if criticite in ("PQG", "MCV") or (st.get("effectif") or 0) == 0:
        return [{"type": "controle", "side": st.side}] if st.operations else []
    if criticite and "VEA" in criticite:
        eq.append({"type": "servant_vea", "side": st.side})
    else:
        eq.append({"type": "servante", "side": st.side})
    return eq


def import_directory(path: str, calibrate: bool = True) -> dict:
    files = sorted(glob.glob(os.path.join(path, "**", "*.csv"), recursive=True))
    parsed, errors = [], []
    for f in files:
        try:
            parsed.append(parse_equinox_file(f))
        except (EquinoxParseError, OSError, ValueError) as exc:
            errors.append((os.path.basename(f), str(exc)))
    return persist(parsed, errors, source=path, calibrate=calibrate)


def import_uploads(files: list, calibrate: bool = True) -> dict:
    """Replace the whole dataset by the uploaded files.  files: list of (filename, bytes)."""
    parsed, errors = [], []
    for name, raw in files:
        try:
            parsed.append(parse_equinox_bytes(raw, source_file=name))
        except (EquinoxParseError, ValueError) as exc:
            errors.append((name, str(exc)))
    return persist(parsed, errors, source="téléversement", calibrate=calibrate)


def merge_uploads(files: list, data_dir: str, calibrate: bool = True) -> dict:
    """Merge uploaded exports into the reference folder (one file per station, the upload wins)
    and rebuild the dataset from the whole folder, so that the dataset-level inference
    (families, volumes, attribute mix) stays consistent across all stations."""
    new, errors = [], []
    for name, raw in files:
        try:
            new.append((parse_equinox_bytes(raw, source_file=name), raw))
        except (EquinoxParseError, ValueError) as exc:
            errors.append({"file": name, "message": str(exc)})
    if not new:
        return {"ok": False, "stations": 0, "errors": errors}

    existing = defaultdict(list)
    for f in glob.glob(os.path.join(data_dir, "**", "*.csv"), recursive=True):
        try:
            existing[parse_equinox_file(f).code].append(f)
        except (EquinoxParseError, OSError, ValueError):
            continue
    added, replaced = [], []
    for st, raw in new:
        for old in existing.get(st.code, []):
            os.remove(old)
        target = os.path.join(data_dir, st.line_code or "AUTRE")
        os.makedirs(target, exist_ok=True)
        with open(os.path.join(target, f"{st.code}.csv"), "wb") as fh:
            fh.write(raw)
        (replaced if st.code in existing else added).append(st.code)

    report = import_directory(data_dir, calibrate=calibrate)
    report["added"] = sorted(added)
    report["replaced"] = sorted(replaced)
    report["errors"] = errors + report.get("errors", [])
    return report


def persist(parsed: list, errors: list, source: str, calibrate: bool = True) -> dict:
    if not parsed:
        return {"ok": False, "stations": 0, "errors": [{"file": f, "message": m} for f, m in errors]}

    # de-duplicate stations (last file wins)
    by_code = {}
    dup = []
    for st in parsed:
        if st.code in by_code:
            dup.append(st.code)
        by_code[st.code] = st
    parsed = list(by_code.values())

    for ds in Dataset.query.all():
        db.session.delete(ds)
    db.session.flush()

    first = parsed[0]
    ds = Dataset(
        plant=first.get("usine"),
        hypothese=first.get("hypothese"),
        programme=first.get("programme"),
        author=first.author,
        exported_at=first.exported_at,
        source=source,
        calibrated=calibrate,
        lock_version=0,
    )
    db.session.add(ds)
    db.session.flush()

    all_ops = [op for st in parsed for op in st.operations]
    families = sorted({f for op in all_ops for f in families_of(op.condition)})
    entries = [(split_lines(op.condition), op.volume) for op in all_ops if op.active and op.condition]
    known = build_known_volumes(entries)
    vol_total = max((st.get("volume_total") or 0) for st in parsed) or 1.0
    fam_vol = family_volumes(known, families, vol_total)
    groups = detect_groups(all_ops, families, fam_vol)
    mix = attribute_mix(entries, known, families, fam_vol)

    by_line = defaultdict(list)
    for st in parsed:
        by_line[st.line_code].append(st)

    report = {"ok": True, "dataset_id": ds.id, "lines": {}, "stations": 0, "operations": 0,
              "errors": [{"file": f, "message": m} for f, m in errors],
              "duplicates": dup, "families": fam_vol, "groups": groups}

    for line_code, sts in sorted(by_line.items()):
        tdefs = Counter(st.get("tdef") for st in sts if st.get("tdef"))
        tdef = tdefs.most_common(1)[0][0] if tdefs else 56.0
        line = Line(
            dataset_id=ds.id,
            code=line_code,
            name=sts[0].line_name,
            uep_raw=sts[0].uep_raw,
            tdef=tdef,
            volume_total=vol_total,
            families=fam_vol,
            groups=groups,
            attr_mix=mix,
            known_lines={k: round(v, 3) for k, v in sorted(known.items())},
        )
        db.session.add(line)
        db.session.flush()
        ref = load_referentiel(line_code)
        n_ops = 0
        for st in sorted(sts, key=lambda s: (s.pitch, SIDE_ORDER.get(s.side, 9), s.code)):
            if calibrate:
                times, resid = calibrate_station(st.operations, st.vts)
            else:
                times, resid = [op.time for op in st.operations], 0.0
            sigs = infer_station_signatures(st.operations, len(st.vts), families)
            crit = derive_criticite(st, ref)
            ttm_calc = sum(times[i] * op.volume for i, op in enumerate(st.operations) if op.active) / vol_total
            station = Station(
                line_id=line.id,
                code=st.code,
                short=st.short,
                zone=st.zone,
                pitch=st.pitch,
                side=st.side,
                label=st.label,
                label_raw=st.label_raw,
                effectif=int(st.get("effectif") or 0),
                nb_pas=int(st.get("nb_pas") or 1),
                type=st.get("type"),
                tdef=st.get("tdef"),
                ttm=st.get("ttm"),
                volume=st.get("volume"),
                volume_total=st.get("volume_total"),
                dispo_glob=st.get("dispo_glob"),
                pct_oc=st.get("pct_oc"),
                stabilite=st.get("stabilite"),
                dispo_reelle=st.get("dispo_reelle"),
                pct_activite=st.get("pct_activite"),
                ratio_tpur_tc=st.get("ratio_tpur_tc"),
                cr=st.get("cr"),
                hauteur=st.get("hauteur"),
                coeff_equil=st.get("coeff_equil"),
                poids_ergo=st.get("poids_ergo"),
                criticite=crit,
                equipment=derive_equipment(st, crit),
                ttm_calc=round(ttm_calc, 3),
                calib_residual=round(resid, 3),
                source_file=st.source_file,
                exported_at=st.exported_at,
                warnings=st.warnings,
            )
            db.session.add(station)
            db.session.flush()
            for k, vt in enumerate(st.vts):
                sig, conflicts = sigs[k]
                charge_calc = sum(
                    times[i] for i, op in enumerate(st.operations)
                    if op.active and k < len(op.marks) and op.marks[k] is not None
                )
                db.session.add(VT(
                    station_id=station.id,
                    idx=k,
                    charge=vt.charge,
                    charge_calc=round(charge_calc, 3),
                    volume=vt.volume,
                    pct=vt.pct,
                    family_domain=sorted(sig.fams),
                    group_code=group_of_domain(groups, sig.fams),
                    literals=dict(sorted(sig.lits.items())),
                    conflicts=conflicts,
                ))
            for i, op in enumerate(st.operations):
                _, err = parse_condition_safe(op.condition)
                fv = op_family_volumes(op.condition, op.volume, known, fam_vol) if op.condition else {}
                db.session.add(Operation(
                    station_id=station.id,
                    seq=op.seq,
                    rank=op.rank,
                    rank_raw=op.rank_raw,
                    code=op.code,
                    kind=op.kind,
                    subkind=op.subkind,
                    time_raw=op.time,
                    time=times[i],
                    label=op.label,
                    condition=op.condition,
                    sr=op.sr,
                    volume=op.volume,
                    marks=op.marks,
                    families=families_of(op.condition),
                    fam_volumes=fv,
                    active=op.active,
                    user_lock=False,
                    parse_error=bool(err),
                ))
                n_ops += 1
            db.session.add(ImportLog(
                dataset_id=ds.id, filename=st.source_file, station_code=st.code, status="ok",
                message=("; ".join(st.warnings) if st.warnings else
                         f"{len(st.operations)} opérations, {len(st.vts)} VT, résidu calibrage {resid:.2f} s"),
            ))
        report["lines"][line_code] = {"stations": len(sts), "operations": n_ops}
        report["stations"] += len(sts)
        report["operations"] += n_ops
    for f, m in errors:
        db.session.add(ImportLog(dataset_id=ds.id, filename=f, station_code=None, status="error", message=m))
    db.session.commit()
    invalidate_models()
    return report
