const { test, expect } = require("@playwright/test");

const BASE = process.env.BASE_URL || "http://localhost:5000";
const SONG = {
  lyrics: "茉莉花开的时节",
  voiceA: "C4:2 D4:2 E4:2 C4:2 G4:2 A4:2 E4:2 G4:2",
  voiceB: "C3:2 E3:2 G3:2 C3:2 E3:2 G3:2 C3:2 G3:2",
};

async function reset(request) {
  await request.post(`${BASE}/api/reset`);
}

async function postSong(request, payload = SONG) {
  const r = await request.post(`${BASE}/api/song`, { data: payload });
  expect(r.ok()).toBeTruthy();
  return (await r.json()).state;
}

test.beforeEach(async ({ request }) => {
  await reset(request);
});

test("键盘逐格与逐起音，声部切换留在同一格", async ({ page, request }) => {
  await postSong(request);
  await page.goto(`${BASE}/reader`);
  await page.locator("#reader").focus();

  await expect(page.locator("#reading")).toContainText("第0格，高声部，音高 C4，起音");
  await expect(page.locator("#reading")).toContainText("第1字「茉」，落拍第0格");

  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#reading")).toContainText("第1格，高声部，音高 C4，延音");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#reading")).toContainText("第2格，高声部，音高 D4，起音");
  await expect(page.locator("#reading")).toContainText("第2字「莉」，落拍第2格");

  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#reading")).toContainText("第1格");

  // 下一音符起点：1 -> 2（不是只 +1 到 2 后仍算逐格），2 -> 4
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#reading")).toContainText("第2格，高声部，音高 D4，起音");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#reading")).toContainText("第4格，高声部，音高 E4，起音");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#reading")).toContainText("第6格，高声部，音高 C4，起音");
  await page.keyboard.press("ArrowUp");
  await expect(page.locator("#reading")).toContainText("第4格");

  // 切低声部，格号不变
  await page.keyboard.press("b");
  await expect(page.locator("#reading")).toContainText("第4格，低声部，音高 G3，起音");
  await expect(page.locator("#voiceB")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("a");
  await expect(page.locator("#reading")).toContainText("第4格，高声部");

  // 焦点没被抢走，仍在读谱区，键盘继续可用
  await expect(page.locator("#reader")).toBeFocused();
});

test("相邻同高音符各有起点", async ({ page, request }) => {
  await postSong(request, { lyrics: "你好", voiceA: "C4:2 C4:2 E4:4", voiceB: "C3:2 G3:2 C3:4" });
  await page.goto(`${BASE}/reader`);
  await page.locator("#reader").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#reading")).toContainText("第2格，高声部，音高 C4，起音");
});

test("双标签页：改谱后自动同步并保位，只有当前位置内容变了才播报", async ({ context, request }) => {
  await postSong(request);
  const reader = await context.newPage();
  await reader.goto(`${BASE}/reader`);
  await reader.locator("#reader").focus();

  // 停在低声部第 6 格（C3 起音，2 格）
  await reader.keyboard.press("b");
  for (let i = 0; i < 6; i++) await reader.keyboard.press("ArrowRight");
  await expect(reader.locator("#reading")).toContainText("第6格，低声部，音高 C3，起音");
  await reader.waitForTimeout(250);   // 等最后一次按键的播报落地
  const countBefore = (await reader.evaluate(() => window.__reader.state())).announceCount;

  // 助教改谱：拆高声部 #1（D4 2 格 -> 1+1）。低声部与之无关，第 6 格读出的内容不变
  const teach = await context.newPage();
  await teach.goto(`${BASE}/`);
  await teach.selectOption("#editVoice", "A");
  await teach.selectOption("#editOp", "split");
  await teach.fill("#editIndex", "1");
  await teach.fill("#editOffset", "1");
  await teach.click("#btnEdit");
  await expect(teach.locator("#result")).toContainText("改谱成功");

  // 自动同步且保位（第 6 格、低声部），焦点未被抢走
  await expect(reader.locator("#liveSync")).toHaveText("谱已更新", { timeout: 5000 });
  await expect(reader.locator("#reading")).toContainText("第6格，低声部，音高 C3，起音");
  await expect(reader.locator("#voiceB")).toHaveAttribute("aria-pressed", "true");
  await expect(reader.locator("#reader")).toBeFocused();
  // 内容没变 → 没有主动播报
  expect((await reader.evaluate(() => window.__reader.state())).announceCount).toBe(countBefore);

  // 移到第 2 格（低声部 E3 起音，2 格），再让助教拆低声部 #1（E3 2 格 -> 1+1）
  await reader.keyboard.press("Home");
  await reader.keyboard.press("ArrowRight");
  await reader.keyboard.press("ArrowRight");
  await expect(reader.locator("#reading")).toContainText("第2格，低声部，音高 E3，起音（本音第2格开始，共2格）");
  await reader.waitForTimeout(250);
  const countBefore2 = (await reader.evaluate(() => window.__reader.state())).announceCount;

  await teach.selectOption("#editVoice", "B");
  await teach.selectOption("#editOp", "split");
  await teach.fill("#editIndex", "1");
  await teach.fill("#editOffset", "1");
  await teach.click("#btnEdit");
  await expect(teach.locator("#result")).toContainText("改谱成功");

  // 当前位置读出内容变化 → 主动播报新内容；格号与声部仍不变
  await expect(reader.locator("#reading")).toContainText("第2格，低声部，音高 E3，起音（本音第2格开始，共1格）", { timeout: 5000 });
  await expect.poll(async () => (await reader.evaluate(() => window.__reader.state())).announceCount,
    { timeout: 5000 }).toBe(countBefore2 + 1);
  await expect(reader.locator("#speech")).toContainText("共1格");
});

test("更新期间（轮询挂起）键盘仍读上次收到的谱", async ({ page, request }) => {
  await postSong(request);
  await page.goto(`${BASE}/reader`);
  await page.locator("#reader").focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await expect(page.locator("#reading")).toContainText("第3格，高声部，音高 D4，延音");

  // 挂起该页的 /api/state，让一次轮询真正"卡在等更新"状态
  let pending = 0;
  let gate;
  const gateOpen = new Promise((r) => { gate = r; });
  await page.route("**/api/state", async (route) => {
    pending += 1;
    await gateOpen;
    await route.continue();
  });
  await expect.poll(() => pending, { timeout: 5000 }).toBeGreaterThan(0);

  // 服务端换了一首谱，但本页的请求还卡着，拿不到新快照
  await postSong(request, { lyrics: "花开", voiceA: "C4:8 E4:8", voiceB: "C3:8 G3:8" });

  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#reading")).toContainText("第4格，高声部");
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#reading")).toContainText("第3格，高声部，音高 D4，延音");
  // 仍在用上次收到的谱（旧谱共 16 格；新谱 16 格但第 3 格是 C4 延音）
  expect((await page.evaluate(() => window.__reader.state())).song.lyrics.join("")).toBe("茉莉花开的时节");

  // 放行后自动同步到新谱，并按"重新录入"从第 0 格读
  gate();
  await expect(page.locator("#reading")).toContainText("第0格", { timeout: 5000 });
  await expect(page.locator("#songMeta")).toContainText("《花开》");
});

test("同一首谱合并引起对位变化：留在原格，内容变了才播报", async ({ context, request }) => {
  // 两个 C4 合并会消掉第 2 格共有起拍，第 2 字「好」从第 2 格挪到第 4 格
  await postSong(request, { lyrics: "你好", voiceA: "C4:2 C4:2 E4:4", voiceB: "C3:2 G3:2 C3:4" });
  const reader = await context.newPage();
  await reader.goto(`${BASE}/reader`);
  await reader.locator("#reader").focus();
  await reader.keyboard.press("ArrowRight");
  await reader.keyboard.press("ArrowRight");
  await expect(reader.locator("#reading")).toContainText("第2格，高声部");
  await expect(reader.locator("#reading")).toContainText("第2字「好」，落拍第2格");
  await reader.waitForTimeout(250);
  const before = (await reader.evaluate(() => window.__reader.state())).announceCount;

  const teach = await context.newPage();
  await teach.goto(`${BASE}/`);
  await teach.selectOption("#editVoice", "A");
  await teach.selectOption("#editOp", "merge");
  await teach.fill("#editIndex", "0");
  await teach.click("#btnEdit");
  await expect(teach.locator("#result")).toContainText("改谱成功");

  // 仍在第 2 格、高声部；音符与唱词一起变了 → 主动播报新内容
  await expect(reader.locator("#reading")).toContainText("第2格，高声部，音高 C4，延音", { timeout: 5000 });
  await expect(reader.locator("#reading")).toContainText("第1字「你」，落拍第0格");
  await expect.poll(async () => (await reader.evaluate(() => window.__reader.state())).announceCount,
    { timeout: 5000 }).toBe(before + 1);
  await expect(reader.locator("#reader")).toBeFocused();

  // 之后再无变化时不会重复主动播报
  await reader.waitForTimeout(2500);
  expect((await reader.evaluate(() => window.__reader.state())).announceCount).toBe(before + 1);
});

test("重新录入同样的谱也从第 0 格读", async ({ context, request }) => {
  const same = { lyrics: "茉莉花开", voiceA: "C4:4 D4:4 E4:4 G4:4", voiceB: "C3:4 G3:4 C3:4 G3:4" };
  await postSong(request, same);
  const reader = await context.newPage();
  await reader.goto(`${BASE}/reader`);
  await reader.locator("#reader").focus();
  for (let i = 0; i < 4; i++) await reader.keyboard.press("ArrowRight");
  await reader.keyboard.press("b");
  await expect(reader.locator("#reading")).toContainText("第4格，低声部");

  const teach = await context.newPage();
  await teach.goto(`${BASE}/`);
  await teach.fill("#lyrics", same.lyrics);
  await teach.fill("#voiceA", same.voiceA);
  await teach.fill("#voiceB", same.voiceB);
  await teach.click("#btnCreate");
  await expect(teach.locator("#grid")).toContainText("C4");

  // 同样的谱重新录入：第 0 格；声部沿用团员正在读的低声部
  await expect(reader.locator("#reading")).toContainText("第0格，低声部", { timeout: 5000 });
  await expect(reader.locator("#voiceB")).toHaveAttribute("aria-pressed", "true");
});

test("先开读谱页、后录入：自动出现并从第 0 格读", async ({ page, context, request }) => {
  await page.goto(`${BASE}/reader`);
  await expect(page.locator("#reading")).toContainText("还没有收到谱");
  const teach = await context.newPage();
  await teach.goto(`${BASE}/`);
  await teach.click("#btnDemo");
  await teach.click("#btnCreate");
  await expect(page.locator("#reading")).toContainText("第0格，高声部，音高 C4，起音", { timeout: 5000 });
  await expect(page.locator("#songMeta")).toContainText("茉莉花开时");
});

test("鼠标点击按钮后焦点回到读谱区，键盘继续可用", async ({ page, request }) => {
  await postSong(request);
  await page.goto(`${BASE}/reader`);
  await page.locator("#nextOnset").click();
  await expect(page.locator("#reading")).toContainText("第2格，高声部，音高 D4，起音");
  await expect(page.locator("#reader")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#reading")).toContainText("第3格");
});

test("到首尾边界时明确提示，不静默", async ({ page, request }) => {
  await postSong(request);
  await page.goto(`${BASE}/reader`);
  await page.locator("#reader").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#speech")).toContainText("已经是第一格", { timeout: 3000 });
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#speech")).toContainText("已经是最后一格", { timeout: 3000 });
});

test("清空后提示无谱", async ({ page, request }) => {
  await postSong(request);
  await page.goto(`${BASE}/reader`);
  await expect(page.locator("#reading")).toContainText("第0格");
  await reset(request);
  await expect(page.locator("#speech")).toContainText("无谱", { timeout: 5000 });
  await expect(page.locator("#reading")).toContainText("还没有收到谱");
});
