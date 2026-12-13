"""Import of the plant JES workbooks (one Excel workbook per station) as JES of the application.

Every sheet JESn becomes a JES with source "usine": official number, content, signatures and
revision history are kept, the illustrations are rebuilt (photo + pictograms, circles and arrows
editable in the application).  The sheet is attached to the operations of the current gamme whose
codes are written in its header ("N° de l'opération"), or failing that to the operations listed
for it on the Chronologie sheet; its station is the one where these operations are today.

Re-importing a workbook updates its sheets in place.  Drafts generated for the operations covered
by a plant sheet are removed (manual JES are kept); the other operations keep or get a draft.
"""
from __future__ import annotations

import os
import re
from collections import Counter, defaultdict

from extensions import db
from models import Jes
from services import jes as svc
from services.jes_excel import WorkbookJes, norm_label, read_workbook

EXTENSIONS = (".xlsx", ".xlsm")


def new_report() -> dict:
    return {"files": 0, "sheets": 0, "created": 0, "updated": 0, "photos": 0, "unmatched": 0,
            "drafts_removed": 0, "drafts_created": 0, "covered_operations": 0, "moved": 0,
            "warnings": [], "items": [], "skipped": []}


def _line_ops(line) -> tuple:
    """code -> [(station, op)], main-operation code -> [(station, block index, op)], label -> [(station, op)]."""
    by_code, mains, by_label = defaultdict(list), defaultdict(list), defaultdict(list)
    for st in line.stations:
        for op in st.operations:
            if op.code:
                by_code[op.code].append((st, op))
                if op.label:
                    by_label[norm_label(op.label)].append((st, op))
        for i, block in enumerate(svc.station_blocks(st), start=1):
            mains[block["main"].code].append((st, i, block["main"]))
    return by_code, mains, by_label


def _station_for_code(line, code: str | None):
    """Station of the application for a station code written on a workbook (zone letters may differ)."""
    if not code:
        return None
    exact = next((s for s in line.stations if s.code == code), None)
    if exact is not None:
        return exact
    m = re.match(r"\d[A-Z]{2}\d[A-Z](\d{2})([A-Z])$", code)
    if not m:
        return None
    pitch, side = int(m.group(1)), m.group(2)
    same = [s for s in line.stations if s.pitch == pitch and s.side == side]
    return same[0] if same else next((s for s in line.stations if s.pitch == pitch), None)


def _remove_photos(j: Jes) -> None:
    for p in list(j.photos):
        svc.delete_photo_file(p)
        j.photos.remove(p)  # delete-orphan cascade
    j.pictos_photo_id = None
    db.session.flush()


