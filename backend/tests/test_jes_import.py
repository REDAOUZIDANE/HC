"""Import of the plant JES workbooks (Excel template of the plant, one workbook per station)."""
import io
import time
from datetime import datetime

import pytest

openpyxl = pytest.importorskip("openpyxl")
PIL = pytest.importorskip("PIL")


def _wait(client, job_id, timeout=120):
    t0 = time.time()
    while time.time() - t0 < timeout:
        job = client.get(f"/api/jobs/{job_id}").get_json()
        if job["status"] != "running":
            return job
        time.sleep(0.2)
    raise AssertionError("job too long")


def _photo_png() -> bytes:
    from PIL import Image, ImageDraw

    im = Image.new("RGB", (400, 300), (90, 120, 160))
    ImageDraw.Draw(im).rectangle([120, 90, 280, 210], fill=(230, 230, 230))
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


def _jes_sheet(wb, name, number, codes, title, with_photo):
    from openpyxl.drawing.image import Image as XLImage

    ws = wb.create_sheet(name)
    ws["B2"], ws["E2"] = "N° de l'opération:", codes
    ws["P2"], ws["S2"], ws["V2"] = "Hauteur de travail en mm", "Cible:550", "Réelle:1200"
    ws["B3"], ws["E3"] = number, title
    ws["AN4"] = "EPI"
    ws["AN5"], ws["AO5"], ws["AP5"] = False, False, True
    ws["AN6"], ws["AO6"], ws["AP6"], ws["AN7"] = False, False, False, False
    for cell, text in (("B6", "Type de véhicule"), ("E6", "Silhouette"), ("G6", "Option"), ("J6", "Alerte Posture "),
                       ("K6", "Alerte charge physique"), ("L6", "Temps standard\nen seconde"),
                       ("N6", "Temps  Physique\nen seconde")):
        ws[cell] = text
    ws["B7"], ws["E7"], ws["G7"] = "1PP2", "P21", "TT"
    ws["J8"], ws["K8"], ws["L8"], ws["N8"] = "-", "-", 9, 10
    ws["B10"], ws["B11"] = "Points particuliers de la JES", "-"
    ws["P11"], ws["R11"], ws["T11"], ws["W11"], ws["Y11"] = "Sécurité\nErgonomie", "Qualité", "Métier", "Coûts", "Environ."
    for cell, text in (("B13", "Phase"), ("D13", "Descriptions opérations élémentaires"), ("J13", "Savoir faire"),
                       ("P13", "N°"), ("Q13", "Points Clés"), ("V13", "Pourquoi ?")):
        ws[cell] = text
    ws["B14"], ws["D14"], ws["J14"] = "1", "Brider agrafe sur custode", "Agrafe à fond"
    ws["P14"], ws["Q14"], ws["V14"] = "1.1", "Clic audible", "Éviter un défaut électrique"
    ws["B15"], ws["D15"] = "2", "Brancher le connecteur"
    ws["B21"] = "Illustrations (photos, dessins, OK/NOK …)"
    if with_photo:
        img = XLImage(io.BytesIO(_photo_png()))
        img.width, img.height = 260, 195
        ws.add_image(img, "C23")
    for cell, text in (("B40", "SV A"), ("E40", "TL A"), ("G40", "SV B"), ("I40", "TL B"), ("K40", "SV C"),
                       ("M40", "TL C"), ("O40", "Eng"), ("Q40", "Version"), ("R40", "Modifications"), ("Z40", "Date")):
        ws[cell] = text
    ws["B41"] = "J. Test"
    ws["Q41"], ws["R41"], ws["Z41"] = 0, "Creation", datetime(2018, 7, 25)
    ws["Q42"], ws["R42"], ws["Z42"] = 1, "Mise à jour", datetime(2026, 2, 16)
    ws["Q43"] = "Réf : 01001_TEST"
    ws.print_area = "A1:AA44"


def _workbook(station_code, code, label) -> bytes:
    wb = openpyxl.Workbook()
    ext = wb.active
    ext.title = "EXTRACTION EQUINOX"
    ext["A1"], ext["B1"] = "Poste", station_code
    chrono = wb.create_sheet("Chronologie")
    chrono["A5"], chrono["B5"], chrono["D5"] = "Op", "N° JES", "OPERATION"
    chrono["B7"], chrono["D7"] = "JES 1", label
    _jes_sheet(wb, "JES1", "KE-P21-HC1-TEST- JES 1", f"4{code}   'M**ZZZ999", "TITRE DE TEST", True)
    _jes_sheet(wb, "JES2", "KE-P21-HC1-TEST- JES 2", "M**QQQ000", "OPERATION SUPPRIMEE DE LA GAMME", False)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _target(client):
    """A station of HC1 and the main operation of its last JES block."""
    summary = client.get("/api/jes/summary?line=HC1").get_json()
    st = next(s for s in reversed(summary["stations"]) if s["operations"] >= 2)
    view = client.get(f"/api/jes/station/{st['id']}").get_json()
    op = view["operations"][-1]
    return st, op


