"""Publish the active artifact and its permanent deployment number together."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
from uuid import uuid4

# The two releases shipped before the deployment ledger existed.
LEGACY_RELEASES = {
    "home-credit-dt-svm-ann-20261121": (1, 0.500),
    "home-credit-dt-svm-ann-f2-20261203": (2, 0.063),
}
STATE_FILE = "deployment_state.sqlite3"


def read_manifest(root: Path) -> dict:
    """Read the transactional state, or bootstrap from an existing JSON manifest."""
    state_path = root / STATE_FILE
    if state_path.is_file():
        with closing(sqlite3.connect(state_path.resolve().as_uri() + "?mode=ro", uri=True, timeout=5)) as db:
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='active_deployment'").fetchone():
                row = db.execute("SELECT manifest_json FROM active_deployment WHERE id=1").fetchone()
                if row:
                    return json.loads(row[0])
    try:
        return json.loads((root / "active_model.json").read_bytes())
    except FileNotFoundError:
        return {}


def deployment_state(root: Path) -> dict:
    active = read_manifest(root)
    releases = {
        version: {"deployment_number": number, "algorithm": "ANN", "classification_threshold": threshold}
        for version, (number, threshold) in LEGACY_RELEASES.items()
    }
    releases.update(active.get("deployments", {}))
    return {
        "active_version": active.get("version"),
        "deployments": [
            {
                "version": version, **release,
                "artifact_available": (root / "versions" / version / "credit_pipeline.joblib").is_file(),
            }
            for version, release in sorted(releases.items(), key=lambda entry: entry[1]["deployment_number"])
        ],
    }


def publish(root: Path, info: dict) -> int:
    """Called with the shared training/activation lock held, after verification."""
    version = info["version"]
    releases = {
        row["version"]: {key: row[key] for key in ("deployment_number", "algorithm", "classification_threshold")}
        for row in deployment_state(root)["deployments"]
    }
    if version not in releases:
        number = max(row["deployment_number"] for row in releases.values()) + 1
        releases[version] = {
            "deployment_number": number,
            "algorithm": info["algorithm"],
            "classification_threshold": info["classification_threshold"],
        }
    release = releases[version]
    if release["classification_threshold"] != info["classification_threshold"] or release["algorithm"] != info["algorithm"]:
        raise ValueError("Thông tin artifact khác với lần kích hoạt trước của phiên bản này")
    manifest = {
        "version": version, "relative_dir": f"versions/{version}",
        "deployments": releases, "activation_id": uuid4().hex,
    }
    # Commit the serving pointer and ledger together. Avoid replacing an existing
    # artifact manifest on Windows, where another process can block its rename.
    with closing(sqlite3.connect(root / STATE_FILE, timeout=5)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("""CREATE TABLE IF NOT EXISTS active_deployment (
            id INTEGER PRIMARY KEY CHECK (id=1), manifest_json TEXT NOT NULL
        )""")
        db.execute(
            """INSERT INTO active_deployment (id, manifest_json) VALUES (1, ?)
               ON CONFLICT (id) DO UPDATE SET manifest_json=excluded.manifest_json""",
            (json.dumps(manifest),),
        )
    return release["deployment_number"]
