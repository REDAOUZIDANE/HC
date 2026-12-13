"""In-memory model of a line used by the balancing engine.

Structure respecting the *ordre synoptique des gammes*:

* a **lane** (voie) is the ordered list of stations of one operator side
  (D = droite, G = gauche, A = avant, R = arrière, I = intérieur), ordered by pitch (pas);
* a **group** is a product group (e.g. 1PP2, F2U-F2X).  A given vehicle belongs to one
  group, so the synoptic order only binds operations of the same group;
* an **assignable unit** (unité d'affectation) is one operation of a group, preceded by the
  complementary operations (OC: walk / pick) that open its sequence.  Units of a
  (lane, group) are ordered by (pitch, rank) — the synoptic order — and every balancing
  solution keeps that order (contiguous assignment, no crossing).

Operations of stations without operator (effectif 0: PQG, MCV...), reserved free time
('LIBRE'), separators and zero time / zero volume operations are *fixed* loads.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import numpy as np

from equinox.conditions import Signature, eval_terms, parse_condition

SIDE_LABELS = {"D": "Droite", "G": "Gauche", "A": "Avant", "R": "Arrière", "I": "Intérieur"}
SIDE_ORDER = {"D": 0, "A": 1, "I": 2, "G": 3, "R": 4}


@dataclass(eq=False)
class OpData:
    id: int
    seq: int
    rank: Optional[int]
    code: str
    kind: str
    subkind: Optional[str]
    time: float
    time_raw: float
    label: str
    condition: str
    terms: tuple
    sr: str
    volume: float
    marks: list
    fam_vol: dict
    user_lock: bool
    active: bool

    def gvol(self, fams) -> float:
        return sum(self.fam_vol.get(f, 0.0) for f in fams)

    def terms_for(self, fams) -> tuple:
        return tuple(t for t in self.terms if t.family in fams)


@dataclass(eq=False)
class VTData:
    idx: int
    charge: float
    charge_calc: float
    volume: float
    pct: float
    sig: Signature
    group: Optional[str]


@dataclass(eq=False)
class StationData:
    index: int
    id: int
    code: str
    short: str
    zone: str
    pitch: int
    side: str
    label: str
    effectif: int
    tdef: float
    ttm_equinox: float
    ttm_calc: float
    criticite: Optional[str]
    equipment: list
    vts: list
    ops: list
    meta: dict

    @property
    def in_perimeter(self) -> bool:
        return self.effectif >= 1


@dataclass(eq=False)
class UnitData:
    key: str
    group: str
    lane: str
    orig: int
    ops: list
    order: int
    mix: float          # contribution to the station TTM (s per average vehicle)
    avg: float          # contribution to the group average (s per vehicle of the group)
    freq_mix: float
    freq_avg: float
    time: float         # Σ operation times (s)
    sr_flags: frozenset
    user_locked: bool
    terms: list         # per op: terms restricted to the group families
    gvols: list         # per op: volume of the group concerned

    def lock_reason(self, lock_flags, respect_user_locks=True) -> Optional[str]:
        if respect_user_locks and self.user_locked:
            return "verrou utilisateur"
        hit = sorted(f for f in self.sr_flags if f in lock_flags)
        if hit:
            return "opération " + "/".join(hit)
        return None


def is_unit_op(op: OpData) -> bool:
    return (
        op.active
        and op.kind != "D"
        and op.subkind not in ("SEP", "LIBRE")
        and op.time > 0
        and op.volume > 0
    )


class LineModel:
    def __init__(self, code, name, tdef, volume_total, families, groups, attr_mix, stations, dataset_meta):
        self.code = code
        self.name = name
        self.tdef = float(tdef or 56.0)
        self.V = float(volume_total or 1.0)
        self.families = {f: float(v) for f, v in (families or {}).items()}
        self.groups = groups or []
        self.group_codes = [g["code"] for g in self.groups]
        self.group_fams = {g["code"]: set(g["families"]) for g in self.groups}
        self.group_vol = {g["code"]: float(g.get("volume") or 1.0) for g in self.groups}
        self.attr_mix = attr_mix or {}
        self.stations: list = stations
        self.dataset = dataset_meta
        self.by_id = {st.id: st for st in stations}
        self.by_short = {st.short: st for st in stations}

        lanes: dict = {}
        for st in stations:
            lanes.setdefault(st.side, []).append(st.index)
        for side in lanes:
            lanes[side].sort(key=lambda i: (stations[i].pitch, stations[i].code))
        self.lanes = lanes
        self.lane_codes = sorted(lanes, key=lambda s: SIDE_ORDER.get(s, 9))

        self._vt_cache: dict = {}
        self._fixed_cache: dict = {}
        self._build_units()

    # ------------------------------------------------------------------ construction
    @classmethod
    def from_db(cls, line) -> "LineModel":
        stations = []
        for idx, st in enumerate(sorted(line.stations, key=lambda s: (s.pitch, SIDE_ORDER.get(s.side, 9), s.code))):
            vts = [
                VTData(
                    idx=v.idx,
                    charge=float(v.charge or 0.0),
                    charge_calc=float(v.charge_calc or 0.0),
                    volume=float(v.volume or 0.0),
                    pct=float(v.pct or 0.0),
                    sig=Signature(v.family_domain or [], v.literals or {}),
                    group=v.group_code,
                )
                for v in sorted(st.vts, key=lambda v: v.idx)
            ]
            ops = [
                OpData(
                    id=o.id,
                    seq=o.seq,
                    rank=o.rank,
                    code=o.code,
                    kind=o.kind,
                    subkind=o.subkind,
                    time=float(o.time or 0.0),
                    time_raw=float(o.time_raw or 0.0),
                    label=o.label,
                    condition=o.condition or "",
                    terms=parse_condition(o.condition or ""),
                    sr=o.sr or "",
                    volume=float(o.volume or 0.0),
                    marks=list(o.marks or []),
                    fam_vol={k: float(v) for k, v in (o.fam_volumes or {}).items()},
                    user_lock=bool(o.user_lock),
                    active=bool(o.active),
                )
                for o in sorted(st.operations, key=lambda o: o.seq)
            ]
            stations.append(StationData(
                index=idx,
                id=st.id,
                code=st.code,
                short=st.short,
                zone=st.zone,
                pitch=st.pitch,
                side=st.side,
                label=st.label,
                effectif=int(st.effectif or 0),
                tdef=float(st.tdef or line.tdef or 56.0),
                ttm_equinox=float(st.ttm or 0.0),
                ttm_calc=float(st.ttm_calc or 0.0),
                criticite=st.criticite,
                equipment=st.equipment or [],
                vts=vts,
                ops=ops,
                meta={
                    "stabilite": st.stabilite,
                    "poids_ergo": st.poids_ergo,
                    "cr": st.cr,
                    "dispo_reelle": st.dispo_reelle,
                },
            ))
        ds = line.dataset
        meta = {
            "hypothese": ds.hypothese,
            "programme": ds.programme,
            "plant": ds.plant,
            "exported_at": ds.exported_at,
            "author": ds.author,
        }
        return cls(line.code, line.name, line.tdef, line.volume_total, line.families, line.groups,
                   line.attr_mix, stations, meta)

    def _build_units(self) -> None:
        self.units: dict = {}
        for lane in self.lane_codes:
            for g in self.group_codes:
                fams = self.group_fams[g]
                seq = []
                for s_idx in self.lanes[lane]:
                    st = self.stations[s_idx]
                    if not st.in_perimeter:
                        continue
                    ops = [op for op in st.ops if is_unit_op(op) and op.gvol(fams) > 0]
                    ops.sort(key=lambda o: (o.rank if o.rank is not None else 10 ** 6, o.seq))
                    blocks, pending = [], []
                    for op in ops:
                        if op.kind == "OC":
                            pending.append(op)
                            continue
                        blocks.append(pending + [op])
                        pending = []
                    if pending:
                        if blocks:
                            blocks[-1].extend(pending)
                        else:
                            blocks.append(pending)
                    for block in blocks:
                        seq.append(self._make_unit(lane, g, s_idx, block, len(seq)))
                if seq:
                    self.units[(lane, g)] = seq
        self.unit_list = [u for lst in self.units.values() for u in lst]
        self.unit_by_key = {u.key: u for u in self.unit_list}

    def _make_unit(self, lane, group, s_idx, ops, order) -> UnitData:
        fams = self.group_fams[group]
        vg = self.group_vol[group] or 1.0
        gvols = [op.gvol(fams) for op in ops]
        mix = sum(op.time * gv for op, gv in zip(ops, gvols)) / self.V
        avg = sum(op.time * gv for op, gv in zip(ops, gvols)) / vg
        gmax = max(gvols) if gvols else 0.0
        return UnitData(
            key=f"{group}:{ops[0].id}",
            group=group,
            lane=lane,
            orig=s_idx,
            ops=ops,
            order=order,
            mix=mix,
            avg=avg,
            freq_mix=gmax / self.V,
            freq_avg=min(1.0, gmax / vg),
            time=sum(op.time for op in ops),
            sr_flags=frozenset(op.sr for op in ops if op.sr),
            user_locked=any(op.user_lock for op in ops),
            terms=[op.terms_for(fams) for op in ops],
            gvols=gvols,
        )

    # ------------------------------------------------------------------ loads
    def fixed_loads(self, neutralize_libre: bool = False):
        """Loads that never move: (mix[n], {group: avg[n]}, [vt vector per station])."""
        key = bool(neutralize_libre)
        if key in self._fixed_cache:
            return self._fixed_cache[key]
        n = len(self.stations)
        mix = np.zeros(n)
        avg = {g: np.zeros(n) for g in self.group_codes}
        vt = [np.zeros(len(st.vts)) for st in self.stations]
        for st in self.stations:
            s = st.index
            for op in st.ops:
                if not op.active:
                    continue
                if st.in_perimeter and is_unit_op(op) and any(op.gvol(f) > 0 for f in self.group_fams.values()):
                    continue
                if neutralize_libre and op.subkind == "LIBRE":
                    continue
                if op.time <= 0:
                    continue
                mix[s] += op.time * op.volume / self.V
                for g in self.group_codes:
                    avg[g][s] += op.time * op.gvol(self.group_fams[g]) / (self.group_vol[g] or 1.0)
                for j, m in enumerate(op.marks[: len(st.vts)]):
                    if m is not None:
                        vt[s][j] += op.time
        res = (mix, avg, vt)
        self._fixed_cache[key] = res
        return res

    def unit_vt(self, u: UnitData, s: int):
        """(conservative, expected) load vectors of unit u over the VTs of station s."""
        key = (u.key, s)
        hit = self._vt_cache.get(key)
        if hit is not None:
            return hit
        st = self.stations[s]
        nv = len(st.vts)
        cons = np.zeros(nv)
        exp = np.zeros(nv)
        fams = self.group_fams[u.group]
        for op, terms in zip(u.ops, u.terms):
            if s == u.orig:
                for j, m in enumerate(op.marks[:nv]):
                    if m is not None and (st.vts[j].sig.fams & fams):
                        cons[j] += op.time
                        exp[j] += op.time
                continue
            for j, vt in enumerate(st.vts):
                dom = vt.sig.fams & fams
                if not dom:
                    continue
                r = eval_terms(terms, vt.sig)
                if r is False:
                    continue
                cons[j] += op.time
                if r is True:
                    exp[j] += op.time
                else:
                    num = sum(op.fam_vol.get(f, 0.0) for f in dom)
                    den = sum(self.families.get(f, 0.0) for f in dom) or 1.0
                    exp[j] += op.time * min(1.0, num / den)
        self._vt_cache[key] = (cons, exp)
        return cons, exp

    # ------------------------------------------------------------------ helpers
    def perimeter_stations(self) -> list:
        return [st for st in self.stations if st.in_perimeter]

    def origin_assignment(self) -> dict:
        return {u.key: u.orig for u in self.unit_list}

    def station_payload(self, st: StationData) -> dict:
        return {
            "id": st.id,
            "code": st.code,
            "short": st.short,
            "zone": st.zone,
            "pitch": st.pitch,
            "side": st.side,
            "label": st.label,
            "effectif": st.effectif,
            "criticite": st.criticite,
        }
