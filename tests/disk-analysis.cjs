// Run with Playwright and Edge installed. Uses synthetic sizes and a mock Tauri bridge.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

function simulate() {
  const file = (name, mb) => ({ name, bytes: mb * 1048576, folder: null, children: [] });
  const folder = (name, id, children) => ({
    name, bytes: children.reduce((sum, item) => sum + item.bytes, 0), folder: id, children,
  });
  const photos = folder("旅行照片", 1, [file("海边.jpg", 350), file("傍晚.jpg", 130), file("山顶.jpg", 120)]);
  const folders = [
    photos, folder("视频", 2, [file("片段.mp4", 100), file("散步.mov", 78), file("河流.mp4", 22)]),
    file("备份.zip", 76), file("音乐.flac", 62), file("样本.csv", 42), file("示例.pdf", 20), folder("空目录", 3, []),
  ];
  window.requests = [];
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "disk-analysis-1" }, currentWebview: { label: "disk-analysis-1" } },
    async invoke(command, args) {
      window.requests.push({ command, args });
      if (command === "disk_report") {
        if (window.delayRefresh) {
          window.delayRefresh = false;
          await new Promise(resolve => { window.finishRefresh = resolve; });
        }
        const dir = folders.find(item => item.folder === args.folder);
        const items = dir?.children || folders;
        const pageSize = window.smallPages ? 3 : 100;
        return {
          path: "D:\\素材" + (dir ? "\\" + dir.name : ""),
          count: items.length,
          pageSize, rows: items.slice(args.page * pageSize, (args.page + 1) * pageSize),
          tiles: items.filter(item => item.bytes).slice(0, window.smallPages ? 4 : 64),
          total: { bytes: items.reduce((sum, it) => sum + it.bytes, 0),
            files: dir ? items.length : 10, folders: dir ? 0 : 3, skipped: 1 },
          current: "D:\\素材\\旅行照片", done: !window.busy, stopped: !!window.stopped,
          error: window.failure || null,
        };
      }
      if (command === "control_disk_analysis") {
        window.busy = args.restart;
        window.stopped = !args.restart;
        window.smallPages = true;
        return;
      }
      if (command === "reveal_disk_item") return;
      if (command === "recycle_disk_item") {
        if (window.failRecycle) throw Error("测试拒绝访问");
        if (window.delayDelete) {
          window.delayDelete = false;
          await new Promise(resolve => { window.finishDelete = resolve; });
        }
        const dir = folders.find(item => item.folder === args.folder);
        const items = dir?.children || folders;
        const target = items[args.index];
        if (args.expected !== ["D:\\素材", dir?.name, target.name].filter(Boolean).join("\\")) {
          throw Error("错误的目标路径");
        }
        items.splice(args.index, 1);
        if (dir) dir.bytes -= target.bytes;
        folders.sort((a, b) => b.bytes - a.bytes);
        return;
      }
      throw Error("Unexpected command " + command);
    },
  };
}