def import_workbook(source, filename: str, report: dict | None = None, progress=None) -> dict:
    """Import one workbook (path or bytes).  Returns the report (counts, warnings, imported sheets)."""
    rep = report if report is not None else new_report()
    filename = os.path.basename(filename)
    wb: WorkbookJes = read_workbook(source, filename, with_images=True)
    if not wb.jes_sheets:
        rep["skipped"].append(filename)  # gamme exports and other workbooks without JES sheets
        return rep
    rep["files"] += 1
    rep["warnings"].extend(f"{filename} : {w}" for w in wb.warnings)
    line = svc.active_line(wb.line_code) if wb.line_code else None
    if line is None:
        rep["warnings"].append(f"{filename} : ligne {'inconnue (' + wb.line_code + ')' if wb.line_code else 'non trouvée dans le classeur'}"
                               " — classeur ignoré")
        return rep
    if not wb.sheets:
        rep["warnings"].append(f"{filename} : aucune feuille JES lisible")
        return rep
    by_code, mains, by_label = _line_ops(line)
    chrono = defaultdict(list)
    for row in wb.chrono:
        chrono[row.jes].append(row)
    previous = {j.origin_sheet: j for j in Jes.query.filter_by(source="usine", origin_file=filename).all()}
    wb_station = _station_for_code(line, wb.station_code)
    covered_mains: set = set()
    seen_sheets = set()
    for k, sj in enumerate(wb.sheets, start=1):
        if progress:
            progress(k / max(1, len(wb.sheets)), f"{filename} — {sj.sheet}")
        codes = list(sj.op_codes)
        matched = [c for c in codes if c in by_code]
        if not matched:  # header codes unknown to the gamme: try the operation labels of the Chronologie
            for row in chrono.get(sj.index, []):
                for _st, op in by_label.get(norm_label(row.label), []):
                    if op.code not in codes:
                        codes.append(op.code)
                    if op.code not in matched:
                        matched.append(op.code)
        counter = Counter(st.code for c in matched for st, _op in by_code[c])
        home = None
        if counter:
            best = max(counter.items(), key=lambda kv: (kv[1], wb_station is not None and kv[0] == wb_station.code))
            home = next(s for s in line.stations if s.code == best[0])
        home = home or wb_station
        if home is None:
            rep["warnings"].append(f"{filename} {sj.sheet} : poste introuvable dans la gamme — feuille ignorée")
            continue
        at_home = [c for c in codes if any(st.code == home.code for st, _i, _op in mains.get(c, []))]
        primary = (at_home or [c for c in codes if c in mains] or matched or codes or [""])[0]
        block = next(((i, op) for st, i, op in mains.get(primary, []) if st.code == home.code), None) \
            or next(((i, op) for _st, i, op in mains.get(primary, [])), None)
        for c in codes:
            covered_mains.update((st.code, c) for st, _i, _op in mains.get(c, []))
        history = sj.history or [{"version": 0, "label": "Création", "date": svc._today()}]
        payload = {
            "line_code": line.code, "station_code": home.code, "origin_station_code": home.code,
            "op_code": primary, "op_seq": block[1].seq if block else None,
            "jes_index": block[0] if block else (sj.index or k),
            "number": sj.number or f"{wb.station_code or home.code}-{sj.sheet}",
            "title": sj.title, "vehicle_type": sj.vehicle_type, "silhouette": sj.silhouette, "option": sj.option,
            "alert_posture": (sj.alert_posture or "-")[:16], "alert_charge": (sj.alert_charge or "-")[:16],
            "time_standard": sj.time_standard, "time_physical": sj.time_physical,
            "work_height_target": sj.work_height_target, "work_height_real": sj.work_height_real,
            "epi": sj.epi, "epi_precision": sj.epi_precision, "particular_points": sj.particular_points or "-",
            "phases": sj.phases, "key_points": sj.key_points, "signatures": sj.signatures, "history": history[-12:],
            "version": max((h.get("version") or 0) for h in history), "ref": sj.ref, "status": "valide",
            "source": "usine", "op_codes": codes, "origin_file": filename, "origin_sheet": sj.sheet,
            "plant_station": wb.station_code,
        }
        j = previous.get(sj.sheet)
        if j is None:
            j = Jes(**payload)
            db.session.add(j)
            db.session.flush()
            rep["created"] += 1
        else:
            moved = j.station_code != home.code
            for key, val in payload.items():
                setattr(j, key, val)
            _remove_photos(j)
            rep["updated"] += 1
            rep["moved"] += 1 if moved else 0
        seen_sheets.add(sj.sheet)
        illustrations = []
        for slot in sj.slots:
            item = {"slot": slot.slot, "label": slot.label, "photo_id": None, "annotations": slot.annotations}
            if slot.image:
                p = svc.add_photo_bytes(j, slot.image, f"{os.path.splitext(filename)[0]}_{sj.sheet}_{slot.slot}.jpg",
                                        slot.width, slot.height)
                item["photo_id"] = p.id
                rep["photos"] += 1
            illustrations.append(item)
        j.illustrations = illustrations or svc.default_illustrations(len(sj.phases))
        if sj.pictos and sj.pictos.image:
            p = svc.add_photo_bytes(j, sj.pictos.image, f"{os.path.splitext(filename)[0]}_{sj.sheet}_pictos.png",
                                    sj.pictos.width, sj.pictos.height)
            j.pictos_photo_id = p.id
        rep["sheets"] += 1
        if not matched:
            rep["unmatched"] += 1
            rep["warnings"].append(f"{filename} {sj.sheet} ({sj.number}) : codes {', '.join(sj.op_codes) or '—'} absents de la "
                                   f"gamme actuelle — rattachée au poste {home.short}")
        rep["items"].append({"file": filename, "sheet": sj.sheet, "number": j.number, "station": home.short,
                             "plant_station": wb.station_code, "codes": codes, "matched": len(matched),
                             "illustrations": sum(1 for s in sj.slots if s.image)})
        db.session.commit()
    # sheets deleted from the workbook since the previous import
    for name, j in previous.items():
        if name not in seen_sheets:
            _remove_photos(j)
            db.session.delete(j)
    # drafts of the covered operations are replaced by the plant sheets
    if covered_mains:
        for j in Jes.query.filter(Jes.line_code == line.code, Jes.source.in_(("auto", "exemple"))).all():
            if (j.origin_station_code, j.op_code) in covered_mains:
                _remove_photos(j)
                db.session.delete(j)
                rep["drafts_removed"] += 1
    rep["covered_operations"] += len(covered_mains)
    db.session.commit()
    return rep


def workbook_files(paths: list) -> list:
    out = []
    for path in paths:
        if os.path.isdir(path):
            for root, _dirs, files in os.walk(path):
                for f in sorted(files):
                    if f.lower().endswith(EXTENSIONS) and not f.startswith("~$"):
                        out.append(os.path.join(root, f))
        elif os.path.isfile(path) and path.lower().endswith(EXTENSIONS):
            out.append(path)
    return sorted(dict.fromkeys(out), key=lambda p: os.path.basename(p).upper())


def import_paths(paths: list, progress=None, complete: bool = True) -> dict:
    """Import workbooks (files or folders, recursively), then create drafts for the other operations."""
    rep = new_report()
    files = workbook_files(paths)
    seen_names = set()
    for i, path in enumerate(files):
        name = os.path.basename(path)
        if name.upper() in seen_names:  # copies of the same workbook in several folders
            rep["warnings"].append(f"{path} : même nom qu'un classeur déjà importé — ignoré")
            continue
        seen_names.add(name.upper())
        if progress:
            progress(i / max(1, len(files)), f"Lecture de {name} ({i + 1}/{len(files)})")
        try:
            import_workbook(path, name, rep)
        except Exception as exc:  # noqa: BLE001 - report and continue with the next workbook
            db.session.rollback()
            rep["warnings"].append(f"{name} : import impossible ({type(exc).__name__}: {exc})")
    if complete:
        rep["drafts_created"] = sum(svc.generate_all().values())
    return rep


def import_uploads(files: list, progress=None) -> dict:
    """Uploaded workbooks: [(filename, bytes)]."""
    rep = new_report()
    for i, (name, data) in enumerate(files):
        if progress:
            progress(i / max(1, len(files)), f"Lecture de {name} ({i + 1}/{len(files)})")
        try:
            import_workbook(data, name, rep)
        except Exception as exc:  # noqa: BLE001
            db.session.rollback()
            rep["warnings"].append(f"{name} : import impossible ({type(exc).__name__}: {exc})")
    rep["drafts_created"] = sum(svc.generate_all().values())
    return rep
