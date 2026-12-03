import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../api/client";
import type { CreditInputs } from "../creditTypes";
import { creditValueLabel } from "../utils/creditLabels";
import { formatNumber } from "../utils/format";
import { DataTable, ErrorState } from "./UI";

const endpoint = "/api/credit-cases/imports";
const years = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });

interface ImportResult {
  id: string;
  total: number;
  valid: number;
  processed: number;
  imported: number;
  error_count: number;
  error_rows: number;
  errors: { row: number; column: string; message: string }[];
  complete: boolean;
  first_case_id: number | null;
  rows?: { row: number; display_name: string; external_code: string | null; inputs: CreditInputs }[];
}

function saveFile(content: Blob, filename: string) {
  const url = URL.createObjectURL(content);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CreditCaseImportDialog({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<"preview" | "import" | null>(null);
  const [upload, setUpload] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [committed, setCommitted] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  function choose(next: File | null) {
    if (busy) return;
    setResult(null);
    setCommitted(false);
    setError("");
    if (next && (!/\.(xlsx|csv)$/i.test(next.name) || next.size > 5 * 1024 * 1024 || !next.size)) {
      setError("Chọn tệp .xlsx hoặc .csv có dữ liệu, dung lượng tối đa 5 MB.");
      setFile(null);
      return;
    }
    setFile(next);
  }

  async function download(path: string, filename: string) {
    setError("");
    try {
      const { data } = await api.get<Blob>(endpoint + path, { responseType: "blob" });
      saveFile(data, filename);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function checkFile() {
    if (!file || !confirmed) return;
    setBusy("preview");
    setResult(null);
    setCommitted(false);
    setUpload(0);
    setError("");
    const data = new FormData();
    data.append("file", file);
    data.append("confirm_source_unit", "true");
    try {
      const response = await api.post<ImportResult>(endpoint + "/preview", data, {
        timeout: 120000,
        onUploadProgress: ({ progress }) => { if (progress != null) setUpload(Math.round(progress * 100)); },
      });
      setResult(response.data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function importRows() {
    if (!result) return;
    setBusy("import");
    setError("");
    setCommitted(true);
    let next = result;
    try {
      while (!next.complete) {
        next = (await api.post<ImportResult>(`${endpoint}/${next.id}/commit`)).data;
        setResult(next);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      if (next.imported) onImported();
      setBusy(null);
    }
  }

  return <dialog ref={dialog} className="m-auto max-h-[90vh] w-[min(94vw,56rem)] overflow-y-auto rounded-xl border border-line p-0 shadow-xl backdrop:bg-slate-950/50"
    aria-labelledby="case-import-heading" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="case-import-heading">Nhập hồ sơ từ Excel</h2>
        <button type="button" className="btn-secondary" disabled={!!busy} onClick={onClose}>Đóng</button>
      </div>
      <p className="text-sm text-muted">Điền mỗi hồ sơ trên một dòng của tệp mẫu. Hỗ trợ .xlsx và .csv UTF-8, tối đa 5 MB và 5.000 hồ sơ mỗi tệp. Có thể xuất báo cáo để sửa những dòng bị lỗi.</p>
      <button type="button" className="btn-secondary" onClick={() => void download("/template", "mau-nhap-ho-so.xlsx")}>Tải file Excel mẫu</button>
      <div className={`space-y-2 rounded-lg border-2 border-dashed p-3 ${dragging ? "border-brand-600 bg-brand-50" : "border-line"}`}
        onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => { event.preventDefault(); setDragging(false); choose(event.dataTransfer.files[0] ?? null); }}>
        <input id="upload-credit-file" type="file" className="peer sr-only" accept=".xlsx,.csv"
          disabled={!!busy} onChange={(event) => {
            choose(event.target.files?.[0] ?? null);
            event.target.value = "";
          }} />
        <label htmlFor="upload-credit-file"
          className="btn-secondary cursor-pointer peer-focus-visible:ring-2 peer-focus-visible:ring-brand-600 peer-disabled:pointer-events-none">
          Chọn tệp
        </label>
        <p className="break-all text-sm text-muted">{file?.name ?? "Hoặc kéo thả tệp hồ sơ vào đây"}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5" checked={confirmed} disabled={!!busy}
          onChange={(event) => { setConfirmed(event.target.checked); if (!event.target.checked) setResult(null); }} />
        <span>Tôi xác nhận số tiền dùng cùng thang đo Home Credit. Nguồn dữ liệu chưa công bố loại tiền tệ. Hệ thống giữ nguyên số tiền nhập.</span>
      </label>
      <button type="button" className="btn-secondary" disabled={!file || !confirmed || !!busy} onClick={() => void checkFile()}>
        Kiểm tra và xem trước
      </button>
      {busy === "preview" && <p role="status">{upload < 100 ? `Đang tải tệp lên (${upload}%)…` : "Đang kiểm tra dữ liệu…"}</p>}
      {error && <ErrorState message={error} />}
      {result && <section className="space-y-3" aria-label="Kết quả kiểm tra">
        <h3>{committed ? "Kết quả nhập hồ sơ" : "Xem trước hồ sơ hợp lệ"}</h3>
        <p role="status">
          {committed
            ? `Đã nhập ${formatNumber(result.imported)} hồ sơ · Đã xử lý ${formatNumber(result.processed)}/${formatNumber(result.valid)} hồ sơ đã xác nhận.`
            : `${formatNumber(result.valid)} dòng hợp lệ trên ${formatNumber(result.total)} dòng dữ liệu.`}
          {result.error_count > 0 && ` Phát hiện ${formatNumber(result.error_count)} lỗi ở ${formatNumber(result.error_rows)} dòng.`}
        </p>
        {busy === "import" && <progress className="w-full" aria-label="Số hồ sơ đã xử lý" value={result.processed} max={result.valid} />}
        {!!result.rows?.length && !committed && <>
          {result.valid > result.rows.length && <p className="text-sm text-muted">Hiển thị {result.rows.length} dòng hợp lệ đầu tiên.</p>}
          <DataTable label="Các dòng xem trước">
          <table className="table">
            <thead><tr>
              <th scope="col">Dòng</th><th scope="col">Hồ sơ</th><th scope="col">Số tiền vay</th>
              <th scope="col">Số tiền trả theo kỳ</th><th scope="col">Tuổi</th><th scope="col">Năm làm việc</th>
              <th scope="col">Loại hợp đồng</th><th scope="col">Nghề nghiệp</th>
            </tr></thead>
            <tbody>{result.rows.map((row) => <tr key={row.row}>
              <td>{row.row}</td><td>{row.display_name}{row.external_code && <span className="block text-xs text-muted">{row.external_code}</span>}</td>
              <td>{creditValueLabel("AMT_CREDIT", row.inputs.AMT_CREDIT)}</td>
              <td>{creditValueLabel("AMT_ANNUITY", row.inputs.AMT_ANNUITY)}</td>
              <td>{years.format(-Number(row.inputs.DAYS_BIRTH) / 365)}</td>
              <td>{row.inputs.DAYS_EMPLOYED == null ? "Không rõ" : years.format(-Number(row.inputs.DAYS_EMPLOYED) / 365)}</td>
              <td>{creditValueLabel("NAME_CONTRACT_TYPE", row.inputs.NAME_CONTRACT_TYPE)}</td>
              <td>{creditValueLabel("OCCUPATION_TYPE", row.inputs.OCCUPATION_TYPE)}</td>
            </tr>)}</tbody>
          </table>
          </DataTable>
        </>}
        {!!result.errors.length && <>
          <button type="button" className="btn-secondary" onClick={() => void download(`/${result.id}/errors`, "loi-nhap-ho-so.csv")}>
            Tải báo cáo lỗi CSV
          </button>
          {result.error_count > result.errors.length && <p className="text-sm text-muted">Hiển thị {result.errors.length} lỗi đầu tiên. Báo cáo CSV có đầy đủ lỗi.</p>}
          <DataTable label="Lỗi theo dòng và cột">
            <table className="table">
              <thead><tr><th scope="col">Dòng</th><th scope="col">Cột</th><th scope="col">Lý do</th></tr></thead>
              <tbody>{result.errors.map((row, index) => <tr key={`${row.row}-${index}`}>
                <td>{row.row}</td><td>{row.column}</td><td>{row.message}</td>
              </tr>)}</tbody>
            </table>
          </DataTable>
        </>}
        <div className="actions">
          {!result.complete && <button type="button" className="btn-primary" disabled={!!busy}
            onClick={() => void importRows()}>{committed ? "Tiếp tục nhập hồ sơ" : `Xác nhận nhập ${formatNumber(result.valid)} hồ sơ hợp lệ`}</button>}
          {result.complete && result.first_case_id && <Link to={`/risk-assessment/${result.first_case_id}`} className="btn-primary">Đánh giá hồ sơ vừa nhập</Link>}
        </div>
      </section>}
    </div>
  </dialog>;
}
