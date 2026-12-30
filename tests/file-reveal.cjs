// Run with Playwright and Edge installed. The directory and all changes are in memory.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

async function check(page) {
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  await page.locator(".ruri-file-row").first().waitFor();
  await page.evaluate(async () => {
    const { MockFileSystemService } = await import("/src/services/mockFsService.ts");
    const fs = MockFileSystemService.prototype;
    const root = "D:\\Samples";
    const names = Array.from({ length: 200 }, (_, i) => "folder" + i);
    names.push("Alpha.txt", "Archive.v2.txt", ".env", "CHANGELOG", "folderExtra.v2",
      ...Array.from({ length: 200 }, (_, i) => "file" + i + ".txt"));
    const isFolder = name => name.startsWith("folder") || name === "subfolder" || name === "Zulu";
    fs.listDirectory = async path => {
      const children = path === root ? names : ["subfolder"];
      const entries = children.map(name => ({
        path: path + "\\" + name, name, id: name, isDir: isFolder(name),
        kind: isFolder(name) ? "folder" : "text", size: 0, extension: "",
        modifiedAt: 1, createdAt: 1, isHidden: false, isReadonly: false,
      }));
      if (window.delayRead) {
        // Fire the watcher in the same batch that starts this read. A second
        // request must be able to finish before the original promise resolves.
        if (window.delayRead === "watcher") window.refresh();
        window.delayRead = false;
        await new Promise(resolve => { window.resumeRead = resolve; });
      }
      return { path, parentPath: path.slice(0, path.lastIndexOf("\\")), entries, totalCount: entries.length, elapsedMs: 1 };
    };
    fs.watchDirectory = async (_, refresh) => {
      window.refresh = refresh;
      return () => {};
    };
    fs.renameEntry = async (path, name) => {
      const index = names.indexOf(path.slice(path.lastIndexOf("\\") + 1));
      if (index < 0) throw Error("Unexpected rename: " + path);
      names[index] = name;
      return { ok: true, affectedPaths: [root + "\\" + name] };
    };
    fs.folderImages = async () => [];
    fs.readFilePreview = async path => ({ path, kind: "text", textContent: path });
  });

  const button = name => page.getByRole("button", { name, exact: true });
  const list = page.locator(".ruri-viewport-scroll");
  const item = name => list.getByText(name, { exact: true });
  const press = key => page.keyboard.press(key);
  async function locate(name) {
    if (await item(name).count()) return;
    await list.focus();
    await page.keyboard.insertText(name);
    await press("Escape");
    await checkVisible(name);
  }
  const checkVisible = async name => {
    await page.waitForFunction(expected => {
      const list = document.querySelector(".ruri-viewport-scroll");
      const selected = list.querySelectorAll('[role="option"][aria-selected="true"]');
      if (selected.length !== 1 || selected[0].querySelector(".ruri-file-name")?.textContent !== expected) return false;
      const box = selected[0].getBoundingClientRect();
      const bounds = list.getBoundingClientRect();
      return box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1;
    }, name);
  };
  const rename = async (from, to) => {
    await locate(from);
    await item(from).click();
    await press("F2");
    const input = page.locator(".ruri-inline-rename");
    await input.fill(to);
    await input.press("Enter");
  };
  await press("Control+l");
  await page.locator(".ruri-path-input").fill("D:\\Samples");
  await press("Enter");
  await item("folder0").waitFor();
  const editor = page.locator(".ruri-inline-rename:focus");
  for (const [name, stem, mode] of [
    ["Alpha.txt", "Alpha", "详细列表"],
    ["Archive.v2.txt", "Archive.v2", "缩略图网格"],
    [".env", ".env", "紧凑多列"],
    ["CHANGELOG", "CHANGELOG", "紧凑多列"],
    ["folderExtra.v2", "folderExtra.v2", "详细列表"],
  ]) {
    await button(mode).click();
    await locate(name);
    if (name === "Archive.v2.txt") {
      await item(name).click({ button: "right" });
      await page.getByRole("menuitem", { name: /^重命名/ }).click();
    } else {
      await item(name).click();
      await press("F2");
    }
    assert.deepEqual(await editor.evaluate(el => [el.selectionStart, el.selectionEnd]),
      [stem.length, stem.length], name);
    await page.keyboard.insertText("新版");
    assert.equal(await editor.inputValue(), stem + "新版" + name.slice(stem.length));
    if (name === "Archive.v2.txt") {
      await press("Enter");
      await checkVisible("Archive.v2新版.txt");
      await press("Control+z");
      await checkVisible(name);
    } else {
      await press("Escape");
    }
    await item(name).waitFor();
  }
  await rename("Alpha.txt", "Zulu.txt");
  await checkVisible("Zulu.txt");
  await press("ArrowUp");
  assert.equal(await list.locator('[aria-selected="true"] .ruri-file-name').textContent(), "file199.txt");
  await press("Control+z");
  await checkVisible("Alpha.txt");

  // A watcher refresh can finish before the explicit post-rename listing.
  await button("缩略图网格").click();
  const search = page.locator(".ruri-search-input");
  await search.fill("folder0");
  await page.evaluate(() => { window.delayRead = "watcher"; });
  await rename("folder0", "Zulu");
  await page.waitForFunction(() => !!window.resumeRead);
  await checkVisible("Zulu");
  await page.evaluate(() => window.resumeRead());
  assert.equal(await search.inputValue(), "");

  for (const [mode, back] of [
    ["缩略图网格", () => press("Alt+ArrowLeft")],
    ["详细列表", () => button("上一级").click()],
    ["紧凑多列", () => press("Backspace")],
    ["详细列表", () => press("Alt+ArrowUp")],
    ["详细列表", () => button("后退").click()],
    ["缩略图网格", () => page.locator(".ruri-crumb-btn").filter({ hasText: "Samples" }).click()],
  ]) {
    await button(mode).click();
    await locate("folder180");
    await item("folder180").dblclick();
    await item("subfolder").waitFor();
    await back();
    await checkVisible("folder180");
    assert.ok(await list.evaluate(el => el.scrollTop > 0));
  }
  // A breadcrumb can skip multiple levels. Pick the direct child of the
  // destination, and don't reapply the selection on later tab switches.
  await item("folder180").dblclick();
  await item("subfolder").dblclick();
  await page.getByRole("tab", { name: "subfolder" }).waitFor();
  await page.locator(".ruri-crumb-btn").filter({ hasText: "Samples" }).click();
  await checkVisible("folder180");
  await press("Home");
  await checkVisible("folder1");
  await press("Control+t");
  await item("folder1").waitFor();
  assert.equal(await list.locator('[aria-selected="true"]').count(), 0);
  await press("Control+Tab");
  await checkVisible("folder1");
  await press("F5");
  await checkVisible("folder1");
  assert.equal(await list.evaluate(el => el.scrollTop), 0);
  // A late child listing must not replace the parent after rapid navigation.
  await button("详细列表").click();
  await locate("folder180");
  await page.evaluate(() => { window.resumeRead = null; window.delayRead = true; });
  await item("folder180").dblclick();
  await page.waitForFunction(() => !!window.resumeRead);
  await press("Alt+ArrowLeft");
  await checkVisible("folder180");
  await page.evaluate(async () => {
    window.resumeRead();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await checkVisible("folder180");
  assert.equal(await item("subfolder").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Rename, undo, watcher refresh and return-to-parent selection passed");
}

(async () => {
  const { createServer } = await import("vite");
  const server = await createServer({ server: { host: "127.0.0.1", port: 14643, strictPort: false } });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const page = await browser.newPage({ viewport: { width: 1260, height: 680 } });
    page.setDefaultTimeout(5000);
    await page.goto(server.resolvedUrls.local[0]);
    await check(page);
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
