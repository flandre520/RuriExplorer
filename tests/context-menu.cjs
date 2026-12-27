// Run with Playwright and Edge installed. Shell calls are recorded, never executed.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

async function testMenu(page) {
  const errors = [];
  page.on("pageerror", (e) => { errors.push(e.message); console.error(e.stack); });
  const row = page.locator(".ruri-file-row");
  const item = name => page.getByRole("menuitem", { name });
  const check = name => page.getByRole("menuitemcheckbox", { name });
  const background = async () => {
    await page.locator(".ruri-viewport-scroll").evaluate(el => el.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true,
        clientX: innerWidth - 8, clientY: innerHeight - 8 })));
    await item("Git Bash Here").waitFor();
  };
  const choose = async (menu, option) => {
    await background();
    await item(menu).hover();
    await check(option).click();
  };
  const installBridge = async () => {
    await row.first().waitFor();
    await page.evaluate(() => {
      window.calls = [];
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback() { return 1; },
        async invoke(name, args) {
          if (name === "plugin:event|listen") return args.handler;
          if (name === "plugin:event|unlisten") return;
          if (name === "explorer_tools") return ["AnyCode", "git_shell", "UGitShowLog"];
          if (name === "clipboard_state") return [window.clipboardSequence ?? 1, true];
          if (name === "choose_menu_program") return "C:\\Program Files\\Test App.exe";
          window.calls.push({ name, args });
          if (name === "explorer_action" && args.action === "paste") return { ok: true, affectedPaths: [] };
        }
      };
    });
  };
  const lastCall = () => page.evaluate(() => window.calls.at(-1));
  await installBridge();
  await background();
  assert.equal(await item("Git GUI Here").count(), 0);
  await item("查看").hover();
  await check("缩略图网格").waitFor();
  for (const menu of await page.getByRole("menu").all()) {
    const box = await menu.boundingBox();
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1100 && box.y + box.height <= 720);
  }
  await check("缩略图网格").click();
  await page.locator(".ruri-grid-card").first().waitFor();
  await choose("分组依据", "类型");
  assert.ok(await page.locator(".ruri-file-group").count() > 1);
  await choose("查看", "紧凑多列");
  await page.locator(".ruri-compact-item").first().waitFor();
  await choose("查看", "详细列表");
  await choose("分组依据", "无分组");
  const names = () => page.locator(".ruri-file-row .is-name").allTextContents();
  const initial = await names();
  await choose("排序方式", "降序");
  assert.notDeepEqual(await names(), initial);
  await background();
  await item(/^新建$/).hover();
  await item("文本文档").click();
  const input = page.locator(".ruri-inline-rename");
  assert.deepEqual(await input.evaluate(el => [el.selectionStart, el.selectionEnd]), [0, "新建文本文档".length]);
  await input.fill("menu-test.txt");
  await input.press("Enter");
  await row.filter({ hasText: "menu-test.txt" }).waitFor();
  await page.keyboard.press("Control+z");
  const txt = row.filter({ hasText: "新建文本文档.txt" });
  await txt.waitFor();
  await txt.click({ button: "right" });
  await item("Windows 原生菜单").click();
  assert.equal((await lastCall()).args.background, false);
  assert.ok((await lastCall()).args.paths[0].endsWith("新建文本文档.txt"));
  await row.filter({ hasNotText: "新建文本文档.txt" }).first().click({ modifiers: ["Control"] });
  await txt.click({ button: "right" });
  await item("属性").click();
  assert.equal((await lastCall()).args.paths.length, 2);
  await background();
  await item("Git Bash Here").click();
  const target = (await lastCall()).args;
  assert.equal(target.background, true);
  assert.equal(target.action, "git_shell");
  assert.equal(target.paths.length, 1);
  await txt.click({ button: "right" });
  await item(/^剪切/).click();
  await page.locator(".ruri-file-row.is-cut").filter({ hasText: "新建文本文档.txt" }).waitFor();
  await page.evaluate(() => { window.clipboardSequence = 2; });
  await background();
  await item(/^粘贴/).click();
  assert.equal((await lastCall()).args.action, "paste");
  assert.equal(await page.locator(".is-cut").count(), 0);
  await background();
  await item("自定义右键菜单").click();
  await page.getByRole("checkbox", { name: "显示新建文件夹" }).uncheck();
  await page.getByRole("textbox", { name: "刷新名称" }).fill("重新读取");
  await page.getByRole("button", { name: "上移刷新" }).click();
  await page.getByRole("button", { name: "添加程序" }).click();
  await page.getByRole("textbox", { name: "Test App.exe名称" }).fill("用测试程序打开");
  await page.getByRole("button", { name: "保存" }).click();
  await page.reload();
  await installBridge();
  await background();
  assert.equal(await item("新建文件夹").count(), 0);
  const order = await page.locator(".ruri-ctx-item span").allTextContents();
  assert.equal(order.indexOf("重新读取"), order.indexOf("分组依据") - 1);
  await item("用测试程序打开").click();
  assert.deepEqual(await lastCall(), { name: "open_menu_program",
    args: { program: "C:\\Program Files\\Test App.exe", paths: target.paths } });
  await row.first().click({ button: "right" });
  assert.equal(await item("用测试程序打开").count(), 0);
  await page.keyboard.press("Escape");
  await background();
  await item("自定义右键菜单").click();
  await page.getByRole("button", { name: "恢复默认" }).click();
  await page.getByRole("button", { name: "保存" }).click();
  await background();
  await item("新建文件夹").waitFor();
  assert.equal(await item("用测试程序打开").count(), 0);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 860, height: 540 });
  // The menu closes on resize. Open it after the pending resize event.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  await background();
  await item(/^新建$/).hover();
  await item("Windows 新建菜单").click();
  assert.equal((await lastCall()).args.action, "new");
  await background();
  await item("授予访问权限").click();
  assert.equal((await lastCall()).args.action, "sharing");
  await background();
  await item("自定义右键菜单").click();
  const bounds = await page.getByRole("dialog").boundingBox();
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 540);
  await page.getByRole("textbox", { name: "刷新名称" }).fill("取消后不应保存");
  await page.keyboard.press("Escape");
  await background();
  await item(/^刷新/).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("menu").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Menus, view, sort, groups, rename undo, Shell targets and preferences passed");
}

(async () => {
  const { createServer } = await import("vite");
  const server = await createServer({ server: { host: "127.0.0.1", port: 14640, strictPort: false } });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const page = await browser.newPage({ viewport: { width: 1100, height: 720 } });
    page.setDefaultTimeout(5000);
    await page.route("**/src/services/fsService.ts*", async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace("return new MockFileSystemService();",
        'return Object.assign(new MockFileSystemService(), {backendKind:"tauri"});');
      await route.fulfill({ response, body });
    });
    await page.goto(server.resolvedUrls.local[0]);
    await testMenu(page);
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
