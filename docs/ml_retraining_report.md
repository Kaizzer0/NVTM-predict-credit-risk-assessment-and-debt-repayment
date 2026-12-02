# Báo cáo huấn luyện Home Credit và tối ưu ngưỡng phân loại

Phiên bản `home-credit-dt-svm-ann-f2-20261203`, ngày 03/12/2026. ANN `(24, 12)` đạt Mean AP cao nhất (**0,136428**) qua 5 fold Training. Ngưỡng đang triển khai là **0,063** theo F2. Ngưỡng đối chiếu theo F1 là **0,093**. Trên Test cũ, ngưỡng 0,063 phát hiện 3.725/4.965 hồ sơ lớp 1 và cảnh báo nhầm 32.352 hồ sơ lớp 0.

## Dữ liệu và hợp đồng đầu vào

Nguồn huấn luyện là `Home Credit Default Risk/application_train.csv`, gồm 307.511 hồ sơ và 122 cột. Pandas đọc 65 cột `float64`, 41 cột `int64` và 16 cột phân loại `object`. Có 9.152.465 giá trị thiếu trên 67 cột, 0 giá trị số vô hạn, 0 ID thiếu hoặc trùng. `TARGET=1` biểu thị trễ hơn X ngày ở ít nhất một trong Y kỳ đầu. Home Credit không công bố X và Y.

| Tập | Hồ sơ | TARGET=0 | TARGET=1 |
|---|---:|---:|---:|
| Gốc | 307.511 | 282.686 (91,9271%) | 24.825 (8,0729%) |
| Training | 246.008 | 226.148 | 19.860 |
| Test nội bộ | 61.503 | 56.538 | 4.965 |

| Đặc trưng | Kiểu | Thiếu gốc | Xử lý |
|---|---|---:|---|
| `AMT_CREDIT` | Số | 0 | Giữ thang tiền Home Credit |
| `AMT_ANNUITY` | Số | 12 | Median học từ phần fit |
| `DAYS_BIRTH` | Số | 0 | Ngày âm so với ngày nộp hồ sơ |
| `DAYS_EMPLOYED` | Số | 0 | Chuyển 55.374 mã `365243` thành thiếu rồi điền median |
| `NAME_CONTRACT_TYPE` | Phân loại | 0 | One-hot |
| `OCCUPATION_TYPE` | Phân loại | 96.391 | Mã riêng cho thiếu, one-hot, bỏ qua danh mục mới |

Sáu trường trên lấy từ biểu mẫu đang dùng. `TARGET` chỉ dùng làm nhãn, `SK_ID_CURR` dùng kiểm tra định danh và phân vùng. Các cột về hành vi trả nợ sau thời điểm nộp hồ sơ có nguy cơ mang thông tin kết quả nếu ghép thiếu kiểm soát thời gian. Bản này chỉ dùng `application_train.csv`. Các bảng `bureau`, `bureau_balance`, `previous_application`, `installments_payments`, `POS_CASH_balance` và `credit_card_balance` chỉ phù hợp khi có quy trình xác minh thông tin sẵn có tại ngày nộp và ghép đúng thời điểm. CSV Kaggle `application_test.csv` không có nhãn.

## Chọn mô hình theo Mean AP

Chia phân tầng một lần theo `TARGET` với 80% Training và 20% Test, `random_state=42`. Sáu cấu hình Decision Tree, Linear SVM và ANN dùng chung 5 fold phân tầng trên Training, với `shuffle=True` và `random_state=42`. Mỗi fold fit lại pipeline tiền xử lý cùng mô hình, gồm imputer, encoder và scaler dành cho SVM và ANN. Decision Tree và Linear SVM dùng trọng số cân bằng lớp. Giữ cấu hình, đặc trưng và cách tính AP của thực nghiệm tháng 11.

Mean AP tổng hợp precision theo mức tăng recall và phù hợp với mục tiêu xếp hạng hồ sơ có khó khăn thanh toán khi lớp 1 chỉ chiếm khoảng 8,07%. Điểm dùng để tính AP là `predict_proba` cho cây và ANN, `decision_function` cho SVM. AP đánh giá khả năng xếp hạng qua nhiều ngưỡng. Accuracy tại một ngưỡng có thể cao chủ yếu nhờ lớp đa số. [2] [3]

