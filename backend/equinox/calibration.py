"""Calibration of operation times on EQUINOX VT charges.

The export rounds every operation time to the second whereas the VT charges are computed by
EQUINOX from the exact times.  For each station we look for the smallest correction Δ
(minimum-norm least squares) such that, for every VT v:

        Σ_{i ∈ v} (t_i + Δ_i) = charge_v

with |Δ_i| bounded (rounding hypothesis) and t_i + Δ_i ≥ 0.  Zero-time operations and the
reserved 'LIBRE' time are left untouched.  The residual is reported per station.
"""
from __future__ import annotations

import numpy as np


def calibrate_station(ops: list, vts: list, bound: float = 0.75) -> tuple:
    """Returns (list of calibrated times aligned with ops, max |residual|)."""
    times = [float(op.time or 0.0) for op in ops]
    n_vt = len(vts)
    if n_vt == 0:
        return times, 0.0

    adjustable = [
        i for i, op in enumerate(ops)
        if op.active and (op.time or 0) > 0 and op.subkind != "LIBRE"
        and any(m is not None for m in op.marks[:n_vt])
    ]
    member = np.zeros((n_vt, len(ops)))
    for i, op in enumerate(ops):
        if not op.active:
            continue
        for v in range(min(n_vt, len(op.marks))):
            if op.marks[v] is not None:
                member[v, i] = 1.0
    t = np.array(times)
    charges = np.array([float(vt.charge or 0.0) for vt in vts])
    if not adjustable:
        resid = charges - member @ t
        return times, float(np.max(np.abs(resid))) if resid.size else 0.0

    free = list(adjustable)
    delta = np.zeros(len(ops))
    for _ in range(4):
        resid = charges - member @ (t + delta)
        if not free or np.max(np.abs(resid)) < 1e-6:
            break
        a = member[:, free]
        sol, *_ = np.linalg.lstsq(a, resid, rcond=None)
        proposal = delta.copy()
        proposal[free] += sol
        clipped = np.clip(proposal, -bound, bound)
        clipped = np.maximum(clipped, -t)  # no negative time
        newly_fixed = [i for i in free if abs(clipped[i] - proposal[i]) > 1e-9]
        delta = clipped
        free = [i for i in free if i not in newly_fixed]
        if not newly_fixed:
            break
    calibrated = (t + delta).tolist()
    resid = charges - member @ (t + delta)
    return [round(x, 3) for x in calibrated], float(np.max(np.abs(resid)))
