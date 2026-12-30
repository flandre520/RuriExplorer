// Run with Playwright and Edge installed: node tests/tab-switching.cjs
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

async function checkTabOverflow(page) {
  await page.setViewportSize({ width: 900, height: 640 });
  await page.evaluate(() => localStorage.setItem("ruri-explorer.tabs.v1", JSON.stringify({
    tabs: Array.from({ length: 16 }, () => ({ path: "D:\\allProject\\RuriExplorer" })),
    activeIndex: 0,
  })));
  await page.reload();
  const strip = page.getByRole("tablist");
  const tabs = page.getByRole("tab");
  const add = page.getByRole("button", { name: "新建标签页", exact: true });
  const waitForTab = index => page.waitForFunction(i => {
    const list = document.querySelector('[role="tablist"]');
    const tab = list?.querySelectorAll('[role="tab"]')[i];
    if (tab?.getAttribute("aria-selected") !== "true") return false;
    const bounds = list.getBoundingClientRect();
    const rect = tab.getBoundingClientRect();
    return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
  }, index);
  await waitForTab(0);
  assert.equal(await tabs.count(), 16);
  assert.ok(await strip.evaluate(el => el.scrollWidth > el.clientWidth));
  await strip.hover();
  await page.mouse.wheel(0, 240);
  await page.waitForFunction(() => document.querySelector(".ruri-tabstrip").scrollLeft > 0);
  assert.equal(await tabs.first().getAttribute("aria-selected"), "true");
  await page.mouse.wheel(0, -480);
  await waitForTab(0);
  await page.mouse.wheel(120, 0);
  await page.waitForFunction(() => document.querySelector(".ruri-tabstrip").scrollLeft > 0);
  assert.equal(await tabs.first().getAttribute("aria-selected"), "true");

  // Clicking the add button must not require scrolling to the end.
  assert.ok((await add.boundingBox()).x >= await strip.evaluate(el => el.getBoundingClientRect().right));
  await add.click();
  await waitForTab(16);
  await page.keyboard.press("Control+1");
  await waitForTab(0);
  await page.keyboard.press("Control+Shift+Tab");
  await waitForTab(16);
  await page.setViewportSize({ width: 1280, height: 640 });
  await waitForTab(16);
  await page.setViewportSize({ width: 860, height: 640 });
  await waitForTab(16);
  await page.reload();
  await waitForTab(16);
  console.log("Tab overflow: wheel, horizontal scrolling, new tab, shortcuts, resize and restore passed");
}

