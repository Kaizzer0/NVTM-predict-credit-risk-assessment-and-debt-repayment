import { isAxiosError } from "axios";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, Legend, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, errorMessage } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Loading } from "../components/Loading";
import { DataTable, EmptyState, ErrorState, PageHeader } from "../components/UI";
import { useReadRequest } from "../hooks/useReadRequest";
import type { ModelInfo, ServingModel, ThresholdMetrics } from "../types";
import { modelLabels } from "../utils/creditLabels";
import { formatNumber } from "../utils/format";

const modelStatuses: Record<string, string> = {
  ACTIVE: "Đang phục vụ",
  HISTORICAL: "Đã lưu",
  ARCHIVED: "Đã lưu trữ",
};
const metrics = {
  ap: ["Average Precision (AP)", "Tổng hợp precision theo các mức recall."],
  roc_auc: ["ROC-AUC", "Khả năng xếp hồ sơ gặp khó khăn thanh toán cao hơn hồ sơ thuộc nhóm còn lại."],
  accuracy: ["Độ chính xác", "Tỷ lệ hồ sơ được phân loại đúng."],
  precision: ["Precision", "Trong số hồ sơ được dự đoán gặp khó khăn, bao nhiêu thực sự thuộc nhóm này."],
  recall: ["Recall", "Trong số hồ sơ thực sự gặp khó khăn, bao nhiêu được mô hình phát hiện."],
  f1: ["F1", "Trung bình điều hòa của precision và recall."],
  f2: ["F2", "Điểm tổng hợp ưu tiên recall để giảm bỏ sót."],
  specificity: ["Specificity", "Tỷ lệ phân loại đúng trong số hồ sơ thực tế thuộc lớp 0."],
} as const;

const trainingStatusLabels = {
  idle: "Chưa có lượt huấn luyện trong phiên này.",
  running: "Đang huấn luyện mô hình.",
  failed: "Huấn luyện không thành công.",
  succeeded: "Đã đánh giá và kích hoạt phiên bản mô hình.",
};

interface TrainingStatus {
  status: "idle" | "running" | "failed" | "succeeded";
  enabled: boolean;
  version: string | null;
  message: string | null;
  completed_folds: number;
}

const thresholdSeries = [
  { key: "precision", name: "Precision", color: "#2563eb" },
  { key: "recall", name: "Recall", color: "#047857" },
  { key: "f1", name: "F1", color: "#a21caf" },
  { key: "f2", name: "F2", color: "#b45309" },
] as const;

type ThresholdPoint = Pick<ThresholdMetrics, "threshold" | "precision" | "recall" | "f1" | "f2">;

interface Curves {
  version: string;
  pr: { recall: number[]; precision: number[] };
  roc: { fpr: number[]; tpr: number[] };
  thresholds?: ThresholdPoint[];
}

function EvaluationCurve({ title, xLabel, yLabel, xValues, yValues, selected }: {
  title: string; xLabel: string; yLabel: string; xValues: number[]; yValues: number[];
  selected?: { x: number; y: number };
}) {
  const points = xValues.map((x, index) => ({ x, y: yValues[index] }));
  return (
    <figure className="min-w-0">
      <figcaption className="mb-2 font-semibold">{title}</figcaption>
      <ResponsiveContainer width="100%" height={240}>
        <LineChart data={points} margin={{ bottom: 24, right: 18 }}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis type="number" dataKey="x" domain={[0, 1]} tickFormatter={formatNumberTick} label={{ value: xLabel, position: "insideBottom", offset: -14 }} />
          <YAxis type="number" domain={[0, 1]} tickFormatter={formatNumberTick} label={{ value: yLabel, angle: -90, position: "insideLeft" }} />
          <Tooltip labelFormatter={(value) => `${xLabel} ${formatNumber(Number(value), 4)}`} formatter={(value) => [formatNumber(Number(value), 4), yLabel]} />
          <Line type="linear" dataKey="y" dot={false} stroke="#2563eb" isAnimationActive={false} />
          {selected && <ReferenceDot x={selected.x} y={selected.y} r={6} fill="#b45309" stroke="white" strokeWidth={2} />}
        </LineChart>
      </ResponsiveContainer>
    </figure>
  );
}

