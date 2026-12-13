"""Full backup (database + JES photos) and restore: moves the data of one EquiLigne server to another."""
from __future__ import annotations

import os
import tempfile
from datetime import datetime

from flask import current_app, jsonify, request, send_file

from services.backup import BackupError, restore_backup, write_backup

from . import ApiError, bp


def _remove_quietly(path: str) -> None:
    try:
        os.remove(path)
    except OSError:
        pass


@bp.get("/backup")
def backup_download():
    fd, path = tempfile.mkstemp(prefix="equiligne-", suffix=".zip")
    os.close(fd)
    try:
        write_backup(path)
    except BackupError as exc:
        _remove_quietly(path)
        raise ApiError(str(exc)) from exc
    except Exception:
        _remove_quietly(path)
        raise
    resp = send_file(path, mimetype="application/zip", as_attachment=True,
                     download_name=f"equiligne-sauvegarde-{datetime.now():%Y%m%d-%H%M}.zip")
    resp.headers["Cache-Control"] = "no-store"
    resp.call_on_close(lambda: _remove_quietly(path))
    return resp


@bp.post("/backup/restore")
def backup_restore():
    # a full backup is larger than the usual upload limit (photos included)
    request.max_content_length = current_app.config.get("BACKUP_MAX_BYTES", 1024 ** 3)
    f = request.files.get("file")
    if f is None or not f.filename:
        raise ApiError("Fichier de sauvegarde manquant.")
    if f.stream.read(2) != b"PK":
        raise ApiError("Fichier de sauvegarde invalide (fichier .zip attendu).")
    f.stream.seek(0)
    fd, path = tempfile.mkstemp(prefix="equiligne-restauration-", suffix=".zip")
    os.close(fd)
    try:
        f.save(path)
        report = restore_backup(path)
    except BackupError as exc:
        raise ApiError(str(exc)) from exc
    finally:
        _remove_quietly(path)
    current_app.logger.info("Sauvegarde restaurée : %s", report)
    return jsonify(report)
