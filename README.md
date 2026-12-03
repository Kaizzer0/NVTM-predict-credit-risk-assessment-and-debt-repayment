# Hệ thống hỗ trợ đánh giá rủi ro tín dụng và dự đoán khả năng trả nợ bằng máy học

**Đề tài Niên luận Kỹ thuật phần mềm**  
Hệ thống **hỗ trợ** cán bộ tín dụng ước lượng rủi ro gặp khó khăn thanh toán theo Home Credit bằng Machine Learning, **không** thay thế quyết định cấp tín dụng thực tế và **không** kết nối ngân hàng thật. Hồ sơ và giải thích SHAP mô phỏng cũ được giữ để xem lịch sử.

> **Cảnh báo bắt buộc:** Kết quả chỉ mang tính hỗ trợ đánh giá rủi ro, không thay thế quyết định cấp tín dụng thực tế.  
> **Nguồn dữ liệu:** Bản huấn luyện `home-credit-dt-svm-ann-f2-20261203` dùng 307.511 hồ sơ gốc từ Home Credit Default Risk. Xem [báo cáo huấn luyện lại](docs/ml_retraining_report.md).

Sau khi chạy hệ thống, vào **Khách hàng**, chọn hoặc tạo hồ sơ, rồi bấm **Dự đoán và lưu kết quả**.
Hồ sơ nhập từ CSV dùng mã ẩn danh. TARGET gốc hiển thị riêng và nằm ngoài đầu vào dự đoán.

---

## 1. Kiến trúc hệ thống

```
┌───────────────────────────┐      JWT      ┌─────────────────────────────┐     SQL     ┌────────────┐
│         Frontend          │ ────────────► │           Backend           │ ──────────► │ PostgreSQL │
│ (React + Vite + Tailwind) │               │      (FastAPI + JWT + RBAC) │             └────────────┘
└───────────────────────────┘               └──────────────┬──────────────┘
                                                           │ HTTP /predict
                                                           ▼
                                            ┌─────────────────────────────┐
                                            │         ML Service          │
                                            │ (FastAPI + scikit-learn)    │
                                            └─────────────────────────────┘
```

- **Frontend:** Không gọi trực tiếp ML Service; toàn bộ giao tiếp đi qua Backend.
- **Backend:** Quản lý người dùng, phân quyền RBAC, khách hàng, hồ sơ vay, lưu lịch sử dự đoán và nhật ký kiểm toán (audit log).
- **ML Service:** So sánh Decision Tree, Linear SVM và ANN. Nạp pipeline Joblib để ước lượng xác suất gặp khó khăn thanh toán (`TARGET=1`).

---

## 2. Công nghệ sử dụng

| Phân hệ | Công nghệ |
|---|---|
| **Frontend** | React 18, Vite, TypeScript, TailwindCSS, Axios, Recharts |
| **Backend** | Python 3.11, FastAPI, SQLAlchemy 2.0, Pydantic v2, JWT, Bcrypt |
| **ML Service** | FastAPI, scikit-learn, pandas, NumPy, Joblib |
| **Database** | PostgreSQL 16 (hỗ trợ SQLite cho demo chạy nhẹ) |
| **Container & CI** | Docker, Docker Compose |
| **Testing** | Pytest (Backend & ML Service) |

---

## 3. Danh sách 10 trang giao diện người dùng

