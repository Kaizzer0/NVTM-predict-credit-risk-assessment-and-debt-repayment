from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.config import get_settings
from app.core.exceptions import AppError
from app.core.roles import ADMIN, OFFICER
from app.database import get_db
from app.dependencies import require_roles
from app.models.model_registry import ModelRegistry
from app.models.user import User
from app.schemas.model_registry import ModelRegistryPublic
from app.services.audit import write_audit
from app.services.ml_client import request_home_credit
from app.services.model_registry import load_deployments

router = APIRouter(prefix="/api/models", tags=["models"])


def training_headers():
    return {"X-ML-Training-Token": get_settings().ml_training_token}


@router.get("/current")
def current_model(_: User = Depends(require_roles(ADMIN, OFFICER))):
    return request_home_credit("GET", "/model/info")


@router.get("/current/curves")
def current_curves(_: User = Depends(require_roles(ADMIN, OFFICER))):
    return request_home_credit("GET", "/model/curves")


@router.get("/training")
def training_status(page: int = Query(1, ge=1, le=1000000), db: Session = Depends(get_db), _: User = Depends(require_roles(ADMIN))):
    headers = training_headers()
    if not headers["X-ML-Training-Token"]:
        return {
            "status": "idle", "enabled": False, "job": None, "history": [], "history_total": 0,
            "dataset": {"source": "Home Credit Default Risk / application_train.csv", "ready": False, "labeled_rows": None,
                        "message": "Chạy start-local.ps1 hoặc cấu hình cùng một ML_TRAINING_TOKEN cho Backend và ML Service."},
        }
    status = request_home_credit("GET", f"/training?page={page}", headers=headers)
    if status["status"] == "succeeded":
        load_deployments(db)
    return status


@router.post("/training", status_code=202)
def start_training(user: User = Depends(require_roles(ADMIN))):
    headers = training_headers()
    if not headers["X-ML-Training-Token"]:
        raise AppError("Chạy start-local.ps1 hoặc cấu hình token huấn luyện cho hai dịch vụ.", 503)
    return request_home_credit(
        "POST", "/training", {"requested_by": user.id, "requester_name": user.full_name}, headers=headers,
    )


@router.post("/{version}/activate")
def activate(version: str, db: Session = Depends(get_db), user: User = Depends(require_roles(ADMIN))):
    result = request_home_credit("POST", f"/training/activate/{version}", headers=training_headers())
    load_deployments(db)
    write_audit(db, user=user, action="ACTIVATE_CREDIT_MODEL", entity_type="model_registry",
                details={"version": version, "deployment_number": result["deployment_number"]})
    return result


@router.get("", response_model=list[ModelRegistryPublic])
def list_models(db: Session = Depends(get_db), _: User = Depends(require_roles(ADMIN, OFFICER))):
    state = load_deployments(db)
    releases = {row["version"]: row for row in state["deployments"]} if state else {}
    rows = db.query(ModelRegistry).order_by(ModelRegistry.deployment_number.desc().nulls_last(), ModelRegistry.id.desc()).all()
    models = []
    for row in rows:
        model = ModelRegistryPublic.model_validate(row)
        if row.deployment_number is not None:
            release = releases.get(row.version, {})
            model.status = "ACTIVE" if state and row.version == state["active_version"] else "HISTORICAL"
            model.classification_threshold = release.get("classification_threshold", (row.metrics_json or {}).get("classification_threshold"))
            model.artifact_available = release.get("artifact_available", False)
        models.append(model)
    return models
