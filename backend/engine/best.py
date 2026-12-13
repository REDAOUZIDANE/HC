"""Search for the best balancing solution of each line by stochastic simulation.

Every candidate — the catalogue S0–S12, the user's scenarios and "robust" variants generated
here — is evaluated with the same cycle simulation (common random numbers: identical seeds,
sequences and drift zone for every candidate) over several replications.  The server returns
the raw indicators; the ranking (weighted multi-criteria score) is computed by the client so
that the user can change the priorities without re-running the simulations.

Robust variants: the deterministic balancing only looks at the mean workload (TTM) while the
line stops as soon as one vehicle type exceeds Tdef + D at a station.  The variants below cap
the per-vehicle-type load at Tdef·(1 + D/Tdef) with a strong penalty ("forte"), which is the
criterion that drives the simulated throughput.
"""
from __future__ import annotations

import hashlib
import json
import math
import statistics

from .optimizer import BalanceParams, run_balance
from .simulation import build_sim_input, simulate

ROBUST_VARIANTS = [
    ("R1", "Robuste — transferts minimaux (pics VT ≤ Tdef + D)", {"objective": "repair"}),
    ("R2", "Robuste — lissage des charges (pics VT ≤ Tdef + D)", {"objective": "smooth"}),
    ("R3", "Robuste — fenêtre synoptique ±4 pas", {"objective": "repair", "window": 4}),
    ("R4", "Robuste — +1 opérateur (renfort binôme)", {"objective": "reinforce", "extra_operators": 1}),
    ("R5", "Robuste — +2 opérateurs (renforts binômes)", {"objective": "reinforce", "extra_operators": 2}),
    ("R6", "Robuste — +3 opérateurs (renforts binômes)", {"objective": "reinforce", "extra_operators": 3}),
    ("R7", "Robuste — +4 opérateurs (renforts binômes)", {"objective": "reinforce", "extra_operators": 4}),
    ("R8", "Robuste — effectif requis (fermetures + renforts)", {"objective": "staff"}),
]


def _signature(result: dict) -> str:
    payload = {
        "a": sorted((result.get("assignment") or {}).items()),
        "k": sorted((result.get("k") or {}).items()),
        "t": round(float(result.get("tdef") or 0), 3),
    }
    return hashlib.md5(json.dumps(payload, sort_keys=True).encode()).hexdigest()


def _moves_brief(result: dict) -> list:
    out = []
    for mv in result.get("moves") or []:
        main = [op for op in mv.get("ops", []) if op.get("kind") != "OC"] or mv.get("ops", [])
        out.append({
            "from": mv["from"], "to": mv["to"], "from_id": mv["from_id"], "to_id": mv["to_id"], "group": mv["group"],
            "lane": mv["lane"], "time": mv["time"], "mix": mv["mix"],
            "ops": [{"id": op["id"], "code": op["code"], "label": op["label"], "time": op["time"], "sr": op.get("sr")}
                    for op in main],
        })
    return out


def evaluate(model, result: dict, settings: dict, nominal_jph: float) -> dict:
    inp = build_sim_input(model, result, nominal_jph)
    tdef = float(result.get("tdef") or model.tdef)
    drift = settings["drift_ratio"] * tdef
    span = int(inp.get("pitch_max", 1)) - int(inp.get("pitch_min", 1)) + 1
    cycles = settings["n_cars"] + span
    jphs, stops, shares = [], [], []
    culprit: dict = {}
    for r in range(settings["reps"]):
        res = simulate(inp, n_cars=settings["n_cars"], drift=drift, cv=settings["cv"], seed=1000 + 17 * r,
                       sequencing=settings["sequencing"], use_peak=False)
        jphs.append(res["jph_sim"])
        stops.append(res["stops"])
        shares.append(res["stop_share"])
        for s in res["stations"]:
            if s["stop_time"] > 0:
                c = culprit.setdefault(s["short"], {"short": s["short"], "id": s["id"], "stops": 0, "stop_time": 0.0})
                c["stops"] += s["stops"]
                c["stop_time"] += s["stop_time"]
    n = len(jphs)
    mean = statistics.fmean(jphs)
    sd = statistics.stdev(jphs) if n > 1 else 0.0
    k = result.get("kpis") or {}
    ops = k.get("operators") or 0
    top = sorted(culprit.values(), key=lambda c: -c["stop_time"])[:6]
    total_stop = sum(c["stop_time"] for c in culprit.values()) or 1.0
    for c in top:
        c["share"] = round(c["stop_time"] / total_stop, 4)
        c["stops"] = round(c["stops"] / n, 1)
        c["stop_time"] = round(c["stop_time"] / n, 1)
    return {
        "jph": round(mean, 2),
        "jph_ci": round(1.96 * sd / math.sqrt(n), 2) if n > 1 else 0.0,
        "jph_min": round(min(jphs), 2),
        "jph_max_rep": round(max(jphs), 2),
        "jph_nominal": k.get("jph_nominal"),
        "jph_ratio": round(mean / k["jph_nominal"], 4) if k.get("jph_nominal") else None,
        "stop_cycles": round(statistics.fmean(stops) / cycles, 4),
        "stop_share": round(statistics.fmean(shares), 4),
        "productivity": round(mean / ops, 3) if ops else None,
        "culprits": top,
    }


