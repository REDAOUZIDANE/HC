"""Fiches JES (Job Element Sheets): generation from the EQUINOX gammes, numbering, persistence.

A JES describes one operation of the gamme (an assignable unit: the operation preceded by its
complementary operations — walk, tool pick-up).  Numbering follows the plant convention seen on
the reference sheet ``KE-P21-HC1-17R-JES 1``:

    <plant>-<silhouette>-<line>-<pitch><side>-JES <rank of the operation in the station>

Everything generated automatically (phases, key points) is a *draft*: the sheet carries the
status "brouillon" until it is validated by the hierarchy (SV / TL signatures).
"""
from __future__ import annotations

import math
import os
import re
import shutil
import uuid
from datetime import date

from flask import current_app

from extensions import db
from models import Jes, JesPhoto, Line, Station, utcnow

# ---------------------------------------------------------------------------------- vocabulary
# EQUINOX abbreviations -> words (titles stay upper case, without accents, as on the sheets)
ABBREV = {
    "FSC": "FAISCEAU", "MEP": "MISE EN PLACE", "G": "GAUCHE", "D": "DROIT", "AVG": "AVANT GAUCHE",
    "AVD": "AVANT DROIT", "ARG": "ARRIERE GAUCHE", "ARD": "ARRIERE DROIT", "AR": "ARRIERE", "AV": "AVANT",
    "HAB": "HABITACLE", "PPL": "PRINCIPAL", "PDB": "PLANCHE DE BORD", "FIX": "FIXER", "INSONO": "INSONORISANT",
    "INF": "INFERIEUR", "SUPP": "SUPPORT", "SUP": "SUPERIEUR", "CHEMN": "CHEMINER", "CHEMNT": "CHEMINEMENT",
    "BRCH": "BRANCHER", "BRCHT": "BRANCHEMENT", "LAT": "LATERAL", "DERIV": "DERIVATION", "BRID": "BRIDER",
    "PAVI": "PAVILLON", "DBL": "DOUBLURE", "OBTUR": "OBTURATEUR", "CONNECT": "CONNECTEUR", "CONNEX": "CONNEXION",
    "INT": "INTERIEUR", "CENTR": "CENTRAL", "CENT": "CENTRAL", "ADH": "ADHESIF", "ADHES": "ADHESIF",
    "GARN": "GARNITURE", "CUST": "CUSTODE", "ENROUL": "ENROULEUR", "TRACA": "TRACABILITE", "SERR": "SERRER",
    "CDE": "COMMANDE", "TUY": "TUYAU", "BRCD": "BRANCARD", "ACCEL": "ACCELERATEUR", "AGRAF": "AGRAFER",
    "AGR": "AGRAFER", "TRAV": "TRAVERSE", "ANT": "ANTENNE", "EMET": "EMETTEUR", "RESERV": "RESERVOIR",
    "TABL": "TABLIER", "ETIQ": "ETIQUETTE", "POS": "POSITIONNER", "MOT": "MOTEUR", "CEINT": "CEINTURE",
    "CEINTU": "CEINTURE", "PLANCH": "PLANCHER", "PTE": "PORTE", "ENS": "ENSEMBLE", "CALC": "CALCULATEUR",
    "EMBRAY": "EMBRAYAGE", "PREPA": "PREPARATION", "ENJO": "ENJOLIVEUR", "DEFLECT": "DEFLECTEUR",
    "CAPT": "CAPTEUR", "COND": "CONDUCTEUR", "COT": "COTE", "PED": "PEDALE", "PEDAL": "PEDALE",
    "VEH": "VEHICULE", "BV": "BOITE DE VITESSES", "BVA": "BOITE DE VITESSES AUTOMATIQUE", "COLL": "COLLER",
    "CHEMINT": "CHEMINEMENT", "SERRT": "SERRAGE", "RACC": "RACCORDER", "ALIM": "ALIMENTATION",
    "CLIM": "CLIMATISATION", "INTERFAC": "INTERFACE", "EXTRAC": "EXTRACTEUR", "AMPLI": "AMPLIFICATEUR",
}
# Accented forms for the phase descriptions (sentence case)
ACCENTS = {
    "deplacement": "déplacement", "arriere": "arrière", "vehicule": "véhicule", "securite": "sécurité",
    "pedale": "pédale", "pedalier": "pédalier", "deflecteur": "déflecteur", "inferieur": "inférieur",
    "superieur": "supérieur", "lateral": "latéral", "laterale": "latérale", "controler": "contrôler",
    "controle": "contrôle", "ecrou": "écrou", "etiquette": "étiquette", "emetteur": "émetteur",
    "reservoir": "réservoir", "accelerateur": "accélérateur", "etancheite": "étanchéité",
    "degraisser": "dégraisser", "tracabilite": "traçabilité", "cable": "câble", "cables": "câbles",
    "boitier": "boîtier", "boite": "boîte", "preparation": "préparation", "poignee": "poignée",
    "conformite": "conformité", "derivation": "dérivation", "electrique": "électrique", "butee": "butée",
    "butees": "butées", "defretter": "défretter", "equilibreur": "équilibreur", "entree": "entrée",
    "retracteur": "rétracteur", "debrayage": "débrayage", "cote": "côté", "interieur": "intérieur",
    "element": "élément", "elementaire": "élémentaire", "insonorisant": "insonorisant", "verifier": "vérifier",
    "positionner": "positionner", "deposer": "déposer", "deplacer": "déplacer", "decoller": "décoller",
    "fleche": "flèche", "ecran": "écran", "electrovanne": "électrovanne", "verin": "vérin",
}

