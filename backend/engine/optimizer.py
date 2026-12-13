"""Balancing orchestrator: objectives, coordinate descent between product groups, heuristics.

Objectives
  baseline  : état actuel (EQUINOX recalculé)
  repair    : transferts minimaux — supprimer les surcharges avec le moins de mouvements
  smooth    : lissage — minimiser la variance des charges sous la cible
  minmax    : temps de cycle minimal à effectif constant (SALBP-2), puis transferts minimaux
  minops    : effectif minimal (SALBP-1 à positions fixes) par fermeture gloutonne de postes
  reinforce : renforts (binômes) sur les goulots — adaptation du modèle UNI-TC (Belgarch 2019)

Each (lane, group) sub-problem is solved exactly by dynamic programming (dp.py).  When the
criterion is the mixed TTM (EQUINOX definition), product groups share the station capacity
and are optimised alternately (block coordinate descent).
"""
from __future__ import annotations

import math
import time
from dataclasses import asdict, dataclass, field, fields
from typing import Optional

import numpy as np

from .dp import LaneGroupProblem, solve
from .kpis import line_kpis

PEAK_WEIGHTS = {"off": 0.0, "faible": 2e4, "forte": 5e6}

OBJECTIVES = {
    "baseline": {
        "label": "État actuel (référence EQUINOX)",
        "description": "Charges recalculées à partir des gammes importées, sans aucun transfert.",
    },
    "repair": {
        "label": "Transferts minimaux",
        "description": "Ramène chaque poste sous la cible avec le minimum de transferts d'opérations, "
                       "puis lisse les charges. Optimum exact par programmation dynamique.",
    },
    "smooth": {
        "label": "Lissage des charges",
        "description": "Minimise la somme des carrés des charges (variance) sous la cible : "
                       "répartition la plus homogène possible entre opérateurs.",
    },
    "minmax": {
        "label": "Temps de cycle minimal (SALBP-2)",
        "description": "Effectif constant : minimise la charge du poste goulot, puis le nombre de transferts. "
                       "Donne la cadence maximale atteignable.",
    },
    "minops": {
        "label": "Effectif minimal (SALBP-1)",
        "description": "Ferme les postes dont la charge peut être absorbée par les postes voisins "
                       "(même côté, fenêtre synoptique) sans dépasser la cible.",
    },
    "reinforce": {
        "label": "Renforts binômes (UNI-TC)",
        "description": "Ajoute des opérateurs (binômes) sur les goulots et rééquilibre : transposition du "
                       "modèle UNI-TC (plusieurs employés par station, Belgarch 2019).",
    },
    "staff": {
        "label": "Effectif requis à la cadence",
        "description": "Ferme les postes absorbables puis ajoute des renforts sur les postes encore en surcharge "
                       "jusqu'à respecter la cible : effectif nécessaire pour un Tdef donné.",
    },
}


@dataclass
class BalanceParams:
    objective: str = "repair"
    tdef: Optional[float] = None
    target: float = 1.0
    criterion: str = "mixte"            # mixte (TTM EQUINOX) | famille (moyenne par groupe)
    window: int = 2                     # max displacement in pitches (fenêtre synoptique)
    lock_flags: list = field(default_factory=lambda: ["S", "SR"])
    respect_user_locks: bool = True
    peak_tol: Optional[float] = 0.15    # cap on per-vehicle load = Tdef·(1+tol)
    peak_weight: str = "faible"         # off | faible | forte
    penalty: float = 0.0                # extra walk time (s) for a transferred unit
    neutralize_libre: bool = False
    same_zone: bool = False
    max_iter: int = 4
    k_override: dict = field(default_factory=dict)
    extra_operators: int = 2
    kmax: int = 2

    @classmethod
    def from_dict(cls, data: Optional[dict]) -> "BalanceParams":
        data = dict(data or {})
        names = {f.name for f in fields(cls)}
        clean = {k: v for k, v in data.items() if k in names}
        p = cls(**clean)
        p.target = float(p.target or 1.0)
        p.window = int(p.window if p.window is not None else 2)
        p.max_iter = max(1, min(10, int(p.max_iter or 4)))
        p.penalty = float(p.penalty or 0.0)
        p.extra_operators = max(0, min(12, int(p.extra_operators or 0)))
        p.kmax = max(1, min(4, int(p.kmax or 2)))
        p.tdef = float(p.tdef) if p.tdef not in (None, "", 0) else None
        if p.peak_tol in ("", "none", "None"):
            p.peak_tol = None
        elif p.peak_tol is not None:
            p.peak_tol = float(p.peak_tol)
        p.lock_flags = [str(x).upper() for x in (p.lock_flags or [])]
        if p.objective not in OBJECTIVES:
            p.objective = "repair"
        if p.criterion not in ("mixte", "famille"):
            p.criterion = "mixte"
        return p

    def to_dict(self) -> dict:
        return asdict(self)