def run_best(progress, models: list, saved: dict, settings: dict, nominal_jph: float) -> dict:
    """models: [LineModel]; saved: {line: [(id, code, name, origin, result)]}."""
    out_lines = {}
    total = sum(len(saved.get(m.code, [])) + len(ROBUST_VARIANTS) for m in models) or 1
    done = 0
    for model in models:
        cands = []
        seen: dict = {}

        def add(entry, result):
            sig = _signature(result)
            if sig in seen:
                seen[sig].setdefault("same_as", []).append(entry["code"])
                return
            k = result.get("kpis") or {}
            prm = result.get("params") or {}
            nominal = abs(float(result.get("tdef") or model.tdef) - model.tdef) < 1e-6
            caveats = []
            if not nominal:
                caveats.append("cadence modifiée")
            if prm.get("neutralize_libre"):
                caveats.append("temps LIBRE neutralisés")
            if prm.get("lock_flags") == [] or (prm.get("lock_flags") is not None and not prm.get("lock_flags")):
                caveats.append("opérations S/R déplaçables")
            entry.update({
                "signature": sig,
                "tdef": result.get("tdef"),
                "operators": k.get("operators"),
                "efficiency": k.get("efficiency"),
                "max_load": k.get("max_load"),
                "max_saturation": k.get("max_saturation"),
                "overloaded": k.get("overloaded"),
                "peak_overloaded": k.get("peak_overloaded"),
                "expected_overrun": k.get("expected_overrun"),
                "moves": k.get("moves") or 0,
                "moved_time": k.get("moved_time") or 0,
                "jph_max": k.get("jph_max"),
                "stations_closed": k.get("stations_closed") or 0,
                "moves_list": _moves_brief(result),
                "nominal_takt": nominal,
                "applicable": not caveats,
                "caveats": caveats,
            })
            entry["sim"] = evaluate(model, result, settings, nominal_jph)
            seen[sig] = entry
            cands.append(entry)

        for sid, code, name, origin, result in saved.get(model.code, []):
            done += 1
            progress(done / total, f"{model.code} · {code} — {name}")
            add({"key": f"sc{sid}", "scenario_id": sid, "code": code, "name": name, "family": "catalogue" if origin == "auto" else "utilisateur",
                 "params": None}, result)
        drift_ratio = settings["drift_ratio"]
        for code, name, spec in ROBUST_VARIANTS:
            done += 1
            progress(done / total, f"{model.code} · {code} — {name}")
            params = dict(spec, peak_tol=round(drift_ratio, 4), peak_weight="forte")
            result = run_balance(model, BalanceParams.from_dict(params), nominal_jph)
            add({"key": f"{model.code}-{code}", "scenario_id": None, "code": code, "name": name, "family": "robuste",
                 "params": result.get("params")}, result)
        base = next((c for c in cands if c["code"] == "S0"), cands[0] if cands else None)
        out_lines[model.code] = {
            "line": model.code,
            "tdef": model.tdef,
            "baseline_key": base["key"] if base else None,
            "candidates": cands,
        }
    return {"settings": settings, "lines": out_lines}
