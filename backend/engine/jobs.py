"""Minimal background job runner (threads) for long computations with progress reporting."""
from __future__ import annotations

import threading
import time
import traceback
import uuid

_jobs: dict = {}
_lock = threading.Lock()


def start_job(app, name: str, fn, *args, **kwargs) -> str:
    jid = uuid.uuid4().hex[:12]
    job = {"id": jid, "name": name, "status": "running", "progress": 0.0, "message": "Démarrage…",
           "result": None, "error": None, "started": time.time(), "finished": None}

    def progress(p: float, msg: str = "") -> None:
        job["progress"] = round(max(0.0, min(1.0, float(p))), 4)
        if msg:
            job["message"] = msg

    def runner() -> None:
        with app.app_context():
            try:
                job["result"] = fn(progress, *args, **kwargs)
                job["status"] = "done"
                job["progress"] = 1.0
                job["message"] = "Terminé"
            except Exception as exc:  # noqa: BLE001 - reported to the client
                job["status"] = "error"
                job["error"] = str(exc)
                job["trace"] = traceback.format_exc()
            finally:
                job["finished"] = time.time()
                try:
                    from extensions import db
                    db.session.remove()
                except Exception:  # noqa: BLE001
                    pass

    with _lock:
        _jobs[jid] = job
        # keep the registry small
        if len(_jobs) > 60:
            for old in sorted(_jobs.values(), key=lambda j: j["started"])[:20]:
                _jobs.pop(old["id"], None)
    threading.Thread(target=runner, name=f"job-{name}", daemon=True).start()
    return jid


def get_job(jid: str):
    with _lock:
        job = _jobs.get(jid)
        if job is None:
            return None
        return {k: v for k, v in job.items() if k != "trace"}