KEY_TYPES = {
    "securite": "Sécurité / Ergonomie",
    "qualite": "Qualité",
    "metier": "Métier",
    "couts": "Coûts",
    "environnement": "Environnement",
}

EPI_LIST = [
    (1, "Protecteur de poignet ou de bras"),
    (2, "Casquette"),
    (3, "Gants"),
    (4, "Protection auditive"),
    (5, "Lunettes"),
    (6, "Gants spéciaux"),
    (7, "Autre"),
]

# (keywords, type, text, why) — suggestions, flagged auto=True until reviewed
KEY_RULES = [
    (("BRANCHER", "BRANCHEMENT", "CONNECTEUR", "CONNEXION", "INTERCO", "RACCORDER"), "qualite",
     "Connecteur enfoncé à fond et verrouillé : clic audible + contrôle visuel et test de tirage (push-pull)",
     "Éviter un défaut électrique (panne, voyant allumé, retouche fin de ligne)"),
    (("VISSER", "SERRER", "SERRAGE", "ECROU", "VIS"), "qualite",
     "Vissage au couple : attendre le compte-rendu vert de la visseuse avant de relâcher",
     "Tenue mécanique et traçabilité du serrage (CR)"),
    (("AGRAFER", "AGRAFE", "AGRAFES", "CLIPPER", "CLIPS", "CLIP", "CLIPPAGE", "BRIDER", "BRIDAGE", "EPINGLER"), "qualite",
     "Agrafe / bride engagée à fond, sans jeu ; faisceau plaqué sans tension",
     "Éviter bruits, frottements et blessure du faisceau"),
    (("CHEMINER", "CHEMINEMENT"), "qualite",
     "Respecter le cheminement de référence : pas de contact arête vive, pas de boucle",
     "Éviter coupure ou usure du faisceau / tuyau"),
    (("COLLER", "ADHESIF", "ENCOLLAGE", "MOUSSE", "FILM", "ETIQUETTE"), "qualite",
     "Surface propre et sèche ; maroufler sans bulle ni pli",
     "Tenue du collage et étanchéité"),
    (("RIVET", "RIVETEUSE"), "metier",
     "Riveteuse perpendiculaire à la tôle, rivet plaqué avant sertissage",
     "Tenue de la fixation"),
    (("PQG", "CONTROLER", "CONTROLE", "LIRE", "LECTURE", "VERIFIER"), "qualite",
     "Contrôle visuel : valider ou déclarer le défaut au PQG",
     "Ne transmettre aucun défaut au client suivant"),
    (("FIXER", "FIXATION"), "metier",
     "Pièce plaquée en appui, toutes les fixations posées avant de quitter le poste",
     "Tenue de la pièce, absence de bruit / vibration"),
    (("MONTER", "MISE", "POSITIONNER", "PLACER", "PRESENTER"), "metier",
     "Présenter la pièce sur ses pions / repères de centrage avant fixation",
     "Géométrie, jeux et affleurements conformes"),
]


