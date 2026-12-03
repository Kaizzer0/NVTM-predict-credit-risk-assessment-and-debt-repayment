"""Optional live ML bridge checks plus legacy-input rejection. Never evaluate Test."""
import os
from types import SimpleNamespace

import pytest

from app.core.exceptions import AppError
from app.routers import models
from app.services import ml_client
from tests.conftest import login
from app.core.security import create_access_token


def test_legacy_loans_require_new_real_inputs():
    with pytest.raises(AppError) as error:
        ml_client.build_ml_payload(SimpleNamespace(), SimpleNamespace())
    assert error.value.status_code == 422
    assert error.value.code == "HOME_CREDIT_INPUT_REQUIRED"


def test_admin_training_forwards_internal_token(client, monkeypatch):
    monkeypatch.setattr(models, "get_settings", lambda: SimpleNamespace(ml_training_token="test-token"))

    def submit(method, path, payload, *, headers):
        assert (method, path, headers) == ("POST", "/training", {"X-ML-Training-Token": "test-token"})
        assert payload["requested_by"] and payload["requester_name"] == "Admin Test"
        return {"status": "running"}

    monkeypatch.setattr(models, "request_home_credit", submit)
    assert client.post("/api/models/training").status_code == 401
    token = login(client, "admin@test.com", "Admin@123456")
    response = client.post("/api/models/training", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 202
    assert response.json()["status"] == "running"


@pytest.mark.skipif(not os.environ.get("ML_INTEGRATION_URL"), reason="Start the versioned ML API and set ML_INTEGRATION_URL")
def test_live_backend_home_credit_bridge(client, monkeypatch):
    monkeypatch.setattr(ml_client, "get_settings", lambda: SimpleNamespace(ml_service_url=os.environ["ML_INTEGRATION_URL"]))
    token = login(client, "officer@test.com", "Officer@123456")
    headers = {"Authorization": f"Bearer {token}"}
    sample_response = client.get("/api/home-credit/sample", headers=headers)
    assert sample_response.status_code == 200, sample_response.text
    sample = sample_response.json()
    assert not {"TARGET", "SK_ID_CURR"} & set(sample)
    response = client.post("/api/home-credit/predict", headers=headers, json=sample)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["data_source"].startswith("Home Credit")
    assert result["risk_level"] == "NOT_VALIDATED"
    assert result["probability_calibrated"]
    assert client.get("/api/models/current", headers=headers).json()["version"] == result["model_version"]
    curves = client.get("/api/models/current/curves", headers=headers).json()
    assert curves["version"] == result["model_version"]
    assert len(curves["pr"]["recall"]) == len(curves["pr"]["precision"]) > 1
    assert len(curves["roc"]["fpr"]) == len(curves["roc"]["tpr"]) > 1
    assert client.get("/api/models/training", headers=headers).status_code == 403
    assert client.post("/api/models/training", headers=headers).status_code == 403
    assert client.post("/api/models/example/activate", headers=headers).status_code == 403
    assert client.post("/api/home-credit/predict", headers=headers, json={"monthly_income": 10000000}).status_code == 422
    assert client.post("/api/home-credit/predict", headers=headers, json={**sample, "TARGET": 1}).status_code == 422
    assert client.post("/api/home-credit/predict", json=sample).status_code == 401
    viewer = create_access_token("viewer@test.com", "RISK_VIEWER")
    assert client.post("/api/home-credit/predict", headers={"Authorization": f"Bearer {viewer}"}, json=sample).status_code == 401