async function checkMenus(page) {
  await page.reload();
  const row = name => page.locator(".usage-row").filter({ hasText: name });
  const menu = name => page.getByRole("menuitem", { name, exact: true });
  const button = name => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const context = async node => {
    await node.click({ button: "right" });
    await menu("打开所在目录").waitFor();
  };
  const last = () => page.evaluate(() => window.requests.at(-1));
  const remove = async node => {
    await context(node);
    await menu("删除到回收站").click();
    await dialog.waitFor();
  };
  const confirm = async () => {
    await button("移到回收站").click();
    await dialog.waitFor({ state: "hidden" });
    await page.getByText("分析完成", { exact: true }).waitFor();
  };
  await row("备份.zip").click();
  await context(row("视频"));
  await menu("打开所在目录").click();
  assert.deepEqual(await last(), { command: "reveal_disk_item", args: { folder: 0, index: 1 } });
  const child = page.locator(".usage-inside > span").filter({ hasText: "海边.jpg" });
  await context(child);
  assert.equal(await page.locator(".ruri-ctx-heading").textContent(), "海边.jpg");
  if (process.env.RURI_ANALYSIS_SCREENSHOT) {
    await page.screenshot({ path: "src-tauri/target/analysis-menu.png" });
  }
  await menu("打开所在目录").click();
  assert.deepEqual(await last(), { command: "reveal_disk_item", args: { folder: 1, index: 0 } });
  await remove(child);
  assert.ok((await dialog.textContent()).includes("D:\\素材\\旅行照片\\海边.jpg"));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window.requests.some(r => r.command === "recycle_disk_item")), false);
  await remove(child);
  await page.evaluate(() => { window.delayDelete = window.delayRefresh = true; });
  await button("移到回收站").click();
  const bar = dialog.getByRole("progressbar");
  await bar.waitFor();
  assert.equal(await bar.getAttribute("aria-valuenow"), null);
  assert.ok(await button("正在移动…").isDisabled());
  await page.keyboard.press("Escape");
  assert.ok(await dialog.isVisible());
  assert.equal((await last()).command, "recycle_disk_item");
  await page.evaluate(() => window.finishDelete());
  await page.waitForFunction(() => !!window.finishRefresh);
  assert.equal(await bar.getAttribute("aria-valuenow"), "1");
  assert.ok(await button("正在更新占比…").isDisabled());
  await page.evaluate(() => window.finishRefresh());
  await dialog.waitFor({ state: "hidden" });
  await page.getByText("650 MB", { exact: true }).waitFor();
  assert.equal(await child.count(), 0);
  assert.match(await row("旅行照片").innerText(), /38.5%/);
  assert.match(await row("视频").innerText(), /30.8%/);
  await row("旅行照片").click();
  await remove(row("山顶.jpg"));
  await confirm();
  assert.match(await row("傍晚.jpg").innerText(), /100%/);
  await page.keyboard.press("Backspace");
  await page.getByText("530 MB", { exact: true }).waitFor();
  assert.match(await page.locator(".usage-row").first().innerText(), /视频/);
  await page.evaluate(() => { window.failRecycle = true; });
  await remove(page.locator(".usage-tile").filter({ hasText: "备份.zip" }));
  await button("移到回收站").click();
  await page.getByRole("alert").filter({ hasText: "测试拒绝访问" }).waitFor();
  await button("取消").click();
  await row("备份.zip").waitFor();
  await page.evaluate(() => { window.failRecycle = false; });
  await remove(row("视频"));
  assert.match(await dialog.textContent(), /全部内容/);
  await confirm();
  await page.getByText("330 MB", { exact: true }).waitFor();
  assert.equal(await row("视频").count(), 0);
  assert.equal(await page.evaluate(() => window.requests.some(r => r.command === "control_disk_analysis")), false);

  await page.reload();
  await page.evaluate(() => { window.smallPages = true; });
  await row("旅行照片").click();
  await row("海边.jpg").waitFor();
  await page.keyboard.press("Backspace");
  await page.locator(".usage-tile").filter({ hasText: "其他项目" }).click({ button: "right" });
  assert.equal(await page.getByRole("menu").count(), 0);
  await page.getByTitle("下一页").click();
  await row("音乐.flac").waitFor();
  await page.getByTitle("下一页").click();
  await remove(row("空目录"));
  await confirm();
  await row("音乐.flac").waitFor();
  assert.equal(await page.locator(".usage-pages").innerText(), "2 / 2");
  console.log("Disk item menu, nested targets, cancellation, failed and successful recycling, reranking and last page passed");
}

