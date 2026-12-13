"""Models of Belgarch (2019, HEC Montréal) — 'Équilibrage des lignes de production au sein
des tierces parties logistiques' — transposed to the HC1 / HC2 lines.

UNI-TC  (uni-ligne, minimisation du temps de cycle, plusieurs employés par station)
    min TC   s.t. tasks in series grouped into contiguous stations, k_s employees per
    station, TC ≥ T_s / k_s, Σ k_s ≤ NE, NS ≥ NSmin.
    The thesis solves a flow formulation (X_ijk) with CPLEX.  Because tasks are in series,
    the problem is solved here *exactly* by bisection on TC and dynamic programming:
        feasible(C)  <=>  min_{q ≥ NSmin}  G_q(n) ≤ NE,
        G_q(j) = min_{i<j} G_{q-1}(i) + max(1, ⌈(P_j − P_i) / C⌉)

MULTI-C (multi-lignes, minimisation du coût)
    Lines share a pool of NE employees.  Cost of line c with l employees:
        Coût_c = TC_c(l) · l · TH / 3600 · NU_c        (eq. 14 of the thesis)
    with constraints NE_c ≥ NECmin, Σ NE_c ≤ NE and the delivery delay
    TPr_c = TC_c · NU_c / 3600 ≤ délai_c.  TC_c(l) comes from UNI-TC applied to each lane
    (côté) of the line; a line runs at the pace of its slowest lane (operators are allotted
    to lanes greedily, which is optimal for a min-max with non-increasing curves).
"""
from __future__ import annotations

import itertools
import math

import numpy as np

from .linemodel import SIDE_ORDER


# --------------------------------------------------------------------------- UNI-TC exact
def _min_employees(prefix: np.ndarray, C: float, nsmin: int, qmax: int, kmax=None, keep=False):
    n = len(prefix) - 1
    seg = prefix[None, :] - prefix[:, None]                      # seg[i, j] = T(i..j)
    with np.errstate(invalid="ignore"):
        kmat = np.maximum(1.0, np.ceil(seg / C - 1e-9))
    tri = np.triu(np.ones((n + 1, n + 1), dtype=bool), k=1)      # i < j
    if kmax:
        tri = tri & (kmat <= kmax)
    kmat = np.where(tri, kmat, np.inf)
    g_prev = np.full(n + 1, np.inf)
    g_prev[0] = 0.0
    best, best_q = np.inf, None
    parents = []
    for q in range(1, qmax + 1):
        cand = g_prev[:, None] + kmat                            # (i, j)
        arg = np.argmin(cand, axis=0)
        g = cand[arg, np.arange(n + 1)]
        if keep:
            parents.append(arg)
        g_prev = g
        if q >= nsmin and g[n] < best:
            best, best_q = g[n], q
    return best, best_q, parents


def unitc_exact(times: list, ne: int, nsmin: int = 1, kmax: int | None = None, iters: int = 42) -> dict:
    t = np.array([max(0.0, float(x)) for x in times])
    n = len(t)
    if n == 0 or ne < 1:
        return {"feasible": False, "message": "Aucune tâche ou aucun employé."}
    nsmin = max(1, min(int(nsmin), n))
    if nsmin > ne:
        return {"feasible": False, "message": f"NSmin ({nsmin}) > NE ({ne}) : au moins un employé par station."}
    prefix = np.concatenate(([0.0], np.cumsum(t)))
    total = float(prefix[-1])
    qmax = min(n, ne)
    lo, hi = total / ne, max(total, 1e-6)
    ok, _, _ = _min_employees(prefix, hi, nsmin, qmax, kmax)
    if not np.isfinite(ok) or ok > ne:
        return {"feasible": False, "message": "Aucune solution (kmax trop faible ?)."}
    for _ in range(iters):
        mid = 0.5 * (lo + hi)
        emp, _, _ = _min_employees(prefix, mid, nsmin, qmax, kmax)
        if np.isfinite(emp) and emp <= ne:
            hi = mid
        else:
            lo = mid
    C = hi
    emp, q, parents = _min_employees(prefix, C, nsmin, qmax, kmax, keep=True)
    # backtrack partition with q stations
    bounds = []
    j = n
    for qq in range(q, 0, -1):
        i = int(parents[qq - 1][j])
        bounds.append((i, j))
        j = i
    bounds.reverse()
    stations = []
    for i, j in bounds:
        T = float(prefix[j] - prefix[i])
        k = max(1, math.ceil(T / C - 1e-9))
        stations.append({"start": i, "end": j, "tasks": j - i, "time": round(T, 3), "k": k,
                         "tc": round(T / k, 3)})
    tc = max(s["tc"] for s in stations)
    return {
        "feasible": True,
        "tc": round(tc, 3),
        "ns": len(stations),
        "employees": int(sum(s["k"] for s in stations)),
        "ne": ne,
        "nsmin": nsmin,
        "total_time": round(total, 3),
        "lower_bound": round(total / ne, 3),
        "stations": stations,
    }


