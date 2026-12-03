# Sơ đồ thực thể liên kết (ERD)

```mermaid
erDiagram
  users ||--o{ customers : creates
  users ||--o{ loan_applications : creates
  users ||--o{ model_predictions : runs
  users ||--o{ audit_logs : writes
  users ||--o{ credit_case_imports : previews
  users |o--o{ credit_predictions : runs
  credit_cases ||--o{ credit_predictions : scores
  model_registry |o..o{ credit_predictions : matches_technical_version
  customers ||--o{ loan_applications : has
  loan_applications ||--o{ model_predictions : scored_as
  model_registry ||--o{ model_predictions : produced_by

  users {
    int id PK
    string email
    string full_name
    string hashed_password
    string role
    bool is_active
    datetime created_at
    datetime updated_at
  }
  customers {
    int id PK
    string full_name
    int age
    numeric monthly_income
    string credit_history
    int created_by FK
  }
  loan_applications {
    int id PK
    int customer_id FK
    numeric requested_amount
    numeric dti
    string status
  }
  model_predictions {
    int id PK
    int loan_application_id FK
    numeric default_probability
    numeric credit_score
    string risk_level
    json explanation_json
  }
  model_registry {
    int id PK
    string version
    int deployment_number UK
    string status
    json metrics_json
  }
  credit_cases {
    int id PK
    int source_application_id UK
    string external_code
    string import_fingerprint UK
    string display_name
    string source
    int input_revision
    int reference_target
    json inputs_json
  }
  credit_predictions {
    int id PK
    int case_id FK
    int created_by FK
    int input_revision
    string model_version
    string algorithm
    numeric payment_difficulty_probability
    numeric classification_threshold
    bool predicted_payment_difficulty
    json inputs_snapshot
    datetime created_at
  }
  credit_case_imports {
    string id PK
    int created_by FK
    datetime expires_at
    json rows_json
    json errors_json
    int valid
    int processed
    int imported
  }
  audit_logs {
    int id PK
    int user_id FK
    string action
    json details_json
  }
```

Index: `loan_applications(customer_id, status, created_at)`, `model_predictions(risk_level, created_at)`, `customers(created_at)`.

`credit_predictions.model_version` nối logic với mã kỹ thuật trong `model_registry`.
Các dự đoán đã lưu giữ nguyên snapshot, ngưỡng, xác suất và nhãn. Số triển khai được tra khi đọc.
Chỉ mục duy nhất `lower(credit_cases.external_code)` ngăn nhập cùng mã khác hoa/thường.
Dấu vân tay của tên và bộ đầu vào giúp phát hiện hồ sơ trùng qua nhiều lần nhập.

ML Service lưu tác vụ ở `reports/ml-artifacts/training_jobs.sqlite3` khi chạy local.
Bảng `jobs` ghi mã kỹ thuật, ID và tên người yêu cầu, giai đoạn, thời điểm, tiến độ và kết quả.
Đây là cơ sở dữ liệu riêng của dịch vụ. Bảng `active_deployment` trong `deployment_state.sqlite3` lưu số triển khai và phiên bản hoạt động trong cùng giao dịch.
