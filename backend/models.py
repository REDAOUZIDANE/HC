"""SQLite data model (SQLAlchemy) for EquiLigne.

Dataset 1--* Line 1--* Station 1--* VT
                          Station 1--* Operation
Dataset 1--* Scenario, Analysis, ImportLog
"""
from datetime import datetime, timezone

from extensions import db


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Dataset(db.Model):
    __tablename__ = "datasets"

    id = db.Column(db.Integer, primary_key=True)
    plant = db.Column(db.String(16))
    hypothese = db.Column(db.String(64))
    programme = db.Column(db.String(64))
    author = db.Column(db.String(128))
    exported_at = db.Column(db.String(32))
    imported_at = db.Column(db.DateTime, default=utcnow)
    source = db.Column(db.String(512))
    calibrated = db.Column(db.Boolean, default=True)
    lock_version = db.Column(db.Integer, default=0)

    lines = db.relationship("Line", backref="dataset", cascade="all, delete-orphan", order_by="Line.code")
    scenarios = db.relationship("Scenario", backref="dataset", cascade="all, delete-orphan")
    analyses = db.relationship("Analysis", backref="dataset", cascade="all, delete-orphan")
    import_logs = db.relationship("ImportLog", backref="dataset", cascade="all, delete-orphan")


class Line(db.Model):
    __tablename__ = "lines"

    id = db.Column(db.Integer, primary_key=True)
    dataset_id = db.Column(db.Integer, db.ForeignKey("datasets.id"), nullable=False, index=True)
    code = db.Column(db.String(16), nullable=False)          # HC1
    name = db.Column(db.String(64))                          # HC 1
    uep_raw = db.Column(db.String(64))
    tdef = db.Column(db.Float)                               # balancing cycle time (s)
    volume_total = db.Column(db.Float)
    families = db.Column(db.JSON, default=dict)              # {family: volume}
    groups = db.Column(db.JSON, default=list)                # [{code,label,families,volume}]
    attr_mix = db.Column(db.JSON, default=dict)              # simulation mix per family
    known_lines = db.Column(db.JSON, default=dict)           # diversity line -> volume

    stations = db.relationship(
        "Station", backref="line", cascade="all, delete-orphan", order_by="(Station.pitch, Station.side)"
    )


class Station(db.Model):
    __tablename__ = "stations"

    id = db.Column(db.Integer, primary_key=True)
    line_id = db.Column(db.Integer, db.ForeignKey("lines.id"), nullable=False, index=True)
    code = db.Column(db.String(24), nullable=False)          # 1HC1A01R
    short = db.Column(db.String(8))                          # A01R
    zone = db.Column(db.String(2))                           # A
    pitch = db.Column(db.Integer)                            # 1  (pas P01)
    side = db.Column(db.String(2))                           # R  (D/G/A/R/I)
    label = db.Column(db.String(256))
    label_raw = db.Column(db.String(256))
    effectif = db.Column(db.Integer, default=1)
    nb_pas = db.Column(db.Integer)
    type = db.Column(db.String(32))
    tdef = db.Column(db.Float)
    ttm = db.Column(db.Float)
    volume = db.Column(db.Float)
    volume_total = db.Column(db.Float)
    dispo_glob = db.Column(db.Float)
    pct_oc = db.Column(db.Float)
    stabilite = db.Column(db.String(32))
    dispo_reelle = db.Column(db.Float)
    pct_activite = db.Column(db.Float)
    ratio_tpur_tc = db.Column(db.Float)
    cr = db.Column(db.Float)
    hauteur = db.Column(db.Float)
    coeff_equil = db.Column(db.Float)
    poids_ergo = db.Column(db.String(16))
    criticite = db.Column(db.String(32))
    equipment = db.Column(db.JSON, default=list)
    ttm_calc = db.Column(db.Float)                           # TTM recomputed from operations
    calib_residual = db.Column(db.Float, default=0.0)
    source_file = db.Column(db.String(256))
    exported_at = db.Column(db.String(32))
    warnings = db.Column(db.JSON, default=list)

    vts = db.relationship("VT", backref="station", cascade="all, delete-orphan", order_by="VT.idx")
    operations = db.relationship(
        "Operation", backref="station", cascade="all, delete-orphan", order_by="Operation.seq"
    )