class Balancer:
    def __init__(self, model, params: BalanceParams, nominal_jph: float = 60.0):
        self.m = model
        self.p = params
        self.tdef = float(params.tdef or model.tdef)
        self.cap = params.target * self.tdef
        self.cap_peak = self.tdef * (1.0 + params.peak_tol) if params.peak_tol is not None else None
        self.w_peak = PEAK_WEIGHTS.get(params.peak_weight, 2e4) if self.cap_peak is not None else 0.0
        self.eta = model.tdef / (3600.0 / nominal_jph) if nominal_jph else 1.0
        self.mixte = params.criterion == "mixte"
        self.fmix, self.favg, self.fvt = model.fixed_loads(params.neutralize_libre)
        flags = set(params.lock_flags)
        self.lock = {u.key: u.lock_reason(flags, params.respect_user_locks) for u in model.unit_list}
        self.k0 = np.array([st.effectif if st.in_perimeter else 0 for st in model.stations], dtype=int)
        for sid, kk in (params.k_override or {}).items():
            st = model.by_id.get(int(sid)) if str(sid).isdigit() else model.by_short.get(str(sid))
            if st is not None and st.in_perimeter:
                self.k0[st.index] = max(0, int(kk))
        self.notes: list = []
        self.infeasible: set = set()
        self.dp_calls = 0
        self._lane_units = {
            L: [u for (lane, _), lst in model.units.items() if lane == L for u in lst] for L in model.lane_codes
        }

    # ------------------------------------------------------------------ primitives
    def closed(self, s: int, k) -> bool:
        return self.m.stations[s].in_perimeter and k[s] == 0

    def unit_value(self, u, s: int) -> float:
        base = u.mix if self.mixte else u.avg
        if s != u.orig and self.p.penalty:
            base += self.p.penalty * (u.freq_mix if self.mixte else u.freq_avg)
        return base

    def eligible(self, u, s: int, k) -> bool:
        if k[s] <= 0:
            return False
        if self.lock.get(u.key):
            return s == u.orig
        st, o = self.m.stations[s], self.m.stations[u.orig]
        if abs(st.pitch - o.pitch) > self.p.window:
            return False
        if self.p.same_zone and st.zone != o.zone:
            return False
        return True

    def unit_vt_pen(self, u, s: int):
        cons, exp = self.m.unit_vt(u, s)
        if s != u.orig and self.p.penalty:
            mask = cons > 0
            return cons + self.p.penalty * mask, exp + self.p.penalty * u.freq_avg * mask
        return cons, exp

    def station_values(self, A: dict, k):
        closed = np.array([self.closed(s, k) for s in range(len(self.m.stations))])
        mix = np.where(closed, 0.0, self.fmix)
        avg = {g: np.where(closed, 0.0, self.favg[g]) for g in self.m.group_codes}
        for u in self.m.unit_list:
            s = A[u.key]
            pen = self.p.penalty if (s != u.orig and self.p.penalty) else 0.0
            mix[s] += u.mix + pen * u.freq_mix
            avg[u.group][s] += u.avg + pen * u.freq_avg
        return mix, avg

    def crit_values(self, A: dict, k) -> np.ndarray:
        mix, avg = self.station_values(A, k)
        if self.mixte:
            return mix
        return np.max(np.vstack([avg[g] for g in self.m.group_codes]), axis=0)

    def lane_max(self, A: dict, k, lane: str) -> float:
        vals = self.crit_values(A, k)
        loads = [vals[s] / k[s] for s in self.m.lanes[lane] if k[s] >= 1]
        return max(loads, default=0.0)

    def line_max(self, A: dict, k) -> float:
        vals = self.crit_values(A, k)
        loads = [vals[s] / k[s] for s in range(len(self.m.stations)) if k[s] >= 1 and self.m.stations[s].in_perimeter]
        return max(loads, default=0.0)

    def lane_overflow(self, A: dict, k, lane: str, cap: float) -> float:
        vals = self.crit_values(A, k)
        tot = 0.0
        for s in self.m.lanes[lane]:
            if k[s] >= 1:
                tot += max(0.0, vals[s] / k[s] - cap)
        return tot

    def lane_stranded(self, A: dict, k, lane: str) -> bool:
        return any(k[A[u.key]] < 1 for u in self._lane_units[lane])

    # ------------------------------------------------------------------ sub-problem
    def build_problem(self, lane, g, units, A, k, mode, cap):
        st_idx = [s for s in self.m.lanes[lane] if k[s] >= 1]
        if not st_idx:
            return None, st_idx
        n, mm = len(units), len(st_idx)
        elig = np.zeros((n, mm), dtype=bool)
        contrib = np.zeros((n, mm))
        moved = np.zeros((n, mm), dtype=np.int64)
        for a, u in enumerate(units):
            for b, s in enumerate(st_idx):
                if self.eligible(u, s, k):
                    elig[a, b] = True
                    contrib[a, b] = self.unit_value(u, s)
                    moved[a, b] = 1 if s != u.orig else 0
        pos = {s: b for b, s in enumerate(st_idx)}
        ext = np.array([self.fmix[s] if self.mixte else self.favg[g][s] for s in st_idx], dtype=float)
        others = [u for u in self._lane_units[lane] if u.group != g]
        if self.mixte:
            for u in others:
                s = A[u.key]
                if s in pos:
                    ext[pos[s]] += self.unit_value(u, s)
        use_peak = mode in ("repair", "smooth") and self.w_peak > 0
        vt = extvt = None
        if use_peak:
            vt, extvt = [], []
            for b, s in enumerate(st_idx):
                nv = len(self.m.stations[s].vts)
                mat = np.zeros((n, nv))
                for a, u in enumerate(units):
                    if elig[a, b]:
                        mat[a] = self.unit_vt_pen(u, s)[0]
                e = self.fvt[s].copy()
                for u in others:
                    if A[u.key] == s:
                        e = e + self.unit_vt_pen(u, s)[0]
                vt.append(mat)
                extvt.append(e)
        if mode == "minmax":
            prob = LaneGroupProblem(elig, contrib, moved, ext, np.asarray(k)[st_idx], mode="minmax")
        else:
            w_move = 50.0 if mode == "smooth" else 1e5
            prob = LaneGroupProblem(
                elig, contrib, moved, ext, np.asarray(k)[st_idx], mode="additive", cap=cap,
                cap_peak=self.cap_peak, w_over=1e9, w_move=w_move,
                w_peak=self.w_peak if use_peak else 0.0, w_sq=1.0, vt=vt, extvt=extvt,
            )
        return prob, st_idx

    def coordinate_descent(self, A: dict, k, mode: str, cap: float, lanes=None, record: bool = True) -> dict:
        lanes = lanes or self.m.lane_codes
        for _ in range(self.p.max_iter if self.mixte else 1):
            changed = False
            for lane in lanes:
                for g in self.m.group_codes:
                    units = self.m.units.get((lane, g))
                    if not units:
                        continue
                    prob, st_idx = self.build_problem(lane, g, units, A, k, mode, cap)
                    if prob is None:
                        if record:
                            self.infeasible.add((lane, g))
                        continue
                    self.dp_calls += 1
                    sol = solve(prob)
                    if sol is None:
                        if record:
                            self.infeasible.add((lane, g))
                        continue
                    for u, b in zip(units, sol.assignment):
                        s = st_idx[b]
                        if A[u.key] != s:
                            A[u.key] = s
                            changed = True
            if not changed:
                break
        return A

    # ------------------------------------------------------------------ objectives
    def minmax_lane(self, A: dict, k, lane: str, record: bool = True) -> dict:
        A = self.coordinate_descent(A, k, "minmax", math.inf, lanes=[lane], record=record)
        best = self.lane_max(A, k, lane)
        return self.coordinate_descent(A, k, "repair", best + 0.05, lanes=[lane], record=record)

    def minmax_all(self, A: dict, k) -> dict:
        for lane in self.m.lane_codes:
            if self._lane_units[lane]:
                A = self.minmax_lane(A, k, lane)
        return A

    def minops(self, A: dict, k):
        A = self.coordinate_descent(A, k, "repair", self.cap)
        k = np.array(k, copy=True)
        closed = []
        for lane in self.m.lane_codes:
            units = self._lane_units[lane]
            if not units:
                continue
            locked_orig = {u.orig for u in units if self.lock.get(u.key)}
            vals = self.crit_values(A, k)
            cands = [s for s in self.m.lanes[lane] if k[s] >= 1 and s not in locked_orig]
            cands.sort(key=lambda s: vals[s] / max(1, k[s]))
            before = self.lane_overflow(A, k, lane, self.cap)
            for s in cands:
                if sum(1 for x in self.m.lanes[lane] if k[x] >= 1) <= 1:
                    break
                k2 = k.copy()
                k2[s] = 0
                A2 = self.coordinate_descent(dict(A), k2, "feasible", self.cap, lanes=[lane], record=False)
                if self.lane_stranded(A2, k2, lane):
                    continue
                after = self.lane_overflow(A2, k2, lane, self.cap)
                if after <= before + 1e-6:
                    k, A, before = k2, A2, after
                    closed.append(self.m.stations[s].short)
        A = self.coordinate_descent(A, k, "repair", self.cap)
        if closed:
            self.notes.append("Postes fermés : " + ", ".join(closed))
        else:
            self.notes.append("Aucun poste ne peut être fermé sans dépasser la cible.")
        return k, A

    def reinforce(self, A: dict, k, extra: int):
        k = np.array(k, copy=True)
        A = self.minmax_all(A, k)
        curve = [{"operators": int(sum(k[s] for s, st in enumerate(self.m.stations) if st.in_perimeter)),
                  "cycle": round(self.line_max(A, k), 2), "added": None}]
        for _ in range(extra):
            lane_vals = {L: self.lane_max(A, k, L) for L in self.m.lane_codes if self._lane_units[L]}
            if not lane_vals:
                break
            lane = max(lane_vals, key=lane_vals.get)
            vals = self.crit_values(A, k)
            top = lane_vals[lane]
            cands = [s for s in self.m.lanes[lane] if 1 <= k[s] < self.p.kmax and vals[s] / k[s] >= 0.75 * top]
            best = None
            for s in cands:
                k2 = k.copy()
                k2[s] += 1
                A2 = self.minmax_lane(dict(A), k2, lane, record=False)
                v = self.lane_max(A2, k2, lane)
                if best is None or v < best[0] - 1e-9:
                    best = (v, s, k2, A2)
            if best is None:
                self.notes.append(f"Plus de renfort possible sur la voie {lane} (kmax atteint).")
                break
            _, s, k, A = best
            curve.append({"operators": int(sum(k[x] for x, st in enumerate(self.m.stations) if st.in_perimeter)),
                          "cycle": round(self.line_max(A, k), 2), "added": self.m.stations[s].short})
        return k, A, curve

    def staff(self, A: dict, k):
        """Closures (minops) then reinforcements on the stations still above the target."""
        k, A = self.minops(A, k)
        added = []
        for _ in range(60):
            vals = self.crit_values(A, k)
            worst, ws = 1e-6, None
            for s, st in enumerate(self.m.stations):
                if st.in_perimeter and 1 <= k[s] < self.p.kmax:
                    over = vals[s] / k[s] - self.cap
                    if over > worst:
                        worst, ws = over, s
            if ws is None:
                break
            k = k.copy()
            k[ws] += 1
            added.append(self.m.stations[ws].short)
            A = self.coordinate_descent(A, k, "repair", self.cap, lanes=[self.m.stations[ws].side])
        if added:
            self.notes.append("Renforts ajoutés : " + ", ".join(added))
        vals = self.crit_values(A, k)
        left = [self.m.stations[s].short for s in range(len(self.m.stations))
                if self.m.stations[s].in_perimeter and k[s] >= 1 and vals[s] / k[s] > self.cap + 1e-6]
        if left:
            self.notes.append("Surcharges non résorbables (kmax atteint) : " + ", ".join(left))
        return k, A

    # ------------------------------------------------------------------ run & results
    def run(self) -> dict:
        t0 = time.perf_counter()
        A = self.m.origin_assignment()
        k = self.k0.copy()
        curve = None
        obj = self.p.objective
        if obj in ("repair", "smooth"):
            A = self.coordinate_descent(A, k, obj, self.cap)
        elif obj == "minmax":
            A = self.minmax_all(A, k)
        elif obj == "minops":
            k, A = self.minops(A, k)
        elif obj == "reinforce":
            k, A, curve = self.reinforce(A, k, self.p.extra_operators)
        elif obj == "staff":
            k, A = self.staff(A, k)
        res = self.evaluate(A, k)
        if curve is not None:
            res["curve"] = curve
        if obj != "baseline":
            base = self.evaluate(self.m.origin_assignment(), self.k0.copy(), with_stations=False)
            res["baseline_kpis"] = base["kpis"]
        if self.infeasible:
            self.notes.append(
                "Sous-problèmes sans solution (contraintes trop fortes) : "
                + ", ".join(f"{l}/{g}" for l, g in sorted(self.infeasible))
            )
        res["diagnostics"] = {
            "runtime_ms": round((time.perf_counter() - t0) * 1000, 1),
            "dp_calls": self.dp_calls,
            "notes": self.notes,
            "units": len(self.m.unit_list),
            "locked_units": sum(1 for v in self.lock.values() if v),
        }
        res["params"] = self.p.to_dict()
        res["objective"] = {"code": obj, **OBJECTIVES[obj]}
        return res

    def evaluate(self, A: dict, k, with_stations: bool = True) -> dict:
        mix, avg = self.station_values(A, k)
        base_mix, _ = self.station_values(self.m.origin_assignment(), self.k0)
        stations = []
        for st in self.m.stations:
            s = st.index
            closed = self.closed(s, k)
            cons = np.zeros(len(st.vts)) if closed else self.fvt[s].copy()
            exp = cons.copy()
            units_in = units_out = 0
            for u in self.m.unit_list:
                if A[u.key] == s:
                    c, e = self.unit_vt_pen(u, s)
                    cons = cons + c
                    exp = exp + e
                    if u.orig != s:
                        units_in += 1
                elif u.orig == s:
                    units_out += 1
            ks = int(k[s])
            ttm = float(mix[s])
            peak = float(cons.max()) if cons.size else 0.0
            norm = ttm / ks if ks else 0.0
            if not st.in_perimeter:
                status = "off"
            elif ks == 0:
                status = "closed"
            elif norm > self.tdef + 1e-6:
                status = "over"
            elif norm > 0.95 * self.tdef:
                status = "warn"
            else:
                status = "ok"
            stations.append({
                "id": st.id,
                "code": st.code,
                "short": st.short,
                "zone": st.zone,
                "pitch": st.pitch,
                "side": st.side,
                "label": st.label,
                "criticite": st.criticite,
                "effectif": st.effectif,
                "in_perimeter": st.in_perimeter,
                "k": ks,
                "ttm": round(ttm, 3),
                "ttm_base": round(float(base_mix[s]), 3),
                "ttm_equinox": st.ttm_equinox,
                "delta": round(ttm - float(base_mix[s]), 3),
                "groups": {g: round(float(avg[g][s]), 3) for g in self.m.group_codes},
                "peak": round(peak, 3),
                "saturation": round(norm / self.tdef, 4) if ks else None,
                "status": status,
                "units_in": units_in,
                "units_out": units_out,
                "vts": [
                    {
                        "idx": vt.idx,
                        "pct": round(vt.pct, 6),
                        "volume": vt.volume,
                        "group": vt.group,
                        "load": round(float(cons[j]), 3),
                        "load_exp": round(float(exp[j]), 3),
                        "charge_equinox": vt.charge,
                    }
                    for j, vt in enumerate(st.vts)
                ],
            })
        kpis = line_kpis(stations, self.tdef, self.eta, self.cap_peak)
        moves = []
        for u in self.m.unit_list:
            s = A[u.key]
            if s == u.orig:
                continue
            a, b = self.m.stations[u.orig], self.m.stations[s]
            moves.append({
                "key": u.key,
                "group": u.group,
                "lane": u.lane,
                "order": u.order,
                "from": a.short,
                "to": b.short,
                "from_id": a.id,
                "to_id": b.id,
                "pitch_shift": b.pitch - a.pitch,
                "mix": round(u.mix, 3),
                "time": round(u.time, 2),
                "ops": [{"id": op.id, "code": op.code, "label": op.label, "time": round(op.time, 2),
                         "sr": op.sr, "kind": op.kind} for op in u.ops],
            })
        moves.sort(key=lambda mv: (mv["lane"], mv["group"], mv["order"]))
        kpis["moves"] = len(moves)
        kpis["moved_time"] = round(sum(mv["mix"] for mv in moves), 2)
        out = {
            "line": self.m.code,
            "tdef": self.tdef,
            "cap": round(self.cap, 3),
            "cap_peak": round(self.cap_peak, 3) if self.cap_peak is not None else None,
            "kpis": kpis,
            "moves": moves,
            "k": {str(self.m.stations[s].id): int(k[s]) for s in range(len(self.m.stations))},
            "assignment": {mv["key"]: mv["to_id"] for mv in moves},
        }
        if with_stations:
            out["stations"] = stations
            out["groups"] = self.m.groups
        return out