async function checkTabs(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForSelector(".ruri-details-list");
  await page.evaluate(async () => {
    const { MockFileSystemService } = await import("/src/services/mockFsService.ts");
    const mock = MockFileSystemService.prototype;
    const { listDirectory, readFilePreview } = mock;
    window.stats = { lists: 0, previews: 0, images: 0, thumbs: 0 };
    window.watches = new Map();
    mock.watchDirectory = async function(path, cb) {
      window.watches.set(cb, path);
      return () => window.watches.delete(cb);
    };
    mock.readFilePreview = async function(...args) {
      window.stats.previews++;
      if (window.slowPreview) await new Promise(resolve => { window.finishPreview = resolve; });
      return readFilePreview.call(this, ...args);
    };
    mock.folderImages = async function(path) {
      window.stats.images++;
      return [path + "/image.png"];
    };
    mock.gridThumbnail = async function() {
      window.stats.thumbs++;
      return new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="192" height="120"/>'],
        { type: "image/svg+xml" });
    };
    mock.listDirectory = async function(path, hidden) {
      window.stats.lists++;
      if (window.slowList) await new Promise(resolve => { window.finishList = resolve; });
      const listing = await listDirectory.call(this, path, hidden);
      if (path.endsWith("RuriExplorer")) {
        const folder = listing.entries.find(e => e.isDir);
        listing.entries = Array.from({ length: 110 }, (_, i) => ({
          ...folder, id: String(i), name: "folder" + i, path: folder.path + i,
        }));
      }
      return listing;
    };
  });

  const key = async (k) => {
    await page.keyboard.press(k);
    await page.waitForTimeout(200);
  };
  const snap = () => page.evaluate(() => ({
    ...window.stats,
    top: document.querySelector(".ruri-viewport-scroll")?.scrollTop,
    selected: document.querySelector(".ruri-viewport [aria-selected=true]")?.textContent,
    filter: document.querySelector('input[placeholder*="筛选"]')?.value,
    grid: !!document.querySelector(".ruri-grid-list"),
  }));
  const pictures = page.locator(".ruri-sidebar-item").filter({ hasText: "图片" });
  await pictures.click();
  await page.getByTitle("后退 (Alt+←)").click();
  await page.getByTitle("缩略图网格").click();
  await page.locator(".ruri-viewport-scroll").focus();
  await page.keyboard.insertText("folder55");
  await page.keyboard.press("Escape");
  await page.locator('.ruri-grid-card[aria-posinset="56"]').click();
  await page.waitForTimeout(450);
  const before = await snap();
  assert.ok(before.top > 0 && before.thumbs > 0 && before.selected);
  await page.getByTitle("新建标签页 (Ctrl+T)").click();
  await pictures.click();
  await page.getByTitle("详细列表").click();
  await page.locator('input[placeholder*="筛选"]').fill("png");
  await page.waitForTimeout(350);
  const second = await snap();
  await key("Control+1");
  const after = await snap();
  console.log({ before, second, after });
  assert.equal(after.lists, second.lists);
  assert.equal(after.images, second.images);
  assert.equal(after.thumbs, second.thumbs);
  assert.equal(after.previews, second.previews);
  assert.equal(after.top, before.top);
  assert.equal(after.selected, before.selected);
  assert.equal(after.filter, "");
  assert.equal(after.grid, true);
  await key("Control+Tab");
  assert.deepEqual(await snap(), second);
  await page.evaluate(() => {
    for (const [notify, path] of window.watches) {
      if (path.endsWith("RuriExplorer")) {
        notify();
        notify();
      }
    }
  });
  await page.waitForTimeout(150);
  assert.equal((await snap()).lists, second.lists);
  await key("Control+Shift+Tab");
  assert.equal((await snap()).lists, second.lists + 1);
  await key("F5");
  assert.equal((await snap()).lists, second.lists + 2);
  await key("Control+w");
  assert.equal((await snap()).lists, second.lists + 2);
  assert.equal(await page.evaluate(() => window.watches.size), 1);
  // Two tabs on the same path must not share filters or selection. Switch
  // away before the second tab finishes its initial list and preview reads.
  await page.evaluate(() => { window.slowList = true; });
  await page.getByTitle("新建标签页 (Ctrl+T)").click();
  await page.waitForFunction(() => !!window.finishList);
  const loading = await snap();
  await page.getByRole("tab").first().click();
  assert.equal((await snap()).filter, "png");
  await page.getByRole("tab").last().click();
  assert.equal((await snap()).filter, "");
  assert.equal((await snap()).lists, loading.lists);
  await page.evaluate(() => {
    window.slowList = false;
    window.finishList();
    window.slowPreview = true;
  });
  await page.locator(".ruri-details-list [role=option]").first().click();
  await page.waitForFunction(() => !!window.finishPreview);
  const pending = await snap();
  await key("Control+Tab");
  await key("Control+Tab");
  await page.evaluate(() => window.finishPreview());
  await page.waitForTimeout(120);
  assert.deepEqual(await snap(), pending);
  assert.equal(await page.evaluate(() => window.watches.size), 2);
  await key("Control+w");
  assert.equal(await page.evaluate(() => window.watches.size), 1);
  // Persist the same folder twice with different views and one distinct path.
  await key("Control+t");
  await page.getByTitle("缩略图网格").click();
  await key("Control+t");
  await page.locator(".ruri-sidebar-item").filter({ hasText: "文档" }).click();
  await key("Control+2");
  const tabs = () => page.getByRole("tab").evaluateAll(nodes =>
    nodes.map(el => [el.dataset.dropPath, el.getAttribute("aria-selected")]));
  const saved = await tabs();
  assert.equal(saved.length, 3);
  assert.equal(saved[0][0], saved[1][0]);
  assert.notEqual(saved[0][0], saved[2][0]);
  assert.equal(saved[1][1], "true");
  await page.reload();
  await page.locator(".ruri-grid-list").waitFor();
  assert.deepEqual(await tabs(), saved);
  await key("Control+1");
  await page.locator(".ruri-details-list").waitFor();
  assert.equal((await snap()).filter, "");
  await key("Control+w");
  const remaining = await tabs();
  await page.reload();
  await page.getByRole("tab").first().waitFor();
  assert.deepEqual(await tabs(), remaining);
  await page.evaluate(() => localStorage.setItem("ruri-explorer.tabs.v1", "{broken"));
  await page.reload();
  await page.getByRole("tab").first().waitFor();
  assert.equal((await tabs()).length, 1);
  await checkTabOverflow(page);
  assert.deepEqual(errors, []);
  console.log("Tab restoration, independent views, cached previews, changes and refresh passed");
}

(async () => {
  const { createServer } = await import("vite");
  const server = await createServer({ server: { host: "127.0.0.1", port: 14639, strictPort: false } });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const page = await browser.newPage({ viewport: { width: 1400, height: 920 } });
    page.setDefaultTimeout(6000);
    await page.goto(server.resolvedUrls.local[0]);
    await checkTabs(page);
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
