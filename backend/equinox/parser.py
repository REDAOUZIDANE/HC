"""Parser for EQUINOX "Analyse de poste" CSV exports.

File layout (semicolon separated, UTF-8 with BOM, quoted multi-line diversity cells):

    EQUINOX;Analyse de poste
    <export timestamp>;<author>
    Temps;secondes            Usine;KE4            Hypothese;...         Programme;...
    Uep;HC1 - HC 1            Poste;1HC1A01R  H550-LABEL
    Effectif;1  Nbre Pas;1  Type;Enligné  Tdef;56  TTM;48  Volume;..  Volume Total;..
    Dispo. Glob.;8;% d'OC;0;Stabilité;;;Peu var.
    Dispo. réelle;7;% Activité;0.85;ratio Tpur/TC;;;0.85
    Cr;3;Hauteur au poste;550
    Coeff. d'équil.;1.16;Poids ergo.;Moyen
    Charge du VT;;;;;;;<charge VT1>;<charge VT2>...      (columns 7..)
    Volume du VT;;;;;;;<volume VT1>...
    % du VT;;;;;;;<share VT1>...
    ;;;;Rang;S/R;Volume OP;;;
    <code>;<time>;<label>;<diversity>;<rank>;<S/R>;<volume>;<seq VT1>;<seq VT2>...
"""
from __future__ import annotations

import csv
import io
import os
import re
from dataclasses import dataclass, field
from typing import Optional

STATION_RE = re.compile(r"^(?P<plant>\d)(?P<uep>[A-Z]{2}\d+)(?P<zone>[A-Z])(?P<pitch>\d{2})(?P<side>[A-Z])$")
LABEL_PREFIX_RE = re.compile(r"^H\d{3}\s*-\s*")
SEPARATOR_NAME_RE = re.compile(r"=+\s*([^=]+?)\s*=+")

VT_FIRST_COL = 7

HEADER_KEYS = {
    "Temps": "temps",
    "Usine": "usine",
    "Hypothese": "hypothese",
    "Programme": "programme",
    "Uep": "uep",
    "Poste": "poste",
    "Effectif": "effectif",
    "Nbre Pas": "nb_pas",
    "Type": "type",
    "Tdef": "tdef",
    "TTM": "ttm",
    "Volume": "volume",
    "Volume Total": "volume_total",
    "Dispo. Glob.": "dispo_glob",
    "% d'OC": "pct_oc",
    "Stabilité": "stabilite",
    "Dispo. réelle": "dispo_reelle",
    "% Activité": "pct_activite",
    "ratio Tpur/TC": "ratio_tpur_tc",
    "Cr": "cr",
    "Hauteur au poste": "hauteur",
    "Coeff. d'équil.": "coeff_equil",
    "Poids ergo.": "poids_ergo",
}
NUMERIC_KEYS = {
    "effectif", "nb_pas", "tdef", "ttm", "volume", "volume_total", "dispo_glob", "pct_oc",
    "dispo_reelle", "pct_activite", "ratio_tpur_tc", "cr", "hauteur", "coeff_equil",
}

KIND_LABELS = {
    "M": "Montage",
    "OC": "Opération complémentaire",
    "E": "Élément spécifique",
    "Q": "Contrôle qualité (PQG)",
    "A": "Opération automatique",
    "D": "Hors charge (désactivée)",
    "X": "Autre",
}
SUBKIND_LABELS = {"LIBRE": "Temps libre réservé", "SEP": "Séparateur de famille", "DEPL": "Déplacement / prise"}


class EquinoxParseError(ValueError):
    pass


@dataclass
class ParsedOperation:
    seq: int
    code: str
    kind: str
    subkind: Optional[str]
    time: float
    label: str
    condition: str
    rank: Optional[int]
    rank_raw: str
    sr: str
    volume: float
    marks: list

    @property
    def active(self) -> bool:
        return self.rank is not None and self.kind != "D"


@dataclass
class ParsedVT:
    idx: int
    charge: float
    volume: float
    pct: float


@dataclass
class ParsedStation:
    code: str
    short: str
    plant: str
    uep_code: str
    zone: str
    pitch: int
    side: str
    label: str
    label_raw: str
    line_code: str
    line_name: str
    uep_raw: str
    exported_at: str = ""
    author: str = ""
    header: dict = field(default_factory=dict)
    vts: list = field(default_factory=list)
    operations: list = field(default_factory=list)
    warnings: list = field(default_factory=list)
    source_file: str = ""

    def get(self, key, default=None):
        return self.header.get(key, default)


def decode_bytes(raw: bytes) -> str:
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _num(value) -> Optional[float]:
    if value is None:
        return None
    s = str(value).strip().replace(" ", "").replace(" ", "")
    if not s or s in {"-", "--"}:
        return None
    s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def classify_operation(code: str, label: str) -> tuple[str, Optional[str]]:
    c = (code or "").strip().upper()
    lab = (label or "").strip().upper()
    if c.startswith("OC"):
        if "====" in lab:
            return "OC", "SEP"
        if lab.startswith("LIBRE"):
            return "OC", "LIBRE"
        return "OC", "DEPL"
    if "**" in c:
        prefix = c.split("**", 1)[0]
        if prefix in KIND_LABELS:
            return prefix, None
    return "X", None


def separator_name(label: str) -> Optional[str]:
    m = SEPARATOR_NAME_RE.search(label or "")
    if not m:
        return None
    name = m.group(1).strip().strip("²").strip()
    return name or None