def run_balance(model, params: BalanceParams, nominal_jph: float = 60.0) -> dict:
    return Balancer(model, params, nominal_jph).run()


def restore_state(balancer: Balancer, result: dict):
    """Rebuild (A, k) from a stored result (assignment of moved units + operators)."""
    A = balancer.m.origin_assignment()
    by_id = {st.id: st.index for st in balancer.m.stations}
    for key, sid in (result.get("assignment") or {}).items():
        if key in A and int(sid) in by_id:
            A[key] = by_id[int(sid)]
    k = balancer.k0.copy()
    for sid, kk in (result.get("k") or {}).items():
        if int(sid) in by_id:
            k[by_id[int(sid)]] = int(kk)
    return A, k


def manual_move(model, params: BalanceParams, result: dict, unit_keys: list, to_station_id: int,
                nominal_jph: float = 60.0) -> dict:
    """Move units manually while enforcing the synoptic order and locks."""
    bal = Balancer(model, params, nominal_jph)
    A, k = restore_state(bal, result)
    target = model.by_id.get(int(to_station_id))
    if target is None:
        raise ValueError("Poste de destination inconnu.")
    units = [model.unit_by_key.get(key) for key in unit_keys]
    if not units or any(u is None for u in units):
        raise ValueError("Unité d'affectation inconnue.")
    for u in units:
        if bal.lock.get(u.key):
            raise ValueError(f"Unité verrouillée ({bal.lock[u.key]}) : {u.ops[-1].code}.")
        if target.side != u.lane:
            raise ValueError("Le poste de destination n'est pas sur le même côté (voie) que l'opération.")
        if k[target.index] < 1:
            raise ValueError("Le poste de destination n'a pas d'opérateur.")
        A[u.key] = target.index
    # synoptic order check per (lane, group)
    lane_pos = {L: {s: i for i, s in enumerate(model.lanes[L])} for L in model.lane_codes}
    for (L, g), seq in model.units.items():
        last = -1
        for u in seq:
            p = lane_pos[L][A[u.key]]
            if p < last:
                raise ValueError(
                    "Rupture de l'ordre synoptique : une opération ne peut pas doubler une opération "
                    f"qui la précède dans la gamme ({u.ops[-1].code} / groupe {g})."
                )
            last = p
    res = bal.evaluate(A, k)
    res["params"] = params.to_dict()
    res["objective"] = {"code": "manual", "label": "Ajustement manuel", "description": "Transferts saisis manuellement."}
    base = bal.evaluate(model.origin_assignment(), bal.k0.copy(), with_stations=False)
    res["baseline_kpis"] = base["kpis"]
    res["diagnostics"] = {"notes": [], "runtime_ms": 0, "dp_calls": 0, "units": len(model.unit_list),
                          "locked_units": sum(1 for v in bal.lock.values() if v)}
    return res
