// Run with Playwright and Edge installed. The file list is in memory.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

async function check(page) {
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  const button = name => page.getByRole("button", { name, exact: true });
  const viewport = page.locator(".ruri-viewport-scroll");
  const options = viewport.getByRole("option");
  const fields = page.locator(".ruri-popover-item");
  await options.first().waitFor();
  await button("切换预览面板").click();
  for (const mode of ["缩略图网格", "紧凑多列", "详细列表"]) {
    await button(mode).click();
    await button("排序方式").click();
    await fields.first().waitFor();
    const covered = await fields.evaluateAll(items => items.flatMap(item => {
      const rect = item.getBoundingClientRect();
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return item.contains(top) ? [] : [top?.className];
    }));
    assert.deepEqual(covered, [], mode + " sort menu is covered by " + covered);
    await fields.first().click();
    await button("排序方式").click();
    await fields.filter({ hasText: "名称" }).getByText("降序").waitFor();
    await fields.first().click();
  }
  await button("切换预览面板").click();
  await button("排序方式").click();
  await fields.nth(2).click();
  await button("排序方式").click();
  await fields.first().click();
  await button("排序方式").click();
  await page.keyboard.press("Escape");
  await fields.first().waitFor({ state: "hidden" });

  // A large directory with both Chinese folders and files far below the fold.
  await page.evaluate(async () => {
    const { MockFileSystemService } = await import("/src/services/mockFsService.ts");
    const names = ["大模型", "漫画", "黑夜君临", "Alpha.txt", "Beta.txt", "Zebra.jpg", "Zulu.txt",
      ...Array.from({ length: 1755 }, (_, i) => "item" + i + ".txt")];
    MockFileSystemService.prototype.listDirectory = async function (path) {
      const entries = names.map((name, index) => ({
        name, id: name, path: path + "\\" + name, isDir: index < 3,
        kind: index < 3 ? "folder" : "text", extension: "", size: index,
        modifiedAt: 0, createdAt: 0, isHidden: false, isReadonly: false,
      }));
      return { entries, path, totalCount: entries.length, parentPath: null, elapsedMs: 1 };
    };
    MockFileSystemService.prototype.readFilePreview = async path => ({ path, kind: "text", textContent: path });
  });
  await page.keyboard.press("F5");
  await viewport.locator('[aria-setsize="1762"]').first().waitFor();
  assert.ok(await options.count() < 100);
  const keyboard = page.keyboard;
  const jump = page.getByLabel("按名称快速定位");
  const navigate = async key => {
    await keyboard.press(key);
    return viewport.evaluate(async list => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const rows = [...list.querySelectorAll('[role="option"]')];
      const selected = rows.filter(row => row.getAttribute("aria-selected") === "true");
      const bounds = list.getBoundingClientRect();
      return {
        indices: selected.map(row => Number(row.ariaPosInSet) - 1),
        left: selected[0]?.offsetLeft,
        top: list.scrollTop,
        remaining: list.scrollHeight - list.clientHeight - list.scrollTop,
        visible: selected.every(row => {
          const rect = row.getBoundingClientRect();
          return rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1;
        }),
      };
    });
  };
  const checkCaret = async input => {
    const before = await selection();
    await keyboard.press("Alt+a");
    assert.deepEqual(await selection(), before);
    await keyboard.press("Home");
    assert.equal(await input.evaluate(el => el.selectionStart), 0);
    await keyboard.press("End");
    assert.equal(await input.evaluate(el => el.selectionStart), (await input.inputValue()).length);
  };
  const selected = async name => {
    const el = viewport.locator('[aria-selected="true"] .ruri-file-name');
    await el.waitFor();
    assert.equal(await el.textContent(), name);
    assert.ok(await el.evaluate(node => {
      const rect = node.getBoundingClientRect();
      const panel = node.closest(".ruri-viewport-scroll").getBoundingClientRect();
      return rect.top >= panel.top && rect.bottom <= panel.bottom;
    }), name + " must be visible");
  };
  const ime = await page.context().newCDPSession(page);
  const mouse = page.mouse;
  const selection = () => options.evaluateAll(rows => rows.flatMap(node =>
    node.getAttribute("aria-selected") === "true" ? [Number(node.ariaPosInSet) - 1] : []));
  const checkAll = async () => {
    assert.match(await page.locator(".ruri-status-selected").textContent(), /已选择 1762 项/);
    assert.equal((await selection()).length, await options.count());
  };
  const boxSelect = async (from, to, modifier) => {
    if (modifier) await keyboard.down(modifier);
    await mouse.move(...from);
    await mouse.down();
    await mouse.move(...to, { steps: 4 });
    await page.locator(".ruri-selection-box").waitFor();
    await mouse.up();
    if (modifier) await keyboard.up(modifier);
    assert.equal(await page.locator(".ruri-selection-box").count(), 0);
  };
  for (const mode of ["详细列表", "缩略图网格", "紧凑多列"]) {
    await button(mode).click();
    await navigate("Home");
    const cols = await options.evaluateAll(rows => rows.findIndex(el => el.offsetTop > rows[0].offsetTop));
    assert.ok(mode === "详细列表" ? cols === 1 : cols > 1);
    assert.ok(await options.count() < 150, mode + " should only mount the visible window and buffer");
    assert.deepEqual((await navigate("ArrowUp")).indices, [0]);
    assert.deepEqual((await navigate("ArrowRight")).indices, [1]);
    assert.deepEqual((await navigate("ArrowDown")).indices, [1 + cols]);
    assert.deepEqual((await navigate("ArrowUp")).indices, [1]);
    assert.deepEqual((await navigate("ArrowLeft")).indices, [0]);
    assert.deepEqual((await navigate("Shift+ArrowDown")).indices, Array.from({length: cols + 1}, (_, i) => i));
    assert.deepEqual((await navigate("Shift+ArrowUp")).indices, [0]);
    await navigate("End");
    assert.deepEqual((await navigate("ArrowDown")).indices, [1761]);
    await navigate("Home");
    const first = await options.first().boundingBox();
    const secondRow = await options.nth(cols).boundingBox();
    const from = [first.x - 4, first.y + first.height / 2];
    const to = [first.x + 22, secondRow.y + secondRow.height / 2];
    await boxSelect(from, to);
    assert.deepEqual(await selection(), [0, cols]);
    await boxSelect(from, [to[0], from[1] + 2], "Control");
    assert.deepEqual(await selection(), [cols]);
    await boxSelect(from, [to[0], from[1] + 2], "Shift");
    assert.deepEqual(await selection(), [0, cols]);
    if (mode === "详细列表") {
      const third = await options.nth(2).boundingBox();
      await mouse.move(third.x + 250, third.y + third.height / 2);
      await mouse.down();
      const panel = await viewport.boundingBox();
      await mouse.move(first.x + 170, panel.y + panel.height - 2, { steps: 4 });
      await page.waitForFunction(() => document.querySelector(".ruri-viewport-scroll").scrollTop > 60);
      await keyboard.press("Escape");
      await mouse.up();
      assert.equal(await page.locator(".ruri-selection-box").count(), 0);
      assert.deepEqual(await selection(), [0, cols]);
    } else {
      // Select only the first column while scrolling far enough to recycle
      // the starting row. The committed range must include offscreen files.
      const panel = await viewport.boundingBox();
      await mouse.move(...from);
      await mouse.down();
      await mouse.move(to[0], panel.y + panel.height - 2, { steps: 4 });
      const origin = viewport.locator('[aria-posinset="1"]');
      await origin.waitFor({ state: "detached" });
      await mouse.up();
      const indices = await selection();
      assert.ok(indices.length > 1 && indices.every(index => index % cols === 0));
      assert.ok((await page.locator(".ruri-status-selected").textContent())
        .includes("已选择 " + (indices.at(-1) / cols + 1) + " 项"));
      await viewport.evaluate(list => { list.scrollTop = 0; });
      await origin.waitFor();
      assert.deepEqual((await selection()).slice(0, 2), [0, cols]);
    }
    await options.first().click();
    assert.ok(await jump.evaluate(el => el === document.activeElement));
    await keyboard.type("zU");
    await selected("Zulu.txt");
    assert.ok(await viewport.evaluate(el => el.scrollTop > 0));
    await keyboard.press("Escape");
    await keyboard.press("z");
    await selected("Zebra.jpg");
    await keyboard.press("z");
    await selected("Zulu.txt");
    await keyboard.press("Escape");
    await ime.send("Input.imeSetComposition", { text: "manhua", selectionStart: 6, selectionEnd: 6 });
    await keyboard.press("PageUp");
    await selected("Zulu.txt");
    await ime.send("Input.insertText", { text: "漫画" });
    await selected("漫画");
    assert.equal(await jump.inputValue(), "漫画");
    assert.equal(await page.locator(".ruri-status-left > span").first().textContent(), "1762 个项目");
    assert.equal(await page.locator(".ruri-search-input").inputValue(), "");
    await keyboard.press("Escape");
    await keyboard.insertText("大模型");
    await selected("大模型");
    await keyboard.press("Escape");
    await keyboard.type("item1700");
    await selected("item1700.txt");
    await keyboard.press("Backspace");
    assert.equal(await jump.inputValue(), "item170");
    await page.waitForFunction(() => !document.querySelector(".ruri-name-jump-input").value);
    if (mode !== "详细列表") {
      const columns = () => viewport.locator('[role="listbox"]').evaluate(el =>
        getComputedStyle(el).gridTemplateColumns.split(" ").length);
      const reflow = async change => {
        const before = await columns();
        await change();
        await page.waitForFunction(n => {
          const list = document.querySelector(".ruri-viewport-scroll");
          const tracks = getComputedStyle(list.querySelector('[role="listbox"]')).gridTemplateColumns;
          const rect = list.querySelector('[aria-selected="true"]')?.getBoundingClientRect();
          const bounds = list.getBoundingClientRect();
          return tracks.split(" ").length !== n && rect && rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1;
        }, before);
        await selected("item1700.txt");
      };
      await reflow(() => page.setViewportSize({ width: 960, height: 720 }));
      await reflow(() => page.setViewportSize({ width: 1390, height: 840 }));
      if (mode === "缩略图网格") {
        const scale = page.locator(".ruri-zoom-control input");
        await reflow(() => scale.press("End"));
        await reflow(() => scale.press("Home"));
      }
      await viewport.focus();
    }
    await keyboard.type("a");
    await selected("Alpha.txt");
    const home = await navigate("Home");
    assert.deepEqual(home.indices, [0]);
    assert.equal(home.top, 0);
    assert.equal(await jump.inputValue(), "");
    const down = await navigate("PageDown");
    assert.ok(down.visible && down.top > 0 && down.indices[0] > 1);
    assert.equal(down.left, home.left);
    const up = await navigate("PageUp");
    assert.deepEqual(up.indices, [0]);
    assert.ok(up.visible && up.top === 0);
    const end = await navigate("End");
    assert.deepEqual(end.indices, [1761]);
    assert.ok(end.visible && end.remaining <= 1);
    const prev = await navigate("PageUp");
    assert.ok(prev.visible && prev.remaining > 0 && prev.indices[0] < 1760);
    assert.equal(prev.left, end.left);
    assert.deepEqual((await navigate("PageDown")).indices, [1761]);
    assert.deepEqual((await navigate("PageDown")).indices, [1761]);
    const range = await navigate("Shift+PageUp");
    const expected = Array.from({ length: 1762 - prev.indices[0] }, (_, i) => prev.indices[0] + i);
    assert.equal(range.indices[0], expected[0]);
    assert.ok((await page.locator(".ruri-status-selected").textContent()).includes("已选择 " + expected.length + " 项"));
    await viewport.evaluate(list => { list.scrollTop = list.scrollHeight; });
    await viewport.locator('[aria-posinset="1762"]').waitFor();
    assert.deepEqual(await selection(), expected);
    assert.deepEqual((await navigate("Shift+PageDown")).indices, [1761]);
    await keyboard.press("Alt+a");
    await checkAll();
    console.log(mode + " passed");
  }
  await keyboard.press("Control+f");
  const search = page.locator(".ruri-search-input");
  await search.fill("no-matches");
  await viewport.click({ position: { x: 20, y: 160 } });
  for (const key of ["End", "Home", "PageDown", "PageUp"]) {
    assert.deepEqual((await navigate(key)).indices, []);
  }
  await search.fill("item175");
  await checkCaret(search);
  await options.first().click();
  await keyboard.press("Alt+a");
  assert.deepEqual(await selection(), [0, 1, 2, 3, 4, 5]);
  assert.match(await page.locator(".ruri-status-selected").textContent(), /已选择 6 项/);
  await button("详细列表").click();
  await page.locator(".ruri-col-head.is-name").click();
  assert.deepEqual((await navigate("Home")).indices, [0]);
  await selected("item1754.txt");
  assert.deepEqual((await navigate("Shift+End")).indices, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual((await navigate("Shift+Home")).indices, [0]);
  await keyboard.press("End");
  await selected("item175.txt");
  await search.fill("zu");
  assert.equal(await options.count(), 1);
  assert.equal(await jump.inputValue(), "");
  await viewport.click({ position: { x: 20, y: 160 } });
  await keyboard.type("z");
  await selected("Zulu.txt");
  await keyboard.press("F2");
  const rename = page.locator(".ruri-inline-rename");
  await rename.waitFor();
  await rename.fill("Alpha.txt");
  await checkCaret(rename);
  assert.equal(await jump.inputValue(), "");
  await keyboard.press("Escape");
  await keyboard.press("Control+l");
  await page.locator(".ruri-path-input").fill("Beta");
  await checkCaret(page.locator(".ruri-path-input"));
  assert.equal(await jump.inputValue(), "");
  await keyboard.press("Escape");
  await page.getByLabel("清空筛选").click();
  await viewport.evaluate(el => el.dispatchEvent(new MouseEvent("contextmenu", {
    bubbles: true, cancelable: true, clientX: 620, clientY: 400,
  })));
  await page.getByRole("menuitem", { name: "分组依据" }).hover();
  await page.getByRole("menuitemcheckbox", { name: "类型" }).click();
  await page.locator(".ruri-file-group").first().waitFor();
  await options.first().click();
  await keyboard.type("item1420");
  await selected("item1420.txt");
  await keyboard.press("Escape");
  await keyboard.type("xxx");
  await page.getByText("未匹配", { exact: true }).waitFor();
  await selected("item1420.txt");
  await keyboard.press("Escape");
  assert.equal(await jump.inputValue(), "");
  assert.deepEqual((await navigate("End")).indices, [1761]);
  assert.deepEqual((await navigate("Home")).indices, [0]);
  assert.ok((await navigate("PageDown")).visible);
  assert.deepEqual((await navigate("PageUp")).indices, [0]);
  await keyboard.press("Alt+a");
  await checkAll();
  for (const mode of ["缩略图网格", "紧凑多列"]) {
    await button(mode).click();
    await navigate("Home");
    await keyboard.insertText("item1420");
    await selected("item1420.txt");
    await keyboard.press("Escape");
    const end = await navigate("End");
    assert.ok(end.visible && end.remaining <= 1);
    assert.deepEqual(end.indices, [1761]);
    // The preceding group may end with fewer cells than the last group.
    // Use the nearest actual column on each move across the heading.
    const neighbor = step => options.evaluateAll((rows, step) => {
      const current = rows.find(row => row.ariaSelected === "true");
      const across = rows.filter(row => step * (row.offsetTop - current.offsetTop) > 0);
      across.sort((a, b) => step * (a.offsetTop - b.offsetTop) ||
        Math.abs(a.offsetLeft - current.offsetLeft) - Math.abs(b.offsetLeft - current.offsetLeft));
      return Number(across[0].ariaPosInSet) - 1;
    }, step);
    const up = await neighbor(-1);
    assert.deepEqual((await navigate("ArrowUp")).indices, [up]);
    const down = await neighbor(1);
    assert.deepEqual((await navigate("ArrowDown")).indices, [down]);
    await navigate("End");
    await navigate("Shift+Home");
    await checkAll();
  }
  assert.deepEqual(errors, []);
}

(async () => {
  const { createServer } = await import("vite");
  const server = await createServer({ server: { host: "127.0.0.1", port: 14642, strictPort: false } });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const page = await browser.newPage({ viewport: { width: 1390, height: 840 } });
    page.setDefaultTimeout(5000);
    await page.goto(server.resolvedUrls.local[0]);
    await check(page);
    console.log("Sorting and file navigation passed");
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
