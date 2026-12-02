# Sequence diagram: dự đoán Home Credit

```mermaid
sequenceDiagram
  actor Officer as Cán bộ tín dụng
  participant UI as Frontend Home Credit
  participant API as Backend
  participant ML as ML Service
  Officer->>UI: Đăng nhập, mở Home Credit
  UI->>API: GET /api/home-credit/input-schema (JWT)
  API->>ML: GET /model/input-schema
  ML-->>UI: Hợp đồng 6 trường + kiểu, đơn vị, xử lý thiếu (qua Backend)
  Officer->>UI: Nhập giá trị thật hoặc nạp mẫu Training
  UI->>API: POST /api/home-credit/predict (JWT)
  API->>API: Kiểm tra vai trò
  API->>ML: POST /predict, nguyên hợp đồng, không TARGET/ID
  ML->>ML: Validate, transform Pipeline đã fit, predict
  ML-->>API: Xác suất TARGET=1, lớp theo ngưỡng metadata, phiên bản/nguồn
  API-->>UI: Xác suất, lớp, ngưỡng, phiên bản hoặc lỗi 422 từng trường
  UI-->>Officer: Khó khăn thanh toán, điểm minh họa, nhóm chưa xác nhận
```

Khi dự đoán từ hồ sơ đã lưu bằng `POST /api/credit-cases/{id}/score`, Backend ghi snapshot, xác suất, lớp, ngưỡng và phiên bản vào lịch sử Home Credit.
Hồ sơ cũ thiếu đầu vào tương đương nhận 422 khi gọi chấm điểm; lịch sử vẫn đọc được.
Không gọi fit, CV, chọn mô hình hay đánh giá Test trong quá trình dự đoán.
