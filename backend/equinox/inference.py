"""Line-level inference from EQUINOX data.

* Volume of each diversity alternative ("line") deduced from operation volumes.
* Volume of each vehicle family, split of multi-family operations per family.
* Product groups (families sharing an EQUINOX separator such as '=====F2U-F2X=====').
* Vehicle-type (VT) signatures of each station (families / option values).
* Attribute mix (energy DXD, drive side DCX) used by the stochastic simulation.
"""
from __future__ import annotations

from collections import defaultdict
from typing import Iterable, Optional

from .conditions import (
    attr_of,
    families_of,
    family_of_line,
    infer_signature,
    parse_condition,
    split_lines,
)
from .parser import separator_name

SIM_ATTRIBUTES = ("DXD", "DCX")
ATTRIBUTE_LABELS = {"DXD": "Motorisation", "DCX": "Direction"}
VALUE_LABELS = {
    "DXD00": "Thermique",
    "DXD04": "Électrique",
    "DXD05": "Hybride MHEV 48V",
    "DCX01": "Direction à gauche (DAG)",
    "DCX02": "Direction à droite (DAD)",
}


def build_known_volumes(entries: Iterable[tuple]) -> dict:
    """entries: (lines, volume).  Returns {normalised line: volume} deduced by elimination."""
    known: dict = {}
    multi = []
    for lines, vol in entries:
        if not lines:
            continue
        if len(lines) == 1:
            known.setdefault(lines[0], float(vol))
        else:
            multi.append((tuple(lines), float(vol)))
    changed = True
    guard = 0
    while changed and guard < 50:
        changed = False
        guard += 1
        for lines, vol in multi:
            unknown = [l for l in lines if l not in known]
            if len(unknown) == 1:
                rest = vol - sum(known[l] for l in lines if l in known)
                if rest >= -0.5:
                    known[unknown[0]] = max(0.0, rest)
                    changed = True
    return known


def family_volumes(known: dict, families: Iterable[str], volume_total: float) -> dict:
    fams = sorted(set(families))
    vols = {f: known[f] for f in fams if f in known}
    missing = [f for f in fams if f not in vols]
    if missing:
        rest = max(0.0, volume_total - sum(vols.values()))
        for f in missing:
            vols[f] = rest / len(missing)
    return vols


def op_family_volumes(condition: str, volume: float, known: dict, fam_vol: dict) -> dict:
    """Estimated volume of an operation per family (exact when every alternative is known)."""
    lines = split_lines(condition)
    if not lines or volume <= 0:
        return {f: 0.0 for f in families_of(condition)}
    est: dict = defaultdict(float)
    unknown = []
    for l in lines:
        f = family_of_line(l)
        if f is None:
            continue
        if l in known:
            est[f] += known[l]
        else:
            unknown.append(f)
    if unknown:
        remainder = max(0.0, volume - sum(est.values()))
        weights = [fam_vol.get(f, 1.0) or 1.0 for f in unknown]
        tot = sum(weights) or 1.0
        for f, w in zip(unknown, weights):
            est[f] += remainder * w / tot
    s = sum(est.values())
    if s > 0 and abs(s - volume) > 0.5:
        est = {f: v * volume / s for f, v in est.items()}
    return {f: round(v, 3) for f, v in est.items()}


def detect_groups(operations: Iterable, families: Iterable[str], fam_vol: dict) -> list:
    """Product groups from EQUINOX separators; families without separator form their own group."""
    groups: list = []
    seen_fams: set = set()
    for op in operations:
        if getattr(op, "subkind", None) != "SEP":
            continue
        fams = tuple(families_of(op.condition))
        if not fams or set(fams) & seen_fams:
            continue
        name = separator_name(op.label) or "-".join(fams)
        groups.append({"code": name, "families": list(fams)})
        seen_fams |= set(fams)
    for f in sorted(set(families) - seen_fams):
        groups.insert(0, {"code": f, "families": [f]})
    for g in groups:
        g["volume"] = round(sum(fam_vol.get(f, 0.0) for f in g["families"]), 3)
        fams_txt = " · ".join(g["families"])
        g["label"] = g["code"] if g["families"] == [g["code"]] else f"{g['code']} ({fams_txt})"
    return groups


def attribute_mix(entries: Iterable[tuple], known: dict, families: Iterable[str], fam_vol: dict) -> dict:
    """P(value | family) of the simulation attributes (energy DXD, drive side DCX).

    Uses single-family alternatives ('1PP2.DXD05' known volume) first, then multi-family
    operations whose alternatives all carry the same value ('1I4V.DXD04*' + '1I4T.DXD04*'),
    split proportionally to the family volumes.
    """
    single: dict = {}
    for line, vol in known.items():
        fam = family_of_line(line)
        rest = line[len(fam):] if fam else ""
        if rest.startswith(".") and attr_of(rest[1:]) in SIM_ATTRIBUTES:
            single[(fam, rest[1:])] = float(vol)
    combos: dict = {}
    for lines, vol in entries:
        if len(lines) < 2:
            continue
        fams, vals = set(), set()
        ok = True
        for l in lines:
            fam = family_of_line(l)
            rest = l[len(fam):] if fam else ""
            if not rest.startswith(".") or attr_of(rest[1:]) not in SIM_ATTRIBUTES:
                ok = False
                break
            fams.add(fam)
            vals.add(rest[1:])
        if ok and len(vals) == 1 and len(fams) == len(lines):
            combos.setdefault((frozenset(fams), vals.pop()), float(vol))
    mix: dict = {}
    for f in families:
        entry = {}
        for attr in SIM_ATTRIBUTES:
            vals = {v: vol for (fam, v), vol in single.items() if fam == f and attr_of(v) == attr}
            if not vals:
                values = sorted({v for (_, v) in combos if attr_of(v) == attr})
                for v in values:
                    cands = [(fams, vol) for (fams, vv), vol in combos.items() if vv == v and f in fams]
                    if not cands:
                        continue
                    fams, vol = min(cands, key=lambda c: len(c[0]))  # most specific combination
                    # remove the part of families whose own volume for this value is known
                    unknown_fams = [x for x in fams if (x, v) not in single]
                    rest = vol - sum(single[(x, v)] for x in fams if (x, v) in single)
                    tot_f = sum(fam_vol.get(x, 0.0) for x in unknown_fams) or 1.0
                    vals[v] = max(0.0, rest) * fam_vol.get(f, 0.0) / tot_f
            tot = sum(vals.values())
            if tot > 0:
                entry[attr] = {v: round(vol / tot, 6) for v, vol in sorted(vals.items()) if vol > 0}
        mix[f] = entry
    return mix


def infer_station_signatures(ops: list, n_vt: int, families: Iterable[str]) -> list:
    """Signature of every VT of a station from the operation/VT membership matrix."""
    parsed = []
    for op in ops:
        if not op.active:
            continue
        terms = parse_condition(op.condition)
        if not terms:
            continue
        parsed.append((terms, op.marks))
    out = []
    fams = list(families)
    for v in range(n_vt):
        constraints = [(terms, marks[v] is not None) for terms, marks in parsed if v < len(marks)]
        sig, conflicts = infer_signature(constraints, fams)
        out.append((sig, conflicts))
    return out


def group_of_family(groups: list, family: Optional[str]) -> Optional[str]:
    if family is None:
        return None
    for g in groups:
        if family in g["families"]:
            return g["code"]
    return None


def group_of_domain(groups: list, domain: Iterable[str]) -> Optional[str]:
    codes = {group_of_family(groups, f) for f in domain}
    codes.discard(None)
    return next(iter(codes)) if len(codes) == 1 else None