async function check(page) {
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const row = name => page.locator(".usage-row").filter({ hasText: name });
  const button = name => page.getByRole("button", { name, exact: true });
  const area = async () => {
    const bounds = await page.locator(".usage-map").boundingBox();
    const tile = await page.locator(".usage-tile").first().boundingBox();
    return tile.width * tile.height / bounds.width / bounds.height;
  };
  await row("旅行照片").waitFor();
  await page.locator(".usage-inside").first().waitFor();
  assert.equal(await page.locator(".usage-tile").count(), 6);
  assert.equal(await page.locator(".usage-row").count(), 7);
  assert.ok(Math.abs(await area() - .6) < .001);
  assert.match(await row("旅行照片").innerText(), /60%/);
  if (process.env.RURI_ANALYSIS_SCREENSHOT) {
    await page.screenshot({ path: "src-tauri/target/analysis-window.png" });
  }
  await page.locator(".usage-tile").first().click();
  await row("海边.jpg").waitFor();
  assert.match(await row("海边.jpg").innerText(), /58.3%/);
  await row("傍晚.jpg").click();
  await button("定位文件").click();
  assert.deepEqual(await page.evaluate(() => window.requests.at(-1)),
    { command: "reveal_disk_item", args: { folder: 1, index: 1 } });
  await page.keyboard.press("Backspace");
  await row("空目录").click();
  await page.getByText("没有可统计的文件").waitFor();
  await page.getByTitle("上一级 (Backspace)").click();
  await button("打开目录").click();
  assert.deepEqual(await page.evaluate(() => window.requests.at(-1)),
    { command: "reveal_disk_item", args: { folder: 0, index: null } });
  await page.setViewportSize({ width: 790, height: 510 });
  await page.waitForTimeout(150);
  assert.ok(Math.abs(await area() - .6) < .001);
  assert.ok(await page.evaluate(() => document.querySelector(".usage").scrollWidth <= innerWidth));
  await button("重新分析").click();
  await page.getByText("正在分析", { exact: true }).waitFor();
  await button("停止").click();
  await page.getByText("已停止 · 部分结果").waitFor();
  await page.locator(".usage-tile").filter({ hasText: "其他项目" }).click();
  await row("示例.pdf").waitFor();
  await page.locator(".usage-tile").filter({ hasText: "备份.zip" }).click();
  await row("备份.zip").waitFor();
  await button("定位文件").click();
  assert.deepEqual(await page.evaluate(() => window.requests.at(-1)),
    { command: "reveal_disk_item", args: { folder: 0, index: 2 } });
  await page.getByTitle("下一页").click();
  await row("示例.pdf").waitFor();
  await page.getByTitle("上一页").click();
  await row("旅行照片").waitFor();
  await page.evaluate(() => { window.failure = "无法访问测试目录"; });
  await page.getByTitle("下一页").click();
  await page.getByText("无法访问测试目录", { exact: true }).waitFor();
  const result = await page.evaluate(async () => {
    const { treemap } = await import("/src/utils/treemap.ts");
    for (const n of [1, 5, 30, 100, 10000]) {
      const items = Array.from({ length: n }, (_, i) => ({ bytes: n - i }));
      const total = (n * (n + 1)) / 2;
      for (const [w, h] of [[30, 50], [740, 520], [530, 870]]) {
        const boxes = treemap(items.slice(0, 64), total, w, h);
        let covered = 0;
        for (const [i, box] of boxes.entries()) {
          const area = box.width * box.height;
          covered += area;
          if (Math.abs(area / (w * h) - box.item.bytes / total) > 1e-6) return "incorrect area";
          if (box.left < 0 || box.top < 0 || box.left + box.width > w + 1e-5 || box.top + box.height > h + 1e-5) return "out of bounds";
          for (const other of boxes.slice(0, i)) {
            if (Math.min(other.left + other.width, box.left + box.width) - Math.max(other.left, box.left) > 1e-5 &&
                Math.min(other.top + other.height, box.top + box.height) - Math.max(other.top, box.top) > 1e-5) return "overlap";
          }
        }
        if (Math.abs(covered - w * h) > 1e-5) return "missing area";
      }
    }
    return "ok";
  });
  assert.equal(result, "ok");
  assert.deepEqual(errors, []);
  console.log("Disk analysis area, navigation, selection, paging, resize, stop and restart passed");
}

(async () => {
  const { createServer } = await import("vite");
  const server = await createServer({ define: { "import.meta.env.VITE_USE_NATIVE_FS": '"true"' },
    server: { host: "127.0.0.1", port: 14644, strictPort: false } });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const page = await browser.newPage({ viewport: { width: 1160, height: 740 } });
    page.setDefaultTimeout(5500);
    await page.addInitScript(simulate);
    await page.goto(server.resolvedUrls.local[0]);
    await check(page);
    await checkMenus(page);
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