def lane_sequence(model, lane: str) -> list:
    """Units of a lane (all groups) in synoptic order, with their TTM contribution."""
    order = {g: i for i, g in enumerate(model.group_codes)}
    units = [u for (L, _), lst in model.units.items() if L == lane for u in lst]
    units.sort(key=lambda u: (model.stations[u.orig].pitch, model.stations[u.orig].code,
                              order.get(u.group, 9), u.ops[-1].rank or 0, u.ops[-1].seq))
    return units


def unitc_lane(model, lane: str, ne: int, nsmin: int | None = None, kmax: int | None = None) -> dict:
    units = lane_sequence(model, lane)
    st_count = sum(1 for s in model.lanes.get(lane, []) if model.stations[s].in_perimeter)
    nsmin = st_count if nsmin is None else nsmin
    res = unitc_exact([u.mix for u in units], ne, nsmin, kmax)
    res["lane"] = lane
    res["current_stations"] = st_count
    res["units"] = len(units)
    if res.get("feasible"):
        for s in res["stations"]:
            seg = units[s["start"]:s["end"]]
            origins = sorted({model.stations[u.orig].short for u in seg},
                             key=lambda x: model.by_short[x].pitch)
            s["origins"] = origins
            s["ops"] = [{"code": u.ops[-1].code, "label": u.ops[-1].label, "mix": round(u.mix, 3),
                         "from": model.stations[u.orig].short, "group": u.group} for u in seg]
    return res


def line_curve(model, extra: int = 6, nsmin_mode: str = "actuel", kmax: int | None = None, progress=None) -> dict:
    """TC(l) of a line: UNI-TC per lane, operators allotted to the slowest lane (greedy)."""
    lanes = [L for L in model.lane_codes if any(Lx == L for (Lx, _) in model.units)]
    lane_curves = {}
    total_steps = len(lanes) * (extra + 1)
    step = 0
    for L in lanes:
        st_count = sum(1 for s in model.lanes[L] if model.stations[s].in_perimeter)
        times = [u.mix for u in lane_sequence(model, L)]
        nsmin = st_count if nsmin_mode == "actuel" else max(1, math.ceil(sum(times) / model.tdef))
        pts = []
        for e in range(nsmin, nsmin + extra + 1):
            r = unitc_exact(times, e, nsmin, kmax)
            step += 1
            if progress:
                progress(step / total_steps, f"UNI-TC {model.code} voie {L} : {e} employés")
            if r.get("feasible"):
                pts.append({"e": e, "tc": r["tc"], "ns": r["ns"]})
        lane_curves[L] = {"nsmin": nsmin, "stations_now": st_count, "points": pts,
                          "work": round(sum(times), 3)}
    # greedy allotment
    alloc = {L: lane_curves[L]["nsmin"] for L in lanes if lane_curves[L]["points"]}
    tc_of = {L: {p["e"]: p["tc"] for p in lane_curves[L]["points"]} for L in alloc}
    points = []

    def snapshot():
        tcs = {L: tc_of[L].get(alloc[L], math.inf) for L in alloc}
        bott = max(tcs, key=tcs.get) if tcs else None
        points.append({"l": int(sum(alloc.values())), "tc": round(max(tcs.values()), 3) if tcs else None,
                       "alloc": dict(alloc), "bottleneck": bott})

    snapshot()
    for _ in range(extra * max(1, len(alloc))):
        tcs = {L: tc_of[L].get(alloc[L], math.inf) for L in alloc}
        bott = max(tcs, key=tcs.get)
        if alloc[bott] + 1 not in tc_of[bott]:
            break
        alloc[bott] += 1
        snapshot()
    return {"line": model.code, "lanes": lane_curves, "points": points, "nsmin_mode": nsmin_mode,
            "tdef": model.tdef}


