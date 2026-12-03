"""Persist server-side jobs and serialize training and activation across workers."""
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
from threading import Lock, Thread
from time import time

from app.config import get_settings
from app.deployments import deployment_state

ROOT = Path(__file__).resolve().parents[1]
logger = logging.getLogger(__name__)
_DATASET_LOCK = Lock()
_dataset_cache = None
START_TIMEOUT = 30
HISTORY_PAGE_SIZE = 30


class OperationInProgress(RuntimeError):
    pass


def artifact_root() -> Path:
    return Path(get_settings().artifact_dir).resolve()


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def connect(root):
    root.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(root / "training_jobs.sqlite3", timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("""CREATE TABLE IF NOT EXISTS jobs (
        version TEXT PRIMARY KEY, requested_by INTEGER, requester_name TEXT,
        status TEXT NOT NULL, phase TEXT NOT NULL, message TEXT,
        queued_at REAL NOT NULL, started_at TEXT, finished_at TEXT,
        completed_folds INTEGER NOT NULL DEFAULT 0, total_folds INTEGER,
        completed_calibration_folds INTEGER NOT NULL DEFAULT 0,
        results_json TEXT, deployment_number INTEGER
    )""")
    db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS one_active_job
                  ON jobs ((1)) WHERE status IN ('queued','running')""")
    return db


@contextmanager
def operation_lock(root):
    """A process-owned lock. The OS releases it even on abrupt termination."""
    root.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(root / "training_operation.sqlite3", timeout=0)) as lock:
        try:
            lock.execute("BEGIN EXCLUSIVE")
        except sqlite3.OperationalError as exc:
            if exc.sqlite_errorcode == sqlite3.SQLITE_BUSY:
                raise OperationInProgress from exc
            raise
        try:
            yield
        finally:
            lock.rollback()


def update(root, version, **fields):
    with closing(connect(root)) as db, db:
        assignments = ", ".join(f"{field} = ?" for field in fields)
        db.execute(f"UPDATE jobs SET {assignments} WHERE version = ?", (*fields.values(), version))


def _finish_interrupted(db, root):
    # Lock order is operation first, jobs database second throughout the worker.
    active = db.execute("SELECT * FROM jobs WHERE status IN ('queued','running')").fetchone()
    if not active or (active["status"] == "queued" and time() - active["queued_at"] < START_TIMEOUT):
        return
    try:
        with operation_lock(root), db:
            # Publication is atomic. A stop directly after publication still counts as success.
            release = next((row for row in deployment_state(root)["deployments"] if row["version"] == active["version"]), None)
            db.execute(
                """UPDATE jobs SET status=?, phase='finished', message=?, finished_at=?, deployment_number=?
                   WHERE version=? AND status IN ('queued','running')""",
                ("succeeded" if release else "failed",
                 "Đã xác minh và kích hoạt mô hình." if release else "Tác vụ bị gián đoạn khi dịch vụ dừng. Hãy thử lại.",
                 now(), release["deployment_number"] if release else None, active["version"]),
            )
    except OperationInProgress:
        pass


def dataset_status():
    from training.train import load_home_credit, resolve_csv

    source = "Home Credit Default Risk / application_train.csv"
    try:
        application = resolve_csv(None, "HOME_CREDIT_APPLICATION_CSV", "application_train.csv")
        folder = None if os.environ.get("HOME_CREDIT_DATA_DIR") else application.parent
        description = resolve_csv(None, "HOME_CREDIT_DESCRIPTION_CSV", "HomeCredit_columns_description.csv", folder)
        key = tuple((path, path.stat().st_mtime_ns, path.stat().st_size) for path in (application, description))
    except OSError:
        return {"source": source, "ready": False, "labeled_rows": None,
                "message": "Đặt application_train.csv và HomeCredit_columns_description.csv trong thư mục HOME_CREDIT_DATA_DIR rồi thử lại."}

    global _dataset_cache
    with _DATASET_LOCK:
        if _dataset_cache is None or _dataset_cache[0] != key:
            try:
                frame, *_ = load_home_credit(application, description, full_audit=False)
                state = {"ready": True, "labeled_rows": len(frame), "message": "Tập dữ liệu có nhãn đã sẵn sàng."}
            except (ValueError, OSError):
                logger.exception("Home Credit dataset is unreadable or invalid")
                state = {"ready": False, "labeled_rows": None,
                         "message": "Kiểm tra hai tệp CSV gốc Home Credit, các cột bắt buộc và nhãn 0/1."}
            _dataset_cache = (key, state)
        return {"source": source, **_dataset_cache[1]}


def public_job(row):
    job = dict(row)
    job.pop("queued_at")
    job["results"] = json.loads(job.pop("results_json") or "{}")
    return job


def status(page=1):
    root = artifact_root()
    with closing(connect(root)) as db:
        _finish_interrupted(db, root)
        job_row = db.execute("SELECT * FROM jobs ORDER BY queued_at DESC LIMIT 1").fetchone()
        total = db.execute("SELECT COUNT(*) FROM jobs").fetchone()[0]
        history = [public_job(row) for row in db.execute(
            "SELECT * FROM jobs ORDER BY queued_at DESC LIMIT ? OFFSET ?",
            (HISTORY_PAGE_SIZE, (page - 1) * HISTORY_PAGE_SIZE),
        )]
    return {
        "status": job_row["status"] if job_row else "idle",
        "job": public_job(job_row) if job_row else None,
        "history": history,
        "history_total": total,
        "dataset": dataset_status(),
        "enabled": bool(get_settings().ml_training_token),
    }


def start(requested_by, requester_name):
    root = artifact_root()
    version = datetime.now(timezone.utc).strftime("home-credit-%Y%m%dT%H%M%S%fZ")
    env = {**os.environ, "PYTHONUTF8": "1", "OPENBLAS_NUM_THREADS": "2", "OMP_NUM_THREADS": "2"}
    with closing(connect(root)) as db:
        _finish_interrupted(db, root)
        try:
            with db:
                db.execute(
                    """INSERT INTO jobs (version, requested_by, requester_name, status, phase, queued_at, message)
                       VALUES (?, ?, ?, 'queued', 'loading', ?, ?)""",
                    (version, requested_by, requester_name, time(), "Đang chuẩn bị lượt huấn luyện."),
                )
                row = db.execute("SELECT * FROM jobs WHERE version=?", (version,)).fetchone()
                worker = subprocess.Popen(
                    [sys.executable, "-m", "app.training_jobs", version, str(root)], cwd=ROOT,
                    env=env, stdin=subprocess.DEVNULL, close_fds=True,
                )
                Thread(target=worker.wait, daemon=True).start()
        except sqlite3.IntegrityError as exc:
            raise OperationInProgress from exc
        except OSError:
            logger.exception("Could not launch Home Credit training")
            with db:
                db.execute(
                    """INSERT INTO jobs (version, requested_by, requester_name, status, phase, queued_at, finished_at, message)
                       VALUES (?, ?, ?, 'failed', 'finished', ?, ?, ?)""",
                    (version, requested_by, requester_name, time(), now(), "Không thể khởi động tiến trình huấn luyện."),
                )
            row = db.execute("SELECT * FROM jobs WHERE version=?", (version,)).fetchone()
    return public_job(row)


def run_job(root, version):
    try:
        with operation_lock(root), closing(connect(root)) as db:
            with db:
                claimed = db.execute(
                    "UPDATE jobs SET status='running', started_at=? WHERE version=? AND status='queued'", (now(), version)
                )
            if not claimed.rowcount:
                return
            _train_and_activate(root, version)
    except OperationInProgress:
        update(root, version, status="failed", phase="finished", finished_at=now(),
               message="Đang có thao tác kích hoạt mô hình. Hãy thử lại.")


def _train_and_activate(root, version):
    phase = "loading"
    folds = calibration_folds = 0
    results = {}

    def progress(message):
        nonlocal phase, folds, calibration_folds
        cv = re.fullmatch(r"CV (\w+) config (\d+)/(\d+) fold (\d+)/5 AP=([0-9.]+)", message)
        if cv:
            algorithm, config, _, fold, ap = cv.groups()
            scores = results.setdefault(algorithm, {}).setdefault(config, [])
            scores.append(float(ap))
            folds += 1
            phase = "cross_validation"
            update(root, version, phase=phase, completed_folds=folds, results_json=json.dumps(results))
        elif message.startswith("Threshold OOF"):
            calibration_folds += 1
            phase = "calibration"
            update(root, version, phase=phase, completed_calibration_folds=calibration_folds)
        elif message.startswith("Selection locked"):
            phase = "refit"
            update(root, version, phase=phase)
        elif message.startswith("Evaluating frozen"):
            phase = "test"
            update(root, version, phase=phase)

    try:
        from training.train import CONFIGURATIONS, load_home_credit, train_version
        from training.activate import verify_and_activate

        update(root, version, message=None)
        frame, *_ = load_home_credit(full_audit=False)
        update(root, version, total_folds=5 * sum(map(len, CONFIGURATIONS.values())))
        info = train_version(frame, version, root, progress=progress)
        results = {
            name: {"mean_ap": result["summary"]["ap_mean"], "mean_roc_auc": result["summary"]["roc_auc_mean"]}
            for name, result in info["cv_results"]["models"].items()
        }
        phase = "verification"
        update(root, version, phase=phase, results_json=json.dumps(results))
        report = verify_and_activate(version, root, lock_held=True)
    except Exception as exc:
        logger.exception("Training %s failed during %s", version, phase)
        reason = {
            "loading": "Không đọc hoặc xác thực được tập dữ liệu Home Credit.",
            "cross_validation": "Lỗi khi kiểm định chéo các thuật toán.",
            "calibration": "Lỗi khi hiệu chỉnh xác suất hoặc chọn ngưỡng.",
            "refit": "Lỗi khi huấn luyện lại mô hình đã chọn.",
            "test": "Lỗi khi đánh giá trên tập kiểm thử hoặc lưu kết quả.",
            "verification": "Artifact không thể được xác minh hoặc kích hoạt.",
        }[phase]
        if isinstance(exc, PermissionError):
            reason += " Kiểm tra quyền ghi vào thư mục lưu mô hình."
        update(root, version, status="failed", message=reason, finished_at=now())
    else:
        update(root, version, status="succeeded", phase="finished", message="Đã xác minh và kích hoạt mô hình.",
               deployment_number=report["deployment_number"], finished_at=now())


def activate_saved(version):
    # Run existing verification in isolation from the service's inference bundle.
    root = artifact_root()
    with closing(connect(root)) as db:
        _finish_interrupted(db, root)
        if db.execute("SELECT 1 FROM jobs WHERE status IN ('queued','running')").fetchone():
            raise OperationInProgress
    if not any(row["version"] == version for row in deployment_state(root)["deployments"]):
        raise FileNotFoundError(version)
    result = subprocess.run(
        [sys.executable, "-m", "training.activate", "--version", version, "--artifact-root", str(root)],
        cwd=ROOT, capture_output=True, encoding="utf-8", env={**os.environ, "PYTHONUTF8": "1"},
    )
    if result.returncode:
        logger.error("Activation %s failed: %s", version, result.stderr[-2500:])
        if result.returncode == 3:
            raise OperationInProgress
        raise ValueError("Không thể xác minh phiên bản đã lưu. Kiểm tra artifact trong thư mục mô hình.")
    return json.loads(result.stdout)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    run_job(Path(sys.argv[2]), sys.argv[1])
