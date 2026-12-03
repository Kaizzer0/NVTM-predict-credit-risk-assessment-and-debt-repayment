import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Pager } from "../components/Pager";
import { Loading } from "../components/Loading";
import { CreditCaseImportDialog } from "../components/CreditCaseImportDialog";
import {
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  SearchInput,
} from "../components/UI";
import { useReadRequest } from "../hooks/useReadRequest";
import { pct } from "../utils/format";
import { creditValueLabel, modelVersionLabel } from "../utils/creditLabels";
import type { Paginated } from "../types";
import type { CreditCase } from "../creditTypes";
export function CreditCaseListPage({
  mode = "customers",
}: {
  mode?: "customers" | "loans";
}) {
  const customers = mode === "customers";
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [applied, setApplied] = useState({ q: "", status: "", page: 1, newest: false });
  const [importOpen, setImportOpen] = useState(false);
  const submitted = useRef("");
  const { data, loading, error, run } = useReadRequest<Paginated<CreditCase>>();
  const load = useCallback(
    (next = 1, query = applied.q, predicted = applied.status, newest = applied.newest) => {
      setApplied({ q: query, status: predicted, page: next, newest });
      return run(
        async (signal) =>
          (
            await api.get<Paginated<CreditCase>>("/api/credit-cases", {
              signal,
              params: {
                page: next,
                page_size: 10,
                q: query || undefined,
                predicted: predicted || undefined,
                newest: newest || undefined,
              },
            })
          ).data,
      );
    },
    [applied.q, applied.status, applied.newest, run],
  );
  useEffect(() => {
    void run(
      async (signal) =>
        (
          await api.get<Paginated<CreditCase>>("/api/credit-cases", {
            signal,
            params: {
              page: 1,
              page_size: 10,
              q: undefined,
              predicted: undefined,
            },
          })
        ).data,
    );
  }, [run, mode]);
  const canWrite = user?.role === "ADMIN" || user?.role === "OFFICER";
  return (
    <div className="space-y-6">
      <PageHeader
        title={customers ? "Khách hàng" : "Hồ sơ và dự đoán"}
        description={
          customers
            ? "Tra cứu hồ sơ Home Credit đã ẩn danh và hồ sơ khách hàng do người dùng bổ sung."
            : "Theo dõi kết quả mới nhất và lọc hồ sơ theo trạng thái dự đoán."
        }
      >
        {canWrite && <>
          <Link className="btn-primary" to={customers ? "/customers/new" : "/risk-assessment"}>
            {customers ? "+ Thêm hồ sơ khách hàng" : "Đánh giá rủi ro"}
          </Link>
          {customers && <button type="button" className="btn-secondary" onClick={() => setImportOpen(true)}>Nhập hồ sơ từ Excel</button>}
        </>}
      </PageHeader>
      {importOpen && <CreditCaseImportDialog onClose={() => setImportOpen(false)} onImported={() => {
        setQ("");
        setStatus("");
        void load(1, "", "", true);
      }} />}
      <section className="card space-y-5" aria-label="Tra cứu hồ sơ">
        <form
          className="toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            const key = JSON.stringify([q, status]);
            if (loading && submitted.current === key) return;
            submitted.current = key;
            void load(1, q, status);
          }}
        >
          <SearchInput
            label="Tên hoặc mã hồ sơ nguồn"
            placeholder="Nhập tên hoặc mã để tìm kiếm"
            value={q}
            onChange={(event) => setQ(event.target.value)}
          />
          {!customers && (
            <div className="w-full sm:w-48">
              <label
                htmlFor="prediction-status"
                className="field-label mb-2 block"
              >
                Trạng thái dự đoán
              </label>
              <select
                id="prediction-status"
                className="input"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="">Tất cả trạng thái</option>
                <option value="true">Đã có dự đoán</option>
                <option value="false">Chưa dự đoán</option>
              </select>
            </div>
          )}
          <button className="btn-secondary">Tìm kiếm</button>
        </form>
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} retry={() => load(applied.page)} />
        ) : (
          data && (
            <>
              <p className="text-sm text-muted" role="status">
                {data.total.toLocaleString("vi-VN")} hồ sơ phù hợp
              </p>
              {!data.items.length ? (
                <EmptyState
                  title={
                    applied.q || applied.status
                      ? "Không tìm thấy hồ sơ phù hợp"
                      : "Chưa có hồ sơ"
                  }
                  description={
                    applied.q || applied.status
                      ? "Thử tên, mã hồ sơ hoặc trạng thái khác."
                      : "Danh sách hồ sơ hiện chưa có dữ liệu."
                  }
                />
              ) : (
                <CreditCaseTable
                  items={data.items}
                  customers={customers}
                  canWrite={canWrite}
                />
              )}
              <Pager
                page={applied.page}
                pageSize={10}
                total={data.total}
                onPage={load}
              />
            </>
          )
        )}
      </section>
    </div>
  );
}

