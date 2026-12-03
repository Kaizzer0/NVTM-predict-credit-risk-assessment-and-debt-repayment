# Mô tả API

## Luồng khách hàng hiện tại

Giao diện chính dùng `/api/credit-cases`: danh sách/chi tiết hồ sơ Home Credit, cập nhật
đầu vào theo revision (chỉ tăng khi giá trị thay đổi), dự đoán và lưu snapshot/lịch sử theo hồ sơ. Dataset 307511 dòng
đã thay demo mô phỏng sau backup. Xem [API và cách dùng hiện tại](home_credit_customer_flow.md).
Các API customer/loan legacy bên dưới giữ để tương thích, không được giao diện chính sử dụng.

Backend mặc định dùng `http://127.0.0.1:18000` khi chạy local và `http://localhost:8000` trong Compose. Swagger tại `/docs`.

Tất cả API trừ `/api/auth/register`, `/api/auth/login`, `/health` yêu cầu header:

`Authorization: Bearer <token>`

## Auth

- `POST /api/auth/register` — đăng ký OFFICER
- `POST /api/auth/login` — `{email, password}` → `{access_token, user}`
- `GET /api/auth/me`

## Customers

- `POST /api/customers`
- `GET /api/customers?q=&credit_history=&page=&page_size=`
- `GET /api/customers/{customer_id}`
- `PUT /api/customers/{customer_id}`

## Loan applications

- `POST /api/loan-applications`
- `GET /api/loan-applications`
- `GET /api/loan-applications/{id}`
- `PUT /api/loan-applications/{id}`
- `POST /api/loan-applications/import` (multipart CSV)
- `POST /api/loan-applications/{id}/score` — hồ sơ schema cũ trả 422 HOME_CREDIT_INPUT_REQUIRED; không tự chế giá trị để chấm bằng Home Credit.
- `GET /api/loan-applications/{id}/predictions`
- `GET /api/loan-applications/predictions/all?q=&risk_level=&page=&page_size=` (Lấy lịch sử dự đoán toàn hệ thống)

## Dashboard & models

- `GET /api/dashboard/summary`
- `GET /api/models/current` — metadata phiên bản thực sự được ML Service phục vụ, gồm CV, ngưỡng đã chọn, phương pháp tối ưu trên Training và bảng đối chiếu trên Test cũ.
- `GET /api/models/current/curves` — tọa độ PR/ROC trên Test cũ và các điểm Precision, Recall, F1, F2 theo ngưỡng trên Training ngoài fold, kèm phiên bản mô hình.
- `GET /api/models/training?page=1` — ADMIN. Trả `enabled`, `dataset` (nguồn, `ready`, `labeled_rows`), `job` và 30 lượt mỗi trang trong `history` và tổng số lượt lưu trong `history_total`. Mỗi tác vụ có người thực hiện, thời điểm bắt đầu/kết thúc, giai đoạn, số lượt kiểm định/hiệu chỉnh đã chạy, kết quả và số phiên bản sau khi kích hoạt.
- `POST /api/models/training` — ADMIN. Trả 202 với tác vụ vừa nhận, 409 khi đã có lượt chạy hoặc khóa kích hoạt, 422 khi dữ liệu chưa sẵn sàng. Backend truyền định danh quản trị viên cùng khóa `ML_TRAINING_TOKEN` cho ML Service.
- `POST /api/models/{version}/activate` — ADMIN. Xác minh lại và kích hoạt một phiên bản đã phát hành. Giữ nguyên `deployment_number`. Trả 409 nếu có tác vụ đang chạy và 422 nếu xác minh thất bại.
- `GET /api/models` — ADMIN/OFFICER. Trả registry cùng `deployment_number`, `classification_threshold`, trạng thái phục vụ và cờ `artifact_available`. Số phiên bản trong `/current` và các API dự đoán tương ứng với mã kỹ thuật.
- `GET /health`

## Nhập hồ sơ khách hàng

Các API dưới đây yêu cầu JWT của ADMIN hoặc OFFICER.

| Phương thức và đường dẫn | Dữ liệu trả về |
|---|---|
| `GET /api/credit-cases/imports/template` | Tệp mẫu Excel có tiêu đề tiếng Việt, trang hướng dẫn và danh sách lựa chọn |
| `POST /api/credit-cases/imports/preview` | Nhận multipart `file` và `confirm_source_unit=true`. Trả mã phiên, số dòng hợp lệ, tối đa 20 dòng xem trước, 100 lỗi đầu tiên và tổng số lỗi |
| `POST /api/credit-cases/imports/{id}/commit` | Xác nhận và xử lý tối đa 200 dòng tiếp theo, trả `processed`, `imported`, `complete` và hồ sơ nhập đầu tiên |
| `GET /api/credit-cases/imports/{id}/errors` | CSV UTF-8 đầy đủ lỗi theo dòng, cột và lý do |