def _plant_prefix(plant: str | None) -> str:
    m = re.match(r"[A-Za-z]+", plant or "")
    return (m.group(0).upper() if m else "KE")[:3]


def _fix_text(text: str) -> str:
    return (text or "").replace("C�BLE", "CÂBLE").replace("�", "")


def expand_label(label: str) -> str:
    """'BRCH FSC HAB-VOLET ET BRIDER/CUSTODE G' -> 'BRANCHER FAISCEAU HABITACLE-VOLET ET BRIDER/CUSTODE GAUCHE'."""
    text = _fix_text(label).upper()
    parts = re.split(r"([\s/+\-,.()'=:&]+)", text)
    out = []
    for p in parts:
        out.append(ABBREV.get(p, p) if p and not re.fullmatch(r"[\s/+\-,.()'=:&]+", p) else p)
    return re.sub(r"\s+", " ", "".join(out)).strip()


def sentence(text: str) -> str:
    """Upper-case gamme text -> sentence case with French accents; '/' reads 'sur'."""
    t = expand_label(text)
    t = re.sub(r"\s*/\s*", " sur ", t)
    t = re.sub(r"\s+", " ", t).strip().lower()
    words = re.split(r"(\W+)", t)
    t = "".join(ACCENTS.get(w, w) for w in words)
    return t[:1].upper() + t[1:] if t else t


def split_phases(label: str) -> list:
    pieces = re.split(r"\s*\+\s*|\s+ET\s+", _fix_text(label).upper())
    return [p.strip() for p in pieces if p and p.strip() and not re.fullmatch(r"=+.*=+", p.strip())]


def condition_info(condition: str, silhouettes: dict, group_of: dict) -> dict:
    """Vehicle type (families), silhouette and option from an EQUINOX diversity condition."""
    fams, opts = [], []
    for line in re.split(r"[\n;]+", condition or ""):
        line = line.strip().rstrip("*").strip()
        if not line:
            continue
        fam, _, rest = line.partition(".")
        fam = fam.strip()
        if fam and fam not in fams:
            fams.append(fam)
        rest = rest.strip()
        if rest and rest not in opts:
            opts.append(rest)
    fams.sort()
    sil = []
    for f in fams:
        s = silhouettes.get(f) or group_of.get(f) or f
        if s not in sil:
            sil.append(s)
    option = "TT" if not opts else " · ".join(opts)
    if len(option) > 120:
        option = option[:117] + "…"
    return {"vehicle_type": "/".join(fams) or "TT", "silhouette": " · ".join(sil) or "-", "option": option,
            "families": fams}


def is_jes_op(op) -> bool:
    return bool(op.active) and op.subkind not in ("SEP", "LIBRE") and (op.time or 0) > 0


def station_blocks(station) -> list:
    """Operations of a station grouped as JES blocks: [OC ..., main operation] in synoptic order."""
    ops = [op for op in station.operations if is_jes_op(op)]
    ops.sort(key=lambda o: (o.rank if o.rank is not None else 10 ** 6, o.seq))
    blocks, pending = [], []
    for op in ops:
        if op.kind == "OC":
            pending.append(op)
            continue
        blocks.append({"main": op, "pre": pending, "post": []})
        pending = []
    if pending and blocks:
        blocks[-1]["post"].extend(pending)
    return blocks