1. **Đăng nhập (`/login`):** Xác thực JWT, ghi nhớ phiên làm việc, phân quyền theo vai trò.
2. **Dashboard (`/`):** Thống kê tổng số hồ sơ, số hồ sơ đã đánh giá và tổng lượt dự đoán.
3. **Danh sách khách hàng (`/customers`):** Tìm kiếm, phân trang, thêm mới và xem chi tiết khách hàng.
4. **Danh sách hồ sơ vay (`/loans`):** Tìm kiếm, lọc theo trạng thái dự đoán và mở hồ sơ.
5. **Chi tiết hồ sơ vay (`/loans/:id`):** Xem thông tin Home Credit, kết quả và các lần dự đoán của hồ sơ.
6. **Tạo / Chỉnh sửa hồ sơ vay (`/loans/new`, `/loans/:id/edit`):** Form validation đầy đủ với Pydantic backend.
7. **Đánh giá rủi ro (`/risk-assessment`, `/loans/:id/result`):** Chọn hồ sơ hoặc nhập thông tin Home Credit để nhận xác suất, lớp dự đoán và điểm minh họa.
8. **Lịch sử dự đoán (`/predictions`):** Tìm các lượt đánh giá đã lưu theo hồ sơ và xem lại phiên bản mô hình, đầu vào và kết quả.
9. **Quản lý người dùng (`/users`):** Dành riêng cho `ADMIN` tạo, phân quyền và khóa tài khoản cán bộ.
10. **Thông tin mô hình (`/models`):** Xem tiến độ huấn luyện, AP từng fold, mô hình đang phục vụ, bảng đối chiếu ngưỡng trên Test, biểu đồ PR/ROC, đường chỉ số theo ngưỡng và registry lịch sử.

---

## 4. Tài khoản demo

Hệ thống chỉ có hai vai trò hoạt động: `ADMIN` và `OFFICER`. Khách hàng là hồ sơ nghiệp vụ, không cần tài khoản đăng nhập. Tài khoản Viewer cũ đã ngừng sử dụng; chi tiết migration và kiểm tra tại [docs/two_roles.md](docs/two_roles.md).

Trang đăng nhập có nút điền nhanh cho hai tài khoản Admin và Officer `.com` dưới đây. Nút chỉ điền thông tin; bấm **Đăng nhập** để xác thực. Nếu mật khẩu đã được đổi, nhập mật khẩu hiện tại.

Backend tạo tài khoản khi chưa có. Với tài khoản demo cũ dùng đuôi `.local`, bước seed chỉ đổi email sang `.com`, giữ ID, vai trò và mật khẩu đã băm. Nếu cả hai địa chỉ cùng tồn tại, dùng `.com` và giữ nguyên cả hai; nếu tài khoản được chọn sai vai trò, seed báo xung đột để kiểm tra. Không cần xóa database hay Docker volume. `ADMIN_EMAIL` vẫn hỗ trợ địa chỉ quản trị tùy chỉnh; cấu hình mặc định dùng `admin@credit-risk.com`.

| Vai trò | Email | Mật khẩu | Quyền hạn |
|---|---|---|---|
| **ADMIN** | `admin@credit-risk.com` | `Admin@123456` | Quản trị người dùng, mô hình, toàn bộ dữ liệu |
| **OFFICER** | `officer@credit-risk.com` | `Officer@123456` | Quản lý khách hàng, tạo hồ sơ vay, chạy đánh giá ML |

---

## 5. Hướng dẫn chạy hệ thống

### Cách 1. Chạy bằng Docker Compose

```bash
# Chạy tại gốc repo. Cấu hình bổ sung có trong .env.example.
docker compose up --build
```

Để phục vụ các phiên bản đã kích hoạt, đưa `deployment_state.sqlite3` và thư mục `versions/` vào
volume `ml_artifacts`. Khi chuyển một bản cũ, có thể khởi động từ `active_model.json` và artifact tương ứng. Dịch vụ báo `model_ready: false` khi chưa có artifact hợp lệ. Để huấn luyện từ giao
diện trong Docker, cấu hình `HOME_CREDIT_DATA_DIR` trên host và khóa chia sẻ `ML_TRAINING_TOKEN`,
sau đó chạy `docker compose -f docker-compose.yml -f docker-compose.home-credit.yml up --build`.