Mỗi tệp tối đa 5 MB và 5.000 dòng. Phiên thuộc tài khoản tạo phiên, có hiệu lực 24 giờ.
Gọi lại commit sau khi hoàn tất trả kết quả cũ. Lỗi phát sinh do trùng mã hoặc dữ liệu trong lúc xác nhận
xuất hiện trong báo cáo. Các dòng hợp lệ được thêm mới với `reference_target=null`.
`GET /api/credit-cases?newest=true` ưu tiên hồ sơ mới. Tham số `q` tìm được mã hồ sơ nhập.
`GET /api/credit-cases/summary` trả thêm số hồ sơ theo nguồn trong `source_counts`.

## Users (ADMIN)

- `GET /api/users`
- `POST /api/users`
- `PUT /api/users/{id}`

## Mã lỗi

400 validation nghiệp vụ · 401 chưa đăng nhập · 403 sai vai trò · 404 không tìm thấy hoặc phiên nhập hết hạn · 409 xung đột · 413 tệp quá lớn · 422 Pydantic · 503 chưa có artifact phục vụ hoặc ML không sẵn sàng.

## ML Service (chỉ Backend gọi)

- `POST http://localhost:8001/predict`
- `GET /health` — kiểm tra tiến trình và cờ `model_ready`.
- `GET /model/info` — metadata chính thức và `deployment_number`.
- `GET /model/deployments` — số đã cấp, mã kỹ thuật, ngưỡng và dấu hiệu artifact còn tồn tại.
- `POST /validate/batch` — kiểm tra tối đa 100 bộ đầu vào bằng cùng bộ xác thực dùng cho `/validate`.
- `GET /training`, `POST /training`, `POST /training/activate/{version}` — yêu cầu header nội bộ `X-ML-Training-Token`.
- `GET /model/input-schema` — định nghĩa kiểu/đơn vị/nullability dùng chung cho giao diện.
- `GET /model/sample` — một dòng Training chỉ có đặc trưng và xác nhận đơn vị, không có TARGET/ID.
- `GET /model/curves` — đường PR/ROC và chuỗi `thresholds` của phiên bản đang phục vụ. Phiên bản cũ có thể chỉ cung cấp PR/ROC.

## Home Credit (luồng mới)

- `GET /api/home-credit/input-schema`, `GET /api/home-credit/sample`: mọi vai trò đã đăng nhập.
- `POST /api/home-credit/predict`: ADMIN/OFFICER; backend chuyển nguyên hợp đồng đến ML,
  giữ lỗi 422 từng trường, không chuyển hồ sơ mô phỏng hoặc lưu vào cột kết quả lịch sử cũ.

Yêu cầu mẫu đã chạy, không chứa TARGET/SK_ID_CURR:

```json
{
  "AMT_CREDIT": 227520.0,
  "AMT_ANNUITY": 13189.5,
  "DAYS_BIRTH": -12298,
  "DAYS_EMPLOYED": -946,
  "NAME_CONTRACT_TYPE": "Cash loans",
  "OCCUPATION_TYPE": "Laborers",
  "amount_unit": "HOME_CREDIT_SOURCE"
}
```

Mọi khóa bắt buộc có mặt. AMT_ANNUITY/DAYS_EMPLOYED/OCCUPATION_TYPE có thể `null` rõ ràng;
các trường còn lại không được null. Mã 365243 được Pipeline xử lý thiếu. Tiền giữ thang
Home Credit, không mặc định VND, không suy kỳ thu nhập. Cột thừa, nhãn, ID, sai kiểu,
số tiền không dương và ngày dương không hợp lệ đều bị từ chối.

Phản hồi chứa `payment_difficulty_probability`, `other_outcome_probability`,
`predicted_payment_difficulty`, `classification_threshold` đọc từ metadata, `probability_calibrated`,
`data_source`, `model_version`, `imputed_features` và điểm hồ sơ minh họa.
`predicted_payment_difficulty=true` tương ứng lớp 1 khi xác suất đạt hoặc vượt ngưỡng.
`POST /api/credit-cases/{id}/score` lưu xác suất, nhãn, ngưỡng và phiên bản của lần dự đoán.
Luồng lịch sử trả nguyên các giá trị đã lưu cùng `id` của kết quả, `input_revision` của hồ sơ và `deployment_number` tra theo mã kỹ thuật. Không gọi `1-p` là khả năng trả nợ đầy đủ. `risk_level=NOT_VALIDATED`
và `risk_bands_validated=false`; không dùng ngưỡng synthetic 0,20/0,45. SHAP chưa triển
khai cho hợp đồng mới nên trả danh sách rỗng kèm giải thích, không dùng heuristic giả.