| Cấu hình tốt nhất theo thuật toán | Fold 1 | Fold 2 | Fold 3 | Fold 4 | Fold 5 | Mean AP | Std AP | Tổng fit hai cấu hình (giây) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Decision Tree | 0,125690 | 0,117831 | 0,119317 | 0,118629 | 0,118938 | 0,120081 | 0,002847 | 17,29 |
| Linear SVM | 0,128662 | 0,122144 | 0,128089 | 0,124376 | 0,122934 | 0,125241 | 0,002664 | 13,66 |
| ANN | 0,138236 | 0,135570 | 0,137956 | 0,137714 | 0,132666 | 0,136428 | 0,002105 | 130,41 |

ANN `(24, 12)`, `alpha=0.01`, dùng ReLU, Adam, batch 256 và tối đa 60 vòng. Các lượt CV, hiệu chỉnh ngoài fold và refit ghi nhận 0 cảnh báo hội tụ. Môi trường dùng Python 3.12.14, scikit-learn 1.6.0, pandas 2.2.3 và NumPy 2.2.1.

## Chọn ngưỡng trên xác suất Training ngoài fold

1. Cố định cấu hình thắng theo Mean AP. Chia lại Training thành 5 fold phân tầng bên ngoài với `shuffle=True, random_state=43`.
2. Với từng fold ngoài, lấy bốn phần fit để chạy `CalibratedClassifierCV(method="sigmoid", ensemble=False)`. Ba fold phân tầng nội bộ (`random_state=42`) tạo điểm thô ngoài fold để fit sigmoid. Sau đó pipeline cơ sở được fit trên toàn bộ phần fit ngoài. Dùng bộ kết hợp này chấm phần validation ngoài, vốn đã được loại khỏi cả fit cơ sở lẫn hiệu chỉnh. Ghép đủ 246.008 xác suất Training, mỗi hồ sơ một xác suất.
3. Quét 981 ngưỡng từ 0,010 đến 0,990 theo bước 0,001. Tại mỗi điểm, gán lớp 1 nếu `probability >= threshold` và tính ma trận nhầm lẫn cùng toàn bộ chỉ số. Chọn F2 cao nhất, hòa thì lấy Precision cao hơn, tiếp đến lấy ngưỡng lớn hơn. Áp dụng cùng quy tắc phụ với F1 để đối chiếu.
4. Ghi hai ngưỡng, baseline, cấu hình và phương pháp vào `selection_lock.json` trước khi chấm Test. Fit mới pipeline cơ sở trên đủ 246.008 hồ sơ Training và hiệu chỉnh sigmoid từ ba fold nội bộ của Training.

- **F1** = 2 × Precision × Recall / (Precision + Recall).
- **F2** = 5 × Precision × Recall / (4 × Precision + Recall).

Khi mẫu số bằng 0, lượt thực nghiệm ghi F-score bằng 0. F1 cân bằng Precision và Recall. F2 ưu tiên Recall để giảm bỏ sót, đồng thời vẫn tính đến cảnh báo nhầm qua Precision. Mức ưu tiên phù hợp phụ thuộc vào chi phí bỏ sót, chi phí thẩm định và năng lực xử lý cảnh báo của từng đơn vị. [4] [5]

| Chỉ số | Ngưỡng 0,5 | Tối ưu F1 | Tối ưu F2 |
|---|---:|---:|---:|
| Ngưỡng | 0,500 | 0,093 | 0,063 |
| Accuracy | 0,919271 | 0,760561 | 0,502289 |
| Precision | 0,000000 | 0,142402 | 0,108634 |
| Recall | 0,000000 | 0,391440 | 0,716868 |
| F1 | 0,000000 | 0,208833 | 0,188676 |
| F2 | 0,000000 | 0,290005 | 0,338179 |
| Specificity | 1,000000 | 0,792976 | 0,483444 |
| TP · Phát hiện đúng | 0 | 7.774 | 14.237 |
| TN · Phân loại đúng lớp 0 | 226.148 | 179.330 | 109.330 |
| FP · Cảnh báo nhầm | 0 | 46.818 | 116.818 |
| FN · Bỏ sót | 19.860 | 12.086 | 5.623 |
| Tỷ lệ cảnh báo trên toàn bộ hồ sơ | 0,00% | 22,19% | 53,27% |
| Tỷ lệ cảnh báo nhầm trong lớp 0 | 0,00% | 20,70% | 51,66% |
| Tỷ lệ cảnh báo nhầm trong số cảnh báo | — | 85,76% | 89,14% |

