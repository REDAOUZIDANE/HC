"""Full backup of an EquiLigne server (database + photos) and its restore on another server.

The backup is a zip file: manifest.json, equiligne.db (consistent copy made with SQLite's backup API
while the application keeps running), uploads/... (JES photos) and equinox/... (the EQUINOX exports of
the reference folder, from which "merge" imports rebuild the dataset) and referentiel/... (line layouts). It moves the data from one server
to another (PC -> hosted server) without publishing it anywhere else.
"""
from __future__ import annotations

import glob
import json
import os
import shutil
import sqlite3
import tempfile
import zipfile
from datetime import datetime

from flask import current_app

from extensions import db

APP_TAG = "EquiLigne"
FORMAT = 1
DB_NAME = "equiligne.db"
MANIFEST = "manifest.json"
UPLOADS = "uploads/"
# folders saved with the database: zip prefix -> configuration key of the folder
FOLDERS = {UPLOADS: "UPLOAD_DIR", "equinox/": "DATA_DIR", "referentiel/": "REFERENTIEL_DIR"}
REQUIRED_TABLES = {"datasets", "lines", "stations", "operations"}
SAFETY_COPIES_KEPT = 3


class BackupError(ValueError):
    """Backup refused or impossible: the message is shown to the user."""


def database_path() -> str:
    url = db.engine.url
    if url.get_backend_name() != "sqlite" or not url.database or url.database == ":memory:":
        raise BackupError("Sauvegarde possible uniquement avec une base SQLite sur disque.")
    return os.path.abspath(url.database)


def _copy_database(src_path: str, dst_path: str) -> None:
    """Consistent copy of a live SQLite database, as a single self-contained file (no -wal)."""
    src = sqlite3.connect(src_path)
    try:
        dst = sqlite3.connect(dst_path)
        try:
            src.backup(dst)
            dst.execute("PRAGMA journal_mode=DELETE")
        finally:
            dst.close()
    finally:
        src.close()


def _upload_files(root: str) -> list[tuple[str, str]]:
    out = []
    if os.path.isdir(root):
        for folder, _dirs, names in os.walk(root):
            for name in sorted(names):
                full = os.path.join(folder, name)
                out.append((full, os.path.relpath(full, root).replace(os.sep, "/")))
    return out


def write_backup(target: str) -> dict:
    """Write the full backup to the zip file ``target``; returns its manifest."""
    work = tempfile.mkdtemp(prefix="equiligne-sauvegarde-")
    try:
        copy = os.path.join(work, DB_NAME)
        _copy_database(database_path(), copy)
        files = [(full, prefix + rel) for prefix, key in FOLDERS.items()
                 for full, rel in _upload_files(current_app.config[key])]
        manifest = {
            "app": APP_TAG,
            "format": FORMAT,
            "created": datetime.now().isoformat(timespec="seconds"),
            "database_bytes": os.path.getsize(copy),
            "files": sum(1 for _f, name in files if name.startswith(UPLOADS)),
            "equinox_files": sum(1 for _f, name in files if name.startswith("equinox/")),
            "referentiel_files": sum(1 for _f, name in files if name.startswith("referentiel/")),
            "files_bytes": sum(os.path.getsize(f) for f, _n in files),
        }
        with zipfile.ZipFile(target, "w", allowZip64=True) as z:
            z.writestr(MANIFEST, json.dumps(manifest, indent=2))
            z.write(copy, DB_NAME, compress_type=zipfile.ZIP_DEFLATED)
            for full, name in files:  # photos are already compressed
                kind = zipfile.ZIP_STORED if name.startswith(UPLOADS) else zipfile.ZIP_DEFLATED
                z.write(full, name, compress_type=kind)
        return manifest
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _safe_member(name: str) -> bool:
    """Only the expected entries, with plain relative paths (no '..', no absolute path, no drive)."""
    if name in (MANIFEST, DB_NAME):
        return True
    prefix = _prefix(name)
    if prefix is None or "\\" in name or ":" in name:
        return False
    parts = name[len(prefix):].split("/")
    return bool(parts) and not any(p in ("", ".", "..") for p in parts)


def _prefix(name: str) -> str | None:
    return next((p for p in FOLDERS if name.startswith(p)), None)


def _check_database(path: str) -> dict:
    try:
        con = sqlite3.connect(path)
        try:
            ok = con.execute("PRAGMA integrity_check").fetchone()[0]
            tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            counts = {t: con.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]
                      for t in ("datasets", "stations", "operations", "jes", "jes_photos") if t in tables}
        finally:
            con.close()
    except sqlite3.DatabaseError as exc:
        raise BackupError(f"Base de données de la sauvegarde illisible ({exc}).") from exc
    if ok != "ok":
        raise BackupError("Base de données de la sauvegarde endommagée.")
    missing = REQUIRED_TABLES - tables
    if missing:
        raise BackupError(f"Ce fichier n'est pas une base EquiLigne (tables absentes : {', '.join(sorted(missing))}).")
    return counts


