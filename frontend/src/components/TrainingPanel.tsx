import { useEffect, useState } from "react";
import { api, errorMessage } from "../api/client";
import { modelLabels } from "../utils/creditLabels";
import { formatNumber } from "../utils/format";
import { Pager } from "./Pager";
import { DataTable, ErrorState } from "./UI";

const phases: Record<string, string> = {
  loading: "Đang chuẩn bị dữ liệu",
  cross_validation: "Đang kiểm định chéo các thuật toán",
  calibration: "Đang hiệu chỉnh xác suất và chọn ngưỡng F2",
  refit: "Đã khóa mô hình và ngưỡng. Đang huấn luyện lại",
  test: "Đang đánh giá trên tập kiểm thử đối chiếu",
  verification: "Đang xác minh và kích hoạt mô hình",
  finished: "Đã hoàn tất",
};

interface Job {
  status: "queued" | "running" | "failed" | "succeeded";
  version: string;
  phase: string;
  started_at: string | null;
  finished_at: string | null;
  message: string | null;
  requester_name: string | null;
  deployment_number: number | null;
  completed_folds: number;
  total_folds: number | null;
  completed_calibration_folds: number;
  results: Record<string, { mean_ap: number; mean_roc_auc: number } | Record<string, number[]>>;
}

interface TrainingStatus {
  enabled: boolean;
  job: Job | null;
  history: Job[];
  history_total: number;
  dataset: { source: string; ready: boolean; labeled_rows: number | null; message: string };
}

function jobLabel(job: Job) {
  if (job.status === "queued") return "Đang chờ tiến trình huấn luyện";
  if (job.status === "failed") return "Huấn luyện thất bại";
  if (job.status === "succeeded") return `Đã kích hoạt Phiên bản ${job.deployment_number}`;
  return phases[job.phase];
}

function elapsed(job: Job) {
  if (!job.started_at) return "—";
  const ended = job.finished_at ? Date.parse(job.finished_at) : Date.now();
  const seconds = Math.max(0, Math.floor((ended - Date.parse(job.started_at)) / 1000));
  return `${Math.floor(seconds / 60)} phút ${seconds % 60} giây`;
}