Tỷ lệ cảnh báo bằng (TP + FP) / tổng hồ sơ. Tỷ lệ cảnh báo nhầm trong lớp 0 bằng FP / (FP + TN). Tỷ lệ cảnh báo nhầm trong số cảnh báo bằng FP / (TP + FP) và được để trống khi không có cảnh báo.

## Đối chiếu trên tập Test cũ

Dùng lại đúng 61.503 hồ sơ Test của thực nghiệm tháng 11 vì dữ liệu trên máy chỉ có một tập công khai có nhãn. Mã băm ID Test trùng phiên bản `home-credit-dt-svm-ann-20261121`. Đây là kết quả đối chiếu trên tập Test đã từng sử dụng. Lần chạy này tạo xác suất Test một lần sau khi khóa ngưỡng, rồi áp dụng cả ba ngưỡng trên cùng bộ xác suất. `application_test.csv` của Kaggle thiếu nhãn để đánh giá xác nhận. [1]

| Chỉ số | Ngưỡng cũ (đối chiếu) | Tối ưu F1 | Tối ưu F2 (đang triển khai) |
|---|---:|---:|---:|
| Ngưỡng | 0,500 | 0,093 | 0,063 |
| Accuracy | 0,919272 | 0,734923 | 0,453815 |
| Precision | 0,000000 | 0,137949 | 0,103251 |
| Recall | 0,000000 | 0,435045 | 0,750252 |
| F1 | 0,000000 | 0,209475 | 0,181521 |
| F2 | 0,000000 | 0,304071 | 0,332964 |
| Specificity | 1,000000 | 0,761258 | 0,427783 |
| TP · Phát hiện đúng | 0 | 2.160 | 3.725 |
| TN · Phân loại đúng lớp 0 | 56.538 | 43.040 | 24.186 |
| FP · Cảnh báo nhầm | 0 | 13.498 | 32.352 |
| FN · Bỏ sót | 4.965 | 2.805 | 1.240 |
| Tỷ lệ cảnh báo trên toàn bộ hồ sơ | 0,00% | 25,46% | 58,66% |
| Tỷ lệ cảnh báo nhầm trong lớp 0 | 0,00% | 23,87% | 57,22% |
| Tỷ lệ cảnh báo nhầm trong số cảnh báo | — | 86,21% | 89,67% |

Xác suất Test nằm trong khoảng 0,033611–0,384347. Vì mọi giá trị đều nhỏ hơn 0,5, baseline dự đoán 100% là lớp 0 và bỏ sót 4.965 hồ sơ. AP **0,136888** và ROC-AUC **0,645724** dùng chung cho ba ngưỡng, vì xác suất và thứ tự xếp hạng giữ nguyên. Cả hai chỉ số và SHA-256 của Joblib trùng với bản tháng 11 trên môi trường đã chạy.

Ngưỡng F2 phát hiện **3.725** hồ sơ, bỏ sót **1.240** và cảnh báo nhầm **32.352**. So với ngưỡng F1, nó phát hiện thêm 1.565 hồ sơ lớp 1 và phát sinh thêm 18.854 cảnh báo nhầm. Ở ngưỡng F2, 58,66% hồ sơ được cảnh báo và 89,67% số cảnh báo thuộc lớp 0. Precision khoảng 10,33% giới hạn tính hữu dụng khi khối lượng thẩm định bị giới hạn.

## Artifact và phục vụ

Bảng Test được đối chiếu với mục `test_metrics.threshold_comparison` trong metadata đang hoạt động và bản xuất thực nghiệm. Hai ngưỡng tối ưu được đối chiếu với khóa lựa chọn trên Training.

- `reports/ml-artifacts/versions/home-credit-dt-svm-ann-f2-20261203/` chứa Joblib, metadata, khóa lựa chọn, điểm quét Training, đường PR/ROC Test, mẫu Training và nhật ký xác minh khi kích hoạt. `reports/ml-threshold-optimization.json` lưu kết quả thực nghiệm. Bản sao trước thay đổi nằm ở `reports/backups/pre-threshold-20261203/`.
- `reports/ml-artifacts/active_model.json` trỏ đến phiên bản phục vụ cục bộ. ML Service đọc ngưỡng từ metadata của phiên bản, rồi trả xác suất, nhãn, ngưỡng và phiên bản. Backend lưu các giá trị của từng lần dự đoán và bản phản hồi đầy đủ. Lịch sử đọc lại kết quả đã lưu.
- Trang Mô hình trình bày đường PR trên Test cũ, đường chỉ số theo 981 ngưỡng trên Training và điểm F2 đã chọn trên từng đồ thị. Nhóm rủi ro thấp, trung bình, cao cần được kiểm chứng riêng. Cách chạy tại [README](../README.md).