def _safety_copy(db_file: str) -> str | None:
    """Copy of the current database before it is replaced (the most recent ones are kept)."""
    if not os.path.isfile(db_file):
        return None
    folder = current_app.config["BACKUP_DIR"]
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, f"avant-restauration-{datetime.now():%Y%m%d-%H%M%S}.db")
    _copy_database(db_file, path)
    old = sorted(glob.glob(os.path.join(folder, "avant-restauration-*.db")))
    for extra in old[:-SAFETY_COPIES_KEPT]:
        try:
            os.remove(extra)
        except OSError:
            pass
    return path


def restore_backup(zip_path: str) -> dict:
    """Replace the database and the photos of this server with those of the backup."""
    if not zipfile.is_zipfile(zip_path):
        raise BackupError("Fichier de sauvegarde invalide (fichier .zip attendu).")
    db_file = database_path()
    stage = tempfile.mkdtemp(prefix=".restauration-", dir=os.path.dirname(db_file))
    try:
        with zipfile.ZipFile(zip_path) as z:
            members = [i for i in z.infolist() if not i.is_dir()]
            bad = [i.filename for i in members if not _safe_member(i.filename)]
            if bad:
                raise BackupError(f"Sauvegarde refusée : contenu inattendu ({bad[0]}).")
            names = {i.filename for i in members}
            if MANIFEST not in names or DB_NAME not in names:
                raise BackupError("Ce fichier n'est pas une sauvegarde EquiLigne.")
            try:
                manifest = json.loads(z.read(MANIFEST))
            except ValueError as exc:
                raise BackupError("Sauvegarde illisible (manifest.json).") from exc
            if not isinstance(manifest, dict) or manifest.get("app") != APP_TAG:
                raise BackupError("Ce fichier n'est pas une sauvegarde EquiLigne.")
            if int(manifest.get("format") or 0) > FORMAT:
                raise BackupError("Sauvegarde faite par une version plus récente d'EquiLigne : mettez ce serveur à jour.")
            need = sum(i.file_size for i in members)
            if need * 2 > shutil.disk_usage(stage).free:
                raise BackupError("Espace disque insuffisant sur le serveur pour restaurer cette sauvegarde.")
            new_db = os.path.join(stage, DB_NAME)
            with z.open(DB_NAME) as src, open(new_db, "wb") as dst:
                shutil.copyfileobj(src, dst)
            # each saved folder is rebuilt next to the database, then swapped in
            staged = {p: os.path.join(stage, p.rstrip("/")) for p in FOLDERS}
            present = set()
            for info in members:
                prefix = _prefix(info.filename)
                if prefix is None:
                    continue
                out = os.path.join(staged[prefix], *info.filename[len(prefix):].split("/"))
                os.makedirs(os.path.dirname(out), exist_ok=True)
                with z.open(info) as src, open(out, "wb") as dst:
                    shutil.copyfileobj(src, dst)
                present.add(prefix)
            photos = sum(1 for i in members if i.filename.startswith(UPLOADS))
            equinox = sum(1 for i in members if i.filename.startswith("equinox/"))
            # photos are always replaced (a base without photos has none); a backup without EQUINOX
            # exports (older format) keeps the reference folder of this server
            present.add(UPLOADS)
            os.makedirs(staged[UPLOADS], exist_ok=True)
        counts = _check_database(new_db)
        safety = _safety_copy(db_file)

        # swap: close every pooled connection, drop the journal of the old base, then move the files in
        db.session.remove()
        db.engine.dispose()
        try:
            for ext in ("-wal", "-shm", "-journal"):
                if os.path.exists(db_file + ext):
                    os.remove(db_file + ext)
        except OSError as exc:
            raise BackupError("Base en cours d'utilisation : réessayez dans quelques secondes.") from exc
        os.replace(new_db, db_file)
        for prefix in present:
            target = os.path.abspath(current_app.config[FOLDERS[prefix]])
            previous = target + ".avant-restauration"
            shutil.rmtree(previous, ignore_errors=True)
            if os.path.isdir(target):
                shutil.move(target, previous)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            shutil.move(staged[prefix], target)
    finally:
        shutil.rmtree(stage, ignore_errors=True)

    from engine.cache import invalidate_models
    from services.schema import upgrade_schema

    db.create_all()
    upgrade_schema()
    invalidate_models()
    return {
        "created": manifest.get("created"),
        "photos": photos,
        "equinox_files": equinox,
        "counts": counts,
        "safety_copy": os.path.basename(safety) if safety else None,
    }
