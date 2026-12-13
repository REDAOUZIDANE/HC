"""REST API blueprint (/api)."""
from flask import Blueprint, jsonify
from werkzeug.exceptions import HTTPException

bp = Blueprint("api", __name__, url_prefix="/api")


class ApiError(Exception):
    def __init__(self, message: str, status: int = 400, details=None):
        super().__init__(message)
        self.message = message
        self.status = status
        self.details = details


@bp.errorhandler(ApiError)
def _api_error(err: ApiError):
    payload = {"error": err.message}
    if err.details is not None:
        payload["details"] = err.details
    return jsonify(payload), err.status


@bp.errorhandler(HTTPException)
def _http_error(err: HTTPException):
    return jsonify({"error": err.description or err.name}), err.code


# route modules register themselves on the blueprint
# (routes_auth first: its before_request guard protects every other route)
from . import routes_auth  # noqa: E402,F401  isort: skip
from . import routes_academic, routes_backup, routes_balance, routes_data, routes_jes, routes_sim  # noqa: E402,F401
