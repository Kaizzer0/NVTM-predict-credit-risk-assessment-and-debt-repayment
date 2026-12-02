import axios from "axios";
import { creditLabel } from "../utils/creditLabels";
import { formatNumber } from "../utils/format";

const defaultBaseURL = import.meta.env.DEV ? "http://127.0.0.1:8000" : "http://localhost:8000";
const baseURL = import.meta.env.VITE_API_BASE_URL || defaultBaseURL;

export const api = axios.create({
  baseURL,
  timeout: 60000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("access_token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem("access_token");
      localStorage.removeItem("current_user");
      if (!window.location.pathname.startsWith("/login")) {
        window.location.href = "/login";
      }
    }
    return Promise.reject(error);
  }
);

export function errorMessage(error: unknown): string {
  const err = error as { response?: { data?: { detail?: unknown } }; code?: string } | null;
  const detail = err?.response?.data?.detail;
  if (typeof detail === "string" && detail) {
    return detail.replace(/\bADMIN\b|\bAdmin\b/g, "quản trị viên").replace(/\bOFFICER\b/g, "cán bộ tín dụng");
  }
  if (Array.isArray(detail)) {
    return detail.map((item) => {
      const key = String(item.loc?.[item.loc.length - 1] ?? "");
      return `${creditLabel(key, "Thông tin đã nhập")}: ${validationMessage(item)}`;
    }).join(" · ");
  }
  if (err?.code === "ECONNABORTED") return "Máy chủ phản hồi chậm. Vui lòng thử lại.";
  if (err?.code === "ERR_NETWORK") return "Không thể kết nối với máy chủ. Vui lòng thử lại.";
  return "Không hoàn tất được thao tác. Vui lòng thử lại.";
}

export function validationMessage({ type, ctx }: { type?: string; ctx?: Record<string, unknown> }) {
  if (type === "missing") return "Cần nhập thông tin.";
  if (type === "greater_than" && typeof ctx?.gt === "number") {
    return `Giá trị phải lớn hơn ${formatNumber(ctx.gt)}.`;
  }
  if (type === "string_too_short" && typeof ctx?.min_length === "number") {
    return `Nhập ít nhất ${formatNumber(ctx.min_length)} ký tự.`;
  }
  if (type === "string_too_long" && typeof ctx?.max_length === "number") {
    return `Nhập tối đa ${formatNumber(ctx.max_length)} ký tự.`;
  }
  if (type?.startsWith("int_")) return "Vui lòng nhập số nguyên.";
  if (type?.startsWith("float_")) return "Vui lòng nhập một số hợp lệ.";
  if (type === "literal_error" || type === "enum") return "Vui lòng chọn một giá trị hợp lệ.";
  return "Kiểm tra lại giá trị đã nhập.";
}
