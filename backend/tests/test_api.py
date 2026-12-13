def test_meta_and_lines(client):
    assert client.get("/api/health").status_code == 200
    meta = client.get("/api/meta").get_json()
    assert {l["code"] for l in meta["lines"]} == {"HC1", "HC2"}
    lines = client.get("/api/lines").get_json()
    assert all("kpis" in l for l in lines)


def test_station_detail_and_synoptique(client):
    stations = client.get("/api/stations?line=HC1").get_json()
    assert len(stations) == 42
    sid = next(s["id"] for s in stations if s["short"] == "A01R")
    detail = client.get(f"/api/stations/{sid}").get_json()
    assert detail["header"]["short"] == "A01R"
    assert len(detail["vts"]) == 7
    syn = client.get("/api/lines/HC1/synoptique").get_json()
    assert syn["lanes"] and syn["gamme"]


def test_balance_and_scenarios(client):
    res = client.post("/api/balance", json={"line": "HC2", "params": {"objective": "repair"}}).get_json()
    assert "kpis" in res and "stations" in res
    scs = client.get("/api/scenarios?line=HC1").get_json()
    assert len(scs) >= 13
    sc = client.get(f"/api/scenarios/{scs[1]['id']}").get_json()
    assert sc["result"]["line"] == "HC1"


def test_simulation_and_3d(client):
    res = client.post("/api/simulate", json={"line": "HC1", "n_cars": 150}).get_json()
    assert res["stops"] >= 0
    pkg = client.get("/api/sim3d?line=HC2").get_json()
    assert pkg["stations"] and pkg["equipment"]


def test_academic(client):
    r = client.post("/api/academic/unitc", json={"line": "HC1", "lane": "D"}).get_json()
    assert r["feasible"] and r["tc"] > 0
    m = client.post("/api/academic/multic", json={"th": 12, "extra": 3}).get_json()
    assert m["result"]["feasible"]
