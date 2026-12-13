"""Line balancing indicators.

Definitions (k_s operators of station s, TTM_s weighted mean workload, Tdef cycle time):
  * Contenu de travail      W = Σ TTM_s (stations with operators)
  * Rendement d'équilibrage E = W / (Σ k_s · Tdef)          (line efficiency)
  * Perte d'équilibrage     1 − E                            (balance delay)
  * Indice de lissage       SI = sqrt(Σ (max_s L_s − L_s)²)  with L_s = TTM_s / k_s
  * Effectif théorique min  N_min = ceil(W / Tdef)
  * Dépassement moyen       Σ_s Σ_v %v · max(0, charge_v / k_s − Tdef)   (s per vehicle)
  * Cadence max théorique   JPH = 3600 · η / max_s L_s  with η = Tdef / takt nominal
"""
from __future__ import annotations

import math


def line_kpis(stations: list, tdef: float, eta: float, cap_peak: float | None = None) -> dict:
    per = [s for s in stations if s["in_perimeter"] and s["k"] > 0]
    off = [s for s in stations if not s["in_perimeter"]]
    closed = [s for s in stations if s["in_perimeter"] and s["k"] == 0]
    operators = sum(s["k"] for s in per)
    work = sum(s["ttm"] for s in per)
    loads = [s["ttm"] / s["k"] for s in per]
    max_load = max(loads, default=0.0)
    min_load = min(loads, default=0.0)
    mean_load = (sum(loads) / len(loads)) if loads else 0.0
    std = math.sqrt(sum((x - mean_load) ** 2 for x in loads) / len(loads)) if loads else 0.0
    eff = work / (operators * tdef) if operators else 0.0
    si = math.sqrt(sum((max_load - x) ** 2 for x in loads)) if loads else 0.0
    over = [x for x in loads if x > tdef + 1e-6]
    peak_limit = cap_peak if cap_peak is not None else tdef
    peaks = [s for s in per if s["peak"] / s["k"] > peak_limit + 1e-6]
    exp_overrun = 0.0
    for s in per:
        for v in s["vts"]:
            exp_overrun += v["pct"] * max(0.0, v["load"] / s["k"] - tdef)
    n_min = math.ceil(work / tdef - 1e-9) if tdef else 0
    jph_max = 3600.0 * eta / max_load if max_load > 0 else 0.0
    return {
        "operators": operators,
        "stations_active": len(per),
        "stations_closed": len(closed),
        "stations_off_perimeter": len(off),
        "tdef": round(tdef, 3),
        "work_content": round(work, 2),
        "work_off_perimeter": round(sum(s["ttm"] for s in off), 2),
        "efficiency": round(eff, 4),
        "balance_delay": round(1 - eff, 4),
        "smoothness_index": round(si, 2),
        "max_load": round(max_load, 2),
        "min_load": round(min_load, 2),
        "mean_load": round(mean_load, 2),
        "std_load": round(std, 2),
        "max_saturation": round(max_load / tdef, 4) if tdef else 0.0,
        "mean_saturation": round(mean_load / tdef, 4) if tdef else 0.0,
        "overloaded": len(over),
        "overload_total": round(sum(x - tdef for x in over), 2),
        "peak_overloaded": len(peaks),
        "expected_overrun": round(exp_overrun, 3),
        "n_min": n_min,
        "potential_gain": operators - n_min,
        "jph_nominal": round(3600.0 * eta / tdef, 2) if tdef else 0.0,
        "jph_max": round(jph_max, 2),
        "cycle_min": round(max_load, 2),
    }
