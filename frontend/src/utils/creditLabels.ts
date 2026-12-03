// Presentation labels only. Keep the original feature keys in API requests.
export const homeCreditAmountNote =
  "Số tiền theo dữ liệu gốc Home Credit. Nguồn dữ liệu chưa công bố loại tiền tệ.";
export const unknownEmploymentDays = 365243;

const loanTypes: Record<string, string> = {
  "Cash loans": "Vay tiền mặt",
  "Revolving loans": "Vay theo hạn mức quay vòng",
};

const occupations: Record<string, string> = {
  Accountants: "Kế toán",
  "Cleaning staff": "Nhân viên vệ sinh",
  "Cooking staff": "Nhân viên bếp",
  "Core staff": "Nhân viên nòng cốt",
  Drivers: "Lái xe",
  "High skill tech staff": "Nhân viên kỹ thuật tay nghề cao",
  "HR staff": "Nhân viên nhân sự",
  "IT staff": "Nhân viên công nghệ thông tin",
  Laborers: "Lao động phổ thông",
  "Low-skill Laborers": "Lao động tay nghề thấp",
  Managers: "Quản lý",
  "Medicine staff": "Nhân viên y tế",
  "Private service staff": "Nhân viên dịch vụ tư nhân",
  "Realty agents": "Môi giới bất động sản",
  "Sales staff": "Nhân viên bán hàng",
  Secretaries: "Thư ký",
  "Security staff": "Nhân viên bảo vệ",
  "Waiters/barmen staff": "Nhân viên phục vụ, pha chế",
};

export function creditValueLabel(field: string, value: string | number | null) {
  if (value == null || (field === "DAYS_EMPLOYED" && Number(value) === unknownEmploymentDays)) {
    return "Không rõ";
  }
  if ((field === "NAME_CONTRACT_TYPE" || field === "OCCUPATION_TYPE") &&
      (value === "XNA" || value === "XAP" || value === "Unknown")) {
    return value === "XAP" ? "Không áp dụng" : "Không rõ";
  }
  if (field === "NAME_CONTRACT_TYPE") return loanTypes[value] ?? String(value);
  if (field === "OCCUPATION_TYPE") return occupations[value] ?? String(value);
  if (field === "DAYS_BIRTH" || field === "DAYS_EMPLOYED") {
    const days = Number(value);
    return days === 0 ? "Cùng ngày nộp hồ sơ" : `${Math.abs(days).toLocaleString("vi-VN")} ngày trước khi nộp hồ sơ`;
  }
  return typeof value === "number" ? value.toLocaleString("vi-VN") : value;
}

export const modelLabels: Record<string, string> = {
  DecisionTree: "Decision Tree",
  LinearSVM: "Linear SVM",
  ANN: "ANN",
};

export function modelVersionLabel(number: number | null | undefined, algorithm: string) {
  const name = modelLabels[algorithm] ?? algorithm;
  return number == null ? name : `Phiên bản ${number} – ${name}`;
}

export const roleLabels: Record<string, string> = {
  ADMIN: "Quản trị viên",
  OFFICER: "Cán bộ tín dụng",
  VIEWER: "Người xem",
  RISK_VIEWER: "Người xem",
};

const labels: Record<string, string> = {
  AMT_CREDIT: "Số tiền vay",
  AMT_ANNUITY: "Số tiền trả theo kỳ",
  DAYS_BIRTH: "Ngày sinh so với ngày nộp hồ sơ",
  DAYS_EMPLOYED: "Ngày bắt đầu làm việc so với ngày nộp hồ sơ",
  NAME_CONTRACT_TYPE: "Loại khoản vay",
  OCCUPATION_TYPE: "Nghề nghiệp",
};

export function creditLabel(key: string, fallback = "Thông tin bổ sung"): string {
  return labels[key] || fallback;
}

export const creditHints: Record<string, string> = {
  AMT_CREDIT: "Nhập giá trị theo cùng đơn vị với dữ liệu gốc Home Credit.",
  AMT_ANNUITY: "Nhập khoản trả theo kỳ trong hồ sơ gốc.",
  DAYS_BIRTH: "Nhập số ngày trước khi nộp hồ sơ dưới dạng số âm. Ví dụ: -9461.",
  DAYS_EMPLOYED: "Nhập số ngày trước khi nộp hồ sơ dưới dạng số âm. Nhập 0 nếu bắt đầu làm việc vào ngày nộp hồ sơ.",
};

export function paymentDifficultyLabel(predicted: boolean) {
  return predicted ? "Lớp 1 · Gặp khó khăn thanh toán" : "Lớp 0 · Thuộc nhóm còn lại";
}
