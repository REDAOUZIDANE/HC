"""Reference vocabulary exposed to the front-end (EQUINOX fields, indicators, codes)."""

EQUINOX_FIELDS = [
    {"key": "tdef", "label": "Tdef", "desc": "Temps de définition : temps de cycle d'équilibrage du poste (s)."},
    {"key": "ttm", "label": "TTM", "desc": "Temps Total Moyen : charge moyenne pondérée par les volumes des VT (s/véhicule)."},
    {"key": "dispo_glob", "label": "Dispo. globale", "desc": "Tdef − TTM (s) : marge moyenne du poste."},
    {"key": "dispo_reelle", "label": "Dispo. réelle", "desc": "Marge corrigée par EQUINOX (cotation Cr)."},
    {"key": "pct_oc", "label": "% d'OC", "desc": "Part des opérations complémentaires (déplacements, prises) dans la charge."},
    {"key": "pct_activite", "label": "% Activité", "desc": "Part du temps de cycle consacrée au travail productif."},
    {"key": "ratio_tpur_tc", "label": "Ratio Tpur/TC", "desc": "Rapport temps pur / temps de cycle."},
    {"key": "coeff_equil", "label": "Coeff. d'équil.", "desc": "Tdef / TTM : > 1 sous-chargé, < 1 surchargé."},
    {"key": "stabilite", "label": "Stabilité", "desc": "Variabilité de la charge entre VT (Fixe, Peu var., Var.)."},
    {"key": "cr", "label": "Cr", "desc": "Cotation ergonomique EQUINOX du poste."},
    {"key": "poids_ergo", "label": "Poids ergo.", "desc": "Classe d'effort (Léger / Moyen / Lourd)."},
    {"key": "vt", "label": "VT", "desc": "Véhicule type : combinaison de diversité représentative du poste (charge, volume, %)."},
    {"key": "rang", "label": "Rang", "desc": "Ordre de l'opération dans la gamme du poste (ordre synoptique)."},
    {"key": "sr", "label": "S/R", "desc": "Classe de l'opération : S sécurité, R réglementaire, SR les deux, C critique, N autre."},
]

KPI_DEFINITIONS = [
    {"key": "efficiency", "label": "Rendement d'équilibrage", "formula": "Σ TTM / (Σ k · Tdef)"},
    {"key": "balance_delay", "label": "Perte d'équilibrage", "formula": "1 − rendement"},
    {"key": "smoothness_index", "label": "Indice de lissage", "formula": "√ Σ (Lmax − Ls)²"},
    {"key": "n_min", "label": "Effectif théorique minimal", "formula": "⌈ Σ TTM / Tdef ⌉"},
    {"key": "max_saturation", "label": "Saturation max", "formula": "max (TTM_s / k_s) / Tdef"},
    {"key": "expected_overrun", "label": "Dépassement VT attendu (somme des postes)", "formula": "Σ_s Σ_v %v · max(0, charge_v/k − Tdef)"},
    {"key": "jph_max", "label": "Cadence max théorique", "formula": "3600 · η / Lmax"},
    {"key": "moves", "label": "Transferts", "formula": "Nombre d'unités d'affectation déplacées"},
]

KIND_LABELS = {
    "M": "Montage",
    "OC": "Opération complémentaire",
    "E": "Élément spécifique",
    "Q": "Contrôle qualité",
    "A": "Automatique",
    "D": "Hors charge",
    "X": "Autre",
}
SUBKIND_LABELS = {"LIBRE": "Temps libre réservé", "SEP": "Séparateur de famille", "DEPL": "Déplacement / prise"}
SR_LABELS = {"S": "Sécurité", "R": "Réglementaire", "SR": "Sécurité + réglementaire", "C": "Critique", "N": "Autre"}
SIDE_LABELS = {"D": "Droite", "G": "Gauche", "A": "Avant", "R": "Arrière", "I": "Intérieur"}
STATUS_LABELS = {"ok": "Conforme", "warn": "Saturation > 95 %", "over": "Surcharge", "closed": "Poste fermé",
                 "off": "Hors effectif (PQG/MCV)"}
