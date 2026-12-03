"""Map the Vietnamese spreadsheet to the existing Home Credit input contract."""
from collections import Counter
from decimal import Decimal, DecimalException
import hashlib
import json
import math
from pathlib import Path
import re
import unicodedata

from sqlalchemy import func, select

from app.core.exceptions import AppError
from app.models.credit_case import CreditCase
from app.services.credit_case_files import InvalidCell, MAX_ROWS, csv_rows, file_error, xlsx_rows
from app.services.ml_client import request_home_credit

SOURCE = "excel_import"
COLUMNS = {
    "display_name": "Tên khách hàng hoặc tên hồ sơ",
    "external_code": "Mã hồ sơ (nếu có)",
    "AMT_CREDIT": "Số tiền vay",
    "AMT_ANNUITY": "Số tiền thanh toán định kỳ",
    "DAYS_BIRTH": "Tuổi khách hàng",
    "DAYS_EMPLOYED": "Số năm làm việc",
    "NAME_CONTRACT_TYPE": "Loại hợp đồng vay",
    "OCCUPATION_TYPE": "Nghề nghiệp",
}
REQUIRED = ("display_name", "AMT_CREDIT", "DAYS_BIRTH", "NAME_CONTRACT_TYPE")
LOAN_TYPES = {"Vay tiền mặt": "Cash loans", "Vay theo hạn mức quay vòng": "Revolving loans"}
OCCUPATIONS = {
    "Kế toán": "Accountants", "Nhân viên vệ sinh": "Cleaning staff", "Nhân viên bếp": "Cooking staff",
    "Nhân viên nòng cốt": "Core staff", "Lái xe": "Drivers",
    "Nhân viên kỹ thuật tay nghề cao": "High skill tech staff", "Nhân viên nhân sự": "HR staff",
    "Nhân viên công nghệ thông tin": "IT staff", "Lao động phổ thông": "Laborers",
    "Lao động tay nghề thấp": "Low-skill Laborers", "Quản lý": "Managers",
    "Nhân viên y tế": "Medicine staff", "Nhân viên dịch vụ tư nhân": "Private service staff",
    "Môi giới bất động sản": "Realty agents", "Nhân viên bán hàng": "Sales staff",
    "Thư ký": "Secretaries", "Nhân viên bảo vệ": "Security staff",
    "Nhân viên phục vụ, pha chế": "Waiters/barmen staff",
}
NUMBER = re.compile(r"-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$")
CODE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
VALIDATION_BATCH = 100


def normalize(value):
    return unicodedata.normalize("NFC", value).strip().casefold()


def issue(row, key, message):
    return {"row": row, "column": COLUMNS.get(key, key), "message": message}


def numeric(raw, *, allow_zero=False):
    if not NUMBER.fullmatch(raw):
        raise ValueError("Nhập số hợp lệ. Với CSV, dùng dấu chấm cho phần thập phân và bỏ dấu nhóm hàng nghìn.")
    number = Decimal(raw)
    if not math.isfinite(float(number)) or (number < 0 if allow_zero else number <= 0):
        raise ValueError("Giá trị phải từ 0 trở lên." if allow_zero else "Giá trị phải lớn hơn 0.")
    return number


def category(raw, choices):
    for label, canonical in choices.items():
        if normalize(raw) in (normalize(label), normalize(canonical)):
            return canonical
    raise ValueError("Chọn một giá trị trong danh sách của tệp mẫu.")


def convert(key, raw):
    if key == "display_name":
        if len(raw) > 255:
            raise ValueError("Tên hồ sơ tối đa 255 ký tự.")
        return unicodedata.normalize("NFC", raw)
    if key == "external_code":
        if not CODE.fullmatch(raw):
            raise ValueError("Dùng tối đa 64 ký tự, gồm chữ không dấu, số, dấu chấm, gạch ngang hoặc gạch dưới.")
        return raw
    if key == "NAME_CONTRACT_TYPE":
        return category(raw, LOAN_TYPES)
    if key == "OCCUPATION_TYPE":
        return category(raw, OCCUPATIONS)
    if key in ("DAYS_BIRTH", "DAYS_EMPLOYED"):
        # The input is years at the application date, so calendar dates are unavailable.
        duration = numeric(raw, allow_zero=key == "DAYS_EMPLOYED") * 365
        if duration > 2147483647:
            raise ValueError("Số năm nằm ngoài phạm vi có thể chuyển đổi sang ngày.")
        days = round(duration)
        if key == "DAYS_BIRTH" and days == 0:
            raise ValueError("Tu?i ph?i t??ng ?ng v?i ?t nh?t m?t ng?y.")
        return -days
    result = float(numeric(raw))
    if result <= 0:
        raise ValueError("Giá trị quá nhỏ để biểu diễn.")
    return result


def fingerprint(name, inputs):
    stable = {key: float(value) if key in ("AMT_CREDIT", "AMT_ANNUITY") and value is not None else value
              for key, value in inputs.items()}
    raw = json.dumps([normalize(name), stable], ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode()).hexdigest()


