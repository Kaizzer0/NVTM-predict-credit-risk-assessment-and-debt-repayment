"""Versioned, transactional migrations used by the existing init_db lifecycle."""
from sqlalchemy import String, inspect, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.model_registry import ModelRegistry


class SchemaMigration(Base):
    __tablename__ = "schema_migrations"
    version: Mapped[str] = mapped_column(String(128), primary_key=True)


def _two_active_roles(connection, postgres):
    if postgres:
        for check in inspect(connection).get_check_constraints("users"):
            if "role" in check["sqltext"].lower():
                name = connection.dialect.identifier_preparer.quote(check["name"])
                connection.execute(text(f"ALTER TABLE users DROP CONSTRAINT {name}"))
    connection.execute(text("UPDATE users SET role = 'OFFICER' WHERE role = 'CREDIT_OFFICER'"))
    connection.execute(text("UPDATE users SET is_active = false WHERE role IN ('VIEWER', 'RISK_VIEWER')"))
    if postgres:
        connection.execute(text("""ALTER TABLE users ADD CONSTRAINT users_role_check
            CHECK (role IN ('ADMIN', 'OFFICER') OR
                   (role IN ('VIEWER', 'RISK_VIEWER') AND is_active = false))"""))


def _home_credit_releases(connection, _postgres):
    if "deployment_number" not in {column["name"] for column in inspect(connection).get_columns("model_registry")}:
        connection.execute(text("ALTER TABLE model_registry ADD COLUMN deployment_number INTEGER"))
    connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_model_registry_deployment_number ON model_registry (deployment_number)"))
    # Backfill known releases without rewriting any credit_predictions or legacy registry metadata.
    for version, number, threshold in (
        ("home-credit-dt-svm-ann-20261121", 1, 0.500),
        ("home-credit-dt-svm-ann-f2-20261203", 2, 0.063),
    ):
        params = {"version": version, "number": number}
        change = connection.execute(text("""UPDATE model_registry SET deployment_number = :number
            WHERE id = (SELECT MIN(id) FROM model_registry WHERE version = :version)"""), params)
        if not change.rowcount:
            connection.execute(ModelRegistry.__table__.insert().values(
                model_name="Home Credit", version=version, algorithm="ANN", status="ARCHIVED",
                training_dataset="Home Credit Default Risk / application_train.csv", deployment_number=number,
                metrics_json={"classification_threshold": threshold}, artifact_path=f"versions/{version}",
            ))


def _case_import_columns(connection, _postgres):
    columns = {column["name"] for column in inspect(connection).get_columns("credit_cases")}
    if "external_code" not in columns:
        connection.execute(text("ALTER TABLE credit_cases ADD COLUMN external_code VARCHAR(64)"))
    if "import_fingerprint" not in columns:
        connection.execute(text("ALTER TABLE credit_cases ADD COLUMN import_fingerprint VARCHAR(64)"))
    connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_credit_cases_external_code ON credit_cases (lower(external_code))"))
    connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_credit_cases_import_fingerprint ON credit_cases (import_fingerprint)"))


def apply_migrations(engine) -> None:
    migrations = (
        ("20261108_two_active_roles", _two_active_roles),
        ("20261203_home_credit_deployment_numbers", _home_credit_releases),
        ("20261203_credit_case_excel_import", _case_import_columns),
    )
    with engine.begin() as connection:
        postgres = connection.dialect.name == "postgresql"
        if postgres:
            connection.execute(text("SELECT pg_advisory_xact_lock(2026110801)"))
        else:
            connection.execute(text("BEGIN IMMEDIATE"))
        Base.metadata.create_all(bind=connection)
        applied = set(connection.execute(text("SELECT version FROM schema_migrations")).scalars())
        for version, migrate in migrations:
            if version not in applied:
                migrate(connection, postgres)
                connection.execute(text("INSERT INTO schema_migrations (version) VALUES (:version)"), {"version": version})