def suggest_key_points(phases: list, sr: str, poids_ergo: str | None, label_up: str) -> list:
    out = []
    words = set(re.split(r"[^A-Z0-9]+", label_up))
    if "S" in (sr or "") or {"AIRBAG", "CEINTURE", "FREIN", "FREINS", "SECURITE"} & words:
        out.append({"type": "securite", "text": "Opération sécurité : aucun écart toléré, autocontrôle systématique",
                    "why": "Sécurité du client final", "phase": 1, "auto": True})
    if "R" in (sr or ""):
        out.append({"type": "qualite", "text": "Opération réglementaire : respect strict du mode opératoire",
                    "why": "Conformité réglementaire / homologation", "phase": 1, "auto": True})
    for keys, typ, text, why in KEY_RULES:
        hit_phase = None
        for i, ph in enumerate(phases):
            ph_words = set(re.split(r"[^A-Z0-9]+", expand_label(ph["source"]).upper()))
            if set(keys) & ph_words:
                hit_phase = i + 1
                break
        if hit_phase and not any(k["text"] == text for k in out):
            out.append({"type": typ, "text": text, "why": why, "phase": hit_phase, "auto": True})
        if len(out) >= 3:
            break
    if (poids_ergo or "").lower().startswith("lourd") and len(out) < 4:
        out.append({"type": "securite", "text": "Charge physique lourde : postures de référence, aides à la manutention",
                    "why": "Prévention des TMS", "phase": 1, "auto": True})
    return out[:4]


def jes_number(prefix: str, silhouette: str, line_code: str, station, index: int) -> str:
    short = station.short or ""
    loc = short[len(station.zone or ""):] if station.zone and short.startswith(station.zone) else short
    sil = (silhouette or "-").replace(" · ", "/")
    return f"{prefix}-{sil}-{line_code}-{loc}-JES {index}"


def _today() -> str:
    return date.today().isoformat()


def _line_context(line: Line) -> dict:
    sil = current_app.config.get("JES_SILHOUETTES", {}) or {}
    group_of = {}
    for g in line.groups or []:
        for f in g.get("families", []):
            group_of[f] = g.get("code")
    return {"silhouettes": sil, "group_of": group_of, "prefix": _plant_prefix(line.dataset.plant if line.dataset else "KE")}


def draft_payload(line: Line, station: Station, block: dict, index: int, ctx: dict | None = None) -> dict:
    ctx = ctx or _line_context(line)
    op = block["main"]
    info = condition_info(op.condition, ctx["silhouettes"], ctx["group_of"])
    phases = []
    for oc in block["pre"]:
        for piece in split_phases(oc.label):
            phases.append({"description": sentence(piece), "savoir_faire": "", "source": piece})
    for piece in split_phases(op.label) or [op.label]:
        phases.append({"description": sentence(piece), "savoir_faire": "", "source": piece})
    for oc in block["post"]:
        for piece in split_phases(oc.label):
            phases.append({"description": sentence(piece), "savoir_faire": "", "source": piece})
    phases = phases[:8]
    total = sum((o.time or 0) for o in block["pre"] + [op] + block["post"])
    keys = suggest_key_points(phases, op.sr, station.poids_ergo, expand_label(op.label))
    for p in phases:
        p.pop("source", None)
    particular = "-"
    if info["option"] != "TT":
        particular = f"Uniquement pour la diversité : {info['option']}"
    today = _today()
    return {
        "line_code": line.code,
        "station_code": station.code,
        "origin_station_code": station.code,
        "op_code": op.code,
        "op_seq": op.seq,
        "jes_index": index,
        "number": jes_number(ctx["prefix"], info["silhouette"], line.code, station, index),
        "title": expand_label(op.label),
        "vehicle_type": info["vehicle_type"],
        "silhouette": info["silhouette"],
        "option": info["option"],
        "alert_posture": "-",
        "alert_charge": "OUI" if (station.poids_ergo or "").lower().startswith("lourd") else "-",
        "time_standard": round(total, 1),
        "time_physical": float(math.ceil(total - 1e-9)),
        "work_height_target": station.hauteur,
        "work_height_real": None,
        "epi": [3],
        "epi_precision": "",
        "particular_points": particular,
        "phases": phases,
        "key_points": keys,
        "illustrations": default_illustrations(len(phases)),
        "signatures": {},
        "history": [{"version": 0, "label": "Création", "date": today}],
        "version": 0,
        "ref": "",
        "status": "brouillon",
        "source": "auto",
    }