def parse_file(filename, content):
    suffix = Path(filename).suffix.lower()
    if suffix not in (".csv", ".xlsx"):
        raise file_error("Chỉ hỗ trợ tệp .xlsx và .csv.")
    reader = iter(xlsx_rows(content) if suffix == ".xlsx" else csv_rows(content))
    header_row, header = next(reader, (1, []))
    by_label = {normalize(label): key for key, label in COLUMNS.items()}
    keys, errors = [], []
    for value in header:
        label = value.strip() if isinstance(value, str) else ""
        key = by_label.get(normalize(label)) if label else None
        if key and key in keys:
            errors.append(issue(header_row, key, "Cột bị lặp lại."))
        elif value and key is None:
            errors.append(issue(header_row, label[:100] or "Tiêu đề", "Cột không có trong tệp mẫu."))
        keys.append(key)
    errors.extend(issue(header_row, key, "Thiếu cột bắt buộc.") for key in REQUIRED if key not in keys)
    if errors:
        return [], errors, 0

    parsed, total = [], 0
    for row_number, values in reader:
        if not any(value is not None and (not isinstance(value, str) or value.strip()) for value in values):
            continue
        total += 1
        if total > MAX_ROWS:
            raise file_error(f"Mỗi tệp được nhập tối đa {MAX_ROWS:,} dòng dữ liệu.")
        if any(value is not None and (not isinstance(value, str) or value.strip())
               for i, value in enumerate(values) if i >= len(keys) or keys[i] is None):
            errors.append(issue(row_number, "Cột ngoài mẫu", "Dòng có dữ liệu ở cột chưa có tiêu đề hợp lệ."))
            continue
        row_errors = []
        row = {"row": row_number, "inputs": {"amount_unit": "HOME_CREDIT_SOURCE"}}
        for key in COLUMNS:
            position = keys.index(key) if key in keys else len(values)
            value = values[position] if position < len(values) else None
            raw = value.strip() if isinstance(value, str) else ""
            converted = None
            try:
                if isinstance(value, InvalidCell):
                    raise ValueError(value.reason)
                if raw and (raw[0] in "=+@" or (raw[0] == "-" and not NUMBER.fullmatch(raw))):
                    raise ValueError("Hãy dán giá trị thay cho công thức hoặc ký hiệu mở đầu công thức.")
                if any(ord(character) < 32 for character in raw):
                    raise ValueError("Không nhập ký tự điều khiển hoặc xuống dòng trong ô.")
                if raw:
                    converted = convert(key, raw)
                elif key in REQUIRED:
                    raise ValueError("Cần nhập thông tin.")
            except (ValueError, DecimalException, OverflowError) as exc:
                row_errors.append(issue(row_number, key, str(exc) if isinstance(exc, ValueError) else "Giá trị số ngoài phạm vi."))
            if key in ("display_name", "external_code"):
                row[key] = converted
            else:
                row["inputs"][key] = converted
        if row_errors:
            errors.extend(row_errors)
        else:
            row["fingerprint"] = fingerprint(row["display_name"], row["inputs"])
            parsed.append(row)
    if total == 0:
        errors.append(issue(header_row + 1, "Dữ liệu", "Chưa có dòng hồ sơ để nhập."))
    return parsed, errors, total


def numeric_source_code(code):
    if code and code.isascii() and code.isdecimal() and int(code) <= 2147483647:
        return int(code)
    return None


def duplicates(db, rows):
    codes = {row["external_code"].lower() for row in rows if row["external_code"]}
    fingerprints = {row["fingerprint"] for row in rows}
    source_ids = {value for row in rows if (value := numeric_source_code(row["external_code"])) is not None}
    names = {row["display_name"] for row in rows}
    existing_codes, existing_fingerprints, existing_source_ids = set(), set(), set()
    # SQLite and PostgreSQL both have limits on bound parameters.
    for field, values, destination in (
        (func.lower(CreditCase.external_code), codes, existing_codes),
        (CreditCase.import_fingerprint, fingerprints, existing_fingerprints),
        (CreditCase.source_application_id, source_ids, existing_source_ids),
    ):
        ordered = list(values)
        for offset in range(0, len(ordered), 400):
            destination.update(db.scalars(select(field).where(field.in_(ordered[offset:offset + 400]))))
    ordered = list(names)
    for offset in range(0, len(ordered), 400):
        manual = db.execute(select(CreditCase.display_name, CreditCase.inputs_json).where(
            CreditCase.source.in_(("user_supplied", SOURCE)), CreditCase.display_name.in_(ordered[offset:offset + 400])
        ))
        existing_fingerprints.update(fingerprint(name, inputs) for name, inputs in manual)
    code_counts = Counter(row["external_code"].lower() for row in rows if row["external_code"])
    row_counts = Counter(row["fingerprint"] for row in rows)
    errors = []
    for row in rows:
        code = row["external_code"].lower() if row["external_code"] else None
        if code in existing_codes or numeric_source_code(code) in existing_source_ids:
            errors.append(issue(row["row"], "external_code", "Mã hồ sơ đã có trong hệ thống."))
        elif code_counts[code] > 1:
            errors.append(issue(row["row"], "external_code", "Mã hồ sơ bị lặp trong tệp."))
        elif row["fingerprint"] in existing_fingerprints:
            errors.append(issue(row["row"], "display_name", "Tên và dữ liệu trùng với một hồ sơ đã có."))
        elif row_counts[row["fingerprint"]] > 1:
            errors.append(issue(row["row"], "display_name", "Tên và dữ liệu hồ sơ bị lặp trong tệp."))
    return errors


def validate_rows(rows):
    accepted, errors = [], []
    for offset in range(0, len(rows), VALIDATION_BATCH):
        batch = rows[offset:offset + VALIDATION_BATCH]
        results = request_home_credit("POST", "/validate/batch", [row["inputs"] for row in batch])
        if not isinstance(results, list) or len(results) != len(batch):
            raise AppError("Dịch vụ kiểm tra dữ liệu chưa sẵn sàng. Vui lòng thử lại.", 503)
        for row, result in zip(batch, results):
            if "inputs" in result:
                row["inputs"] = result["inputs"]
                accepted.append(row)
            else:
                for error in result["errors"]:
                    key = next((key for key in COLUMNS if key in error["loc"] or key in error["msg"]), "Dữ liệu")
                    errors.append(issue(row["row"], key, "Giá trị không phù hợp với quy tắc của mô hình."))
    return accepted, errors