def test_parse_helpers():
    from services.jes_excel import op_codes_in, parse_range

    assert op_codes_in("4M**F610FI   M**F610FG 'M**X1A0L9 M**F610FI") == ["M**F610FI", "M**F610FG", "M**X1A0L9"]
    assert parse_range("'JES 1'!$A$1:$Z$44") == (0, 0, 25, 43)
    assert parse_range("Chronologie!$5:$5") is None


def test_import_plant_workbook(client):
    st, op = _target(client)
    assert op["jes"] and op["jes"]["source"] in ("auto", "manuel", "exemple")
    data = _workbook(st["code"], op["op_code"], op["label"])

    r = client.post("/api/jes/import", data={"files": (io.BytesIO(data), f"{st['code']}.xlsx")},
                    content_type="multipart/form-data")
    assert r.status_code == 202, r.get_json()
    job = _wait(client, r.get_json()["job"])
    assert job["status"] == "done", job
    rep = job["result"]
    assert rep["files"] == 1 and rep["sheets"] == 2 and rep["created"] == 2
    assert rep["unmatched"] == 1 and rep["photos"] >= 1 and rep["drafts_removed"] >= 1

    # the operation now shows the plant sheet; the generated draft is gone
    view = client.get(f"/api/jes/station/{st['id']}").get_json()
    row = next(o for o in view["operations"] if o["op_code"] == op["op_code"])
    assert row["jes"]["source"] == "usine" and row["jes"]["number"] == "KE-P21-HC1-TEST- JES 1"
    assert [u["number"] for u in view["unmatched"]] == ["KE-P21-HC1-TEST- JES 2"]

    j = client.get(f"/api/jes/{row['jes']['id']}").get_json()
    assert j["status"] == "valide" and j["origin_file"] == f"{st['code']}.xlsx" and j["origin_sheet"] == "JES1"
    assert j["op_codes"] == [op["op_code"], "M**ZZZ999"]
    assert j["epi"] == [3] and j["time_standard"] == 9 and j["time_physical"] == 10
    assert j["work_height_target"] == 550 and j["work_height_real"] == 1200
    assert j["phases"][0]["description"] == "Brider agrafe sur custode" and j["phases"][0]["n"] == "1"
    assert j["key_points"][0]["n"] == "1.1" and j["key_points"][0]["text"] == "Clic audible"
    assert j["signatures"]["sv_a"] == "J. Test" and j["signatures"]["_labels"]["eng"] == "Eng"
    assert [h["label"] for h in j["history"]] == ["Création", "Mise à jour"] and j["version"] == 1
    assert j["ref"] == "01001_TEST"
    shot = next(it for it in j["illustrations"] if it["photo_id"])
    assert client.get(f"/api/jes/photos/{shot['photo_id']}").status_code == 200

    # a plant sheet is not regenerated from the gamme, and drafts never overwrite it
    assert client.post(f"/api/jes/{j['id']}/regenerate").status_code == 400
    client.post("/api/jes/generate", json={"station_id": st["id"], "overwrite": True})
    again = client.get(f"/api/jes/station/{st['id']}").get_json()
    assert next(o for o in again["operations"] if o["op_code"] == op["op_code"])["jes"]["id"] == j["id"]

    # re-importing the same workbook updates the sheets in place
    r = client.post("/api/jes/import", data={"files": (io.BytesIO(data), f"{st['code']}.xlsx")},
                    content_type="multipart/form-data")
    rep = _wait(client, r.get_json()["job"])["result"]
    assert rep["created"] == 0 and rep["updated"] == 2
    after = client.get(f"/api/jes/station/{st['id']}").get_json()
    assert next(o for o in after["operations"] if o["op_code"] == op["op_code"])["jes"]["id"] == j["id"]

    summary = client.get("/api/jes/summary?line=HC1").get_json()
    assert summary["usine"] >= 2 and summary["covered"] == summary["operations"]


def test_import_rejects_other_files(client):
    r = client.post("/api/jes/import", data={"files": (io.BytesIO(b"hello"), "notes.txt")},
                    content_type="multipart/form-data")
    assert r.status_code == 400
    r = client.post("/api/jes/import", data={"files": (io.BytesIO(b"not a zip"), "faux.xlsx")},
                    content_type="multipart/form-data")
    assert r.status_code == 400