def default_illustrations(n_phases: int) -> list:
    out = [{"slot": "overview", "label": "VUE D'ENSEMBLE", "photo_id": None, "annotations": []}]
    for i in range(min(max(n_phases, 1), 5)):
        out.append({"slot": f"phase{i + 1}", "label": f"PHASE {i + 1}", "photo_id": None, "annotations": []})
    return out


# ---------------------------------------------------------------------------------- queries
def active_line(code: str) -> Line | None:
    from engine.cache import active_dataset

    ds = active_dataset()
    if ds is None:
        return None
    return Line.query.filter_by(dataset_id=ds.id, code=code).first()


class JesIndex:
    """The JES of a line looked up by operation.

    A plant sheet (source "usine") answers for every operation code written on it, whatever the
    station the gamme puts the operation in today; otherwise the JES generated for the operation
    (keyed by its EQUINOX station of origin and code) is used."""

    def __init__(self, line_code: str):
        self.line_code = line_code
        self.rows = Jes.query.filter_by(line_code=line_code).all()
        self.keyed: dict = {}
        self.covering: dict = {}
        for j in self.rows:
            self.add(j)

    def add(self, j: Jes) -> None:
        self.keyed.setdefault((j.origin_station_code, j.op_code), []).append(j)
        if j.source == "usine":
            for code in j.op_codes or [j.op_code]:
                self.covering.setdefault(code, []).append(j)

    def plant(self, origin_station: str, op_code: str) -> Jes | None:
        rows = self.covering.get(op_code)
        if not rows:
            return None

        def rank(j):
            # the sheet of the station's own workbook first (zone letters may differ: compare pitch + side)
            codes = j.op_codes or []
            own = bool(j.plant_station) and j.plant_station[-3:] == (origin_station or "")[-3:]
            return (j.origin_station_code != origin_station, not own, codes.index(op_code) if op_code in codes else 99,
                    j.jes_index or 0, j.id)

        return min(rows, key=rank)

    def generated(self, origin_station: str, op_code: str, op_seq: int | None = None) -> Jes | None:
        rows = self.keyed.get((origin_station, op_code)) or []
        rows = [r for r in rows if r.source != "usine"]
        if not rows:
            return None
        if len(rows) > 1 and op_seq is not None:
            for r in rows:
                if r.op_seq == op_seq:
                    return r
        return rows[0]

    def find(self, origin_station: str, op_code: str, op_seq: int | None = None) -> Jes | None:
        return self.plant(origin_station, op_code) or self.generated(origin_station, op_code, op_seq)


def find_jes(line_code: str, origin_station: str, op_code: str, op_seq: int | None = None,
             index: JesIndex | None = None) -> Jes | None:
    return (index or JesIndex(line_code)).find(origin_station, op_code, op_seq)


def create_draft(line: Line, station: Station, op_id: int | None = None, overwrite: bool = False, ctx=None,
                 index: JesIndex | None = None) -> list:
    """Create the JES drafts of a station (all blocks, or only the block of op_id).

    Operations covered by a plant JES get no draft; a plant JES is never overwritten."""
    ctx = ctx or _line_context(line)
    index = index or JesIndex(line.code)
    made = []
    for i, block in enumerate(station_blocks(station), start=1):
        op = block["main"]
        if op_id is not None and op.id != op_id and all(o.id != op_id for o in block["pre"] + block["post"]):
            continue
        if index.plant(station.code, op.code) is not None:
            continue
        existing = index.generated(station.code, op.code, op.seq)
        if existing is not None and not overwrite:
            continue
        payload = draft_payload(line, station, block, i, ctx)
        if existing is not None:
            keep_photos = existing.illustrations or []
            for k, v in payload.items():
                setattr(existing, k, v)
            existing.illustrations = _merge_illustrations(payload["illustrations"], keep_photos)
            made.append(existing)
        else:
            j = Jes(**payload)
            db.session.add(j)
            index.add(j)
            made.append(j)
    db.session.commit()
    return made


