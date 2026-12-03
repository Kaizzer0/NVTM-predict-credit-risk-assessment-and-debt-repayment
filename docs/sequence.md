# Quy trình hồ sơ và mô hình Home Credit

## Dự đoán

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

## Nhập hồ sơ Excel hoặc CSV

```mermaid
sequenceDiagram
  actor User as Quản trị viên hoặc cán bộ tín dụng
  participant UI as Khách hàng
  participant API as Backend
  participant ML as ML Service
  participant DB as Cơ sở dữ liệu nghiệp vụ
  User->>UI: Tải mẫu, điền và tải tệp
  UI->>API: Xem trước với xác nhận thang tiền
  API->>API: Kiểm tra tệp, cột, công thức và chuyển đổi tuổi / năm làm việc
  API->>DB: Kiểm tra hồ sơ trùng
  API->>ML: Xác thực đầu vào theo lô tối đa 100 dòng
  API->>DB: Lưu phiên xem trước và lỗi theo dòng
  API-->>UI: Dòng xem trước, số lỗi và mã phiên
  opt Xác nhận lưu các dòng hợp lệ
    User->>UI: Xác nhận nhập
    loop Mỗi lô tối đa 200 hồ sơ
      UI->>API: Commit theo mã phiên
      API->>DB: Kiểm tra trùng, thêm mới và cập nhật tiến độ
      API-->>UI: Số đã nhập và lỗi phát sinh
    end
  end
  UI-->>User: Báo cáo lỗi, danh sách mới và liên kết đánh giá
```

## Huấn luyện và kích hoạt

```mermaid
flowchart TD
  A[Admin kiểm tra nguồn có nhãn và xác nhận] --> B[Backend xác thực vai trò và gửi khóa nội bộ]
  B --> C[ML Service nhận tác vụ và khóa hoạt động]
  C --> D[Chia Training 80% và Test 20% phân tầng]
  D --> E[So sánh Decision Tree, Linear SVM và ANN qua 5 fold]
  E --> F[Chọn Mean AP cao nhất và hiệu chỉnh xác suất ngoài fold]
  F --> G[Khóa mô hình, ngưỡng F2 và ngưỡng F1 đối chiếu]
  G --> H[Refit và hiệu chỉnh trên Training]
  H --> I[Đánh giá trên Test cũ và lưu artifact]
  I --> J{Artifact qua xác minh?}
  J -->|Có| K[Ghi số triển khai và chuyển mô hình hoạt động]
  J -->|Không| L[Lưu lỗi và tiếp tục dùng phiên bản trước]
  K --> M[Backend đồng bộ model_registry]
  C -.-> N[Giao diện đọc tiến độ và lịch sử tác vụ]
```

Hệ thống công bố số phiên bản khi kích hoạt lần đầu. Quản trị viên có thể kích hoạt lại
artifact đã triển khai sau khi xác minh, với số phiên bản đã cấp.
