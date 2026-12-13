import numpy as np
import pytest

from engine.academic import unitc_exact
from engine.cache import get_model
from engine.dp import LaneGroupProblem, solve
from engine.optimizer import BalanceParams, manual_move, run_balance
from engine.simulation import build_sim_input, simulate


def test_dp_minmax_small_case():
    # 5 units, 2 stations, every unit eligible everywhere -> best split of 5,8,3,4,8
    t = np.array([5, 8, 3, 4, 8], dtype=float)
    n, m = 5, 2
    prob = LaneGroupProblem(
        elig=np.ones((n, m), dtype=bool), contrib=np.repeat(t[:, None], m, axis=1),
        moved=np.zeros((n, m), dtype=np.int64), ext=np.zeros(m), k=np.ones(m), mode="minmax")
    sol = solve(prob)
    assert sol.value == 15.0
    assert sol.assignment == sorted(sol.assignment)   # order preserved


def test_thesis_example_unitc():
    r = unitc_exact([5, 8, 3, 4, 8], ne=3, nsmin=2)
    assert r["tc"] == pytest.approx(10.0)
    assert [(s["start"], s["end"], s["k"]) for s in r["stations"]] == [(0, 4, 2), (4, 5, 1)]


def test_baseline_matches_equinox(ctx):
    for code in ("HC1", "HC2"):
        model = get_model(code)
        res = run_balance(model, BalanceParams.from_dict({"objective": "baseline"}))
        for s in res["stations"]:
            assert abs(s["ttm"] - s["ttm_equinox"]) <= 0.75, s["short"]


@pytest.mark.parametrize("objective", ["repair", "smooth", "minmax", "minops", "reinforce", "staff"])
def test_objectives_preserve_order_and_locks(ctx, objective):
    model = get_model("HC1")
    params = BalanceParams.from_dict({"objective": objective})
    res = run_balance(model, params)
    base = res["baseline_kpis"]
    assert res["kpis"]["overload_total"] <= base["overload_total"] + 1e-6
    # synoptic order: in each (lane, group) sequence the station positions never decrease
    by_id = {st.id: st.index for st in model.stations}
    assign = model.origin_assignment()
    for key, sid in res["assignment"].items():
        assign[key] = by_id[sid]
    for (lane, g), seq in model.units.items():
        pos = [model.lanes[lane].index(assign[u.key]) for u in seq]
        assert pos == sorted(pos), (lane, g)
    flags = set(params.lock_flags)
    for mv in res["moves"]:
        u = model.unit_by_key[mv["key"]]
        assert u.lock_reason(flags, True) is None


def test_manual_move_rejects_order_break(ctx):
    model = get_model("HC1")
    params = BalanceParams.from_dict({"objective": "baseline"})
    base = run_balance(model, params)
    lane, g = next(k for k, v in model.units.items() if len(v) > 8)
    seq = model.units[(lane, g)]
    first = seq[0]
    last_station = model.stations[model.lanes[lane][-1]]
    if last_station.index != first.orig and last_station.in_perimeter:
        with pytest.raises(ValueError):
            manual_move(model, params, base, [first.key], last_station.id)


def test_simulation_runs(ctx):
    model = get_model("HC2")
    base = run_balance(model, BalanceParams.from_dict({"objective": "baseline"}))
    res = simulate(build_sim_input(model, base), n_cars=200, seed=1)
    assert res["n_cars"] == 200
    assert 0 < res["jph_sim"] <= res["jph_theoretical"] + 1e-6
    assert len(res["stations"]) == sum(1 for s in base["stations"] if s["in_perimeter"] and s["k"] > 0)
