import csv
from datetime import datetime, timedelta, timezone
from io import StringIO
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import FileResponse, Response
from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.core.exceptions import AppError, NotFoundError
from app.core.roles import ADMIN, OFFICER
from app.database import get_db
from app.dependencies import require_roles
from app.models.audit_log import AuditLog
from app.models.credit_case import CreditCase
from app.models.credit_case_import import CreditCaseImport
from app.services.credit_case_files import MAX_FILE_BYTES
from app.services.credit_case_import import SOURCE, duplicates, issue, parse_file, validate_rows

router = APIRouter(prefix="/api/credit-cases/imports", tags=["credit-case-imports"])
write = require_roles(ADMIN, OFFICER)
TEMPLATE = Path(__file__).resolve().parents[1] / "templates" / "mau-nhap-ho-so.xlsx"
BATCH_SIZE = 200
PREVIEW_LIMIT = 20
ERROR_LIMIT = 100


def public_result(job, *, preview=False):
    result = {
        "id": job.id, "total": job.total, "valid": job.valid, "processed": job.processed,
        "imported": job.imported, "error_count": len(job.errors_json),
        "error_rows": len({error["row"] for error in job.errors_json}),
        "errors": job.errors_json[:ERROR_LIMIT], "complete": job.processed == job.valid,
        "first_case_id": job.first_case_id,
    }
    if preview:
        result["rows"] = [{"row": row["row"], "display_name": row["display_name"], "external_code": row["external_code"],
                           "inputs": row["inputs"]} for row in job.rows_json[:PREVIEW_LIMIT]]
    return result


@router.get("/template")
def template(_=Depends(write)):
    return FileResponse(TEMPLATE, filename=TEMPLATE.name,
                        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@router.post("/preview")
def preview(file: UploadFile = File(), confirm_source_unit: bool = Form(False), db: Session = Depends(get_db),
            current=Depends(write)):
    if not confirm_source_unit:
        raise AppError("Cần xác nhận số tiền dùng cùng thang đo của dữ liệu Home Credit.", 422)
    data = file.file.read(MAX_FILE_BYTES + 1)
    if not data or len(data) > MAX_FILE_BYTES:
        raise AppError("Chọn tệp Excel hoặc CSV có dữ liệu, dung lượng tối đa 5 MB.", 413)
    rows, errors, total = parse_file(file.filename or "", data)
    duplicate_errors = duplicates(db, rows)
    duplicate_rows = {error["row"] for error in duplicate_errors}
    accepted, validation_errors = validate_rows([row for row in rows if row["row"] not in duplicate_rows])
    errors = sorted([*errors, *duplicate_errors, *validation_errors], key=lambda item: item["row"])
    now = datetime.now(timezone.utc)
    db.execute(delete(CreditCaseImport).where(CreditCaseImport.expires_at <= now))
    job = CreditCaseImport(
        id=uuid4().hex, created_by=current.id, expires_at=now + timedelta(hours=24),
        rows_json=accepted, errors_json=errors, total=total, valid=len(accepted),
    )
    db.add(job)
    db.flush()
    result = public_result(job, preview=True)
    db.commit()
    return result


def accessible_job(job_id, user_id):
    return (
        CreditCaseImport.id == job_id, CreditCaseImport.created_by == user_id,
        CreditCaseImport.expires_at > datetime.now(timezone.utc),
    )


@router.post("/{job_id}/commit")
def commit_batch(job_id: str, db: Session = Depends(get_db), current=Depends(write)):
    filters = accessible_job(job_id, current.id)
    # Acquire the import's write lock before reading its cursor. Retried and concurrent
    # requests then process the next pending batch or return the completed result.
    locked = db.execute(update(CreditCaseImport).where(*filters).values(processed=CreditCaseImport.processed))
    if locked.rowcount != 1:
        raise NotFoundError("Phiên xem trước không tồn tại hoặc đã hết hạn. Hãy kiểm tra lại tệp.")
    job = db.get(CreditCaseImport, job_id)
    if job.processed < job.valid:
        rows = job.rows_json[job.processed:job.processed + BATCH_SIZE]
        errors = duplicates(db, rows)
        duplicates_found = {error["row"] for error in errors}
        insert = pg_insert if db.bind.dialect.name == "postgresql" else sqlite_insert
        insert_profile = insert(CreditCase).on_conflict_do_nothing().returning(CreditCase.id)
        for row in rows:
            if row["row"] in duplicates_found:
                continue
            case_id = db.scalar(insert_profile.values(
                display_name=row["display_name"], external_code=row["external_code"],
                source=SOURCE, inputs_json=row["inputs"], import_fingerprint=row["fingerprint"], input_revision=1,
            ))
            if case_id is None:
                errors.append(issue(row["row"], "external_code" if row["external_code"] else "display_name",
                                    "Hồ sơ trùng với dữ liệu vừa được lưu."))
            else:
                job.imported += 1
                if job.first_case_id is None:
                    job.first_case_id = case_id
        job.processed += len(rows)
        job.errors_json = sorted([*job.errors_json, *errors], key=lambda item: item["row"])
        if job.processed == job.valid:
            job.rows_json = []
            db.add(AuditLog(user_id=current.id, action="IMPORT_CREDIT_CASES", entity_type="credit_case",
                            details_json={"import_id": job.id, "imported": job.imported, "errors": len(job.errors_json)}))
    result = public_result(job)
    db.commit()
    return result


@router.get("/{job_id}/errors")
def error_report(job_id: str, db: Session = Depends(get_db), current=Depends(write)):
    job = db.scalar(select(CreditCaseImport).where(*accessible_job(job_id, current.id)))
    if job is None:
        raise NotFoundError("Phiên kiểm tra không tồn tại hoặc đã hết hạn.")
    output = StringIO()
    writer = csv.writer(output)
    writer.writerow(["Dòng", "Cột", "Lý do"])
    for error in job.errors_json:
        column = error["column"]
        if column.lstrip().startswith(("=", "+", "-", "@")):
            column = "'" + column
        writer.writerow([error["row"], column, error["message"]])
    return Response("\ufeff" + output.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="loi-nhap-ho-so.csv"'})
