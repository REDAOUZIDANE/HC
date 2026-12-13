import os
import sys

import pytest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from werkzeug.security import generate_password_hash  # noqa: E402

from config import Config  # noqa: E402

TEST_USER = "TESTEUR"
TEST_PASSWORD = "mot-de-passe-test"


@pytest.fixture(scope="session")
def app(tmp_path_factory):
    data_dir = Config.DATA_DIR
    has_csv = os.path.isdir(data_dir) and any(f.lower().endswith(".csv") for _r, _d, files in os.walk(data_dir) for f in files)
    if not has_csv:
        pytest.skip("Exports EQUINOX absents de backend/data/equinox (données de l'usine non publiées)")
    db_path = tmp_path_factory.mktemp("db") / "test.db"
    uploads = tmp_path_factory.mktemp("uploads")

    class TestConfig(Config):
        SQLALCHEMY_DATABASE_URI = "sqlite:///" + str(db_path)
        UPLOAD_DIR = str(uploads)  # keep test photos out of instance/uploads
        INSTANCE_DIR = str(uploads.parent)
        BACKUP_DIR = str(uploads / "sauvegardes")  # never write into instance/sauvegardes
        TESTING = True
        SECRET_KEY = "test-secret-key"
        AUTH_USERNAME = TEST_USER
        AUTH_PASSWORD_HASH = generate_password_hash(TEST_PASSWORD, method="pbkdf2:sha256:1000")
        AUTH_FILE = str(uploads / "absent-auth.json")  # never read the real instance/auth.json
        AUTH_FAIL_DELAY = 0

    from app import create_app

    application = create_app(TestConfig, bootstrap=True)
    yield application


@pytest.fixture()
def anon(app):
    """Client without a session."""
    return app.test_client()


@pytest.fixture()
def client(app):
    """Client logged in with the test account."""
    c = app.test_client()
    r = c.post("/api/auth/login", json={"username": TEST_USER, "password": TEST_PASSWORD})
    assert r.status_code == 200, r.get_json()
    return c


@pytest.fixture()
def ctx(app):
    with app.app_context():
        yield app