def _merge_illustrations(new: list, old: list) -> list:
    by_slot = {it.get("slot"): it for it in old or []}
    out = []
    for it in new:
        prev = by_slot.get(it["slot"])
        out.append(prev if prev and prev.get("photo_id") else it)
    return out


def generate_line(line: Line, overwrite: bool = False) -> dict:
    ctx = _line_context(line)
    index = JesIndex(line.code)
    created = 0
    for st in line.stations:
        created += len(create_draft(line, st, overwrite=overwrite, ctx=ctx, index=index))
    return {"created": created}


def generate_all() -> dict:
    """Drafts for every operation of every line of the active dataset that has no JES yet."""
    from engine.cache import active_dataset

    ds = active_dataset()
    if ds is None:
        return {}
    out = {}
    for line in Line.query.filter_by(dataset_id=ds.id).order_by(Line.code).all():
        made = generate_line(line)["created"]
        if made:
            out[line.code] = made
    return out


def jes_brief(j: Jes | None) -> dict | None:
    if j is None:
        return None
    photos = sum(1 for it in (j.illustrations or []) if it.get("photo_id"))
    cover = next((it.get("photo_id") for it in (j.illustrations or []) if it.get("photo_id")), None)
    return {
        "id": j.id, "number": j.number, "title": j.title, "status": j.status, "version": j.version,
        "station_code": j.station_code, "origin_station_code": j.origin_station_code, "photos": photos,
        "cover_photo": cover, "time_standard": j.time_standard, "source": j.source,
        "ops": len(j.op_codes or []) if j.source == "usine" else 1,
        "origin_file": j.origin_file, "origin_sheet": j.origin_sheet,
        "updated_at": j.updated_at.isoformat() if j.updated_at else None,
    }


def jes_full(j: Jes) -> dict:
    out = {c.name: getattr(j, c.name) for c in Jes.__table__.columns}
    out["created_at"] = j.created_at.isoformat() if j.created_at else None
    out["updated_at"] = j.updated_at.isoformat() if j.updated_at else None
    out["photos"] = [photo_row(p) for p in j.photos]
    out["epi_list"] = [{"n": n, "label": lbl} for n, lbl in EPI_LIST]
    out["key_types"] = KEY_TYPES
    return out


def photo_row(p: JesPhoto) -> dict:
    return {"id": p.id, "url": f"/api/jes/photos/{p.id}", "width": p.width, "height": p.height,
            "original_name": p.original_name}