class VT(db.Model):
    """'Véhicule type' of a station: a representative diversity combination."""

    __tablename__ = "vts"

    id = db.Column(db.Integer, primary_key=True)
    station_id = db.Column(db.Integer, db.ForeignKey("stations.id"), nullable=False, index=True)
    idx = db.Column(db.Integer, nullable=False)
    charge = db.Column(db.Float)                             # EQUINOX charge (s)
    charge_calc = db.Column(db.Float)                        # recomputed from operations
    volume = db.Column(db.Float)
    pct = db.Column(db.Float)
    family_domain = db.Column(db.JSON, default=list)         # inferred possible families
    group_code = db.Column(db.String(32))
    literals = db.Column(db.JSON, default=dict)              # inferred option values
    conflicts = db.Column(db.Integer, default=0)


class Operation(db.Model):
    __tablename__ = "operations"

    id = db.Column(db.Integer, primary_key=True)
    station_id = db.Column(db.Integer, db.ForeignKey("stations.id"), nullable=False, index=True)
    seq = db.Column(db.Integer)                              # order in the export
    rank = db.Column(db.Integer)                             # 'Rang' (None when '-')
    rank_raw = db.Column(db.String(8))
    code = db.Column(db.String(24))
    kind = db.Column(db.String(4))                           # M, OC, E, Q, A, D
    subkind = db.Column(db.String(8))                        # LIBRE, SEP, DEPL
    time_raw = db.Column(db.Float)
    time = db.Column(db.Float)                               # calibrated time
    label = db.Column(db.String(256))
    condition = db.Column(db.String(1024))
    sr = db.Column(db.String(4))
    volume = db.Column(db.Float)
    marks = db.Column(db.JSON, default=list)                 # sequence number per VT or null
    families = db.Column(db.JSON, default=list)
    fam_volumes = db.Column(db.JSON, default=dict)
    active = db.Column(db.Boolean, default=True)
    user_lock = db.Column(db.Boolean, default=False)
    parse_error = db.Column(db.Boolean, default=False)


class Scenario(db.Model):
    __tablename__ = "scenarios"

    id = db.Column(db.Integer, primary_key=True)
    dataset_id = db.Column(db.Integer, db.ForeignKey("datasets.id"), nullable=False, index=True)
    line_code = db.Column(db.String(16), index=True)
    code = db.Column(db.String(16))
    name = db.Column(db.String(160))
    kind = db.Column(db.String(32))
    origin = db.Column(db.String(16), default="user")       # auto | user | manual
    params = db.Column(db.JSON, default=dict)
    summary = db.Column(db.JSON, default=dict)
    result = db.Column(db.JSON, default=dict)
    note = db.Column(db.Text)
    created_at = db.Column(db.DateTime, default=utcnow)


class Analysis(db.Model):
    __tablename__ = "analyses"

    id = db.Column(db.Integer, primary_key=True)
    dataset_id = db.Column(db.Integer, db.ForeignKey("datasets.id"), nullable=False, index=True)
    kind = db.Column(db.String(32))
    line_code = db.Column(db.String(16))
    params = db.Column(db.JSON, default=dict)
    result = db.Column(db.JSON, default=dict)
    created_at = db.Column(db.DateTime, default=utcnow)


class ImportLog(db.Model):
    __tablename__ = "import_logs"

    id = db.Column(db.Integer, primary_key=True)
    dataset_id = db.Column(db.Integer, db.ForeignKey("datasets.id"), index=True)
    filename = db.Column(db.String(256))
    station_code = db.Column(db.String(24))
    status = db.Column(db.String(16))
    message = db.Column(db.Text)
    created_at = db.Column(db.DateTime, default=utcnow)


