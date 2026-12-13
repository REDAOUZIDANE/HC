"""Stochastic simulation of a synchronous mixed-model assembly line.

Cycle model (one conveyor step = one pitch per cycle, every station works on the vehicle
currently in its pitch):

  * vehicle i enters the first pitch at cycle i and is at pitch p during cycle i + p − p0;
  * each vehicle receives a family (volume mix or smoothed sequence) and attributes
    (energy DXD, drive side DCX) drawn from the plan; at each station a vehicle type (VT)
    compatible with these attributes is drawn proportionally to its volume;
  * the operator of station s starts with a lateness λ_s (work carried over from the previous
    vehicle) and finishes at f_s = λ_s + w_s / k_s (w with lognormal variability);
  * the operator may follow the vehicle into the next pitch for a drift zone D (glissement);
    beyond Tdef + D the conveyor stops (arrêt chaîne) for δ = max_s (f_s − Tdef − D);
  * λ_s' = max(0, f_s − Tdef − δ).

Outputs: real throughput (JPH), line stops, per-station drift events and lateness.
"""
from __future__ import annotations

import math
import random

from equinox.inference import SIM_ATTRIBUTES


def build_sim_input(model, result: dict, nominal_jph: float = 60.0) -> dict:
    stations = []
    by_id = {st.id: st for st in model.stations}
    all_fams = sorted(model.families)
    for s in result["stations"]:
        if not s["in_perimeter"] or s["k"] < 1:
            continue
        st = by_id[s["id"]]
        vts = []
        for v, vt in zip(s["vts"], st.vts):
            if (vt.volume or 0) <= 0:
                continue
            sig = vt.sig
            vts.append({
                "w": vt.volume,
                "fams": sorted(sig.fams),
                "group": vt.group,
                "req": {a: sig.attribute(a) for a in SIM_ATTRIBUTES if sig.attribute(a)},
                "excl": {a: sig.excluded(a) for a in SIM_ATTRIBUTES if sig.excluded(a)},
                "load": round(v["load_exp"], 3),
                "peak": round(v["load"], 3),
            })
        if not vts:
            vts = [{"w": 1.0, "fams": all_fams, "group": None, "req": {}, "excl": {},
                    "load": s["ttm"], "peak": s["ttm"]}]
        stations.append({
            "id": s["id"], "short": s["short"], "code": s["code"], "pitch": s["pitch"], "side": s["side"],
            "zone": s["zone"], "k": s["k"], "ttm": s["ttm"], "peak": s["peak"], "status": s["status"],
            "saturation": s["saturation"], "criticite": s["criticite"], "label": s["label"], "vts": vts,
        })
    eta = model.tdef / (3600.0 / nominal_jph) if nominal_jph else 1.0
    pitches = [st.pitch for st in model.stations]
    return {
        "line": model.code,
        "tdef": result["tdef"],
        "eta": eta,
        "pitch_min": min(pitches) if pitches else 1,
        "pitch_max": max(pitches) if pitches else 1,
        "stations": stations,
        "families": dict(model.families),
        "mix": model.attr_mix,
        "groups": model.groups,
    }


def _goal_chasing(fams: list, weights: list, n: int) -> list:
    tot = sum(weights) or 1.0
    share = [w / tot for w in weights]
    count = [0] * len(fams)
    seq = []
    for i in range(n):
        best = max(range(len(fams)), key=lambda f: (i + 1) * share[f] - count[f])
        count[best] += 1
        seq.append(fams[best])
    return seq


def _compatible(vt: dict, fam: str, attrs: dict) -> bool:
    if fam not in vt["fams"]:
        return False
    for a, val in vt["req"].items():
        if a in attrs and attrs[a] != val:
            return False
    for a, vals in vt["excl"].items():
        if attrs.get(a) in vals:
            return False
    return True


