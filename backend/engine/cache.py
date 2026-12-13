"""In-memory cache of LineModel objects, invalidated after an import or a lock change."""
from __future__ import annotations

import threading

_lock = threading.RLock()
_models: dict = {}


def invalidate_models() -> None:
    with _lock:
        _models.clear()


def get_model(line_code: str):
    from models import Dataset, Line

    ds = Dataset.query.order_by(Dataset.id.desc()).first()
    if ds is None:
        return None
    key = (ds.id, line_code, ds.lock_version or 0)
    with _lock:
        model = _models.get(key)
        if model is not None:
            return model
    line = Line.query.filter_by(dataset_id=ds.id, code=line_code).first()
    if line is None:
        return None
    from .linemodel import LineModel

    model = LineModel.from_db(line)
    with _lock:
        for k in [k for k in _models if k[1] == line_code]:
            _models.pop(k, None)
        _models[key] = model
    return model


def active_dataset():
    from models import Dataset

    return Dataset.query.order_by(Dataset.id.desc()).first()
