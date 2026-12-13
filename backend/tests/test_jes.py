"""JES sheets (registry, editor, photos, scenario application) and the best-solution search."""
import io
import time

# smallest valid PNG (1x1 transparent pixel)
PNG_1PX = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000"
    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082"
)


def _hc1_station_with_ops(client):
    """A station of HC1 whose JES were all generated automatically, emptied for the test."""
    summary = client.get("/api/jes/summary?line=HC1").get_json()
    for st in summary["stations"]:
        if not st["operations"] or st["code"] == "1HC1E17R":
            continue
        rows = client.get(f"/api/jes/print?station={st['code']}").get_json()
        if rows and all(r["source"] == "auto" for r in rows):
            for r in rows:
                client.delete(f"/api/jes/{r['id']}")
            return st
    raise AssertionError("no station with generated JES only")


def test_every_operation_gets_a_jes_at_start(client):
    for line in ("HC1", "HC2"):
        summary = client.get(f"/api/jes/summary?line={line}").get_json()
        assert summary["operations"] > 0 and summary["covered"] == summary["operations"]


def test_example_jes_is_seeded(client):
    rows = client.get("/api/jes/print?station=1HC1E17R").get_json()
    assert rows, "example station should have JES"
    first = rows[0]
    assert first["number"] == "KE-P21-HC1-17R-JES 1"
    assert first["status"] == "valide"
    assert len(first["phases"]) == 4
    photos = [it for it in first["illustrations"] if it.get("photo_id")]
    assert len(photos) == 5
    img = client.get(f"/api/jes/photos/{photos[0]['photo_id']}")
    assert img.status_code == 200 and img.data[:2] == b"\xff\xd8"


def test_generate_edit_and_validate(client):
    st = _hc1_station_with_ops(client)
    made = client.post("/api/jes/generate", json={"station_id": st["id"]}).get_json()
    assert made["created"] == st["operations"]

    # generating again without overwrite creates nothing new
    again = client.post("/api/jes/generate", json={"station_id": st["id"]}).get_json()
    assert again["created"] == 0

    jid = made["ids"][0]
    j = client.get(f"/api/jes/{jid}").get_json()
    assert j["status"] == "brouillon" and j["source"] == "auto"
    assert j["number"].endswith("JES 1") and j["phases"]
    assert j["station"]["id"] == st["id"]
    assert len(j["siblings"]) == st["operations"]

    upd = client.patch(f"/api/jes/{jid}", json={
        "title": "Titre modifié", "time_standard": "12.5", "epi": [3, 5], "status": "valide",
        "bump_version": True, "bump_label": "Revue terrain",
    }).get_json()
    assert upd["title"] == "Titre modifié" and upd["time_standard"] == 12.5
    assert upd["status"] == "valide" and upd["source"] == "manuel" and upd["version"] == 1
    assert [h["label"] for h in upd["history"]][-2:] == ["Validation", "Revue terrain"]

    bad = client.patch(f"/api/jes/{jid}", json={"time_standard": "abc"})
    assert bad.status_code == 400

    reg = client.post(f"/api/jes/{jid}/regenerate").get_json()
    assert reg["status"] == "brouillon" and reg["phases"]


def test_photo_upload_rejects_non_images_and_deletes(client):
    st = _hc1_station_with_ops(client)
    jid = client.post("/api/jes/generate", json={"station_id": st["id"]}).get_json()["ids"][0]

    bad = client.post(f"/api/jes/{jid}/photos", data={"file": (io.BytesIO(b"not an image"), "x.png"), "slot": "phase1"},
                      content_type="multipart/form-data")
    assert bad.status_code == 400

    ok = client.post(f"/api/jes/{jid}/photos", data={"file": (io.BytesIO(PNG_1PX), "p.png"), "slot": "phase1",
                                                     "width": "1", "height": "1"},
                     content_type="multipart/form-data")
    assert ok.status_code == 201
    pid = ok.get_json()["photo"]["id"]
    slot = next(it for it in ok.get_json()["illustrations"] if it["slot"] == "phase1")
    assert slot["photo_id"] == pid
    assert client.get(f"/api/jes/photos/{pid}").status_code == 200

    gone = client.delete(f"/api/jes/photos/{pid}").get_json()
    assert all(it.get("photo_id") != pid for it in gone["illustrations"])
    assert client.get(f"/api/jes/photos/{pid}").status_code == 404


def test_apply_scenario_rehomes_operations(client):
    scs = client.get("/api/scenarios?line=HC1").get_json()
    sc = next(s for s in scs if s["code"] == "S3")
    out = client.post("/api/jes/apply-scenario", json={"line": "HC1", "scenario_id": sc["id"]})
    assert out.status_code == 200
    res = out.get_json()
    assert res.get("moved", 0) > 0

    # a station that received operations lists them with their origin
    summary = client.get("/api/jes/summary?line=HC1").get_json()
    assert summary["total"] > 0
    view = None
    for s in summary["stations"]:
        v = client.get(f"/api/jes/station/{s['id']}?scenario={sc['id']}").get_json()
        if any(o.get("moved_from") for o in v["operations"]):
            view = v
            break
    assert view is not None


def test_best_solution_search(client):
    r = client.post("/api/optimum", json={"lines": ["HC1"], "n_cars": 150, "reps": 2, "scenarios": "catalogue"})
    assert r.status_code == 202
    jid = r.get_json()["job"]
    job = {}
    for _ in range(240):
        job = client.get(f"/api/jobs/{jid}").get_json()
        if job["status"] != "running":
            break
        time.sleep(0.5)
    assert job["status"] == "done", job.get("error")
    line = job["result"]["lines"]["HC1"]
    cands = line["candidates"]
    assert any(c["family"] == "robuste" for c in cands)
    assert any(c["code"] == "S0" for c in cands)
    for c in cands:
        assert c["sim"]["jph"] > 0 and 0 <= c["sim"]["stop_share"] <= 1
