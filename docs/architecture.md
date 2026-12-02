# Kiến trúc hệ thống

Hệ thống hỗ trợ đánh giá rủi ro tín dụng theo mô hình 3 dịch vụ + 1 CSDL.

```
┌─────────────┐     JWT      ┌──────────────┐   SQL    ┌────────────┐
│  Frontend   │ ───────────► │   Backend    │ ───────► │ PostgreSQL │
│ React+Vite  │              │   FastAPI    │          └────────────┘
└─────────────┘              └──────┬───────┘
                                    │ HTTP /predict
                                    ▼
                             ┌──────────────┐
                             │  ML Service  │
                             │ sklearn API  │
                             └──────────────┘
```

## Nguyên tắc

- Frontend **không** gọi ML Service.
- Backend là cổng duy nhất: xác thực, phân quyền; luồng Home Credit demo riêng không ghi
  đè lịch sử mô phỏng. API cũ yêu cầu bổ sung đầu vào thay vì suy giá trị không tương đương.
- ML Service nhận 6 đặc trưng Home Credit theo hợp đồng chung, trả ước lượng khó khăn
  thanh toán, nguồn và phiên bản. Không dùng heuristic SHAP cũ cho dữ liệu mới.
- ML Service chọn mô hình theo Mean AP qua 5 fold Training. Sau đó, xác suất ngoài fold đã hiệu chỉnh
  được dùng để khóa ngưỡng F2 và ngưỡng F1 đối chiếu. Pipeline được fit và hiệu chỉnh trên toàn bộ
  Training, rồi áp dụng ba ngưỡng lên cùng xác suất của Test cũ. Chỉ cập nhật `active_model.json`
  sau khi xác minh artifact và API. Backend lưu ngưỡng, nhãn, xác suất và phiên bản theo từng dự đoán.
  [Báo cáo huấn luyện lại](ml_retraining_report.md).
- Điểm hồ sơ minh họa được tính theo `850 - 550 * P(TARGET=1)`.
- Hệ thống **không** phê duyệt/từ chối khoản vay thật.

## Vai trò

| Vai trò | Quyền |
|---|---|
| ADMIN | Người dùng, toàn bộ dữ liệu, dashboard, mô hình |
| OFFICER | CRUD khách hàng/hồ sơ, chạy score |

## Thành phần

- `frontend/`: giao diện tiếng Việt, Axios, Recharts.
- `backend/`: REST API, SQLAlchemy, JWT, httpx → ML.
- `ml-service/`: pipeline Joblib, Decision Tree, Linear SVM, ANN và hiệu chỉnh sigmoid trên Training.
- `database/`: schema SQL, seed, CSV mẫu.