def simulate(inp: dict, n_cars: int = 600, drift: float | None = None, cv: float = 0.05, seed: int = 42,
             sequencing: str = "aleatoire", use_peak: bool = False, tdef: float | None = None) -> dict:
    rng = random.Random(seed)
    tdef = float(tdef or inp["tdef"])
    drift = float(drift if drift is not None else 0.1 * tdef)
    n_cars = max(20, min(20000, int(n_cars)))
    stations = inp["stations"]
    fams = list(inp["families"].keys())
    weights = [inp["families"][f] for f in fams]
    if sequencing == "lisse":
        seq = _goal_chasing(fams, weights, n_cars)
    else:
        seq = rng.choices(fams, weights=weights, k=n_cars)
    cars = []
    for f in seq:
        attrs = {}
        for a, dist in (inp["mix"].get(f) or {}).items():
            vals = list(dist.keys())
            attrs[a] = rng.choices(vals, weights=[dist[v] for v in vals])[0]
        cars.append((f, attrs))

    sigma = math.sqrt(math.log(1.0 + cv * cv)) if cv > 0 else 0.0
    n = len(stations)
    p0 = inp.get("pitch_min", min((s["pitch"] for s in stations), default=1))
    span = (inp.get("pitch_max", max((s["pitch"] for s in stations), default=1)) - p0) + 1
    cache = [dict() for _ in range(n)]

    def draw(si: int, car) -> float:
        fam, attrs = car
        key = (fam, attrs.get("DXD"), attrs.get("DCX"))
        cand = cache[si].get(key)
        if cand is None:
            vts = stations[si]["vts"]
            pool = [v for v in vts if _compatible(v, fam, attrs)] or [v for v in vts if fam in v["fams"]]
            cand = (pool, [v["w"] for v in pool])
            cache[si][key] = cand
        pool, w = cand
        if not pool:
            return 0.0
        v = rng.choices(pool, weights=w)[0] if len(pool) > 1 else pool[0]
        base = v["peak"] if use_peak else v["load"]
        mult = math.exp(rng.gauss(-sigma * sigma / 2.0, sigma)) if sigma > 0 else 1.0
        return base * mult / max(1, stations[si]["k"])

    lam = [0.0] * n
    busy = [0.0] * n
    worked = [0] * n
    drift_ev = [0] * n
    stop_ev = [0] * n
    stop_time = [0.0] * n
    max_lat = [0.0] * n
    loads = [[] for _ in range(n)]
    total_time = 0.0
    stops = 0
    stop_total = 0.0
    timeline = []
    total_cycles = n_cars + span
    t_start = t_end = None
    every = max(1, total_cycles // 120)
    for c in range(total_cycles):
        finishes = [0.0] * n
        worst, culprit = 0.0, -1
        for si, st in enumerate(stations):
            i = c - (st["pitch"] - p0)
            w = draw(si, cars[i]) if 0 <= i < n_cars else 0.0
            f = lam[si] + w
            finishes[si] = f
            if w > 0:
                busy[si] += w
                worked[si] += 1
                loads[si].append(w)
                if f > tdef + 1e-9:
                    drift_ev[si] += 1
            over = f - tdef - drift
            if over > worst:
                worst, culprit = over, si
        delta = max(0.0, worst)
        if delta > 0:
            stops += 1
            stop_total += delta
            stop_ev[culprit] += 1
            stop_time[culprit] += delta
        for si in range(n):
            lam[si] = max(0.0, finishes[si] - tdef - delta)
            if lam[si] > max_lat[si]:
                max_lat[si] = lam[si]
        if c == span:
            t_start = total_time
        total_time += tdef + delta
        if c == n_cars - 1:
            t_end = total_time
        if c % every == 0 or c == total_cycles - 1:
            out = max(0, min(n_cars, c - span + 2))
            timeline.append({"cycle": c, "t": round(total_time / 60.0, 2), "cars": out, "stops": stops,
                             "stop_time": round(stop_total, 1)})

    measured = (n_cars - 1) - span
    if t_start is not None and t_end is not None and measured > 0 and t_end > t_start:
        jph = 3600.0 * measured / (t_end - t_start)
    else:
        jph = 3600.0 * n_cars / total_time if total_time else 0.0
    st_out = []
    for si, st in enumerate(stations):
        ls = sorted(loads[si])
        p95 = ls[int(0.95 * (len(ls) - 1))] if ls else 0.0
        st_out.append({
            "id": st["id"], "short": st["short"], "pitch": st["pitch"], "side": st["side"], "k": st["k"],
            "ttm": st["ttm"],
            "mean_work": round(busy[si] / worked[si], 2) if worked[si] else 0.0,
            "p95_work": round(p95, 2),
            "max_work": round(ls[-1], 2) if ls else 0.0,
            "utilization": round((busy[si] / worked[si]) / tdef, 4) if worked[si] else 0.0,
            "drift_rate": round(drift_ev[si] / worked[si], 4) if worked[si] else 0.0,
            "stops": stop_ev[si],
            "stop_time": round(stop_time[si], 1),
            "max_lateness": round(max_lat[si], 2),
        })
    jph_th = 3600.0 * inp.get("eta", 1.0) / tdef
    return {
        "line": inp["line"],
        "n_cars": n_cars,
        "tdef": tdef,
        "drift": drift,
        "cv": cv,
        "seed": seed,
        "sequencing": sequencing,
        "use_peak": use_peak,
        "jph_theoretical": round(jph_th, 2),
        "jph_sim": round(jph * inp.get("eta", 1.0), 2),
        "rate_ratio": round((jph / (3600.0 / tdef)), 4),
        "stops": stops,
        "stop_time": round(stop_total, 1),
        "stop_share": round(stop_total / total_time, 4) if total_time else 0.0,
        "total_time_min": round(total_time / 60.0, 1),
        "stations": st_out,
        "timeline": timeline,
    }