function ThresholdCurve({ points, threshold }: { points: ThresholdPoint[]; threshold: number }) {
  const selected = points.find((point) => point.threshold === threshold);
  return (
    <figure className="min-w-0">
      <figcaption className="mb-2 font-semibold">Precision, Recall, F1 và F2 theo ngưỡng</figcaption>
      <p className="mb-2 text-sm text-muted">
        Xác suất ngoài fold trên Training · Ngưỡng F2 được chọn {formatNumber(threshold, 3)}
        {selected && <> · F2 tại ngưỡng này {formatNumber(selected.f2, 4)}</>}
      </p>
      <ResponsiveContainer width="100%" height={280}>
        <LineChart data={points} margin={{ bottom: 12, right: 18 }}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis type="number" dataKey="threshold" domain={[0.01, 0.99]} tickFormatter={formatNumberTick} />
          <YAxis type="number" domain={[0, 1]} tickFormatter={formatNumberTick} />
          <Tooltip labelFormatter={(value) => "Ngưỡng " + formatNumber(Number(value), 3)} formatter={(value) => formatNumber(Number(value), 4)} />
          <Legend />
          {thresholdSeries.map(({ key, name, color }) =>
            <Line key={key} dataKey={key} name={name} stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} />
          )}
          <ReferenceLine x={threshold} stroke="#92400e" strokeDasharray="5 4" />
          {selected && <ReferenceDot x={threshold} y={selected.f2} r={6} fill="#b45309" stroke="white" strokeWidth={2} />}
        </LineChart>
      </ResponsiveContainer>
    </figure>
  );
}

