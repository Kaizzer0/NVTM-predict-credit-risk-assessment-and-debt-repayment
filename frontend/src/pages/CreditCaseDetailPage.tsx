import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Loading } from "../components/Loading";
import { CreditCaseForm } from "../components/CreditCaseForm";
import { CasePredictionCard } from "../components/CasePredictionCard";
import {
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
} from "../components/UI";
import { useReadRequest } from "../hooks/useReadRequest";
import type { CreditCase, CasePrediction } from "../creditTypes";
import { formatNumber, pct } from "../utils/format";
import { creditLabel, creditValueLabel, homeCreditAmountNote, modelVersionLabel, paymentDifficultyLabel } from "../utils/creditLabels";
export function CreditCaseDetailPage({
  mode = "loans",
}: {
  mode?: "customers" | "loans" | "assessment";
}) {
  const { id } = useParams();
  const { user } = useAuth();
  const { data, loading, error, run } = useReadRequest<{
    record: CreditCase;
    history: CasePrediction[];
  }>();
  const [record, setRecord] = useState<CreditCase | null>(null);
  const [history, setHistory] = useState<CasePrediction[]>([]);
  const [selected, setSelected] = useState<CasePrediction | null>(null);
  const [focusResult, setFocusResult] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const load = useCallback(
    () =>
      run(async (signal) => {
        const [item, previous] = await Promise.all([
          api.get<CreditCase>(`/api/credit-cases/${id}`, { signal }),
          api.get<CasePrediction[]>(`/api/credit-cases/${id}/predictions`, {
            signal,
          }),
        ]);
        return { record: item.data, history: previous.data };
      }),
    [run, id],
  );
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (data) {
      setRecord(data.record);
      setHistory(data.history);
      setSelected(data.history[0] || null);
      setFocusResult(false);
      setFocusRequest(0);
    }
  }, [data]);
  if (loading) return <Loading />;
  if (error || !record)
    return (
      <ErrorState message={error || "Không tìm thấy hồ sơ"} retry={load} />
    );
  const canWrite = user?.role === "ADMIN" || user?.role === "OFFICER";
  return (
    <div className="space-y-6">
      <Link
        className="text-link text-sm"
        to={mode === "assessment" ? "/risk-assessment" : `/${mode}`}
      >
        ←{" "}
        {mode === "assessment"
          ? "Chọn hồ sơ khác"
          : mode === "customers"
            ? "Danh sách khách hàng"
            : "Danh sách hồ sơ và dự đoán"}
      </Link>
      <PageHeader
        title={record.display_name}
          description={
            record.source_application_id == null
              ? [record.source === "excel_import" ? "Hồ sơ nhập từ Excel hoặc CSV" : "Hồ sơ nhập trực tiếp", record.external_code].filter(Boolean).join(" · ")
              : `Nguồn dữ liệu Home Credit · Mã hồ sơ nguồn: ${record.source_application_id}`
          }
      >
        {mode === "customers" && (
          <Link className="btn-secondary" to={`/loans/${record.id}`}>
            Xem kết quả và lịch sử
          </Link>
        )}
        {mode !== "assessment" && canWrite && (
          <Link className="btn-primary" to={`/risk-assessment/${record.id}`}>
            Đánh giá rủi ro hồ sơ này
          </Link>
        )}
      </PageHeader>
      <CreditCaseSummary record={record} />
      {mode === "assessment" && canWrite && (
        <CreditCaseForm
          key={record.id}
          record={record}
          onSaved={setRecord}
          onPredicted={(prediction) => {
            setSelected(prediction);
            setFocusResult(true);
            setFocusRequest((previous) => previous + 1);
            setHistory((previous) => [prediction, ...previous]);
            setRecord((previous) =>
              previous
                ? { ...previous, latest_prediction: prediction }
                : previous,
            );
          }}
        />
      )}
      {mode !== "customers" &&
        (selected ? (
          <CasePredictionCard
            prediction={selected}
            revision={record.input_revision}
            focusResult={focusResult}
            focusRequest={focusRequest}
          />
        ) : (
          <div className="card">
            <EmptyState
              title="Chưa có dự đoán cho hồ sơ này"
              description={
                mode === "assessment"
                  ? "Kiểm tra thông tin phía trên rồi bấm “Dự đoán và lưu kết quả”."
                  : "Chọn “Đánh giá rủi ro hồ sơ này” để thực hiện dự đoán."
              }
            />
          </div>
        ))}
      {mode !== "customers" && (
        <section className="card space-y-4">
          <h2>Lịch sử dự đoán của {record.display_name}</h2>
          {!history.length ? (
            <EmptyState description="Chưa có lịch sử dự đoán cho hồ sơ này." />
          ) : (
            <DataTable label="Lịch sử dự đoán của hồ sơ">
              <table className="table">
                <caption>Lịch sử dự đoán của {record.display_name}</caption>
                <thead>
                  <tr>
                    <th scope="col">Thời gian dự đoán</th>
                    <th scope="col">Phiên bản dữ liệu đầu vào</th>
                    <th scope="col">Xác suất gặp khó khăn thanh toán</th>
                    <th scope="col">Ngưỡng và nhãn đã lưu</th>
                    <th scope="col">Phiên bản mô hình</th>
                    <th scope="col">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((prediction) => (
                    <tr
                      key={prediction.id}
                      className={
                        selected?.id === prediction.id ? "bg-brand-50" : ""
                      }
                    >
                      <td className="whitespace-nowrap">
                        {new Date(prediction.created_at).toLocaleString(
                          "vi-VN",
                        )}
                      </td>
                      <td>Lần {prediction.input_revision}</td>
                      <td className="font-semibold tabular-nums">
                        {pct(prediction.payment_difficulty_probability)}
                      </td>
                      <td className="min-w-44">
                        <span>{paymentDifficultyLabel(prediction.predicted_payment_difficulty)}</span>
                        <p className="mt-1 text-xs text-muted">Ngưỡng {formatNumber(Number(prediction.classification_threshold), 3)}</p>
                      </td>
                      <td>
                        <strong className="font-medium">{modelVersionLabel(prediction.deployment_number, prediction.algorithm)}</strong>
                        <p className="mt-1 text-xs text-muted">Mã mô hình {prediction.model_version}</p>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="text-link whitespace-nowrap"
                          aria-label={`Xem kết quả đã lưu số ${prediction.id}`}
                          onClick={() => {
                            setSelected(prediction);
                            setFocusResult(true);
                            setFocusRequest((previous) => previous + 1);
                          }}
                        >
                          Xem kết quả #{prediction.id}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DataTable>
          )}
        </section>
      )}
    </div>
  );
}
function CreditCaseSummary({ record }: { record: CreditCase }) {
  return (
    <section className="card space-y-5">
      <h2>Thông tin khách hàng trong hồ sơ</h2>
      <p className="text-sm text-muted">
        {record.source_application_id != null
          ? "Định danh ẩn danh; dữ liệu Home Credit không công bố họ tên thật."
          : "Hồ sơ do người dùng cung cấp; cần xác nhận đúng đơn vị trước khi dự đoán."}
      </p>
      <dl className="detail-grid">
        {[
          "AMT_CREDIT", "AMT_ANNUITY", "NAME_CONTRACT_TYPE",
          "OCCUPATION_TYPE", "DAYS_BIRTH", "DAYS_EMPLOYED",
        ].map((key) => (
          <div key={key}>
            <dt>{creditLabel(key)}</dt>
            <dd>{creditValueLabel(key, record.inputs_json[key])}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted">{homeCreditAmountNote}</p>
      {record.reference_target != null && (
        <div className="info-note">
          Thông tin tham khảo từ hồ sơ gốc:{" "}
          <strong>
            {record.reference_target
              ? "Có khó khăn thanh toán"
              : "Thuộc các trường hợp còn lại"}
          </strong>
          . Đây là thông tin lịch sử, không phải kết quả dự đoán và không dùng
          làm đầu vào dự đoán.
        </div>
      )}
    </section>
  );
}

export function CreditCaseCreateContent() {
  const navigate = useNavigate();
  const [record, setRecord] = useState<CreditCase | undefined>();
  return (
    <CreditCaseForm
      record={record}
      onSaved={setRecord}
      onPredicted={(prediction) => navigate(`/loans/${prediction.case_id}`)}
    />
  );
}
export function CreditCaseCreatePage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Thêm hồ sơ khách hàng"
        description="Cung cấp thông tin hồ sơ để đánh giá rủi ro gặp khó khăn thanh toán."
      />
      <CreditCaseCreateContent />
    </div>
  );
}