## Kiểm thử thực tế

Các kết quả dưới đây thuộc đợt cải tiến ngày 03/12/2026. Bằng chứng Playwright, lưu lịch sử và nạp lại mô hình được lưu cục bộ tại `reports/threshold-verification/`.

| Kiểm thử | Kết quả |
|---|---|
| Pytest ML Service | 34 đạt với artifact mới. Xác minh fold ngoài chưa vào fit hay hiệu chỉnh, tie-break, chỉ gọi xác suất Test một lần, và nhãn khi xác suất ngay dưới, bằng hoặc ngay trên ngưỡng. Kiểm tra biên dùng xác suất được kiểm soát qua API để đo đúng trường hợp bằng ngưỡng. |
| Pytest Backend | 38 đạt, gồm các bài tích hợp gọi ML Service thật và lưu/đọc lịch sử trên SQLite. Backend từ chối cặp xác suất/nhãn không nhất quán. |
| Kiểm tra artifact và API | Nạp lại Joblib, đối chiếu checksum và khóa ngưỡng. `/model/info`, `/model/curves` và mẫu dự đoán trả 200. Trường thiếu, TARGET hoặc ID trái hợp đồng trả 422. Phép thử cố ý đổi ngưỡng trong khóa đã bị từ chối và manifest kiểm thử giữ phiên bản trước. |
| Playwright với API thật | 14 kiểm tra đạt. Đối chiếu AP, F2 và ngưỡng với API, kiểm tra biểu đồ, điểm đánh dấu và bố cục ở màn hình 390 px, dự đoán từ trang Đánh giá rủi ro và tra cứu dự đoán đã lưu. |
| Khởi động lại | Khởi động lại ML Service và Backend trong môi trường SQLite cách ly. Bản ghi trước đổi ngưỡng và bản ghi phiên bản mới khớp snapshot. Hai mẫu Training thật trên API có xác suất 0,04543554 và 0,15125991, lần lượt trả lớp 0 và 1 tại ngưỡng 0,063. Backend và ML Service của demo cũng đã nạp phiên bản mới sau khi khởi động lại, với mã băm lịch sử SQLite trước và sau giống nhau. Playwright xác minh thêm trang Mô hình của demo đã hiển thị ngưỡng và biểu đồ mới. |
| Kiểm tra tĩnh | TypeScript, Vite build, cú pháp Python/JavaScript và `pip check` đã chạy thành công. |

Kiểm thử tích hợp lần này chạy cục bộ với SQLite. Docker Compose và PostgreSQL chưa được chạy trong đợt kiểm thử này.

## Hạn chế và hướng xác nhận

Sáu đặc trưng hiện có chỉ cho khả năng xếp hạng vừa phải. Hiệu chỉnh sigmoid được fit đúng phân vùng, nhưng lượt này chưa đánh giá độ tin cậy của xác suất trên một tập mới hoặc theo nhóm hồ sơ. Để xác nhận giá trị nghiệp vụ, dùng dữ liệu có nhãn chưa từng sử dụng và so sánh số hồ sơ phát hiện, số bỏ sót và khối lượng cảnh báo với năng lực thẩm định. Giữ ngưỡng đã khóa khi đo trên tập xác nhận. Việc xác lập ngưỡng theo chi phí cần có định nghĩa chi phí FP/FN từ nghiệp vụ trước khi thử trên Training.

## Tài liệu tham khảo

1. [Home Credit Default Risk — dữ liệu cuộc thi](https://www.kaggle.com/competitions/home-credit-default-risk/data).
2. [Saito và Rehmsmeier (2015) — The Precision-Recall Plot Is More Informative than the ROC Plot When Evaluating Binary Classifiers on Imbalanced Datasets](https://doi.org/10.1371/journal.pone.0118432).
3. [Scikit-learn 1.6 — Average Precision](https://scikit-learn.org/1.6/modules/generated/sklearn.metrics.average_precision_score.html).
4. [Scikit-learn 1.6 — F-beta score](https://scikit-learn.org/1.6/modules/generated/sklearn.metrics.fbeta_score.html).
5. [Scikit-learn — Tuning the decision threshold for class prediction](https://scikit-learn.org/stable/modules/classification_threshold.html).
