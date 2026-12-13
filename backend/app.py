"""EquiLigne — Flask application (REST API + optional static React build).

Run:   python app.py            (http://127.0.0.1:5000, waitress when installed)
       EQUILIGNE_HOST=0.0.0.0 to accept other computers of the local network
CLI:   flask --app app import-data
       flask --app app generate-scenarios
"""
from __future__ import annotations

import os

import click
from flask import Flask, jsonify, request, send_from_directory
from sqlalchemy import event
from sqlalchemy.engine import Engine

from config import BASE_DIR, Config
from extensions import db


@event.listens_for(Engine, "connect")
def _sqlite_pragmas(dbapi_conn, _record):
    try:
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA journal_mode=WAL")
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()
    except Exception:  # noqa: BLE001 - non-sqlite engines
        pass


def _upgrade_schema() -> None:
    """Add the columns introduced after the first release (create_all never alters a table)."""
    from sqlalchemy import inspect, text

    insp = inspect(db.engine)
    for table in db.metadata.sorted_tables:
        if not insp.has_table(table.name):
            continue
        have = {c["name"] for c in insp.get_columns(table.name)}
        for col in table.columns:
            if col.name in have:
                continue
            ddl = col.type.compile(dialect=db.engine.dialect)
            with db.engine.begin() as conn:
                conn.execute(text(f'ALTER TABLE "{table.name}" ADD COLUMN "{col.name}" {ddl}'))


def _bootstrap(app: Flask) -> None:
    """First start: import the bundled EQUINOX exports and build the standard scenarios."""
    from engine.cache import get_model
    from engine.scenarios import generate_standard
    from models import Dataset, Line, Scenario
    from services.importer import import_directory

    if Dataset.query.count() == 0 and os.path.isdir(app.config["DATA_DIR"]):
        report = import_directory(app.config["DATA_DIR"])
        app.logger.info("Import EQUINOX : %s postes, %s opérations", report.get("stations"), report.get("operations"))
    ds = Dataset.query.order_by(Dataset.id.desc()).first()
    if ds and Scenario.query.filter_by(dataset_id=ds.id).count() == 0:
        for line in Line.query.filter_by(dataset_id=ds.id).all():
            generate_standard(ds.id, get_model(line.code), nominal_jph=app.config["NOMINAL_JPH"])
    if ds:
        from services.jes import generate_all, seed_example

        try:
            seed_example()
        except Exception as exc:  # noqa: BLE001 - the example sheet is optional
            db.session.rollback()
            app.logger.warning("JES exemple non créée : %s", exc)
        # every operation of the gammes gets its JES: plant sheet when imported, draft otherwise
        try:
            made = generate_all()
            if made:
                app.logger.info("JES générées automatiquement : %s", made)
        except Exception as exc:  # noqa: BLE001 - never block the start
            db.session.rollback()
            app.logger.warning("Génération automatique des JES interrompue : %s", exc)


def create_app(config_object=Config, bootstrap: bool = True) -> Flask:
    app = Flask(__name__, static_folder=None)
    app.config.from_object(config_object)
    os.makedirs(os.path.join(BASE_DIR, "instance"), exist_ok=True)
    # same-origin only (the Vite dev server proxies /api): no CORS, login required on the API
    from services import auth

    auth.configure(app)
    db.init_app(app)

    from api import bp as api_bp

    app.register_blueprint(api_bp)

    with app.app_context():
        import models  # noqa: F401  (register tables)

        db.create_all()
        _upgrade_schema()
        if bootstrap:
            _bootstrap(app)

    @app.after_request
    def _security_headers(resp):
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("X-Frame-Options", "DENY")
        resp.headers.setdefault("Referrer-Policy", "same-origin")
        if request.path.startswith("/api/") and "Cache-Control" not in resp.headers:
            resp.headers["Cache-Control"] = "no-store"
        return resp

    dist = app.config["FRONTEND_DIST"]

    @app.route("/", defaults={"path": ""})
    @app.route("/<path:path>")
    def spa(path):
        if path.startswith("api/"):
            return jsonify({"error": "Route API inconnue"}), 404
        if os.path.isdir(dist):
            full = os.path.join(dist, path)
            if path and os.path.isfile(full):
                return send_from_directory(dist, path)
            return send_from_directory(dist, "index.html")
        return jsonify({
            "app": "EquiLigne API",
            "message": "Frontend non construit : lancez 'npm run dev' dans frontend/ (port 5173) "
                       "ou 'npm run build' pour le servir ici.",
        })

    @app.cli.command("import-data")
    def import_data_cmd():
        """Réimporte les exports EQUINOX de backend/data/equinox et régénère les scénarios."""
        from engine.cache import get_model
        from engine.scenarios import generate_standard
        from models import Dataset, Line
        from services.importer import import_directory

        rep = import_directory(app.config["DATA_DIR"])
        ds = Dataset.query.order_by(Dataset.id.desc()).first()
        for line in Line.query.filter_by(dataset_id=ds.id).all():
            generate_standard(ds.id, get_model(line.code), nominal_jph=app.config["NOMINAL_JPH"])
        print(f"{rep['stations']} postes, {rep['operations']} opérations importés.")

    @app.cli.command("generate-scenarios")
    def generate_cmd():
        """Régénère le catalogue de scénarios standards pour toutes les lignes."""
        from engine.cache import get_model
        from engine.scenarios import generate_standard
        from models import Dataset, Line

        ds = Dataset.query.order_by(Dataset.id.desc()).first()
        for line in Line.query.filter_by(dataset_id=ds.id).all():
            ids = generate_standard(ds.id, get_model(line.code), nominal_jph=app.config["NOMINAL_JPH"])
            print(line.code, len(ids), "scénarios")

    @app.cli.command("import-jes")
    @click.argument("paths", nargs=-1, required=True)
    def import_jes_cmd(paths):
        """Importe les classeurs JES de l'usine (.xlsx / .xlsm, fichiers ou dossiers) puis crée les JES manquantes."""
        from services.jes_import import import_paths

        def progress(_p, msg=""):
            if msg:
                print(msg, flush=True)

        rep = import_paths(list(paths), progress=progress)
        print(f"{rep['files']} classeurs, {rep['sheets']} JES usine importées "
              f"({rep['created']} nouvelles, {rep['updated']} mises à jour), {rep['photos']} illustrations, "
              f"{rep['unmatched']} sans opération dans la gamme, {rep['drafts_removed']} brouillons remplacés, "
              f"{rep['drafts_created']} brouillons créés pour les autres opérations.")
        if rep["skipped"]:
            print(f"  ({len(rep['skipped'])} classeurs sans feuille JES ignorés : {', '.join(rep['skipped'][:6])}"
                  f"{'…' if len(rep['skipped']) > 6 else ''})")
        for w in rep["warnings"]:
            print("  !", w)

    return app


if __name__ == "__main__":
    host = os.environ.get("EQUILIGNE_HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "5000"))
    application = create_app()
    try:
        from waitress import serve
    except ImportError:  # development server as a fallback
        application.run(host=host, port=port, debug=False, threaded=True)
    else:
        print(f"EquiLigne en service sur http://{'127.0.0.1' if host in ('0.0.0.0', '::') else host}:{port}", flush=True)
        # the Cloudflare tunnel connects from 127.0.0.1 and tells whether the visitor used HTTPS
        serve(application, host=host, port=port, threads=12, channel_timeout=180, ident="EquiLigne",
              trusted_proxy="127.0.0.1", trusted_proxy_headers={"x-forwarded-proto"},
              clear_untrusted_proxy_headers=True)
