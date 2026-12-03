import { useEffect, useRef } from "react";
import type { CasePrediction } from "../creditTypes";
import { formatNumber, pct } from "../utils/format";
import { creditLabel, creditValueLabel, homeCreditAmountNote, modelVersionLabel, paymentDifficultyLabel } from "../utils/creditLabels";
export function CasePredictionCard({
  prediction,
  revision,
  focusResult = false,
  focusRequest = 0,
}: {
  prediction: CasePrediction;
  revision?: number;
  focusResult?: boolean;
  focusRequest?: number;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusResult) {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [prediction.id, focusResult, focusRequest]);
  const stale = revision != null && prediction.input_revision !== revision;
  return (
    <section className="card space-y-5" aria-label="Kết quả dự đoán đã lưu">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 ref={heading} tabIndex={-1}>
          Kết quả đã lưu #{prediction.id}
        </h2>
        <span className="badge">
          Phiên bản dữ liệu đầu vào {prediction.input_revision}
        </span>
      </div>
      {stale && (
        <p
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"
        >
          Đầu vào đã thay đổi sau lần dự đoán này. Hãy dự đoán lại để có kết quả
          cho phiên bản hiện tại.
        </p>
      )}
      <div className="rounded-lg bg-brand-50 p-4 sm:p-5">
        <p className="text-sm font-medium text-brand-900">
          Xác suất gặp khó khăn thanh toán
        </p>
        <p className="mt-2 text-4xl font-semibold tabular-nums text-brand-700">
          {pct(prediction.payment_difficulty_probability)}
        </p>
        <p className="mt-3 text-sm text-brand-900">
          Ngưỡng đã dùng {formatNumber(Number(prediction.classification_threshold), 3)}{" · "}
          <strong>{paymentDifficultyLabel(prediction.predicted_payment_difficulty)}</strong>
        </p>
      </div>
      <p className="text-sm text-muted">
        {prediction.response_json.probability_calibrated
          ? "Xác suất đã được hiệu chỉnh trên tập huấn luyện."
          : "Xác suất của lần dự đoán này chưa được hiệu chỉnh."}{" "}
        Mô hình gán lớp 1 khi xác suất đạt hoặc vượt ngưỡng, và gán lớp 0 khi xác suất thấp hơn ngưỡng.
        Nhóm rủi ro thấp, trung bình và cao cần được xác nhận riêng.
      </p>
      <dl className="detail-grid">
        <div>
          <dt>Điểm hồ sơ minh họa</dt>
          <dd>{formatNumber(Number(prediction.credit_score), 2)} / 850</dd>
        </div>
        <div>
          <dt>Phiên bản mô hình</dt>
          <dd>
            <strong className="font-medium">{modelVersionLabel(prediction.deployment_number, prediction.algorithm)}</strong>
            <p className="mt-1 text-xs text-muted">Mã mô hình {prediction.model_version}</p>
            <p className="mt-1 text-xs text-muted">{prediction.data_source}</p>
          </dd>
        </div>
        <div>
          <dt>Ngày dự đoán</dt>
          <dd>{new Date(prediction.created_at).toLocaleString("vi-VN")}</dd>
        </div>
        <div>
          <dt>Thông tin còn thiếu</dt>
          <dd>
            {prediction.response_json.imputed_features
              ?.map((key) => creditLabel(key))
              .join(", ") || "Không có"}
          </dd>
        </div>
      </dl>
      <details className="border-t border-line pt-4">
        <summary className="cursor-pointer py-2 text-sm font-semibold text-brand-600">
          Xem thông tin đã dùng để dự đoán
        </summary>
        <p className="text-sm text-muted">{homeCreditAmountNote}</p>
        <dl className="detail-grid mt-4">
          {Object.entries(prediction.inputs_snapshot)
            .filter(([key]) => key !== "amount_unit")
            .map(([key, value]) => (
              <div key={key}>
                <dt>{creditLabel(key)}</dt>
                <dd>{creditValueLabel(key, value)}</dd>
              </div>
            ))}
        </dl>
      </details>
    </section>
  );
}
