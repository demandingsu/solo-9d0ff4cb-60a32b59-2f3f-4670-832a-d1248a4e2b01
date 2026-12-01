// 读谱页浏览器实测：先起服务（python app/server.py 或 docker compose up），再
//   cd tests/e2e && npm install && npx playwright install chromium && npx playwright test
// 可用 BASE_URL 指向别的地址。
module.exports = {
  testDir: ".",
  timeout: 30000,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: process.env.BASE_URL || "http://localhost:5000",
    browserName: "chromium",
    headless: true,
    viewport: { width: 1100, height: 800 },
  },
};
