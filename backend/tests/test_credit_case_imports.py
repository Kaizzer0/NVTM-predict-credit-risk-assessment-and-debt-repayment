import csv
from io import StringIO

from sqlalchemy import func, select

from app.database import SessionLocal
from app.models.audit_log import AuditLog
from app.models.credit_case import CreditCase
from app.services import credit_case_import as importer
from tests.conftest import login

ENDPOINT = "/api/credit-cases/imports"


def auth(client, role="officer"):
    password = "Officer@123456" if role == "officer" else "Admin@123456"
    return {"Authorization": f"Bearer {login(client, role + '@test.com', password)}"}


def workbook(rows, headers=None):
    stream = StringIO()
    writer = csv.writer(stream)
    writer.writerow(list(importer.COLUMNS.values()) if headers is None else headers)
    writer.writerows(rows)
    return stream.getvalue().encode("utf-8-sig")


def row(index, code=None):
    return [f"Hồ sơ {index}", code if code is not None else f"CASE-{index}", 12000 + index,
            "", 35, 2.5, "Vay tiền mặt", "Lái xe"]


def preview(client, headers, content):
    return client.post(ENDPOINT + "/preview", headers=headers, data={"confirm_source_unit": "true"},
                       files={"file": ("test.csv", content, "text/csv")})


def test_preview_errors_confirm_batches_and_replay(client, monkeypatch):
    def validate(method, path, payload):
        assert (method, path) == ("POST", "/validate/batch")
        assert len(payload) <= 100 and all("TARGET" not in row for row in payload)
        return [{"inputs": row} for row in payload]

    monkeypatch.setattr(importer, "request_home_credit", validate)
    headers = auth(client)
    template = client.get(ENDPOINT + "/template", headers=headers)
    assert template.status_code == 200 and template.content[:2] == b"PK"
    invalid = row(9)
    invalid[2] = "=1+1"
    row_values = [row(i) for i in range(205)] + [row(250, "dupe"), row(251, "DUPE"), invalid]
    response = preview(client, headers, workbook(row_values))
    assert response.status_code == 200, response.text
    project = response.json()
    assert (project["total"], project["valid"], project["error_rows"]) == (208, 205, 3)
    assert project["errors"][-1]["column"] == "Số tiền vay"
    assert project["rows"][0]["inputs"]["DAYS_BIRTH"] == -12775
    assert project["rows"][0]["inputs"]["DAYS_EMPLOYED"] == -912
    assert project["rows"][0]["inputs"]["AMT_ANNUITY"] is None

    with SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(CreditCase)) == 0

    url = f"{ENDPOINT}/{project['id']}"
    assert client.post(url + "/commit", headers=auth(client, "admin")).status_code == 404
    first, second, replay = [client.post(url + "/commit", headers=headers).json() for _ in range(3)]
    assert first["processed"] == 200 and not first["complete"]
    assert second["processed"] == second["imported"] == 205 and second["complete"]
    assert replay == second
    assert "công thức" in client.get(url + "/errors", headers=headers).content.decode("utf-8-sig")
    duplicate = preview(client, headers, workbook([row(0, "case-0")])).json()
    assert duplicate["valid"] == 0 and "đã có" in duplicate["errors"][0]["message"]
    assert client.get("/api/credit-cases", params={"q": "CASE-204"}, headers=headers).json()["total"] == 1
    with SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(CreditCase)) == 205
        assert db.scalar(select(func.count()).select_from(CreditCase).where(CreditCase.reference_target.is_not(None))) == 0
        assert db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.action == "IMPORT_CREDIT_CASES")) == 1


def test_preview_missing_columns_file_size_and_permissions(client):
    headers = auth(client)
    missing = preview(client, headers, workbook([["Tên", 26000]], ["Tên khách hàng hoặc tên hồ sơ", "Số tiền vay"]))
    assert missing.status_code == 200
    assert {error["column"] for error in missing.json()["errors"]} == {"Tuổi khách hàng", "Loại hợp đồng vay"}
    assert preview(client, headers, b"a" * (5 * 1024 * 1024 + 1)).status_code == 413
    assert client.get(ENDPOINT + "/template").status_code == 401
    assert preview(client, {}, workbook([row(1)])).status_code == 401
    response = client.post(ENDPOINT + "/preview", headers=headers, files={"file": ("test.csv", workbook([row(1)]))})
    assert response.status_code == 422
    invalid = client.post(ENDPOINT + "/preview", headers=headers, data={"confirm_source_unit": "true"},
                          files={"file": ("bad.xlsx", b"This is not Excel")})
    assert invalid.status_code == 422