# ---------------------------------------------------------------------------------- scenario
def scenario_station_view(model, line: Line, station: Station, result: dict | None,
                          index: JesIndex | None = None) -> list:
    """Operations (JES blocks) present at a station under a balancing result, in synoptic order.

    Without result: the EQUINOX gamme of the station.  With result: blocks of the station that
    stay, plus blocks transferred from other stations (``moved_from``), minus blocks sent away.
    """
    assignment = {k: int(v) for k, v in ((result or {}).get("assignment") or {}).items()}
    unit_of_op = {}
    for u in model.unit_list:
        for op in u.ops:
            if op.kind != "OC":
                unit_of_op.setdefault(op.id, []).append(u)

    def target_of(op_id: int, origin_id: int) -> int:
        units = unit_of_op.get(op_id) or []
        if not units:
            return origin_id
        best = max(units, key=lambda u: u.mix)
        return assignment.get(best.key, origin_id)

    rows = []
    st_by_id = {s.id: s for s in line.stations}
    candidates = [station] if not assignment else line.stations
    index = index or JesIndex(line.code)
    for st in candidates:
        if assignment and abs((st.pitch or 0) - (station.pitch or 0)) > 6:
            continue
        for i, block in enumerate(station_blocks(st), start=1):
            op = block["main"]
            tgt = target_of(op.id, st.id) if assignment else st.id
            if tgt != station.id and st.id != station.id:
                continue
            j = index.find(st.code, op.code, op.seq)
            rows.append({
                "op_id": op.id, "op_code": op.code, "label": op.label, "title": expand_label(op.label),
                "time": round(sum((o.time or 0) for o in block["pre"] + [op] + block["post"]), 2),
                "sr": op.sr, "kind": op.kind, "rank": op.rank, "seq": op.seq, "index_origin": i,
                "origin_station": st.code, "origin_short": st.short, "origin_pitch": st.pitch,
                "moved_out": tgt != station.id, "moved_from": st.short if st.id != station.id else None,
                "moved_to": st_by_id[tgt].short if tgt != station.id and tgt in st_by_id else None,
                "condition": (op.condition or "").replace("\n", " · "),
                "jes": jes_brief(j),
            })
    rows.sort(key=lambda r: (r["origin_pitch"], r["rank"] if r["rank"] is not None else 10 ** 6, r["seq"]))
    n = 0
    for r in rows:
        if not r["moved_out"]:
            n += 1
            r["index"] = n
        else:
            r["index"] = None
    return rows


def apply_scenario(model, line: Line, result: dict | None, label: str) -> dict:
    """Re-home the JES of a line according to a balancing result and renumber them."""
    ctx = _line_context(line)
    st_by_code = {s.code: s for s in line.stations}
    updated, moved = 0, 0
    today = _today()
    index = JesIndex(line.code)
    seen: set = set()
    for st in line.stations:
        rows = scenario_station_view(model, line, st, result, index=index)
        for r in rows:
            if r["moved_out"]:
                continue
            origin = st_by_code.get(r["origin_station"])
            j = index.find(r["origin_station"], r["op_code"], r["seq"])
            if j is None or j.id in seen:
                continue
            seen.add(j.id)
            if j.source == "usine" and j.station_code == st.code:
                continue  # a plant sheet keeps its official number while it stays at its station
            number = jes_number(ctx["prefix"], j.silhouette, line.code, st, r["index"])
            if j.station_code != st.code or j.number != number:
                was = j.station_code
                j.station_code = st.code
                j.jes_index = r["index"]
                j.number = number
                j.version = (j.version or 0) + 1
                j.status = "brouillon"
                hist = list(j.history or [])
                what = f"Transfert {origin.short if origin else was} → {st.short} ({label})" if was != st.code else f"Renumérotation ({label})"
                hist.append({"version": j.version, "label": what[:120], "date": today})
                j.history = hist[-12:]
                updated += 1
                if was != st.code:
                    moved += 1
    db.session.commit()
    return {"updated": updated, "moved": moved}


# ---------------------------------------------------------------------------------- photos
ALLOWED = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}


