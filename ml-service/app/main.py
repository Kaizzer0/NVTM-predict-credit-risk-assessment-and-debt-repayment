from secrets import compare_digest

from fastapi import Body, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app import training_jobs
from app.config import get_settings
from app.deployments import deployment_state
from app.schemas import PredictRequest, PredictResponse
from app.scoring import ModelUnavailable, metadata, predict, input_contract, sample_request, test_curves

app = FastAPI(
    title="Credit Risk ML Service",
    description="Ước lượng rủi ro gặp khó khăn thanh toán theo TARGET Home Credit Default Risk.",
    version="2.0.0-home-credit",
)


class TrainingRequest(BaseModel):
    requested_by: int | None = None
    requester_name: str | None = Field(default=None, max_length=255)


def require_training_token(x_ml_training_token: str = Header(default="")):
    token = get_settings().ml_training_token
    if not token:
        raise HTTPException(status_code=503, detail="Cấu hình cùng một ML_TRAINING_TOKEN cho Backend và ML Service.")
    if not compare_digest(token.encode(), x_ml_training_token.encode()):
        raise HTTPException(status_code=403, detail="Cấu hình ML_TRAINING_TOKEN giữa hai dịch vụ chưa khớp.")


@app.exception_handler(ModelUnavailable)
def model_unavailable(_request: Request, exc: ModelUnavailable):
    return JSONResponse(status_code=503, content={"detail": str(exc)})


@app.get("/health")
def health():
    try:
        ready = bool(metadata())
    except ModelUnavailable:
        ready = False
    return {"status": "ok", "service": "ml-service", "model_ready": ready}


@app.get("/model/info")
def model_info():
    return metadata()


@app.get("/model/curves")
def model_curves():
    return test_curves()


@app.get("/model/deployments")
def model_deployments():
    return deployment_state(training_jobs.artifact_root())


@app.get("/training", dependencies=[Depends(require_training_token)])
def training_status(page: int = Query(1, ge=1, le=1000000)):
    return training_jobs.status(page)


@app.post("/training", status_code=202, dependencies=[Depends(require_training_token)])
def start_training(payload: TrainingRequest = Body(default=TrainingRequest())):
    dataset = training_jobs.dataset_status()
    if not dataset["ready"]:
        raise HTTPException(status_code=422, detail=dataset["message"])
    try:
        return training_jobs.start(payload.requested_by, payload.requester_name)
    except training_jobs.OperationInProgress as exc:
        raise HTTPException(status_code=409, detail="Đang có một lượt huấn luyện hoặc kích hoạt.") from exc


@app.post("/training/activate/{version}", dependencies=[Depends(require_training_token)])
def activate(version: str):
    try:
        return training_jobs.activate_saved(version)
    except training_jobs.OperationInProgress as exc:
        raise HTTPException(status_code=409, detail="Đang có một lượt huấn luyện hoặc kích hoạt.") from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên bản đã kích hoạt.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/model/input-schema")
def model_input_schema():
    return input_contract()


@app.get("/model/sample")
def model_sample():
    return sample_request()


@app.post("/predict", response_model=PredictResponse)
def predict_endpoint(payload: PredictRequest):
    return predict(payload)


@app.post("/validate")
def validate_inputs(payload: PredictRequest):
    from app.home_credit_features import CONTRACT_VERSION
    return {"inputs": payload.model_dump(), "contract_version": CONTRACT_VERSION}


@app.post("/validate/batch")
def validate_batch(rows: list[dict] = Body(max_length=100)):
    from pydantic import ValidationError

    results = []
    for row in rows:
        try:
            results.append({"inputs": PredictRequest.model_validate(row).model_dump()})
        except ValidationError as exc:
            results.append({"errors": exc.errors(include_input=False, include_context=False, include_url=False)})
    return results