function CreditCaseTable({
  items,
  customers,
  canWrite,
}: {
  items: CreditCase[];
  customers: boolean;
  canWrite: boolean;
}) {
  return (
    <DataTable label="Danh sách hồ sơ">
      <table className="table">
        <caption>{customers ? "Khách hàng" : "Hồ sơ và dự đoán"}</caption>
        <thead>
          <tr>
            <th scope="col">Khách hàng / hồ sơ</th>
            <th scope="col">
              Số tiền vay
              <span className="block font-normal normal-case text-muted">
                Home Credit · Tiền tệ chưa công bố
              </span>
            </th>
            <th scope="col">Loại hợp đồng</th>
            <th scope="col">
              {customers ? "Nghề nghiệp" : "Kết quả mới nhất"}
            </th>
            <th scope="col">Thao tác</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td className="min-w-48">
                <Link
                  className="text-link"
                  to={`/${customers ? "customers" : "loans"}/${item.id}`}
                >
                  {item.display_name}
                </Link>
                <p className="mt-1 text-xs text-muted">
                  Mã hồ sơ: {item.external_code ?? item.source_application_id ?? item.id}
                </p>
              </td>
              <td className="tabular-nums">
                {creditValueLabel("AMT_CREDIT", item.inputs_json.AMT_CREDIT)}
              </td>
              <td>{creditValueLabel("NAME_CONTRACT_TYPE", item.inputs_json.NAME_CONTRACT_TYPE)}</td>
              <td className="min-w-40">
                {customers ? (
                  creditValueLabel("OCCUPATION_TYPE", item.inputs_json.OCCUPATION_TYPE)
                ) : item.latest_prediction ? (
                  <>
                    <strong>
                      {pct(
                        item.latest_prediction.payment_difficulty_probability,
                      )}
                    </strong>{" "}
                    khó khăn thanh toán
                    <p className="text-xs text-muted">{modelVersionLabel(item.latest_prediction.deployment_number, item.latest_prediction.algorithm)}</p>
                    {item.latest_prediction.input_revision !==
                      item.input_revision && (
                      <p className="mt-2 text-amber-800">
                        Thông tin đã thay đổi — cần dự đoán lại
                      </p>
                    )}
                  </>
                ) : (
                  <span className="badge">Chưa dự đoán</span>
                )}
              </td>
              <td className="min-w-36">
                <Link
                  className="text-link"
                  aria-label={`${customers ? "Xem thông tin" : "Xem kết quả"} của ${item.display_name}`}
                  to={`/${customers ? "customers" : "loans"}/${item.id}`}
                >
                  {customers ? "Xem thông tin" : "Xem kết quả"}
                </Link>
                {!customers && canWrite && (
                  <Link
                    className="text-link block"
                    to={`/risk-assessment/${item.id}`}
                  >
                    Đánh giá hồ sơ
                  </Link>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </DataTable>
  );
}