# --------------------------------------------------------------------------- MULTI-C
def multic(curves: dict, nu: dict, th: float, ne: int, necmin: dict | None = None, delai: dict | None = None,
           mode: str = "independant") -> dict:
    """Optimal sharing of NE operators between lines (enumeration — exact for a few lines)."""
    necmin = necmin or {}
    delai = delai or {}
    lines = sorted(curves)
    options = {}
    for c in lines:
        opts = [(p["l"], p["tc"]) for p in curves[c]["points"] if p["tc"] and p["l"] >= int(necmin.get(c, 0) or 0)]
        options[c] = opts
    best = None
    evaluated = []
    for combo in itertools.product(*[options[c] for c in lines]):
        l_tot = sum(l for l, _ in combo)
        if l_tot > ne:
            continue
        detail = {}
        feasible = True
        if mode == "commun":
            tc_common = max(tc for _, tc in combo)
            nu_common = max(float(nu.get(c, 0) or 0) for c in lines)
            cost = tc_common * l_tot * th / 3600.0 * nu_common
            for c, (l, tc) in zip(lines, combo):
                tpr = tc_common * nu_common / 3600.0
                if delai.get(c) and tpr > float(delai[c]):
                    feasible = False
                detail[c] = {"l": l, "tc": tc, "tc_effectif": round(tc_common, 3),
                             "cost": round(tc_common * l * th / 3600.0 * nu_common, 2), "tpr_h": round(tpr, 2)}
            units = nu_common
        else:
            cost = 0.0
            units = 0.0
            for c, (l, tc) in zip(lines, combo):
                u = float(nu.get(c, 0) or 0)
                cc = tc * l * th / 3600.0 * u
                tpr = tc * u / 3600.0
                if delai.get(c) and tpr > float(delai[c]):
                    feasible = False
                detail[c] = {"l": l, "tc": tc, "cost": round(cc, 2), "tpr_h": round(tpr, 2)}
                cost += cc
                units += u
        if not feasible:
            continue
        row = {"l_total": l_tot, "cost": round(cost, 2), "cu": round(cost / units, 4) if units else None,
               "lines": detail,
               "tcm": round(sum(d["tc"] for d in detail.values()) / len(detail), 3),
               "necm": round(l_tot / len(detail), 3)}
        evaluated.append(row)
        if best is None or cost < best["cost"] - 1e-9:
            best = row
    evaluated.sort(key=lambda r: r["cost"])
    return {"mode": mode, "ne": ne, "th": th, "nu": nu, "best": best, "top": evaluated[:12],
            "feasible": best is not None}


def multic_sensitivity(curves: dict, nu: dict, th: float, ne_values: list, necmin=None, delai=None,
                       mode: str = "independant") -> list:
    out = []
    for ne in ne_values:
        r = multic(curves, nu, th, ne, necmin, delai, mode)
        b = r["best"]
        out.append({"ne": ne, "feasible": r["feasible"],
                    "cost": b["cost"] if b else None, "cu": b["cu"] if b else None,
                    "tcm": b["tcm"] if b else None, "necm": b["necm"] if b else None,
                    "l_total": b["l_total"] if b else None,
                    "lines": b["lines"] if b else None})
    return out


def lanes_of(model) -> list:
    return sorted({L for (L, _) in model.units}, key=lambda s: SIDE_ORDER.get(s, 9))
