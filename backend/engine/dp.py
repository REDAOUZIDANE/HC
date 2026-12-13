"""Exact dynamic programming for order-preserving assignment (contiguous partition).

A lane-group problem has n units in synoptic order and m stations in physical order.  A
solution is a non-decreasing map  u -> φ(u)  (no unit overtakes another one: the *ordre
synoptique* is preserved), each unit being placed on an eligible station (window around its
origin, lock, open station).  The station s receives the contiguous segment (i, j] of units.

Objectives
  * 'minmax'   : minimise max_s  load_s / k_s                     (SALBP-2 / UNI-TC)
  * 'additive' : minimise Σ_s  w_over·max(0, load_s − cap)
                              + w_peak·max(0, peak_s − cap_peak)
                              + w_move·moves_s + w_sq·load_s²       (repair / smoothing)
where load_s = ext_s + Σ contributions of the segment (ext_s = fixed load + other groups),
peak_s = max over the station VTs of the per-vehicle load, k_s = operators of the station.

Complexity O(m · W²) with W the width of the boundary window — exact optimum.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import numpy as np

INF = float("inf")


@dataclass
class LaneGroupProblem:
    elig: np.ndarray            # (n, m) bool
    contrib: np.ndarray         # (n, m) float  value contribution of unit u on station s
    moved: np.ndarray           # (n, m) int    1 when s differs from the origin of u
    ext: np.ndarray             # (m,)  fixed + other loads of the station
    k: np.ndarray               # (m,)  operators (>= 1)
    mode: str = "additive"      # 'minmax' | 'additive'
    cap: float = INF
    cap_peak: Optional[float] = None
    w_over: float = 1e9
    w_move: float = 1e5
    w_peak: float = 0.0
    w_sq: float = 1.0
    vt: Optional[list] = None   # per station: (n, V_s) per-vehicle loads
    extvt: Optional[list] = None  # per station: (V_s,)


@dataclass
class Solution:
    assignment: list
    value: float


def _bounds(elig: np.ndarray):
    n, m = elig.shape
    if not elig.any(axis=1).all():
        return None
    first = np.argmax(elig, axis=1)
    last = m - 1 - np.argmax(elig[:, ::-1], axis=1)
    lo = np.zeros(m, dtype=np.int64)
    hi = np.zeros(m, dtype=np.int64)
    for s in range(m):
        over = np.nonzero(first > s)[0]
        hi[s] = over[0] if over.size else n
        under = np.nonzero(last <= s)[0]
        lo[s] = under[-1] + 1 if under.size else 0
        if lo[s] > hi[s]:
            return None
    if hi[m - 1] != n:
        return None
    return lo, hi


def solve(p: LaneGroupProblem) -> Optional[Solution]:
    n, m = p.elig.shape
    if n == 0:
        return Solution([], 0.0)
    if m == 0:
        return None
    b = _bounds(p.elig)
    if b is None:
        return None
    lo, hi = b
    minmax = p.mode == "minmax"
    use_peak = (not minmax) and p.w_peak > 0 and p.cap_peak is not None and p.vt is not None

    f_prev = np.full(n + 1, INF)
    f_prev[0] = 0.0
    prev_lo, prev_hi = 0, 0
    parents = []
    for s in range(m):
        k = float(max(1, p.k[s]))
        csum = np.concatenate(([0.0], np.cumsum(p.contrib[:, s])))
        mv = np.concatenate(([0], np.cumsum(p.moved[:, s])))
        bad = ~p.elig[:, s]
        i_min = np.empty(n + 1, dtype=np.int64)
        last_bad = -1
        for j in range(n + 1):
            i_min[j] = last_bad + 1
            if j < n and bad[j]:
                last_bad = j
        has_vt = use_peak and p.vt[s] is not None and p.vt[s].shape[1] > 0
        if has_vt:
            pv = np.vstack([np.zeros((1, p.vt[s].shape[1])), np.cumsum(p.vt[s], axis=0)])
            ev = p.extvt[s]
        f_new = np.full(n + 1, INF)
        par = np.full(n + 1, -1, dtype=np.int64)
        ext = float(p.ext[s])
        for j in range(int(lo[s]), int(hi[s]) + 1):
            i0 = max(int(i_min[j]), prev_lo)
            i1 = min(j, prev_hi)
            if i0 > i1:
                continue
            prev = f_prev[i0:i1 + 1]
            finite = np.isfinite(prev)
            if not finite.any():
                continue
            load = (ext + csum[j] - csum[i0:i1 + 1]) / k
            if minmax:
                cost = np.maximum(prev, load)
            else:
                cost = prev + p.w_sq * load * load
                if p.w_over:
                    cost = cost + p.w_over * np.maximum(0.0, load - p.cap)
                if p.w_move:
                    cost = cost + p.w_move * (mv[j] - mv[i0:i1 + 1])
                if has_vt:
                    seg = (ev[None, :] + pv[j][None, :] - pv[i0:i1 + 1]) / k
                    cost = cost + p.w_peak * np.maximum(0.0, seg.max(axis=1) - p.cap_peak)
            cost = np.where(finite, cost, INF)
            best = int(np.argmin(cost))
            if np.isfinite(cost[best]):
                f_new[j] = cost[best]
                par[j] = i0 + best
        parents.append(par)
        f_prev = f_new
        prev_lo, prev_hi = int(lo[s]), int(hi[s])

    if not np.isfinite(f_prev[n]):
        return None
    assign = np.empty(n, dtype=np.int64)
    j = n
    for s in range(m - 1, -1, -1):
        i = int(parents[s][j])
        if i < 0:
            return None
        assign[i:j] = s
        j = i
    if j != 0:
        return None
    return Solution(assign.tolist(), float(f_prev[n]))
