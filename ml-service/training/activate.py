"""Reload/version-contract/API checks first; atomically activate only on success."""
import argparse
import json
from pathlib import Path

from fastapi.testclient import TestClient

from app import scoring
from app.config import get_settings
from app.deployments import publish
from app.main import app
from app.training_jobs import OperationInProgress, operation_lock


def verify_and_activate(version: str, artifact_root=None, *, lock_held=False):
    root = Path(artifact_root or get_settings().artifact_dir).resolve()
    if not lock_held:
        with operation_lock(root):
            return verify_and_activate(version, root, lock_held=True)
    directory = (root / "versions" / version).resolve()
    if not directory.is_relative_to(root / "versions"):
        raise ValueError("Version path must stay inside artifacts/versions")
    pipeline, info = scoring.load_bundle(directory)
    if info["version"] != version:
        raise ValueError("Requested version does not match saved metadata")
    threshold = info["classification_threshold"]
    optimization = info.get("threshold_optimization")
    if optimization is not None:
        lock = json.loads((directory / "selection_lock.json").read_text(encoding="utf-8"))
        if (
            lock["selected_model"] != info["algorithm"]
            or lock["classification_threshold"] != threshold
            or lock["threshold_policy"] != info["threshold_policy"]
            or lock["threshold_optimization"] != optimization
            or optimization["optimal_f2"]["threshold"] != threshold
            or info["test_metrics"]["threshold"] != threshold
        ):
            raise ValueError("Training lock, threshold policy and metadata disagree")
        comparison = info["test_metrics"]["threshold_comparison"]
        expected_keys = {"baseline", "optimal_f1", "optimal_f2"}
        if set(comparison) != expected_keys or any(
            comparison[key]["threshold"] != optimization[key]["threshold"] for key in expected_keys
        ):
            raise ValueError("Test comparison thresholds do not match the Training lock")
    sample = json.loads((directory / "sample_request.json").read_text(encoding="utf-8"))
    assert not {"TARGET", "SK_ID_CURR"} & set(sample)
    original = scoring._VERIFICATION_BUNDLE
    scoring._VERIFICATION_BUNDLE = (pipeline, info, directory)
    try:
        with TestClient(app) as client:
            valid = client.post("/predict", json=sample)
            if valid.status_code != 200:
                raise ValueError(f"Candidate API verification failed: {valid.text}")
            prediction = valid.json()
            if prediction["model_version"] != version:
                raise ValueError("API returned a different version")
            if not prediction["probability_calibrated"]:
                raise ValueError("Candidate did not return a calibrated probability")
            probability = prediction["payment_difficulty_probability"]
            if (
                prediction["classification_threshold"] != threshold
                or prediction["predicted_payment_difficulty"] != (probability >= threshold)
            ):
                raise ValueError("Candidate prediction does not apply the metadata threshold")
            model_info = client.get("/model/info")
            if (
                model_info.status_code != 200 or model_info.json()["classification_threshold"] != threshold
                or model_info.json()["version"] != version
            ):
                raise ValueError("Candidate model information differs from metadata")
            curves = client.get("/model/curves")
            if curves.status_code != 200 or curves.json()["version"] != version:
                raise ValueError("Candidate Test curves are unavailable")
            if optimization is not None:
                points = curves.json()["thresholds"]
                expected = optimization["optimal_f2"]
                if len(points) != optimization["grid"]["count"] or not any(
                    point["threshold"] == threshold and all(point[key] == expected[key] for key in ("precision", "recall", "f1", "f2"))
                    for point in points
                ):
                    raise ValueError("Candidate Training curve does not match the selected point")
            missing = dict(sample)
            missing.pop("AMT_CREDIT")
            missing_response = client.post("/predict", json=missing)
            forbidden_response = client.post("/predict", json={**sample, "TARGET": 1, "SK_ID_CURR": 100001})
            if missing_response.status_code != 422 or forbidden_response.status_code != 422:
                raise ValueError("Candidate API schema validation did not reject missing/leaking fields")
            report = {
                "version": version, "pipeline_reloaded": True,
                "valid_request_status": valid.status_code, "missing_field_status": missing_response.status_code,
                "forbidden_fields_status": forbidden_response.status_code, "prediction": prediction,
                "model_info_status": model_info.status_code, "curves_status": curves.status_code,
                "classification_threshold": threshold, "threshold_consistent": True,
                "sample_source": "one Training record, features only; TARGET/SK_ID_CURR excluded",
            }
    finally:
        scoring._VERIFICATION_BUNDLE = original
    (directory / "activation_checks.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    report["deployment_number"] = publish(root, info)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True)
    parser.add_argument("--artifact-root", type=Path)
    args = parser.parse_args()
    try:
        report = verify_and_activate(args.version, args.artifact_root)
    except OperationInProgress:
        parser.exit(3, "An existing training or activation operation holds the lock.\n")
    print(json.dumps(report, indent=2, ensure_ascii=True))
