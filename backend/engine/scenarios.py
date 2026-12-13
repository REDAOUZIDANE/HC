"""Catalogue of standard situations ("toutes les situations possibles") and persistence."""
from __future__ import annotations

from models import utcnow

from extensions import db
from models import Scenario

from .optimizer import BalanceParams, run_balance

STANDARD_SCENARIOS = [
    ("S0", "État actuel — référence EQUINOX", {"objective": "baseline"},
     "Charges recalculées à partir des gammes, sans transfert."),
    ("S1", "Transferts minimaux — cible 100 % Tdef", {"objective": "repair", "target": 1.0},
     "Supprime les surcharges avec le minimum de déplacements d'opérations (fenêtre ±2 pas, S/SR verrouillées)."),
    ("S2", "Transferts minimaux — cible 95 % Tdef", {"objective": "repair", "target": 0.95},
     "Même logique avec 5 % de marge de sécurité par poste."),
    ("S3", "Lissage des charges", {"objective": "smooth", "target": 1.0},
     "Répartition la plus homogène possible (variance minimale) sous la cible."),
    ("S4", "Temps de cycle minimal — effectif constant (SALBP-2)", {"objective": "minmax"},
     "Charge du poste goulot minimale : cadence maximale atteignable sans embauche."),
    ("S5", "Effectif minimal à Tdef (SALBP-1)", {"objective": "minops", "target": 1.0},
     "Fermeture des postes absorbables par les voisins sans dépasser Tdef."),
    ("S6", "Effectif minimal — cible 95 %", {"objective": "minops", "target": 0.95},
     "Fermeture de postes en conservant 5 % de marge."),
    ("S7", "Renforts binômes sur goulots (+2, UNI-TC)", {"objective": "reinforce", "extra_operators": 2},
     "Deux opérateurs supplémentaires placés sur les goulots puis rééquilibrage (plusieurs employés par station)."),
    ("S8", "Cadence +5 % (Tdef −5 %) — effectif requis", {"objective": "staff", "tdef_factor": 0.95},
     "Effectif nécessaire (fermetures + renforts) si le temps de cycle est réduit de 5 %."),
    ("S9", "Cadence −5 % (Tdef +5 %) — effectif requis", {"objective": "staff", "tdef_factor": 1.05},
     "Effectif nécessaire (fermetures + renforts) si le temps de cycle est augmenté de 5 %."),
    ("S10", "Fenêtre synoptique élargie (±4 pas)", {"objective": "repair", "window": 4},
     "Sensibilité : transferts autorisés jusqu'à 4 pas de la position d'origine."),
    ("S11", "Sans verrouillage S/R — borne théorique", {"objective": "smooth", "lock_flags": []},
     "Sensibilité : les opérations Sécurité/Réglementaires deviennent déplaçables."),
    ("S12", "Temps LIBRE neutralisés — lissage", {"objective": "smooth", "neutralize_libre": True},
     "Les temps 'LIBRE' réservés sont libérés puis les charges lissées."),
]


def summarize(result: dict) -> dict:
    k = result.get("kpis", {})
    keys = ["operators", "efficiency", "max_load", "max_saturation", "overloaded", "overload_total",
            "peak_overloaded", "smoothness_index", "moves", "moved_time", "n_min", "jph_max",
            "expected_overrun", "work_content", "stations_closed", "tdef"]
    return {key: k.get(key) for key in keys}


def make_params(line_tdef: float, spec: dict) -> BalanceParams:
    spec = dict(spec)
    factor = spec.pop("tdef_factor", None)
    if factor:
        spec["tdef"] = round(line_tdef * factor, 2)
    return BalanceParams.from_dict(spec)


def save_scenario(dataset_id: int, line_code: str, code: str, name: str, result: dict, origin: str = "user",
                  note: str | None = None) -> Scenario:
    sc = Scenario(
        dataset_id=dataset_id,
        line_code=line_code,
        code=code,
        name=name,
        kind=result.get("objective", {}).get("code"),
        origin=origin,
        params=result.get("params", {}),
        summary=summarize(result),
        result=result,
        note=note,
        created_at=utcnow(),
    )
    db.session.add(sc)
    db.session.commit()
    return sc


def generate_standard(dataset_id: int, model, progress=None, nominal_jph: float = 60.0) -> list:
    Scenario.query.filter_by(dataset_id=dataset_id, line_code=model.code, origin="auto").delete()
    db.session.commit()
    ids = []
    for i, (code, name, spec, note) in enumerate(STANDARD_SCENARIOS):
        if progress:
            progress(i / len(STANDARD_SCENARIOS), f"{model.code} · {code} {name}")
        params = make_params(model.tdef, spec)
        result = run_balance(model, params, nominal_jph)
        sc = save_scenario(dataset_id, model.code, code, name, result, origin="auto", note=note)
        ids.append(sc.id)
    return ids


def scenario_row(sc: Scenario) -> dict:
    return {
        "id": sc.id,
        "line": sc.line_code,
        "code": sc.code,
        "name": sc.name,
        "kind": sc.kind,
        "origin": sc.origin,
        "note": sc.note,
        "params": sc.params,
        "summary": sc.summary,
        "created_at": sc.created_at.isoformat() if sc.created_at else None,
    }
