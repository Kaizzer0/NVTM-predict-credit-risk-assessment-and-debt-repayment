from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.core.exceptions import AppError
from app.models.model_registry import ModelRegistry
from app.services.ml_client import request_home_credit


def load_deployments(db):
    try:
        state = request_home_credit("GET", "/model/deployments", timeout=3)
    except (AppError, HTTPException):
        return None
    recorded = set(db.scalars(select(ModelRegistry.deployment_number).where(ModelRegistry.deployment_number.is_not(None))))
    pending = [
        {"model_name": "Home Credit", "version": row["version"], "algorithm": row["algorithm"],
         "training_dataset": "Home Credit Default Risk / application_train.csv", "status": "ARCHIVED",
         "deployment_number": row["deployment_number"],
         "metrics_json": {"classification_threshold": row["classification_threshold"]},
         "artifact_path": f"versions/{row['version']}"}
        for row in state["deployments"] if row["deployment_number"] not in recorded
    ]
    if pending:
        insert = pg_insert if db.bind.dialect.name == "postgresql" else sqlite_insert
        db.execute(insert(ModelRegistry).values(pending).on_conflict_do_nothing(index_elements=["deployment_number"]))
        db.commit()
    return state


def deployment_numbers(db, versions):
    if not versions:
        return {}
    def query():
        return dict(db.execute(select(ModelRegistry.version, ModelRegistry.deployment_number)
                               .where(ModelRegistry.version.in_(versions), ModelRegistry.deployment_number.is_not(None))).all())

    numbers = query()
    if versions - numbers.keys() and load_deployments(db):
        numbers = query()
    return numbers