function ThresholdComparison({ comparison }: { comparison: NonNullable<ServingModel["test_metrics"]["threshold_comparison"]> }) {
  const columns = [
    { key: "baseline", label: "Ngưỡng " + formatNumber(comparison.baseline.threshold) },
    { key: "optimal_f1", label: "Tối ưu F1" },
    { key: "optimal_f2", label: "Tối ưu F2 · Đang dùng" },
  ] as const;
  const rows: { label: string; value: (point: ThresholdMetrics) => string }[] = [
    { label: "Ngưỡng", value: (point) => formatNumber(point.threshold, 3) },
    ...(["accuracy", "precision", "recall", "f1", "f2", "specificity"] as const).map((key) => ({
      label: metrics[key][0], value: (point: ThresholdMetrics) => formatNumber(point[key], 6),
    })),
    { label: "TP · Phát hiện đúng", value: (point) => formatNumber(point.confusion_matrix[1][1]) },
    { label: "TN · Phân loại đúng lớp 0", value: (point) => formatNumber(point.confusion_matrix[0][0]) },
    { label: "FP · Cảnh báo nhầm", value: (point) => formatNumber(point.confusion_matrix[0][1]) },
    { label: "FN · Bỏ sót", value: (point) => formatNumber(point.confusion_matrix[1][0]) },
    { label: "Tỷ lệ cảnh báo trên toàn bộ hồ sơ", value: (point) => formatNumber(point.alert_rate * 100, 2) + "%" },
    { label: "Tỷ lệ bị cảnh báo nhầm trong lớp 0", value: (point) => formatNumber(point.false_positive_rate * 100, 2) + "%" },
    { label: "Tỷ lệ cảnh báo nhầm trong số cảnh báo", value: (point) => point.false_discovery_rate == null ? "—" : formatNumber(point.false_discovery_rate * 100, 2) + "%" },
  ];
  return (
    <DataTable label="So sánh các ngưỡng trên tập kiểm thử">
      <table className="table">
        <caption>So sánh các ngưỡng trên cùng xác suất kiểm thử</caption>
        <thead><tr><th scope="col">Chỉ số</th>{columns.map(({ key, label }) => <th key={key} scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.map(({ label, value }) => <tr key={label}>
          <th scope="row" className="normal-case">{label}</th>
          {columns.map(({ key }) => <td key={key} className={key === "optimal_f2" ? "bg-brand-50 font-semibold" : undefined}>{value(comparison[key])}</td>)}
        </tr>)}</tbody>
      </table>
    </DataTable>
  );
}

function formatNumberTick(value: number) {
  return formatNumber(value);
}

export function ModelsPage() {
  const { user } = useAuth();
  const { data, loading, error, run } = useReadRequest<{
    current: ServingModel | null; models: ModelInfo[]; curves: Curves | null;
  }>();
  const [job, setJob] = useState<TrainingStatus | null>(null);
  const [statusError, setStatusError] = useState("");
  const [jobError, setJobError] = useState("");
  const [starting, setStarting] = useState(false);
  const lastActivated = useRef<string | null>(null);
  const load = useCallback(() => run(async (signal) => {
    const [current, models] = await Promise.all([
      api.get<ServingModel>("/api/models/current", { signal }).then((res) => res.data).catch((err) => {
        if (isAxiosError(err) && err.response?.status === 503) return null;
        throw err;
      }),
      api.get<ModelInfo[]>("/api/models", { signal }),
    ]);
    const curves = current ? (await api.get<Curves>("/api/models/current/curves", { signal })).data : null;
    return { current, models: models.data, curves: curves?.version === current?.version ? curves : null };
  }), [run]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function poll() {
      try {
        const { data: status } = await api.get<TrainingStatus>("/api/models/training", { signal: controller.signal });
        if (controller.signal.aborted) return;
        setJob(status);
        setStatusError("");
        if (status.status === "succeeded" && status.version !== lastActivated.current) {
          lastActivated.current = status.version;
          void load();
        }
      } catch (err) {
        if (!controller.signal.aborted) setStatusError(errorMessage(err));
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(poll, 3000);
      }
    }
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [load]);

  async function train() {
    setStarting(true);
    setJobError("");
    try {
      setJob((await api.post<TrainingStatus>("/api/models/training")).data);
    } catch (err) {
      setJobError(errorMessage(err));
    } finally {
      setStarting(false);
    }
  }

  const current = data?.current;
  const test = current?.test_metrics;
  const thresholds = test?.threshold_comparison;
  const selectedTest = thresholds?.optimal_f2;
  const comparison = Object.entries(current?.cv_results.models ?? {}).map(([algorithm, result]) => ({
    name: modelLabels[algorithm] ?? algorithm,
    ap: result.summary.ap_mean,
  }));

  return (
    <div className="space-y-6">
      <PageHeader title="Thông tin mô hình" description="So sánh các thuật toán trên tập huấn luyện và xem kết quả trên tập kiểm thử." />
      <section className="card space-y-3">
        <h2>Huấn luyện Home Credit</h2>
        <p>Decision Tree · Linear SVM · Mạng nơ-ron nhân tạo (ANN)</p>
        {job && <p role="status">
          {trainingStatusLabels[job.status]}
          {job.status === "running" && ` Đã đánh giá ${formatNumber(job.completed_folds)} lượt kiểm định.`}
        </p>}
        {job?.status === "failed" && job.message && user?.role === "ADMIN" && (
          <details className="text-sm text-muted">
            <summary className="cursor-pointer">Chi tiết lỗi huấn luyện</summary>
            <p className="mt-2 whitespace-pre-wrap">{job.message}</p>
          </details>
        )}
        {(jobError || statusError) && <ErrorState message={jobError || statusError} />}
        {user?.role === "ADMIN" && (
          job?.enabled
            ? <button className="btn-primary" disabled={starting || job.status === "running"} onClick={() => void train()}>Bắt đầu huấn luyện</button>
            : job && <p className="text-sm text-muted">Huấn luyện qua giao diện chưa được bật.</p>
        )}
      </section>
      {loading ? <Loading label="Đang tải thông tin mô hình…" /> : error ? <ErrorState message={error} retry={load} /> : (
        <>
          {current && test ? (
            <section className="card space-y-5">
              <h2>Mô hình đang phục vụ</h2>
              <p><strong>{modelLabels[current.algorithm] ?? current.algorithm}</strong> · <span className="text-sm text-muted">{current.version}</span></p>
              <p>{current.training_dataset} · Ngưỡng phân loại {formatNumber(current.classification_threshold)} · Xác suất {current.probability_calibrated ? "đã hiệu chỉnh trên tập huấn luyện" : "chưa hiệu chỉnh"}.</p>
              {current.threshold_optimization && <p className="text-sm text-muted">
                Tiêu chí chọn ngưỡng là {current.threshold_optimization.criterion} trên xác suất ngoài fold đã hiệu chỉnh.
                F2 ưu tiên phát hiện hồ sơ có khó khăn thanh toán và cân nhắc cả cảnh báo nhầm qua precision.
              </p>}
              <h3>Kiểm định chéo trên tập huấn luyện</h3>
              <p className="text-sm text-muted">Mô hình được chọn theo AP trung bình cao nhất qua 5 lượt kiểm định.</p>
              <DataTable label="Kết quả kiểm định chéo qua 5 lượt">
                <table className="table">
                  <thead><tr>
                    <th scope="col">Mô hình</th>
                    {[1, 2, 3, 4, 5].map((fold) => <th key={fold} scope="col">Lượt {fold}</th>)}
                    <th scope="col">AP trung bình</th><th scope="col">Độ lệch chuẩn AP</th><th scope="col">Thời gian huấn luyện (giây)</th>
                  </tr></thead>
                  <tbody>
                    {Object.entries(current.cv_results.models).map(([name, result]) => (
                      <tr key={name}>
                        <th scope="row" className="normal-case">{modelLabels[name] ?? name}</th>
                        {result.folds.map((fold) => <td key={fold.fold}>{formatNumber(fold.ap, 6)}</td>)}
                        <td>{formatNumber(result.summary.ap_mean, 6)}</td>
                        <td>{formatNumber(result.summary.ap_std, 6)}</td>
                        <td>{formatNumber(result.total_fit_seconds, 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DataTable>
              <figure>
                <figcaption className="mb-2 font-semibold">AP trung bình theo mô hình</figcaption>
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={comparison} margin={{ right: 18 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" />
                    <YAxis domain={[0, "auto"]} tickFormatter={formatNumberTick} />
                    <Tooltip formatter={(value) => [formatNumber(Number(value), 6), "AP trung bình"]} />
                    <Bar dataKey="ap" fill="#2563eb" maxBarSize={70} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </figure>
              <h3>{current.test_evaluation_scope === "reused_internal_test_split" ? "Đối chiếu trên tập kiểm thử cũ" : "Tập kiểm thử nội bộ"} · {formatNumber(test.rows)} hồ sơ</h3>
              {thresholds && <ThresholdComparison comparison={thresholds} />}
              <dl className="detail-grid">
                {Object.entries(metrics).map(([key, [label, explanation]]) => {
                  const value = test[key as keyof typeof metrics];
                  return value == null ? null : <div key={key}>
                    <dt>{label}</dt>
                    <dd className="tabular-nums">{formatNumber(value, 6)}</dd>
                    <dd className="mt-1 text-xs text-muted">{explanation}</dd>
                  </div>;
                })}
              </dl>
              {test.recall === 0 && <p className="info-note">
                Ở ngưỡng {formatNumber(current.classification_threshold)}, mô hình bỏ sót toàn bộ hồ sơ thực sự gặp khó khăn thanh toán trong tập kiểm thử.
              </p>}
              <DataTable label="Ma trận nhầm lẫn trên tập kiểm thử">
                <table className="table">
                  <caption>Ma trận nhầm lẫn</caption>
                  <thead><tr><th scope="col">Nhãn thực tế</th><th scope="col">Dự đoán thuộc nhóm còn lại</th><th scope="col">Dự đoán gặp khó khăn</th></tr></thead>
                  <tbody>{test.confusion_matrix.map((row, label) => <tr key={label}>
                    <th scope="row">{label === 1 ? "Gặp khó khăn thanh toán" : "Thuộc nhóm còn lại"}</th><td>{formatNumber(row[0])}</td><td>{formatNumber(row[1])}</td>
                  </tr>)}</tbody>
                </table>
              </DataTable>
              {data.curves && <div className="grid gap-4 lg:grid-cols-2">
                <EvaluationCurve title="Đường Precision–Recall (PR)" xLabel="Recall" yLabel="Precision" xValues={data.curves.pr.recall} yValues={data.curves.pr.precision}
                  selected={selectedTest && { x: selectedTest.recall, y: selectedTest.precision }} />
                <EvaluationCurve title="Đường ROC" xLabel="Tỷ lệ dương tính giả" yLabel="Tỷ lệ dương tính thật" xValues={data.curves.roc.fpr} yValues={data.curves.roc.tpr} />
                {selectedTest && <p className="text-sm text-muted lg:col-span-2">
                  Điểm đánh dấu trên đường PR dùng ngưỡng F2 đã cố định {formatNumber(selectedTest.threshold, 3)}.
                </p>}
              </div>}
              {data.curves?.thresholds && <ThresholdCurve points={data.curves.thresholds} threshold={current.classification_threshold} />}
            </section>
          ) : <EmptyState description="Chưa có phiên bản Home Credit sẵn sàng dự đoán." />}
          <section className="card space-y-4">
            <h2>Lịch sử phiên bản mô hình</h2>
            {!data?.models.length ? <EmptyState description="Chưa có phiên bản nào trong lịch sử mô hình." /> : (
              <DataTable label="Lịch sử phiên bản mô hình">
                <table className="table">
                  <thead><tr>
                    <th scope="col">Tên / Tập dữ liệu</th><th scope="col">Phiên bản</th>
                    <th scope="col">Thuật toán</th><th scope="col">Trạng thái đã lưu</th>
                  </tr></thead>
                  <tbody>{data.models.map((model) => <tr key={model.id}>
                    <td><p className="font-medium">{model.model_name}</p><p className="text-xs text-muted">{model.training_dataset}</p></td>
                    <td>{model.version}</td><td>{modelLabels[model.algorithm] ?? model.algorithm}</td><td><span className="badge">{modelStatuses[model.status] ?? model.status}</span></td>
                  </tr>)}</tbody>
                </table>
              </DataTable>
            )}
          </section>
        </>
      )}
    </div>
  );
}