def parse_station_code(code: str) -> dict:
    m = STATION_RE.match(code)
    if not m:
        raise EquinoxParseError(f"Code poste non reconnu: '{code}'")
    d = m.groupdict()
    return {
        "plant": d["plant"],
        "uep": d["uep"],
        "zone": d["zone"],
        "pitch": int(d["pitch"]),
        "side": d["side"],
        "short": f"{d['zone']}{d['pitch']}{d['side']}",
    }


def _cells(row: list, n: int) -> list:
    return list(row) + [""] * max(0, n - len(row))


def parse_equinox_text(text: str, source_file: str = "") -> ParsedStation:
    rows = list(csv.reader(io.StringIO(text, newline=""), delimiter=";", quotechar='"'))
    if not rows or not rows[0] or rows[0][0].strip().upper() != "EQUINOX":
        raise EquinoxParseError("Le fichier n'est pas un export EQUINOX 'Analyse de poste'.")

    exported_at = rows[1][0].strip() if len(rows) > 1 and rows[1] else ""
    author = rows[1][1].strip() if len(rows) > 1 and len(rows[1]) > 1 else ""

    header: dict = {}
    charges = volumes = shares = None
    op_header_index = None
    for i, row in enumerate(rows[2:], start=2):
        if not row:
            continue
        first = row[0].strip()
        if first == "" and len(row) > 4 and row[4].strip() == "Rang":
            op_header_index = i
            break
        if first in ("Charge du VT", "Volume du VT", "% du VT"):
            values = [_num(c) for c in row[VT_FIRST_COL:]]
            values = [v for v in values if v is not None]
            if first == "Charge du VT":
                charges = values
            elif first == "Volume du VT":
                volumes = values
            else:
                shares = values
            continue
        # generic "key;value;key;value..." rows (values may be separated by empty cells)
        j = 0
        while j < len(row):
            key = row[j].strip()
            if key in HEADER_KEYS:
                value = ""
                k = j + 1
                while k < len(row):
                    cand = row[k].strip()
                    if cand in HEADER_KEYS:
                        break
                    if cand != "":
                        value = cand
                        break
                    k += 1
                header[HEADER_KEYS[key]] = value
                j = k if k > j else j + 1
                continue
            j += 1

    for key in list(header.keys()):
        if key in NUMERIC_KEYS:
            header[key] = _num(header[key])

    poste = header.get("poste") or ""
    parts = poste.split(None, 1)
    if not parts:
        raise EquinoxParseError("Champ 'Poste' absent.")
    code = parts[0].strip()
    label_raw = parts[1].strip() if len(parts) > 1 else ""
    label = LABEL_PREFIX_RE.sub("", label_raw).strip() or label_raw
    info = parse_station_code(code)

    uep_raw = header.get("uep") or ""
    uep_parts = [p.strip() for p in uep_raw.split("-", 1)]
    line_code = uep_parts[0] if uep_parts and uep_parts[0] else info["uep"]
    line_name = uep_parts[1] if len(uep_parts) > 1 else line_code

    st = ParsedStation(
        code=code,
        short=info["short"],
        plant=info["plant"],
        uep_code=info["uep"],
        zone=info["zone"],
        pitch=info["pitch"],
        side=info["side"],
        label=label,
        label_raw=label_raw,
        line_code=line_code,
        line_name=line_name,
        uep_raw=uep_raw,
        exported_at=exported_at,
        author=author,
        header=header,
        source_file=source_file,
    )
    if line_code != info["uep"]:
        st.warnings.append(f"UEP '{line_code}' différente du code poste '{info['uep']}'.")

    charges = charges or []
    volumes = volumes or []
    shares = shares or []
    n_vt = len(charges)
    if not (len(volumes) == len(shares) == n_vt):
        st.warnings.append("Nombre de valeurs VT incohérent (charge / volume / %).")
        n_vt = min(len(charges), len(volumes), len(shares)) if volumes and shares else n_vt
    vol_total = header.get("volume_total") or 0
    for k in range(n_vt):
        vol = volumes[k] if k < len(volumes) else 0.0
        pct = shares[k] if k < len(shares) else (vol / vol_total if vol_total else 0.0)
        st.vts.append(ParsedVT(idx=k, charge=charges[k], volume=vol, pct=pct))

    if op_header_index is not None:
        seq = 0
        for row in rows[op_header_index + 1:]:
            if not row or not row[0].strip():
                continue
            cells = _cells(row, VT_FIRST_COL + n_vt)
            op_code = cells[0].strip()
            label_op = cells[2].strip()
            kind, subkind = classify_operation(op_code, label_op)
            rank_raw = cells[4].strip()
            rank_num = _num(rank_raw)
            marks = []
            for k in range(n_vt):
                v = _num(cells[VT_FIRST_COL + k])
                marks.append(int(round(v)) if v is not None else None)
            time = _num(cells[1]) or 0.0
            volume = _num(cells[6]) or 0.0
            seq += 1
            st.operations.append(
                ParsedOperation(
                    seq=seq,
                    code=op_code,
                    kind=kind,
                    subkind=subkind,
                    time=time,
                    label=label_op,
                    condition=cells[3].replace("\r", "").strip(),
                    rank=int(rank_num) if rank_num is not None else None,
                    rank_raw=rank_raw,
                    sr=cells[5].strip().upper(),
                    volume=volume,
                    marks=marks,
                )
            )
    else:
        st.warnings.append("Tableau des opérations absent.")
    return st


def parse_equinox_bytes(raw: bytes, source_file: str = "") -> ParsedStation:
    return parse_equinox_text(decode_bytes(raw), source_file=source_file)


def parse_equinox_file(path: str) -> ParsedStation:
    with open(path, "rb") as fh:
        return parse_equinox_bytes(fh.read(), source_file=os.path.basename(path))