**Các cổng truy cập:**
- **Frontend App:** [http://localhost:3000](http://localhost:3000)
- **Backend API Docs (Swagger):** [http://localhost:8000/docs](http://localhost:8000/docs)
- **ML Service Docs (Swagger):** [http://localhost:8001/docs](http://localhost:8001/docs)

---

### Cách 2: Chạy Local độc lập (dành cho phát triển & kiểm thử)

```powershell
.\start-local.ps1
.\stop-local.ps1
```

Chạy từ gốc repo. Script mở Frontend tại [localhost:5173](http://localhost:5173)
sau khi xác nhận Backend tại [127.0.0.1:18000](http://127.0.0.1:18000/health) và
ML Service tại [127.0.0.1:18001](http://127.0.0.1:18001/health) đã sẵn sàng.
Các cổng này cho phép chạy NVTM song song với NLCN. Có thể dùng
`-BackendPort 8000 -MLPort 8001` nếu cả hai cổng đó đang trống,
hoặc thêm `-NoBrowser` để khởi động trong terminal.

Script dùng SQLite riêng tại `backend/credit_risk_demo.db` và các mô hình trong
`reports/ml-artifacts/`. Dữ liệu và mô hình được giữ lại
qua các lần chạy. Nhật ký dịch vụ nằm ở `reports/local-runtime/`. Script truyền chung
`ML_TRAINING_TOKEN` cho Backend và ML Service. Nếu biến môi trường chưa có, script tạo khóa ngẫu nhiên
trong `reports/local-runtime/training-token.local`. Thư mục `reports/` được Git bỏ qua.
Đặt hai tệp `application_train.csv` và `HomeCredit_columns_description.csv` trong thư mục
`../home-credit-default-risk`, hoặc đặt `$env:HOME_CREDIT_DATA_DIR` trước khi khởi động.

Khi thiết lập trên máy mới, chuẩn bị `.venv` và artifact theo mục 7, chạy
`npm ci` trong `frontend`, rồi nhập dữ liệu một lần. Từ gốc repo, với CSV ở
thư mục cạnh repo và đã sao lưu SQLite hiện có nếu cần:

```powershell
$previousDatabaseUrl = $env:DATABASE_URL
Push-Location backend
try {
    $env:DATABASE_URL = 'sqlite:///' + ((Join-Path $PWD.Path 'credit_risk_demo.db').Replace('\', '/'))
    & ../.venv/Scripts/python.exe -m app.import_home_credit --csv ../../home-credit-default-risk/application_train.csv
} finally {
    $env:DATABASE_URL = $previousDatabaseUrl
    Pop-Location
}
```

---

## 6. Chạy kiểm thử tự động (Pytest)

```bash
# Kiểm thử Backend (Auth, RBAC, Customer, Loan, Risk scoring)
cd backend
python -m pytest

# Kiểm thử pipeline, artifact và API. Đặt HOME_CREDIT_DATA_DIR để chạy kiểm thử với CSV thật.
cd ../ml-service
python -m pytest
```

---

## 7. Huấn luyện và phục vụ Home Credit

Từ `application_train.csv` có nhãn, chia phân tầng 80% Training và 20% Test với
`random_state=42`. Cả ba thuật toán dùng cùng 5 fold Training, mỗi lượt fit lại
median imputation, mã hóa one-hot và bước chuẩn hóa dành cho SVM/ANN.
Pipeline chuyển mã ngày làm việc `365243` thành giá trị thiếu và xử lý danh mục mới.

- Decision Tree thử hai cấu hình độ sâu và kích thước nút với trọng số cân bằng lớp.
- Linear SVM dùng `LinearSVC` cho dữ liệu lớn, thử hai giá trị `C` và tính AP từ `decision_function`.
- ANN dùng `MLPClassifier` để học quan hệ phi tuyến, thử hai kiến trúc ReLU/Adam có regularization và giới hạn số epoch.

Average Precision (AP) tổng hợp precision qua các mức recall và phù hợp với phép so sánh
khả năng xếp hạng trên dữ liệu mất cân bằng. Chọn cấu hình và thuật toán có mean AP cao nhất.
Dùng năm fold Training bên ngoài và ba fold hiệu chỉnh sigmoid bên trong để tạo xác suất
ngoài fold cho từng hồ sơ. Quét 981 ngưỡng từ 0,010 đến 0,990 theo bước 0,001 và
chọn F2 cao nhất để ưu tiên giảm bỏ sót. Khi hòa, chọn Precision cao hơn, rồi chọn ngưỡng cao hơn.
Tính thêm ngưỡng F1 để đối chiếu. Pipeline ghi các ngưỡng vào `selection_lock.json` trước khi
fit lại và hiệu chỉnh trên toàn bộ Training, rồi áp dụng ba ngưỡng trên cùng một bộ xác suất Test.

```powershell
# Từ gốc repo.
python -m venv .venv
& ./.venv/Scripts/python.exe -m pip install -r ml-service/requirements.txt -r backend/requirements.txt
$env:HOME_CREDIT_DATA_DIR = 'D:/path/to/home-credit-default-risk'
& ./.venv/Scripts/python.exe ml-service/training/train.py --mode prepare --report reports/ml-audit.json
& ./.venv/Scripts/python.exe ml-service/training/train.py --mode cv-smoke --sample-size 1000
& ./.venv/Scripts/python.exe ml-service/training/train.py --mode train --version home-credit-repro --report reports/ml-repro.json
Push-Location ml-service
& ../.venv/Scripts/python.exe -m training.activate --version home-credit-repro
Pop-Location
```

Lệnh tự tìm CSV trong thư mục `home-credit-default-risk` bên trong hoặc cạnh repo;
có thể truyền `--application-csv`, `--description-csv`, `--data-dir` hoặc biến môi trường.
`--mode prepare` kiểm tra dữ liệu và shape tiền xử lý. `--mode cv-smoke` dùng một mẫu
lấy từ Training thật. `--mode cv` so sánh CV trên toàn bộ Training. `--mode train` chạy đầy đủ
với tên phiên bản mới. Mặc định artifact cục bộ nằm trong `reports/ml-artifacts/versions/<version>/`.
Dùng cùng `ARTIFACT_DIR` cho huấn luyện, kích hoạt và phục vụ nếu đổi đường dẫn.
Lệnh kích hoạt xác minh pipeline, khóa ngưỡng, metadata và API trước khi công bố phiên bản phục vụ.
ML Service lấy ngưỡng từ metadata của phiên bản đang phục vụ. Nhãn 1 được gán khi xác suất
đạt hoặc vượt ngưỡng. Từng lần lưu giữ xác suất, nhãn, ngưỡng và phiên bản đã dùng.

### Huấn luyện trên giao diện

1. Đăng nhập bằng tài khoản quản trị viên và vào **Mô hình**. Kiểm tra nguồn dữ liệu, số hồ sơ có nhãn và trạng thái **Sẵn sàng**.
2. Chọn **Bắt đầu huấn luyện**, rồi **Xác nhận huấn luyện**. Trang hiển thị giai đoạn hiện tại, số lượt kiểm định đã hoàn thành và thời gian chạy.
3. Khi xác minh thành công, ML Service chuyển sang phiên bản mới. Trong khi tác vụ đang chạy hoặc nếu tác vụ thất bại, hệ thống tiếp tục dự đoán bằng mô hình cũ.
4. Mở **Lịch sử huấn luyện** để xem kết quả từng lượt và người thực hiện. Trong bảng **Lịch sử phiên bản mô hình**, quản trị viên có thể kích hoạt lại một phiên bản còn đủ artifact.

ML Service lưu lịch sử tác vụ trong `training_jobs.sqlite3` bên trong thư mục artifact.
`deployment_state.sqlite3` ghi phiên bản đang phục vụ và các số đã cấp trong cùng giao dịch.
Dịch vụ đọc `active_model.json` để khởi động từ artifact cũ.
Backend đồng bộ sổ phiên bản
vào `model_registry` khi đọc thông tin triển khai, trạng thái thành công hoặc dự đoán bằng phiên bản mới.
Giữ cùng bản sao của thư mục artifact và cơ sở dữ liệu khi di chuyển hoặc khôi phục hệ thống.

| Phiên bản | Mã mô hình | Ngưỡng |
|---|---|---:|
| 1 | `home-credit-dt-svm-ann-20261121` | 0,500 |
| 2 | `home-credit-dt-svm-ann-f2-20261203` | 0,063 |

Lần kích hoạt thành công đầu tiên của mỗi artifact mới nhận số tiếp theo. Kích hoạt lại giữ số cũ.
Huấn luyện lỗi, artifact chưa được kích hoạt, cập nhật hồ sơ và dự đoán không cấp số.
Lịch sử giữ mã mô hình, xác suất, ngưỡng, nhãn và mã kết quả của lần dự đoán đã lưu.
Phiên bản dữ liệu đầu vào đếm riêng theo hồ sơ.

Mô hình chỉ nhận sáu trường trong hợp đồng giao diện. Số tiền dùng thang Home Credit gốc.
Trên 61.503 hồ sơ Test cũ dùng để đối chiếu, ngưỡng 0,5 bỏ sót cả 4.965 hồ sơ lớp 1.
ANN `(24, 12)` đạt Mean AP 0,136428. Ngưỡng **0,063** của Phiên bản 2 được chọn theo F2.
Trên Test cũ, ngưỡng này phát hiện 3.725 hồ sơ, bỏ sót 1.240 và cảnh báo nhầm 32.352 hồ sơ lớp 0.
Ngưỡng F1 0,093 phát hiện 2.160 hồ sơ và cảnh báo nhầm 13.498 hồ sơ.
Các nhóm thấp, trung bình và cao cần được xác nhận riêng. Xem [báo cáo huấn luyện lại](docs/ml_retraining_report.md).

---

## 8. Nhập hồ sơ khách hàng từ Excel

1. Vào **Khách hàng**, chọn **Nhập hồ sơ từ Excel** và [tải tệp mẫu](backend/app/templates/mau-nhap-ho-so.xlsx).
2. Điền trang **Hồ sơ** theo trang **Hướng dẫn**. Dùng số tiền cùng thang Home Credit. Mã hồ sơ là tùy chọn. Cột thiếu dữ liệu được xử lý theo hợp đồng mô hình.
3. Chọn hoặc kéo thả tệp `.xlsx` hoặc `.csv` UTF-8, xác nhận thang tiền và chọn **Kiểm tra và xem trước**.
4. Xem lỗi theo dòng và cột. Có thể tải báo cáo CSV, sửa tệp rồi tải lại. **Xác nhận nhập** lưu các dòng hợp lệ theo lô tối đa 200 hồ sơ. Mỗi tệp tối đa 5 MB và 5.000 hồ sơ.
5. Danh sách khách hàng ưu tiên các hồ sơ mới nhập. Chọn **Đánh giá hồ sơ vừa nhập** hoặc tìm theo tên/mã. Dự đoán dùng phiên bản đang phục vụ.

Hồ sơ bổ sung không có nhãn tham chiếu. Luồng nhập lưu riêng trong cơ sở dữ liệu nghiệp vụ
và giữ nguyên cả CSV gốc lẫn tập huấn luyện. [Sơ đồ quy trình](docs/sequence.md).

## 9. Demo

1. **Đăng nhập:** Mở `http://localhost:5173` khi chạy local hoặc `http://localhost:3000` khi chạy Docker, đăng nhập bằng `officer@credit-risk.com` / `Officer@123456`.
2. **Dashboard:** Xem số hồ sơ và số kết quả đã lưu.
3. **Quản lý khách hàng:** Vào menu **Khách hàng**, bấm xem hoặc tạo mới khách hàng mẫu.
4. **Hồ sơ vay:** Vào menu **Hồ sơ vay** để xem thông tin và trạng thái dự đoán.
5. **Dự đoán theo khách hàng:** Vào Khách hàng hoặc Hồ sơ và dự đoán, chọn hồ sơ Home Credit,
   kiểm tra 6 đầu vào, bấm Dự đoán và lưu kết quả. Mỗi lần lưu gắn đúng hồ sơ, snapshot đầu
   vào, xác suất, nhãn 0/1, ngưỡng và phiên bản mô hình. Mở Lịch sử dự đoán để xem lại. Không mặc định số tiền là VND.
6. **Lịch sử dự đoán:** Vào menu **Lịch sử dự đoán**, tìm theo hồ sơ và mở chi tiết kết quả.
7. **Phân quyền:** Đăng xuất và đăng nhập tài khoản `admin@credit-risk.com` / `Admin@123456` để kiểm tra trang **Người dùng** và **Mô hình**.
