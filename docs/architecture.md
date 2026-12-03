# Kiến trúc hệ thống

Hệ thống hỗ trợ đánh giá rủi ro tín dụng theo mô hình 3 dịch vụ + 1 CSDL.

```
┌─────────────┐     JWT      ┌──────────────┐   SQL    ┌────────────┐
│  Frontend   │ ───────────► │   Backend    │ ───────► │ SQLite/PG  │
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
  Training, rồi áp dụng ba ngưỡng lên cùng xác suất của Test cũ. Chỉ công bố phiên bản
  sau khi xác minh artifact và API. Backend lưu ngưỡng, nhãn, xác suất và phiên bản theo từng dự đoán.
  [Báo cáo huấn luyện lại](ml_retraining_report.md).
- Điểm hồ sơ minh họa được tính theo `850 - 550 * P(TARGET=1)`.
- Hệ thống **không** phê duyệt/từ chối khoản vay thật.

- Tệp nghiệp vụ được kiểm tra tại Backend. ML Service xác thực theo hợp đồng sáu đặc trưng.
  Dữ liệu xem trước và tiến độ nhập lưu trong cơ sở dữ liệu. PostgreSQL (Docker) và SQLite (local)
  bảo vệ trùng mã và dấu vân tay khi các phiên cùng xác nhận.
- ML Service chạy huấn luyện ở tiến trình riêng và ghi trạng thái vào SQLite trong thư mục artifact.
  Khóa liên tiến trình bảo vệ việc huấn luyện và kích hoạt. Một giao dịch trong `deployment_state.sqlite3`
  công bố mô hình phục vụ và số triển khai. Mô hình cũ khởi động từ manifest JSON. Backend dùng `model_registry` để hiển thị số cùng lịch sử dự đoán.

## Vai trò

| Vai trò | Quyền |
|---|---|
| ADMIN | Quản lý người dùng, hồ sơ, dự đoán, huấn luyện và kích hoạt mô hình |
| OFFICER | Tra cứu, nhập hồ sơ, chạy dự đoán và xem mô hình đang phục vụ |

## Thành phần

- `frontend/`: giao diện tiếng Việt, Axios, Recharts.
- `backend/`: REST API, SQLAlchemy, JWT, httpx → ML.
- `ml-service/`: pipeline Joblib, Decision Tree, Linear SVM, ANN và hiệu chỉnh sigmoid trên Training.
- `database/`: schema SQL, seed, CSV mẫu.
