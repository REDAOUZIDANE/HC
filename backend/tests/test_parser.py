import os

from equinox.calibration import calibrate_station
from equinox.parser import parse_equinox_file

DATA = os.path.join(os.path.dirname(__file__), "..", "data", "equinox")


def test_parse_station_header_and_vts():
    st = parse_equinox_file(os.path.join(DATA, "HC1", "1HC1A01R.csv"))
    assert st.code == "1HC1A01R" and st.short == "A01R"
    assert st.zone == "A" and st.pitch == 1 and st.side == "R"
    assert st.line_code == "HC1"
    assert st.get("tdef") == 56 and st.get("ttm") == 48
    assert st.get("stabilite") == "Peu var."
    assert len(st.vts) == 7
    assert abs(sum(v.pct for v in st.vts) - 1.0) < 1e-6
    assert len(st.operations) == 31
    first = st.operations[0]
    assert first.code == "M**X3D0RX" and first.rank == 1 and first.volume == 10040
    assert first.marks == [None, 1, 1, None, None, 1, 1]
    multi = next(op for op in st.operations if op.code == "M**R5D2ST")
    assert multi.condition == "1I4V*\n1I4T*"


def test_inactive_operations_and_kinds():
    st = parse_equinox_file(os.path.join(DATA, "HC1", "1HC1A03D.csv"))
    d_ops = [op for op in st.operations if op.kind == "D"]
    assert d_ops and all(not op.active for op in d_ops)
    seps = [op for op in st.operations if op.subkind == "SEP"]
    assert len(seps) == 1


def test_calibration_matches_equinox_charges():
    st = parse_equinox_file(os.path.join(DATA, "HC1", "1HC1A01R.csv"))
    times, resid = calibrate_station(st.operations, st.vts)
    assert resid < 0.5
    for k, vt in enumerate(st.vts):
        total = sum(t for t, op in zip(times, st.operations) if op.active and op.marks[k] is not None)
        assert abs(total - vt.charge) < 0.5