def sniff_image(head: bytes) -> str | None:
    if head[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if head[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    return None


def photo_dir() -> str:
    d = os.path.join(current_app.config["UPLOAD_DIR"], "jes")
    os.makedirs(d, exist_ok=True)
    return d


def store_photo(j: Jes, stream, original_name: str, width=None, height=None) -> JesPhoto:
    data = stream.read()
    mime = sniff_image(data[:16])
    if mime is None:
        raise ValueError("Format non supporté : utilisez une photo JPEG, PNG ou WEBP.")
    name = f"{uuid.uuid4().hex}.{ALLOWED[mime]}"
    with open(os.path.join(photo_dir(), name), "wb") as fh:
        fh.write(data)
    p = JesPhoto(jes_id=j.id, filename=name, original_name=(original_name or name)[:256], mime=mime,
                 width=int(width) if width else None, height=int(height) if height else None, created_at=utcnow())
    db.session.add(p)
    db.session.commit()
    return p


def add_photo_bytes(j: Jes, data: bytes, original_name: str, width=None, height=None) -> JesPhoto:
    """Store an image produced by the server (imported sheets); the caller commits."""
    mime = sniff_image(data[:16])
    if mime is None:
        raise ValueError("Image non reconnue")
    name = f"{uuid.uuid4().hex}.{ALLOWED[mime]}"
    with open(os.path.join(photo_dir(), name), "wb") as fh:
        fh.write(data)
    p = JesPhoto(jes_id=j.id, filename=name, original_name=(original_name or name)[:256], mime=mime,
                 width=int(width) if width else None, height=int(height) if height else None, created_at=utcnow())
    db.session.add(p)
    db.session.flush()
    return p


def delete_photo_file(p: JesPhoto) -> None:
    try:
        os.remove(os.path.join(photo_dir(), p.filename))
    except OSError:
        pass


# ---------------------------------------------------------------------------------- example
EXAMPLE = {
    "line": "HC1", "station": "1HC1E17R", "op_code": "M**Z9S4TH",
    "phases": [
        "Brider agrafe embarquée faisceau volet sur custode gauche",
        "Brancher interco faisceau volet sur faisceau habitacle et contrôle visuel du branchement connecteur",
        "Brider connecteur sur custode",
        "Brider faisceau volet sur déflecteur airbag gauche",
    ],
    "photos": [("overview", "vue_ensemble.jpg", 411, 459), ("phase1", "phase1.jpg", 363, 459),
               ("phase2", "phase2.jpg", 315, 459), ("phase3", "phase3.jpg", 414, 474),
               ("phase4", "phase4.jpg", 372, 459)],
}


def seed_example() -> Jes | None:
    """Reference sheet KE-P21-HC1-17R-JES 1 (photos taken from the plant sheet), created once.

    Not needed any more once the plant workbooks have been imported (the real sheet replaces it)."""
    if Jes.query.filter(Jes.source.in_(("exemple", "usine"))).first() is not None:
        return None
    line = active_line(EXAMPLE["line"])
    if line is None:
        return None
    station = next((s for s in line.stations if s.code == EXAMPLE["station"]), None)
    if station is None:
        return None
    made = create_draft(line, station, overwrite=False)
    j = find_jes(line.code, station.code, EXAMPLE["op_code"])
    if j is None:
        return None
    if j not in made and j.source != "auto":
        return None
    j.title = "BRANCHER FAISCEAU HABITACLE VOLET ET BRIDER /CUSTODE GAUCHE"
    j.vehicle_type, j.silhouette, j.option = "1PP2", "P21", "TT"
    j.time_standard, j.time_physical = 9.0, 10.0
    j.work_height_target, j.work_height_real = 550.0, 1200.0
    j.epi = [3]
    j.particular_points = "-"
    j.phases = [{"description": d, "savoir_faire": ""} for d in EXAMPLE["phases"]]
    j.key_points = [
        {"type": "qualite", "text": "Connecteur verrouillé : clic audible + contrôle visuel", "why": "Éviter un défaut électrique",
         "phase": 2, "auto": True},
    ]
    j.history = [{"version": 0, "label": "Création", "date": "2018-07-25"},
                 {"version": 0, "label": "Mise à jour", "date": "2026-02-16"}]
    j.status = "valide"
    j.source = "exemple"
    src_dir = current_app.config["JES_EXAMPLE_DIR"]
    ill = default_illustrations(4)
    db.session.flush()
    for slot, fname, w, h in EXAMPLE["photos"]:
        src = os.path.join(src_dir, fname)
        if not os.path.isfile(src):
            continue
        name = f"{uuid.uuid4().hex}.jpg"
        shutil.copyfile(src, os.path.join(photo_dir(), name))
        p = JesPhoto(jes_id=j.id, filename=name, original_name=fname, mime="image/jpeg", width=w, height=h)
        db.session.add(p)
        db.session.flush()
        for it in ill:
            if it["slot"] == slot:
                it["photo_id"] = p.id
    j.illustrations = ill
    db.session.commit()
    return j
