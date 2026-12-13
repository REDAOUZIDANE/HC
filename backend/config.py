"""Application configuration for EquiLigne."""
import os
from datetime import timedelta

BASE_DIR = os.path.abspath(os.path.dirname(__file__))
# Everything the server writes (database, photos, password, session key, backups) lives in this folder.
# On a hosted server (Render) point EQUILIGNE_INSTANCE at the persistent disk, e.g. /var/data.
INSTANCE_DIR = os.path.abspath(os.environ.get("EQUILIGNE_INSTANCE") or os.path.join(BASE_DIR, "instance"))


class Config:
    SQLALCHEMY_DATABASE_URI = os.environ.get(
        "EQUILIGNE_DB",
        "sqlite:///" + os.path.join(INSTANCE_DIR, "equiligne.db"),
    )
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    SQLALCHEMY_ENGINE_OPTIONS = {"connect_args": {"check_same_thread": False}}
    JSON_SORT_KEYS = False
    MAX_CONTENT_LENGTH = 50 * 1024 * 1024
    INSTANCE_DIR = INSTANCE_DIR
    BACKUP_DIR = os.path.join(INSTANCE_DIR, "sauvegardes")
    BACKUP_MAX_BYTES = 1024 * 1024 * 1024  # full backup (database + photos) sent for a restore

    # Reference EQUINOX exports shipped with the project (imported on first start)
    # (hosted server: EQUILIGNE_DATA_DIR on the persistent disk, since "merge" imports rebuild from this folder)
    DATA_DIR = os.environ.get("EQUILIGNE_DATA_DIR") or os.path.join(BASE_DIR, "data", "equinox")
    REFERENTIEL_DIR = os.environ.get("EQUILIGNE_REFERENTIEL_DIR") or os.path.join(BASE_DIR, "data", "referentiel")

    # JES photos (uploaded) and the example JES shipped with the project
    UPLOAD_DIR = os.environ.get("EQUILIGNE_UPLOADS", os.path.join(INSTANCE_DIR, "uploads"))
    JES_EXAMPLE_DIR = os.path.join(BASE_DIR, "data", "jes_exemple")
    # Silhouette printed on the JES for each vehicle family (others: product group code)
    JES_SILHOUETTES = {"1PP2": "P21"}

    # Built React application (served by Flask in "production" mode)
    FRONTEND_DIST = os.path.abspath(os.path.join(BASE_DIR, "..", "frontend", "dist"))

    # ------------------------------------------------------------------ access control (shared link)
    # One shared account. The credentials are NOT stored in the code: `python set_password.py` writes
    # instance/auth.json (user name + password hash, never published), or set the environment variables
    # EQUILIGNE_USER / EQUILIGNE_PASSWORD. Without them nobody can sign in.
    AUTH_ENABLED = True
    AUTH_USERNAME = "admin"
    AUTH_PASSWORD_HASH = ""
    AUTH_FILE = os.path.join(INSTANCE_DIR, "auth.json")
    AUTH_FAIL_LIMIT = 8  # wrong passwords allowed per address ...
    AUTH_FAIL_WINDOW = 15 * 60  # ... within this many seconds, then locked for the rest of the window
    AUTH_FAIL_DELAY = 0.4  # seconds added to each failed attempt
    # Session cookie signed with a random key generated once (instance/secret_key) or EQUILIGNE_SECRET_KEY
    SECRET_KEY = None
    SECRET_KEY_FILE = os.path.join(INSTANCE_DIR, "secret_key")
    SESSION_COOKIE_NAME = "equiligne_session"
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = "Lax"
    PERMANENT_SESSION_LIFETIME = timedelta(hours=12)

    # Nominal rate of the hypothesis KEN3_60 (60 vehicles / hour). Tdef = 56 s is the
    # balancing cycle time; the ratio Tdef / (3600 / JPH) is the engagement coefficient.
    NOMINAL_JPH = 60