class Jes(db.Model):
    """Fiche JES (Job Element Sheet) of one operation of the gamme.

    JES are keyed by codes (line, operation code, EQUINOX station of origin) rather than by
    foreign keys so that they survive a re-import of the EQUINOX exports.  ``station_code`` is
    the station the operation is currently assigned to (it changes when a balancing scenario
    is applied to the JES); ``origin_station_code`` is the station of the EQUINOX gamme.
    """

    __tablename__ = "jes"

    id = db.Column(db.Integer, primary_key=True)
    line_code = db.Column(db.String(16), index=True, nullable=False)
    station_code = db.Column(db.String(24), index=True, nullable=False)
    origin_station_code = db.Column(db.String(24), index=True)
    op_code = db.Column(db.String(24), index=True)
    op_seq = db.Column(db.Integer)
    number = db.Column(db.String(80))                        # KE-P21-HC1-17R-JES 1
    jes_index = db.Column(db.Integer)
    title = db.Column(db.String(256))
    vehicle_type = db.Column(db.String(64))                  # 1PP2
    silhouette = db.Column(db.String(64))                    # P21
    option = db.Column(db.String(128))                       # TT
    alert_posture = db.Column(db.String(16), default="-")
    alert_charge = db.Column(db.String(16), default="-")
    time_standard = db.Column(db.Float)
    time_physical = db.Column(db.Float)
    work_height_target = db.Column(db.Float)
    work_height_real = db.Column(db.Float)
    epi = db.Column(db.JSON, default=list)                   # [3] = gants
    epi_precision = db.Column(db.String(160))
    particular_points = db.Column(db.Text)
    phases = db.Column(db.JSON, default=list)                # [{description, savoir_faire}]
    key_points = db.Column(db.JSON, default=list)            # [{phase, type, text, why, auto}]
    illustrations = db.Column(db.JSON, default=list)         # [{slot, label, photo_id, annotations}]
    signatures = db.Column(db.JSON, default=dict)            # {sv_a, tl_a, sv_b, tl_b, sv_c, tl_c, eng}
    history = db.Column(db.JSON, default=list)               # [{version, label, date}]
    version = db.Column(db.Integer, default=0)
    ref = db.Column(db.String(64))
    status = db.Column(db.String(16), default="brouillon")  # brouillon | valide
    source = db.Column(db.String(16), default="auto")        # auto | manuel | exemple | usine
    # plant sheets (source "usine"): one sheet may cover several operations of the gamme
    op_codes = db.Column(db.JSON, default=list)              # all the operation codes of the sheet
    origin_file = db.Column(db.String(256))                  # 1HC1B17R.xlsx
    origin_sheet = db.Column(db.String(32))                  # JES1
    plant_station = db.Column(db.String(24))                 # station written on the plant workbook
    pictos_photo_id = db.Column(db.Integer)                  # header pictograms of the plant sheet
    created_at = db.Column(db.DateTime, default=utcnow)
    updated_at = db.Column(db.DateTime, default=utcnow, onupdate=utcnow)

    photos = db.relationship("JesPhoto", backref="jes", cascade="all, delete-orphan", order_by="JesPhoto.id")


class JesPhoto(db.Model):
    __tablename__ = "jes_photos"

    id = db.Column(db.Integer, primary_key=True)
    jes_id = db.Column(db.Integer, db.ForeignKey("jes.id"), nullable=False, index=True)
    filename = db.Column(db.String(128), nullable=False)
    original_name = db.Column(db.String(256))
    mime = db.Column(db.String(32))
    width = db.Column(db.Integer)
    height = db.Column(db.Integer)
    created_at = db.Column(db.DateTime, default=utcnow)
