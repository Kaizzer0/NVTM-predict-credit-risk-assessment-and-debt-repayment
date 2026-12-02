// Playwright runCode function. Use with the running local test stack and demo accounts.
async (page) => {
  const base = "http://localhost:5173";
  let api;
  const metric = (value) => value.toLocaleString("vi-VN", {
    minimumFractionDigits: 6,
    maximumFractionDigits: 6,
  });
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
    const table = page.getByRole("table").filter({ hasText: "AP trung bình" });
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
    await page.getByText(metric(active.test_metrics.roc_auc), { exact: true }).waitFor();
    await page.getByText("Ma trận nhầm lẫn", { exact: true }).waitFor();
    await page.locator("path.recharts-line-curve").nth(1).waitFor();
    const training = page.getByRole("button", { name: "Bắt đầu huấn luyện" });
    const trainingDisabled = page.getByText("Huấn luyện qua giao diện chưa được bật.", { exact: true });
    await training.or(trainingDisabled).waitFor();
    check(true, "Mô hình đang phục vụ, kết quả kiểm thử, PR/ROC và trạng thái huấn luyện");

    await page.goto(base + "/customers/new");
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
    check(prediction.model_version === active.version && prediction.response_json.probability_calibrated, "Kết quả dùng đúng mô hình và xác suất đã hiệu chỉnh");
    await page.goto(base + "/predictions");
    const saved = page.getByRole("row").filter({ hasText: name });
    await saved.waitFor();
    check((await saved.textContent()).includes(active.version), "Lịch sử lưu đúng phiên bản mô hình");
    check(failedRequests.length === 0 && pageErrors.length === 0, "Không có API lỗi hoặc lỗi JavaScript trong luồng");
    return { passed: checks, caseId: prediction.case_id, predictionId: prediction.id };
  } finally {
    page.off("response", collectResponse);
    page.off("pageerror", collectError);
  }
};
