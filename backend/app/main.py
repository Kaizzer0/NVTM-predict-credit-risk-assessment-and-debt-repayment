from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.core.exceptions import register_exception_handlers
from app.database import SessionLocal, init_db
from app.routers import auth, customers, dashboard, loans, models, users, home_credit, credit_cases, credit_case_imports
from app.seed import seed_if_needed
from app.services.credit_case_files import MAX_FILE_BYTES

settings = get_settings()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    if settings.seed_on_startup:
        db = SessionLocal()
        try:
            seed_if_needed(db)
        finally:
            db.close()
    yield


app = FastAPI(
    title="Credit Risk Support API",
    description=(
        "Hệ thống hỗ trợ đánh giá rủi ro tín dụng (Niên luận KTPM). "
        "Kết quả chỉ mang tính hỗ trợ, không thay thế quyết định cấp tín dụng thực tế. "
        "Dữ liệu demo là dữ liệu mô phỏng."
    ),
    version="1.0.0",
    lifespan=lifespan,
)

@app.middleware("http")
async def limit_import_size(request: Request, call_next):
    if request.method == "POST" and request.url.path == "/api/credit-cases/imports/preview":
        raw_size = request.headers.get("content-length", "")
        if raw_size.isascii() and raw_size.isdecimal() and len(raw_size) <= 20 and int(raw_size) > MAX_FILE_BYTES + 65536:
            return JSONResponse(status_code=413, content={"detail": "Dung lượng tệp tối đa 5 MB."})
    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

register_exception_handlers(app)
app.include_router(auth.router)
app.include_router(users.router)
app.include_router(customers.router)
app.include_router(loans.router)
app.include_router(dashboard.router)
app.include_router(models.router)
app.include_router(home_credit.router)
app.include_router(credit_case_imports.router)
app.include_router(credit_cases.router)


@app.get("/health")
def health():
    return {"status": "ok", "service": "backend"}
