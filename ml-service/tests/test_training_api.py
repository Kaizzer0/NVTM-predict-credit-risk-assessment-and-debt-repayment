from pathlib import Path
from time import monotonic, sleep
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app import main, training_jobs
from app.deployments import deployment_state, publish


def test_training_token_readiness_and_failed_real_loader(tmp_path, monkeypatch):
    settings = SimpleNamespace(artifact_dir=tmp_path, ml_training_token="local-test-token")
    monkeypatch.setattr(main, "get_settings", lambda: settings)
    monkeypatch.setattr(training_jobs, "get_settings", lambda: settings)
    monkeypatch.setenv("HOME_CREDIT_APPLICATION_CSV", str(tmp_path / "application_train.csv"))
    headers = {"X-ML-Training-Token": settings.ml_training_token}

    with TestClient(main.app) as client:
        assert client.get("/training").status_code == 403
        assert client.post("/training").status_code == 403
        status = client.get("/training", headers=headers).json()
        assert status["status"] == "idle" and not status["dataset"]["ready"]
        assert client.post("/training", headers=headers).status_code == 422

        # Simulate a data source removed between preflight and worker load.
        monkeypatch.setattr(training_jobs, "dataset_status", lambda: {"ready": True, "labeled_rows": 1})
        with training_jobs.operation_lock(tmp_path):
            assert client.post("/training", headers=headers, json={"requested_by": 42}).status_code == 202
            deadline = monotonic() + 15
            while monotonic() < deadline and client.get("/training", headers=headers).json()["status"] != "failed":
                sleep(0.05)
        started = client.post("/training", headers=headers, json={"requested_by": 42, "requester_name": "Admin Test"})
        assert started.status_code == 202
        assert client.post("/training", headers=headers).status_code == 409
        deadline = monotonic() + 15
        while monotonic() < deadline:
            complete = client.get("/training", headers=headers).json()
            if complete["status"] == "failed":
                break
            sleep(0.1)
        assert complete["job"]["status"] == "failed"
        assert complete["job"]["phase"] == "loading"
        assert complete["job"]["requested_by"] == 42 and complete["job"]["requester_name"] == "Admin Test"
        assert complete["job"]["deployment_number"] is None
        assert complete["history"][0]["version"] == started.json()["version"]
        assert not (tmp_path / "deployment_state.sqlite3").exists()


def test_deployment_number_is_issued_at_publication_and_reused(tmp_path):
    def artifact(version, threshold):
        return {"version": version, "algorithm": "ANN", "classification_threshold": threshold}

    legacy = tmp_path / "active_model.json"
    legacy.write_text('{"version":"home-credit-dt-svm-ann-f2-20261203"}', encoding="utf-8")
    original = legacy.read_bytes()
    with training_jobs.operation_lock(tmp_path):
        assert publish(tmp_path, artifact("trained-successfully", 0.153)) == 3
        assert publish(tmp_path, artifact("home-credit-dt-svm-ann-20261121", 0.500)) == 1
        assert publish(tmp_path, artifact("another-release", 0.210)) == 4
    state = deployment_state(Path(tmp_path))
    assert state["active_version"] == "another-release"
    assert legacy.read_bytes() == original
    assert [row["deployment_number"] for row in state["deployments"]] == [1, 2, 3, 4]
