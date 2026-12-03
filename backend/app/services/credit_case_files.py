"""Read only the values of a bounded CSV or Office Open XML worksheet."""
import csv
from io import BytesIO, StringIO
from pathlib import PurePosixPath
import re
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile

from app.core.exceptions import AppError

MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_ROWS = 5000
SHEET = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"


def file_error(message):
    return AppError(message, 422, "INVALID_IMPORT_FILE")


def xml(archive, name):
    # Excel uses UTF-8 in these parts. Reject DTD/entity definitions before parsing.
    data = archive.read(name).decode("utf-8-sig")
    if re.search(r"<!\s*(?:DOCTYPE|ENTITY)|\x00", data, re.IGNORECASE):
        raise file_error("Tệp Excel chứa nội dung XML không được hỗ trợ.")
    return ElementTree.fromstring(data)


def sheet_path(archive):
    sheets = xml(archive, "xl/workbook.xml").findall(f"{SHEET}sheets/{SHEET}sheet")
    sheet = next((item for item in sheets if item.get("name") == "Hồ sơ"), None)
    if sheet is None:
        if not sheets:
            raise file_error("Tệp Excel chưa có trang tính hồ sơ.")
        sheet = sheets[0]
    workbook_relationships = xml(archive, "xl/_rels/workbook.xml.rels")
    for relationship in workbook_relationships:
        if relationship.get("Id") != sheet.get(REL):
            continue
        target = relationship.attrib["Target"]
        path = PurePosixPath(target.lstrip("/") if target.startswith("/") else f"xl/{target}")
        if ".." in path.parts or not str(path).startswith("xl/worksheets/"):
            break
        if relationship.get("TargetMode") != "External":
            return str(path)
    raise file_error("Không tìm thấy nội dung của trang tính hồ sơ.")


def string_value(node):
    return "".join(part.text or "" for part in node.iter(f"{SHEET}t"))


def date_styles(archive):
    if "xl/styles.xml" not in archive.namelist():
        return set()
    styles = xml(archive, "xl/styles.xml")
    formats = set(range(14, 23)) | set(range(27, 37)) | set(range(45, 48)) | set(range(50, 59))
    for fmt in styles.findall(f"{SHEET}numFmts/{SHEET}numFmt"):
        text = re.sub(r'".*?"|\\.|\[(?![hms]+\]).*?\]', "", fmt.get("formatCode", "").lower())
        if re.search(r"[ymdhs]", text):
            formats.add(int(fmt.attrib["numFmtId"]))
    return {index for index, item in enumerate(styles.findall(f"{SHEET}cellXfs/{SHEET}xf"))
            if int(item.get("numFmtId", "0")) in formats}


def cell_value(cell, shared, dates):
    kind = cell.get("t", "n")
    value = cell.findtext(f"{SHEET}v")
    if kind == "inlineStr":
        return string_value(cell)
    if kind == "s":
        index = int(value)
        if index < 0:
            raise ValueError("Invalid shared string")
        return shared[index]
    if kind in ("e", "b", "d") or (kind == "n" and int(cell.get("s", "0")) in dates):
        return None if value is None else InvalidCell("Cần nhập văn bản hoặc số hợp lệ.")
    return value


class InvalidCell:
    def __init__(self, reason):
        self.reason = reason


def xlsx_rows(data):
    try:
        with ZipFile(BytesIO(data)) as archive:
            members = archive.infolist()
            names = archive.namelist()
            if len(members) > 160 or sum(item.file_size for item in members) > 36 * 1024 * 1024:
                raise file_error("Nội dung giải nén của tệp Excel vượt giới hạn.")
            if len(set(names)) != len(names) or any(item.flag_bits & 1 for item in members):
                raise file_error("Tệp Excel được mã hóa hoặc có cấu trúc không hợp lệ.")
            if any("vbaproject" in name.lower() or "/externallinks/" in name.lower() for name in names):
                raise file_error("Hãy lưu tệp Excel không có macro hoặc liên kết bên ngoài.")
            shared = [string_value(item) for item in xml(archive, "xl/sharedStrings.xml")] if "xl/sharedStrings.xml" in names else []
            dates = date_styles(archive)
            sheet = xml(archive, sheet_path(archive))
            previous = 0
            for row in sheet.findall(f"{SHEET}sheetData/{SHEET}row"):
                number = int(row.attrib["r"])
                if not previous < number <= 1048576:
                    raise ValueError("Invalid worksheet row")
                previous = number
                values = []
                for cell in row.findall(f"{SHEET}c"):
                    ref = re.fullmatch(r"([A-Z]{1,3})([1-9][0-9]{0,6})", cell.attrib["r"])
                    if not ref or int(ref[2]) != number:
                        raise ValueError("Invalid worksheet cell")
                    column = 0
                    for char in ref[1]:
                        column = column * 26 + ord(char) - ord("A") + 1
                    if cell.find(f"{SHEET}f") is not None:
                        value = InvalidCell("Hãy dán giá trị thay cho công thức Excel.")
                    else:
                        value = cell_value(cell, shared, dates)
                    if value is None:
                        continue
                    if column > 32:
                        raise file_error("Tệp Excel có dữ liệu ngoài các cột của mẫu.")
                    values.extend([None] * (column - len(values)))
                    if values[column - 1] is not None:
                        raise ValueError("Duplicate worksheet cell")
                    values[column - 1] = value
                yield number, values
    except (BadZipFile, ValueError, IndexError, KeyError, TypeError, OSError, RuntimeError,
            NotImplementedError, ElementTree.ParseError) as exc:
        raise file_error("Tệp .xlsx không hợp lệ. Hãy mở và lưu lại bằng Excel.") from exc


def csv_rows(data):
    try:
        content = data.decode("utf-8-sig")
        if "\x00" in content:
            raise file_error("Tệp CSV có ký tự không hợp lệ.")
        header = content.split("\n", 1)[0]
        try:
            dialect = csv.Sniffer().sniff(header, delimiters=",;\t")
        except csv.Error:
            dialect = "excel"
        reader = csv.reader(StringIO(content, newline=""), dialect, strict=True)
        line = 1
        for row in reader:
            yield line, row
            line = reader.line_num + 1
    except (UnicodeError, csv.Error) as exc:
        raise file_error("Không đọc được CSV. Hãy lưu dưới dạng CSV UTF-8 và kiểm tra dấu phân cách.") from exc
