"""Full backup / restore (moving the data of one server to another)."""
import io
import json
import os
import shutil
import zipfile

from config import Config


def _backup(client) -> bytes:
    r = client.get("/api/backup")
    assert r.status_code == 200, r.get_data(as_text=True)[:300]
    assert r.mimetype == "application/zip"
    return r.data


def test_backup_requires_login(anon):
    assert anon.get("/api/backup").status_code == 401
    assert anon.post("/api/backup/restore").status_code == 401


def test_backup_round_trip(client, app, tmp_path, monkeypatch):
    # the restore swaps the EQUINOX folder: work on a copy, never on backend/data/equinox
    equinox = shutil.copytree(app.config["DATA_DIR"], tmp_path / "equinox")
    monkeypatch.setitem(app.config, "DATA_DIR", str(equinox))
    monkeypatch.setitem(app.config, "REFERENTIEL_DIR", str(tmp_path / "referentiel"))
    if os.path.isdir(Config.REFERENTIEL_DIR):
        shutil.copytree(Config.REFERENTIEL_DIR, tmp_path / "referentiel")
    before = client.get("/api/jes/summary?line=HC1").get_json()
    data = _backup(client)
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        names = z.namelist()
        manifest = json.loads(z.read("manifest.json"))
    assert "equiligne.db" in names and manifest["app"] == "EquiLigne"
    assert manifest["files"] == sum(1 for n in names if n.startswith("uploads/"))

    r = client.post("/api/backup/restore", data={"file": (io.BytesIO(data), "sauvegarde.zip")},
                    content_type="multipart/form-data")
    assert r.status_code == 200, r.get_json()
    rep = r.get_json()
    assert rep["counts"]["stations"] > 0 and rep["photos"] == manifest["files"]
    assert rep["equinox_files"] == manifest["equinox_files"] > 0
    assert sorted(p.name for p in equinox.rglob("*.csv"))  # the reference folder came back
    # same data after the restore, and the session is still open
    after = client.get("/api/jes/summary?line=HC1").get_json()
    assert after == before


def _zip(entries: dict) -> io.BytesIO:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, content in entries.items():
            z.writestr(name, content)
    buf.seek(0)
    return buf


def test_restore_rejects_bad_files(client):
    def send(buf, name="s.zip"):
        return client.post("/api/backup/restore", data={"file": (buf, name)}, content_type="multipart/form-data")

    assert send(io.BytesIO(b"pas un zip")).status_code == 400
    manifest = json.dumps({"app": "EquiLigne", "format": 1})
    r = send(_zip({"manifest.json": manifest, "equiligne.db": b"x", "uploads/../../evil.txt": b"x"}))
    assert r.status_code == 400 and "inattendu" in r.get_json()["error"]
    r = send(_zip({"equiligne.db": b"x"}))
    assert r.status_code == 400
    r = send(_zip({"manifest.json": manifest, "equiligne.db": b"ceci n'est pas une base"}))
    assert r.status_code == 400
    # the server still works afterwards
    assert client.get("/api/lines").status_code == 200