export function TrainingPanel({ onActivated, onBusy }: {
  onActivated: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const [status, setStatus] = useState<TrainingStatus | null>(null);
  const [submittedJob, setSubmittedJob] = useState<Job | null>(null);
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [starting, setStarting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const latest = submittedJob ?? status?.job;
  const busy = starting || latest?.status === "queued" || latest?.status === "running";

  useEffect(() => { onBusy(busy); }, [busy, onBusy]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    let lastVersion: string | undefined;
    async function poll() {
      try {
        const { data } = await api.get<TrainingStatus>("/api/models/training", { signal: controller.signal, params: { page: historyPage } });
        if (controller.signal.aborted) return;
        setStatus(data);
        setSubmittedJob((previous) => previous?.version === data.job?.version ? null : previous);
        setPollError("");
        if (data.job?.status === "succeeded" && data.job.version !== lastVersion) {
          lastVersion = data.job.version;
          onActivated();
        }
      } catch (requestError) {
        if (!controller.signal.aborted) setPollError(errorMessage(requestError));
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(poll, 2500);
      }
    }
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [onActivated, historyPage]);

  async function start() {
    setConfirm(false);
    setSelected(null);
    setHistoryPage(1);
    setStarting(true);
    setError("");
    try {
      setSubmittedJob((await api.post<Job>("/api/models/training")).data);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setStarting(false);
    }
  }

  const job = status?.history.find((item) => item.version === selected) ?? latest;
  const results = Object.entries(job?.results ?? {}).flatMap<{ algorithm: string; ap: number; auc: number | null }>(([algorithm, values]) => {
    if (typeof values.mean_ap === "number" && typeof values.mean_roc_auc === "number") {
      return [{ algorithm, ap: values.mean_ap, auc: values.mean_roc_auc }];
    }
    const complete = Object.values(values).filter((scores): scores is number[] => Array.isArray(scores) && scores.length === 5);
    return complete.length
      ? [{ algorithm, ap: Math.max(...complete.map((scores) => scores.reduce((sum, score) => sum + score, 0) / scores.length)), auc: null }]
      : [];
  });

  return <section className="card space-y-4">
    <h2>Huấn luyện Home Credit</h2>
    {status?.dataset && <dl className="detail-grid">
      <div><dt>Nguồn dữ liệu huấn luyện</dt><dd>{status.dataset.source}</dd></div>
      <div><dt>Hồ sơ có nhãn</dt><dd>{status.dataset.labeled_rows == null ? "Chưa xác định" : formatNumber(status.dataset.labeled_rows)}</dd></div>
      <div><dt>Trạng thái tập dữ liệu</dt><dd>{status.dataset.ready ? "Sẵn sàng" : "Chưa sẵn sàng"}</dd></div>
    </dl>}
    {status && !status.dataset.ready && <p className="info-note">{status.dataset.message}</p>}
    <div className="actions">
      <button type="button" className="btn-primary" disabled={!status?.enabled || !status.dataset.ready || busy}
        onClick={() => setConfirm(true)}>Bắt đầu huấn luyện</button>
    </div>
    {confirm && <div className="rounded-lg border border-line p-4 space-y-3" role="group" aria-label="Xác nhận huấn luyện">
      <p>Huấn luyện ba thuật toán bằng tập Home Credit có nhãn. Hệ thống tiếp tục phục vụ dự đoán và kích hoạt mô hình sau khi xác minh thành công.</p>
      <div className="actions">
        <button type="button" className="btn-primary" onClick={() => void start()}>Xác nhận huấn luyện</button>
        <button type="button" className="btn-secondary" onClick={() => setConfirm(false)}>Hủy</button>
      </div>
    </div>}
    {(error || pollError) && <ErrorState message={error || pollError} />}
    {!job && status && <p>Chưa có lượt huấn luyện được ghi nhận.</p>}
    {job && <div className="space-y-3">
      <h3>{selected ? "Chi tiết lượt huấn luyện đã chọn" : "Lượt huấn luyện gần nhất"}</h3>
      <p role="status"><strong>{jobLabel(job)}</strong>{job.status === "failed" && job.message && ` · ${job.message}`}</p>
      <p className="text-sm text-muted">Bắt đầu {job.started_at ? new Date(job.started_at).toLocaleString("vi-VN") : "—"} · Đã chạy {elapsed(job)}</p>
      {job.total_folds != null && <p>Kiểm định chéo đã hoàn thành {job.completed_folds}/{job.total_folds} lượt</p>}
      {job.completed_calibration_folds > 0 && <p>Hiệu chỉnh ngoài fold đã hoàn thành {job.completed_calibration_folds}/5 lượt</p>}
      {!!results.length && <DataTable label="Kết quả thuật toán của lượt huấn luyện">
        <table className="table">
          <thead><tr><th scope="col">Thuật toán</th><th scope="col">AP trung bình</th><th scope="col">ROC-AUC trung bình</th></tr></thead>
          <tbody>{results.map(({ algorithm, ap, auc }) => <tr key={algorithm}><th scope="row">{modelLabels[algorithm] ?? algorithm}</th>
            <td>{formatNumber(ap, 6)}</td><td>{auc == null ? "Đang tổng hợp" : formatNumber(auc, 6)}</td></tr>)}</tbody>
        </table>
      </DataTable>}
    </div>}
    {!!status?.history.length && <details className="border-t border-line pt-3">
      <summary className="cursor-pointer font-semibold">Lịch sử huấn luyện</summary>
      <DataTable label="Lịch sử huấn luyện">
        <table className="table mt-2">
          <thead><tr><th scope="col">Bắt đầu</th><th scope="col">Người thực hiện</th><th scope="col">Kết quả</th><th scope="col">Thao tác</th></tr></thead>
          <tbody>{status.history.map((item) => <tr key={item.version}>
            <td>{item.started_at ? new Date(item.started_at).toLocaleString("vi-VN") : "—"}</td>
            <td>{item.requester_name ?? "—"}</td><td>{jobLabel(item)}</td>
            <td><button type="button" className="text-link" onClick={() => setSelected(item.version)}>Xem chi tiết</button></td>
          </tr>)}</tbody>
        </table>
      </DataTable>
      <Pager page={historyPage} pageSize={30} total={status.history_total ?? status.history.length} onPage={(page) => {
        setSelected(null);
        setHistoryPage(page);
      }} />
    </details>}
  </section>;
}
