// Playwright runCode function. Use with the running local test stack and demo accounts.
async (page) => {
  const base = /^https?:/.test(page.url()) ? new URL(page.url()).origin : "http://localhost:5173";
  let api;
  const metric = (value) => value.toLocaleString("vi-VN", {
    minimumFractionDigits: 6,
    maximumFractionDigits: 6,
  });
  const thresholdText = (value) => Number(value).toLocaleString("vi-VN", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
  const probabilityText = (value) => (100 * Number(value)).toLocaleString("vi-VN", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }) + "%";
  const checks = [];
  const failedRequests = [];
  const pageErrors = [];
  const collectResponse = (response) => {
    if (api && response.url().startsWith(api) && response.status() >= 400) {
      failedRequests.push(`${response.status()} ${response.url()}`);
    }
  };
  const collectError = (error) => pageErrors.push(error.message);
  page.on("response", collectResponse);
  page.on("pageerror", collectError);
  const check = (condition, name) => {
    if (!condition) throw new Error(name);
    checks.push(name);
  };

  try {
    await page.goto(base + "/login");
    await page.evaluate(() => localStorage.removeItem("access_token"));
    await page.goto(base + "/login");
    await page.getByRole("button", { name: /Quản trị viên:\s+admin@/ }).click();
    const loginResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/auth/login");
    await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    api = new URL((await loginResponse).url()).origin;
    await page.waitForURL(base + "/");
    check(true, "Đăng nhập admin");

    const modelResponse = page.waitForResponse((r) => r.url() === api + "/api/models/current");
    await page.goto(base + "/models");
    const active = await (await modelResponse).json();
    const table = page.getByRole("region", { name: "Kết quả kiểm định chéo qua 5 lượt" }).getByRole("table");
    const names = { DecisionTree: "Decision Tree", LinearSVM: "Linear SVM", ANN: "ANN" };
    for (const [algorithm, name] of Object.entries(names)) {
      const row = table.getByRole("row").filter({ hasText: name });
      await row.waitFor();
      const cells = await row.getByRole("cell").allTextContents();
      const result = active.cv_results.models[algorithm];
      check(
        result.folds.every((fold, index) => cells[index] === metric(fold.ap))
          && cells[5] === metric(result.summary.ap_mean)
          && cells[6] === metric(result.summary.ap_std),
        `${name} hiển thị AP của 5 fold, mean và std từ API`,
      );
    }
    await page.getByText(names[active.algorithm], { exact: true }).first().waitFor();
    await page.getByText(metric(active.test_metrics.roc_auc), { exact: true }).first().waitFor();
    await page.getByText("Ma trận nhầm lẫn", { exact: true }).waitFor();
    await page.locator("path.recharts-line-curve").nth(1).waitFor();
    await page.getByRole("button", { name: "Bắt đầu huấn luyện", exact: true }).waitFor();
    check(true, "Mô hình đang phục vụ, kết quả kiểm thử, PR/ROC và trạng thái huấn luyện");
    const thresholdComparison = page.getByRole("table").filter({ hasText: "So sánh các ngưỡng trên cùng xác suất kiểm thử" });
    await thresholdComparison.waitFor();
    const test = active.test_metrics.threshold_comparison;
    const comparisons = [test.baseline, test.optimal_f1, test.optimal_f2];
    const thresholdCells = await thresholdComparison.getByRole("row", { name: /^Ngưỡng / }).getByRole("cell").allTextContents();
    const f2Cells = await thresholdComparison.getByRole("row", { name: /^F2 / }).getByRole("cell").allTextContents();
    check(comparisons.every((point, i) => thresholdCells[i] === thresholdText(point.threshold) && f2Cells[i] === metric(point.f2)),
      "Bảng so sánh hiển thị ngưỡng và F2 khớp metadata");
    await page.getByText("Đối chiếu trên tập kiểm thử cũ", { exact: false }).waitFor();
    const thresholdFigure = page.locator("figure").filter({ hasText: "Precision, Recall, F1 và F2 theo ngưỡng" });
    const prFigure = page.locator("figure").filter({ hasText: "Đường Precision–Recall (PR)" });
    await thresholdFigure.locator(".recharts-reference-dot").waitFor();
    await prFigure.locator(".recharts-reference-dot").waitFor();
    check(await thresholdFigure.locator("path.recharts-line-curve").count() === 4,
      "Bốn đường chỉ số và hai điểm đánh dấu ngưỡng được vẽ");
    const viewport = page.viewportSize() ?? { width: 1280, height: 800 };
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
    check(await thresholdComparison.evaluate((table) => {
      const wrapper = table.closest(".table-scroll");
      return wrapper.getBoundingClientRect().right <= innerWidth
        && ["auto", "scroll"].includes(getComputedStyle(wrapper).overflowX);
    }),
      "Trang Mô hình vừa khung điện thoại và bảng có vùng cuộn riêng khi cần");
    await page.setViewportSize(viewport);

    await page.goto(base + "/risk-assessment");
    await page.getByRole("button", { name: "Nhập hồ sơ mới" }).click();
    const sample = await page.evaluate(async (url) => {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${localStorage.getItem("access_token")}` } });
      if (!res.ok) throw new Error(`Không tải được mẫu Training: ${res.status}`);
      return res.json();
    }, api + "/api/home-credit/sample");
    const name = `Kiểm thử Home Credit ${Date.now()}`;
    await page.locator("#case-name").fill(name);
    for (const [field, value] of Object.entries(sample)) {
      if (field === "amount_unit") continue;
      const input = page.locator("#" + field);
      if (value === null) {
        await input.locator("..").getByRole("checkbox").check();
      } else if (await input.evaluate((element) => element.tagName === "SELECT")) {
        await input.selectOption(String(value));
      } else {
        await input.fill(String(value));
      }
    }
    await page.locator("#amount-confirmation").check();
    const scoreResponse = page.waitForResponse((r) => /\/api\/credit-cases\/\d+\/score$/.test(r.url()));
    await page.getByRole("button", { name: "Dự đoán và lưu kết quả" }).click();
    const scored = await scoreResponse;
    check(scored.status() === 201, "Dự đoán và lưu hồ sơ");
    const prediction = await scored.json();
    await page.getByRole("heading", { name: `Kết quả đã lưu #${prediction.id}` }).waitFor();
    check(prediction.model_version === active.version && prediction.deployment_number === active.deployment_number && prediction.response_json.probability_calibrated, "Kết quả dùng đúng mô hình và xác suất đã hiệu chỉnh");
    const probability = Number(prediction.payment_difficulty_probability);
    const threshold = Number(prediction.classification_threshold);
    const label = prediction.predicted_payment_difficulty ? "Lớp 1" : "Lớp 0";
    const resultCard = page.getByRole("region", { name: "Kết quả dự đoán đã lưu" });
    const resultText = await resultCard.innerText();
    check(threshold === active.classification_threshold && prediction.predicted_payment_difficulty === (probability >= threshold)
      && resultText.includes(probabilityText(probability)) && resultText.includes(thresholdText(threshold)) && resultText.includes(label),
    "Nhãn, xác suất và ngưỡng trên giao diện đánh giá khớp API");
    await page.goto(base + "/predictions");
    await page.getByRole("searchbox", { name: "Tên hoặc mã hồ sơ" }).fill(name);
    await page.getByRole("button", { name: "Tìm kiếm" }).click();
    const saved = page.getByRole("row").filter({ hasText: name });
    await saved.waitFor();
    const savedText = await saved.innerText();
    check(savedText.includes(`Phiên bản ${active.deployment_number}`) && savedText.includes(active.version)
      && savedText.includes(`Lần ${prediction.input_revision}`) && savedText.includes(label)
      && savedText.includes(thresholdText(threshold)) && savedText.includes(probabilityText(probability)),
    "Lịch sử lưu đúng phiên bản, ngưỡng, nhãn và xác suất");
    await saved.getByRole("button", { name: /Xem kết quả số/ }).click();
    await page.getByRole("heading", { name: `Kết quả đã lưu #${prediction.id}` }).waitFor();
    check((await resultCard.innerText()).includes(thresholdText(threshold)), "Mở lại chi tiết lịch sử dùng ngưỡng đã lưu");
    check(failedRequests.length === 0 && pageErrors.length === 0, "Không có API lỗi hoặc lỗi JavaScript trong luồng");
    return { passed: checks, caseId: prediction.case_id, predictionId: prediction.id };
  } finally {
    page.off("response", collectResponse);
    page.off("pageerror", collectError);
  }
}
