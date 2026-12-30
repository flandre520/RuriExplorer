// Run with Playwright and Edge installed. No desktop files, clipboard or Run entries are changed.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

function simulateTauri() {
  const callbacks = new Map();
  const events = new Map();
  let id = 0;
  window.calls = [];
  window.acknowledged = [];
  window.folders = JSON.parse(sessionStorage.getItem("boot-folders") || "[]");
  window.openFolder = request => {
    window.folders.push(request);
    for (const [key, name] of events) {
      if (name === "folder-open") callbacks.get(key)({ payload: null });
    }
  };
  window.sequence = 1;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener(_, key) { events.delete(key); } };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback(callback) { callbacks.set(++id, callback); return id; },
    async invoke(command, args = {}) {
      switch (command) {
        case "plugin:event|listen":
          events.set(args.handler, args.event);
          return args.handler;
        case "plugin:event|unlisten":
        case "watch_directory":
        case "apply_window_material": return;
        case "check_for_update":
          window.checks = (window.checks || 0) + 1;
          if (window.offline) throw "无法连接 GitHub";
          return JSON.parse(sessionStorage.getItem("test-release") || "null");
        case "install_update":
          (window.installs ??= []).push(args);
          if (window.failInstall) throw "新版启动失败，已恢复原程序";
          await new Promise(resolve => { window.finishInstall = resolve; });
          return;
        case "download_update":
          window.downloads = (window.downloads || 0) + 1;
          if (window.failUpdate) throw "校验失败";
          args.onProgress.onmessage(30);
          await new Promise(resolve => { window.completeUpdate = resolve; });
          return "C:\\Downloads\\RuriExplorer-" + args.version + ".exe";
        case "delete_entries": {
          const { paths, toTrash, onProgress } = args;
          window.calls.push({ command, args: { paths, toTrash } });
          window.reportCompleted = n => onProgress.onmessage(n);
          const count = await new Promise(resolve => { window.finishDeletion = resolve; });
          const affectedPaths = paths.slice(0, count);
          window.samples = window.samples.filter(name => !affectedPaths.includes(window.listedPath + "\\" + name));
          return { ok: count === paths.length, affectedPaths, error: "临时文件被占用" };
        }
        case "plugin:path|resolve_directory": return "C:\\Samples";
        case "get_drives": return [{ id: "D", label: "资料", mountPoint: "D:\\", totalBytes: 1000, availableBytes: 700 }];
        case "open_disk_analysis":
          window.calls.push({ command, args });
          return;
        case "get_quick_access": return window.pins ?? [];
        case "set_quick_access": {
          window.calls.push({ command, args });
          window.pins = args.pinned ? [{ id: "pin", path: args.path, label: args.path.split("\\").pop(),
            pinned: true, icon: "folder" }] : [];
          return window.pins;
        }
        case "folder_images": return [];
        case "cancel_thumbnail": return;
        case "grid_thumbnail": {
          (window.iconRequests ??= []).push(args.path);
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 64;
          canvas.getContext("2d").fillRect(0, 0, 64, 64);
          return (await new Promise(resolve => canvas.toBlob(resolve))).arrayBuffer();
        }
        case "folder_default":
          if (args.enabled !== null) sessionStorage.setItem("test-folder", String(args.enabled));
          return sessionStorage.getItem("test-folder") === "true";
        case "take_folder_requests": return window.folders.splice(0);
        case "confirm_folder_open": window.acknowledged.push(args.token); return;
        case "run_organize":
          window.calls.push({ command, args });
          if (window.holdTask) await new Promise(resolve => { window.finishTask = resolve; });
          return { count: 2, bytes: 32000, skipped: 0, errors: [], done: true };
        case "list_directory": {
          if (args.path === "::{645FF040-5081-101B-9F08-00AA002F954E}") {
            const entries = [{ name: "old.txt", path: "recycle:opaque-key", originalPath: "D:\\old.txt" }];
            return { path: args.path, parentPath: null, entries, totalCount: 1, elapsedMs: 1 };
          }
          window.listedPath = args.path;
          if (args.path === "C:\\Denied") throw Error("拒绝访问测试");
          const entries = (window.samples || ["images", "source.txt"]).map((name, i) => ({
            name, path: args.path + "\\" + name, isDir: i === 0,
            kind: !i ? "folder" : name.endsWith(".exe") ? "executable" : /\.lnk$/i.test(name) ? "other" : "text",
            extension: !i ? "" : name.split(".").pop(), size: i,
            modifiedAt: Date.now(), createdAt: 123456,
          }));
          if (args.showHidden && args.path === "D:\\分析定位") {
            for (const name of ["隐藏目标.txt", "其他隐藏文件.txt"]) {
              const path = args.path + "\\" + name;
              entries.push({ ...entries[1], name, path, id: path, isHidden: true });
            }
          }
          if (window.delayOneList) {
            window.delayOneList = false;
            await new Promise(resolve => { window.resumeRead = resolve; });
          }
          window.reads = (window.reads || 0) + 1;
          return { path: args.path, parentPath: null, entries, totalCount: entries.length, elapsedMs: 1 };
        }
        case "read_file_preview": return { path: args.path, kind: "text", textContent: "sample" };
        case "autostart_enabled": return sessionStorage.getItem("test-startup") === "true";
        case "summon_shortcut_registered": return true;
        case "set_win_e_shortcut":
          if (window.failWinE) throw Error("Win+E 测试冲突");
          window.winE = args.enabled;
          return args.enabled;
        case "set_autostart":
          window.calls.push({ command, args });
          sessionStorage.setItem("test-startup", String(args.enabled));
          return args.enabled;
        case "clipboard_state": return [window.sequence, true];
        case "copy_files_to_clipboard":
          window.calls.push({ command, args });
          return ++window.sequence;
        case "restore_entry":
        case "open_with_default":
        case "drag_files":
          window.calls.push({ command, args });
          return;
        case "explorer_tools": return [];
        case "drag_from_qq": return !!window.qqDrag;
        case "rename_selected_files": {
          window.calls.push({ command, args });
          const affectedPaths = args.paths.map((path, i) => {
            const name = path.split("\\").pop();
            const replacement = "20261222_012345_00" + (i + 1) + "." + name.split(".").pop();
            window.samples[window.samples.indexOf(name)] = replacement;
            return args.directory + "\\" + replacement;
          });
          return { ok: true, affectedPaths };
        }
        case "rename_entry":
          window.calls.push({ command, args });
          window.samples[window.samples.indexOf(args.path.split("\\").pop())] = args.newName;
          return { ok: true, affectedPaths: ["C:\\Samples\\" + args.newName] };
        case "move_qq_files":
        case "copy_entries":
        case "move_entries":
        case "paste_named":
        case "explorer_action":
          window.calls.push({ command, args });
          if (window.samples && window.importNames) {
            const names = window.importNames;
            window.importNames = null;
            window.samples.push(...names.slice().sort());
            return { ok: true, affectedPaths: names.map(name => "c:\\Samples\\" + name) };
          }
          return { ok: true, affectedPaths: args.destinationDir ? [args.destinationDir + "\\result.png"] : [] };
        default: throw Error("Unexpected bridge request " + command);
      }
    },
  };
  window.drag = (stage, paths, position = { x: 200, y: 150 }) => {
    const event = "tauri://drag-" + stage;
    const matches = Array.from(events).filter(([, name]) => name === event);
    for (const [key] of matches) {
      callbacks.get(key)({ event, id: key, payload: { paths, position } });
    }
    return matches.length;
  };
  window.refresh = (path = window.listedPath) => {
    for (const [key, name] of events) {
      if (name === "fs-changed") callbacks.get(key)({ payload: { path } });
    }
  };
}

async function check(page, url) {
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  await page.addInitScript(simulateTauri);
  await page.goto(url);
  const button = name => page.getByRole("button", { name, exact: true });
  const pressed = async (name, value) => {
    await page.getByRole("button", { name, exact: true, pressed: value }).waitFor();
  };
  const files = ["D:\\图片\\a.JPG", "E:\\pic b.png"];
  const dropPoint = locator => locator.evaluate(el => {
    const { x, y } = el.getBoundingClientRect();
    return { x: (x + 12) * devicePixelRatio, y: (y + 12) * devicePixelRatio };
  });
  const drag = async stage => assert.equal(await page.evaluate(
    ([stage, paths]) => window.drag(stage, paths), [stage, files]), 1);
  const call = async (command, args) => {
    await page.waitForFunction(() => window.calls.length > 0);
    assert.deepEqual(await page.evaluate(() => window.calls.shift()), { command, args });
  };
  await pressed("自动更名", false);
  await pressed("开机自启", false);
  const menu = name => page.getByRole("menuitem", { name, exact: true });
  const sidebar = page.locator(".ruri-sidebar-item").filter({ hasText: "images" });
  const pin = (path, pinned) => call("set_quick_access", { path, pinned });
  await page.locator(".ruri-file-row").first().click({button: "right"});
  await menu("固定到快速访问").click();
  await pin("C:\\Samples\\images", true);
  await sidebar.waitFor();
  const analyze = async (locator, path) => {
    await locator.click({ button: "right" });
    await menu("分析磁盘占用").click();
    await call("open_disk_analysis", { path });
  };
  await analyze(sidebar, "C:\\Samples\\images");
  await analyze(page.locator(".ruri-drive-item"), "D:\\");
  await analyze(page.locator(".ruri-file-row").first(), "C:\\Samples\\images");
  await page.locator(".ruri-viewport-scroll").click({ button: "right", position: { x: 82, y: 163 } });
  await menu("分析磁盘占用").click();
  await call("open_disk_analysis", { path: "C:\\Samples" });
  await page.locator(".ruri-file-row").last().click({ button: "right" });
  await menu("使用默认程序打开").waitFor();
  assert.equal(await menu("分析磁盘占用").count(), 0);
  await page.keyboard.press("Escape");
  await page.evaluate(([paths, pos]) => window.drag("drop", paths, pos), [files, await dropPoint(sidebar)]);
  await call("move_entries", { sources: files, destinationDir: "C:\\Samples\\images", autoRename: false });
  await page.locator(".ruri-file-row").last().click();
  await sidebar.click({button: "right"});
  await menu("属性").click();
  await call("explorer_action", {paths:["C:\\Samples\\images"], action:"properties", background:false, autoRename:false});
  await sidebar.click({button: "right"});
  await menu("在新页签中打开").click();
  await page.getByRole("tab", {name: "images"}).waitFor();
  await page.keyboard.press("Control+w");
  await sidebar.click({button: "right"});
  await menu("从快速访问取消固定").click();
  await pin("C:\\Samples\\images", false);
  await sidebar.waitFor({state: "hidden"});
  await button("固定当前").click();
  await pin("C:\\Samples", true);
  await button("取消固定").click();
  await pin("C:\\Samples", false);
  await page.evaluate(() => {
    window.samples = ["images", "程序.exe", "程序.exe - 快捷方式.LNK"];
    window.refresh("C:\\Samples");
  });
  for (const mode of ["详细列表", "缩略图网格", "紧凑多列"]) {
    await button(mode).click();
    await page.waitForFunction(() => {
      const icons = document.querySelectorAll('[role="option"] .ruri-shell-icon img');
      return icons.length === 2 && [...icons].every(img => img.naturalWidth === 64);
    });
    const shortcut = page.getByRole("option").filter({hasText: "快捷方式.LNK"});
    assert.equal(await shortcut.locator(".ruri-shortcut-mark").count(), 1);
    assert.equal(await page.locator('[role="option"] .ruri-shortcut-mark').count(), 1);
    assert.equal(await shortcut.locator(".ruri-grid-ext").count(), 0);
    const paths = ["C:\\Samples\\程序.exe", "C:\\Samples\\程序.exe - 快捷方式.LNK"];
    await page.getByText("程序.exe", { exact: true }).and(page.locator(".ruri-file-name")).click();
    await shortcut.click({ modifiers: ["Control"] });
    const icon = shortcut.locator(".ruri-shell-icon img");
    await icon.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await icon.boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + 10, y + height / 2, { steps: 4 });
    await call("drag_files", { paths });
    await page.mouse.up();
    assert.equal(await page.getByRole("option", { selected: true }).count(), 2);
    await page.keyboard.press("Control+c");
    await call("copy_files_to_clipboard", { paths });
    await shortcut.click({ button: "right" });
    await page.getByRole("menuitem", { name: /^复制\s*Ctrl\+C/i }).click();
    await call("copy_files_to_clipboard", { paths });
    await page.evaluate(paths => window.drag("drop", paths), paths);
    assert.deepEqual(await page.evaluate(() => window.calls), []);
    const dir = page.getByRole("option").filter({ hasText: "images" });
    await dir.scrollIntoViewIfNeeded();
    const point = await dropPoint(dir);
    await page.evaluate(([paths, point]) => window.drag("drop", paths, point),
      [["C:\\Samples\\images", ...paths], point]);
    assert.deepEqual(await page.evaluate(() => window.calls), []);
    await page.evaluate(([paths, point]) => window.drag("enter", paths, point), [paths, point]);
    await page.locator(".is-drop-target").waitFor();
    await page.evaluate(([paths, point]) => window.drag("drop", paths, point), [paths, point]);
    await call("move_entries", { sources: paths, destinationDir: "C:\\Samples\\images", autoRename: false });
  }
  await page.getByRole("option").filter({hasText: "快捷方式.LNK"}).click();
  await page.waitForFunction(() => document.querySelector(".ruri-preview-file-head .ruri-shell-icon img")?.naturalWidth === 64);
  assert.match(await page.locator(".ruri-preview-filekind").innerText(), /^快捷方式/);
  assert.equal(await page.locator(".ruri-preview-file-head .ruri-shortcut-mark").count(), 1);
  assert.deepEqual(await page.evaluate(() => [...new Set(window.iconRequests)].sort()),
    ["C:\\Samples\\程序.exe", "C:\\Samples\\程序.exe - 快捷方式.LNK"]);
  await button("详细列表").click();
  const manual = button("自动更名选中文件");
  const items = page.locator(".ruri-file-row");
  await items.first().click();
  assert.ok(await manual.isDisabled());
  await items.nth(2).click({ modifiers: ["Control"] });
  await items.nth(1).click({ modifiers: ["Control"] });
  await manual.click();
  await call("rename_selected_files", { directory: "C:\\Samples",
    paths: ["C:\\Samples\\程序.exe", "C:\\Samples\\程序.exe - 快捷方式.LNK"] });
  await items.filter({ hasText: "20261222_012345_002.LNK" }).waitFor();
  assert.equal(await page.getByRole("option", { selected: true }).count(), 2);
  await page.keyboard.press("Control+z");
  await call("rename_entry", { path: "C:\\Samples\\20261222_012345_002.LNK", newName: "程序.exe - 快捷方式.LNK" });
  await call("rename_entry", { path: "C:\\Samples\\20261222_012345_001.exe", newName: "程序.exe" });
  await items.filter({ hasText: "程序.exe - 快捷方式.LNK" }).waitFor();
  await page.evaluate(() => { window.samples = null; window.refresh(); });
  await page.getByRole("option").filter({hasText:"source.txt"}).waitFor();
  await button("提取到当前目录").click();
  const modal = page.getByRole("dialog");
  await modal.waitFor();
  assert.ok(await button("确认移动").isEnabled());
  await page.keyboard.press("Control+t");
  assert.equal(await page.getByRole("tab").count(), 1);
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  await button("提取到当前目录").click();
  await button("确认移动").click();
  await call("run_organize", { path: "C:\\Samples", action: { kind: "flatten" } });
  await modal.waitFor({ state: "hidden" });
  await button("清理过期文件").click();
  const days = modal.getByRole("spinbutton");
  assert.equal(await days.inputValue(), "90");
  await days.fill("0");
  assert.ok(await button("确认移到回收站").isDisabled());
  await days.fill("30");
  await days.press("Enter");
  await modal.getByRole("checkbox").check();
  await modal.getByRole("combobox").selectOption("delete");
  assert.ok(await button("确认永久删除").isEnabled());
  await page.waitForTimeout(320);
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  assert.equal(await modal.getByText(/扫描|预览|待处理/).count(), 0);
  await button("取消").click();
  await button("清理过期文件").click();
  await page.evaluate(() => { window.holdTask = true; });
  await button("确认移到回收站").click();
  await call("run_organize", { path: "C:\\Samples", action: { kind: "expire", days: 90, permanent: false, recursive: false } });
  await modal.waitFor({ state: "hidden" });
  await page.keyboard.press("Control+t");
  await page.waitForFunction(() => document.querySelectorAll('[role="tab"]').length === 2);
  await page.keyboard.press("Control+w");
  await page.waitForFunction(() => document.querySelectorAll('[role="tab"]').length === 1);
  await page.evaluate(() => window.finishTask());
  await button("设置").click();
  const folderDefault = page.getByRole("switch", { name: "设为默认文件管理器" });
  assert.equal(await folderDefault.getAttribute("aria-checked"), "false");
  await folderDefault.click();
  await page.waitForFunction(() => sessionStorage.getItem("test-folder") === "true");
  const winE = page.getByRole("switch", { name: "用 Win+E 打开 RuriExplorer" });
  assert.equal(await winE.getAttribute("aria-checked"), "true");
  assert.equal(await page.evaluate(() => window.winE), true);
  await winE.click();
  await page.waitForFunction(() => window.winE === false);
  const startup = page.getByRole("switch", { name: "开机自启动" });
  await startup.click();
  await call("set_autostart", { enabled: true });
  assert.equal(await startup.getAttribute("aria-checked"), "true");
  await button("完成").click();
  await pressed("开机自启", true);
  await page.reload();
  await pressed("开机自启", true);
  await button("开机自启").click();
  await call("set_autostart", { enabled: false });
  await pressed("开机自启", false);
  await button("设置").click();
  assert.equal(await startup.getAttribute("aria-checked"), "false");
  assert.equal(await folderDefault.getAttribute("aria-checked"), "true");
  await folderDefault.click();
  await page.waitForFunction(() => sessionStorage.getItem("test-folder") === "false");
  assert.equal(await winE.getAttribute("aria-checked"), "false");
  assert.equal(await page.evaluate(() => window.winE), false);
  await page.evaluate(() => { window.failWinE = true; });
  await winE.click();
  await page.getByText(/Win\+E 测试冲突/).waitFor();
  assert.equal(await winE.getAttribute("aria-checked"), "false");
  await page.evaluate(() => { window.failWinE = false; });
  await winE.click();
  await page.waitForFunction(() => window.winE === true);
  await page.keyboard.press("Escape");

  const row = page.locator(".ruri-file-row");
  await row.first().waitFor();
  const firstBox = await row.first().boundingBox();
  const lastBox = await row.last().boundingBox();
  await page.mouse.move(firstBox.x - 5, firstBox.y + 10);
  await page.mouse.down();
  await page.mouse.move(lastBox.x + 80, lastBox.y + 10, { steps: 4 });
  await page.mouse.up();
  assert.equal(await page.locator(".ruri-file-row.is-selected").count(), 2);
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  await row.last().click({ button: "right" });
  await menu("属性").click();
  await call("explorer_action", { paths: ["C:\\Samples\\images", "C:\\Samples\\source.txt"],
    background: false, action: "properties", autoRename: false });
  assert.equal(await page.locator(".ruri-file-row.is-selected").count(), 2);
  await drag("enter");
  await page.locator(".ruri-drop-overlay").waitFor();
  await page.getByText("松开以移动 2 项", { exact: true }).waitFor();
  await drag("leave");
  await page.locator(".ruri-drop-overlay").waitFor({ state: "hidden" });
  await drag("drop");
  await call("move_entries", { sources: files, destinationDir: "C:\\Samples", autoRename: false });
  await button("自动更名").click();
  await pressed("自动更名", true);
  await drag("enter");
  await page.getByText("未识别为 QQ 来源，保留原名").waitFor();
  await drag("drop");
  await call("move_entries", { sources: files, destinationDir: "C:\\Samples", autoRename: false });
  await page.evaluate(() => { window.qqDrag = true; });
  await drag("enter");
  await page.getByText("来自 QQ，图片文件将自动更名").waitFor();
  await drag("drop");
  await call("move_qq_files", { sources: files, destinationDir: "C:\\Samples" });
  await page.evaluate(() => { window.qqDrag = false; });
  await page.keyboard.press("Control+v");
  await call("explorer_action", { paths: ["C:\\Samples"], background: true, action: "paste", qqImagesOnly: true });
  await row.last().click();
  await page.keyboard.press("Control+c");
  await call("copy_files_to_clipboard", { paths: ["C:\\Samples\\source.txt"] });
  await page.keyboard.press("Control+v");
  await call("copy_entries", { sources: ["C:\\Samples\\source.txt"], destinationDir: "C:\\Samples", autoRename: false });
  await button("设置").click();
  await pressed("仅 QQ 图片", true);
  await button("全部文件").click();
  await button("完成").click();
  await page.reload();
  await pressed("自动更名", true);
  await row.first().waitFor();
  await page.keyboard.press("Control+t");
  await row.first().dblclick();
  await page.getByRole("tab", { name: "images" }).waitFor();
  await drag("enter");
  await page.getByText("文件将按日期和时间自动更名", { exact: true }).waitFor();
  await drag("drop");
  await call("move_entries", { sources: files, destinationDir: "C:\\Samples\\images", autoRename: true });
  await page.keyboard.press("Control+Tab");
  const otherTab = page.getByRole("tab", { name: "images" });
  const local = ["C:\\Samples\\source.txt"];
  const point = await dropPoint(otherTab);
  await page.evaluate(paths => window.drag("enter", paths), local);
  assert.equal(await page.locator(".ruri-drop-overlay").count(), 0);
  await page.evaluate(pos => window.drag("over", [], pos), point);
  await page.locator(".ruri-tab.is-drop-target").waitFor();
  await page.evaluate(([paths, pos]) => window.drag("drop", paths, pos), [local, point]);
  await call("move_entries", { sources: local, destinationDir: "C:\\Samples\\images", autoRename: true });
  assert.equal(await otherTab.getAttribute("aria-selected"), "false");
  await page.keyboard.press("Control+v");
  await call("paste_named", { destinationDir: "C:\\Samples" });
  await row.first().click({ button: "right" });
  await page.getByRole("menuitem", { name: /粘贴到此处/ }).click();
  await call("paste_named", { destinationDir: "C:\\Samples\\images" });
  await row.first().click({ button: "right" });
  await page.getByRole("menuitem", { name: /Windows 原生菜单/ }).click();
  await call("explorer_action", { paths: ["C:\\Samples\\images"], background: false,
    action: "system", autoRename: true });
  for (const [key, command] of [["c", "copy_entries"], ["x", "move_entries"]]) {
    await row.last().click();
    await page.keyboard.press("Control+" + key);
    if (key === "c") await call("copy_files_to_clipboard", { paths: ["C:\\Samples\\source.txt"] });
    await page.keyboard.press("Control+v");
    await call(command, { sources: ["C:\\Samples\\source.txt"], destinationDir: "C:\\Samples", autoRename: true });
  }
  await button("自动更名").click();
  await pressed("自动更名", false);
  await page.keyboard.press("Control+v");
  await call("explorer_action", { paths: ["C:\\Samples"], background: true, action: "paste" });
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  await page.reload();
  await row.first().waitFor();
  assert.deepEqual(await page.getByRole("tab").evaluateAll(tabs =>
    tabs.map(tab => [tab.dataset.dropPath, tab.getAttribute("aria-selected")])),
    [["C:\\Samples", "true"], ["C:\\Samples\\images", "false"]]);
  await page.evaluate(() => {
    window.samples = ["images", "A.txt", "B.txt", "中文.txt",
      ...Array.from({ length: 360 }, (_, i) => "样本" + i + ".txt")];
    window.refresh();
  });
  await page.locator('.ruri-file-row[aria-setsize="364"]').first().waitFor();
  // Use the Shell order sent by the native backend, including Latin before Chinese.
  assert.deepEqual((await row.locator(".ruri-file-name").allTextContents()).slice(0, 4),
    ["images", "A.txt", "B.txt", "中文.txt"]);
  const viewport = page.locator(".ruri-viewport-scroll");
  const reveal = async (expected, count) => {
    await page.waitForFunction(([name, n]) => {
      const list = document.querySelector(".ruri-viewport-scroll");
      const selected = list.querySelectorAll('[role="option"][aria-selected="true"]');
      if (selected.length !== n || selected[0].querySelector(".ruri-file-name").textContent !== name) return false;
      const box = selected[0].getBoundingClientRect();
      const viewport = list.getBoundingClientRect();
      return box.top >= viewport.top && box.bottom <= viewport.bottom && list.scrollTop > 0;
    }, [expected, count]);
    // Watcher refreshes must not bounce the user back after they scroll away.
    await viewport.evaluate(el => { el.scrollTop = 0; window.beforeRead = window.reads; window.refresh(); });
    await page.waitForFunction(() => window.reads > window.beforeRead);
    await page.waitForTimeout(180);
    assert.equal(await viewport.evaluate(el => el.scrollTop), 0);
  };
  await page.evaluate(() => { window.importNames = ["普通粘贴 - 副本.txt"]; });
  await page.keyboard.press("Control+v");
  await reveal("普通粘贴 - 副本.txt", 1);
  await button("缩略图网格").click();
  await button("自动更名").click();
  await page.evaluate(() => {
    window.importNames = ["20261217_173322_002.png", "20261217_173322_001.png"];
    window.delayOneList = true;
  });
  await drag("drop");
  await page.waitForFunction(() => window.resumeRead);
  await page.evaluate(() => window.refresh());
  await reveal("20261217_173322_001.png", 2);
  await page.evaluate(() => window.resumeRead());
  await button("紧凑多列").click();
  await page.locator(".ruri-search-input").fill("样本");
  await page.evaluate(() => { window.importNames = ["新的文件.txt"]; });
  await drag("drop");
  await reveal("新的文件.txt", 1);
  assert.equal(await page.locator(".ruri-search-input").inputValue(), "");
  await page.evaluate(() => { window.importNames = ["原生粘贴.txt"]; });
  await viewport.evaluate(el => el.dispatchEvent(new MouseEvent("contextmenu", {
    bubbles: true, cancelable: true, clientX: 490, clientY: 350,
  })));
  await page.getByRole("menuitem", { name: /Windows 原生菜单/ }).click();
  await reveal("原生粘贴.txt", 1);
  await page.evaluate(() => sessionStorage.setItem("boot-folders", JSON.stringify([
    { path: "D:\\QQ Files", selection: ["D:\\QQ Files\\source.txt"], token: 0 },
  ])));
  await page.reload();
  await page.getByRole("tab", { name: "QQ Files" }).waitFor();
  await page.locator('[role="option"][aria-selected="true"]').filter({ hasText: "source.txt" }).waitFor();
  assert.equal(await page.getByRole("tab").count(), 3);
  await page.evaluate(() => {
    window.samples = ["Folder", ...Array.from({ length: 250 }, (_, i) => "文件" + i + ".txt")];
    window.openFolder({ path: "D:\\个人文件夹", selection: ["D:\\个人文件夹\\文件245.txt"], token: 71 });
  });
  await page.waitForFunction(() => window.acknowledged.includes(71));
  await reveal("文件245.txt", 1);
  await page.evaluate(() => window.openFolder({ path: "d:/qq files/", selection: [], token: 72 }));
  await page.waitForFunction(() => window.acknowledged.includes(72));
  assert.equal(await page.getByRole("tab").count(), 4);
  await page.evaluate(() => window.openFolder({
    path: "D:\\分析定位", selection: ["D:\\分析定位\\隐藏目标.txt"], token: 0,
  }));
  await page.locator('[role="option"][aria-selected="true"]').filter({ hasText: "隐藏目标.txt" }).waitFor();
  assert.equal(await page.getByText("其他隐藏文件.txt", { exact: true }).count(), 0);
  await page.evaluate(() => window.openFolder({ path: "C:\\Denied", selection: [], token: 73 }));
  await page.getByText(/拒绝访问测试/).first().waitFor();
  assert.deepEqual(await page.evaluate(() => window.acknowledged), [71, 72]);
  assert.deepEqual(errors, []);
  console.log("Startup toggle, drag events, tab targeting, clipboard, cut and persisted rename preference passed");
}

async function checkLargeDetails(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1266, height: 812 }, deviceScaleFactor: 1.5 });
  page.setDefaultTimeout(5000);
  await page.addInitScript(simulateTauri);
  await page.addInitScript(() => {
    window.samples = Array.from({ length: 10000 }, (_, i) => "Frame-" + String(i + 1).padStart(5, "0") + ".txt");
    localStorage.setItem("ruri-explorer.layout.v1", JSON.stringify({ previewOpen: false }));
  });
  await page.goto(url);
  const list = page.locator(".ruri-viewport-scroll");
  const rows = list.getByRole("option");
  const row = i => list.locator('[aria-posinset="' + i + '"]');
  const status = page.locator(".ruri-status-selected");
  const press = key => page.keyboard.press(key);
  const scroll = y => list.evaluate((el, y) => { el.scrollTop = y ?? el.scrollHeight; }, y);
  await row(1).waitFor();
  assert.ok(await rows.count() < 100);
  await page.evaluate(async () => {
    const { TauriFileSystemService } = await import("/src/services/tauriFsService.ts");
    const fs = new TauriFileSystemService();
    const bin = await fs.listDirectory("::{645FF040-5081-101B-9F08-00AA002F954E}", false);
    await fs.restoreEntry(bin.entries[0].id);
  });
  assert.deepEqual(await page.evaluate(() => window.calls.shift()),
    { command: "restore_entry", args: { id: "recycle:opaque-key" } });
  // Drag from an unselected cell until the origin has been unmounted.
  const third = await row(3).boundingBox();
  const panel = await list.boundingBox();
  await page.mouse.move(third.x + 280, third.y + third.height / 2);
  await page.mouse.down();
  await page.mouse.move(third.x + 180, panel.y + panel.height - 2, { steps: 4 });
  await row(3).waitFor({ state: "detached" });
  await page.mouse.up();
  const last = Number(await list.locator('[aria-selected="true"]').last().getAttribute("aria-posinset"));
  assert.ok(last > 20);
  assert.match(await status.textContent(), new RegExp("已选择 " + (last - 2) + " 项"));
  await scroll(0);
  await row(3).waitFor();
  assert.equal(await row(3).getAttribute("aria-selected"), "true");
  assert.equal(await row(2).getAttribute("aria-selected"), "false");
  await row(2).click();
  await press("Shift+End");
  await row(10000).waitFor();
  assert.match(await status.textContent(), /已选择 9999 项/);
  await press("Alt+a");
  await press("Control+c");
  await page.waitForFunction(() => window.calls.some(call => call.command === "copy_files_to_clipboard"));
  assert.deepEqual(await page.evaluate(() => {
    const paths = window.calls.shift().args.paths;
    return [paths.length, paths[0], paths.at(-1)];
  }), [10000, "C:\\Samples\\Frame-00001.txt", "C:\\Samples\\Frame-10000.txt"]);
  await page.evaluate(() => document.documentElement.style.setProperty("--ruri-row-height", "42px"));
  await page.waitForFunction(() => document.querySelector(".ruri-viewport-scroll").scrollHeight > 439990);
  await scroll(null);
  await row(10000).dblclick();
  assert.deepEqual(await page.evaluate(() => window.calls.shift()),
    { command: "open_with_default", args: { path: "C:\\Samples\\Frame-10000.txt" } });
  const top = await list.evaluate(el => el.scrollTop);
  await press("Control+t");
  await row(1).waitFor();
  await press("Control+1");
  await row(10000).waitFor();
  assert.equal(await list.evaluate(el => el.scrollTop), top);
  assert.ok(await rows.count() < 100);
  await scroll(0);
  await row(1).waitFor();
  await press("F2");
  const editor = list.locator(".ruri-inline-rename:focus");
  assert.equal(await editor.inputValue(), "Frame-10000.txt");
  await editor.fill("last.txt");
  await scroll(0);
  await row(1).waitFor();
  await editor.press("Enter");
  await row(10000).getByText("last.txt").waitFor();
  assert.deepEqual(await page.evaluate(() => window.calls.shift()),
    { command: "rename_entry", args: { path: "C:\\Samples\\Frame-10000.txt", newName: "last.txt" } });
  await page.close();
  console.log("10,000 entries: bounded rows, scrolling, selection, density, tabs, open and rename passed");
}

async function checkConflicts(browser, url) {
  const page = await browser.newPage({ viewport: { width: 960, height: 620 } });
  page.setDefaultTimeout(5000);
  await page.addInitScript(simulateTauri);
  await page.goto(url);
  await page.locator(".ruri-file-row").last().click();
  await page.keyboard.press("Control+c");
  await page.waitForFunction(() => window.calls.some(call => call.command === "copy_files_to_clipboard"));
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.decisions = [];
    bridge.invoke = async (command, args) => {
      if (command === "copy_entries" || (command === "explorer_action" && args.action === "paste")) {
        return { ok: true, affectedPaths: [], conflicts: window.conflicts };
      }
      if (command === "resolve_copy_conflicts") {
        window.decisions.push(args.decisions);
        return { ok: true, affectedPaths: [] };
      }
      return invoke(command, args);
    };
  });
  const dialog = page.getByRole("dialog", { name: "目标位置已有同名项目" });
  const button = name => dialog.getByRole("button", { name, exact: true });
  const input = dialog.getByRole("textbox");
  const first = { source: "D:\\a.txt", target: "C:\\Samples\\a.txt", suggestedName: "a - 副本.txt",
    sourceSize: 44, targetSize: 22, sourceModified: 456789, targetModified: 123456, sameFile: false,
    canOverwrite: true, revision: "one" };
  const second = { ...first, source: "D:\\b.txt", target: "C:\\Samples\\b.txt", suggestedName: "b - 副本.txt", revision: "two" };
  const paste = async conflicts => {
    await page.evaluate(items => { window.conflicts = items; }, conflicts);
    await page.keyboard.press("Control+v");
    await dialog.waitFor();
  };
  await paste([{ ...first, source: first.target, sameFile: true, canOverwrite: false }]);
  assert.ok(await button("覆盖").isDisabled());
  await input.fill("..\\错误.txt");
  assert.ok(await button("重命名").isDisabled());
  await input.fill("保留副本.txt");
  await button("重命名").click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.decisions[0]), [
    { source: first.target, target: first.target, action: "rename", name: "保留副本.txt" },
  ]);
  await paste([first, second]);
  await input.fill("临时编辑.txt");
  await button("跳过").click();
  await page.waitForFunction(() => document.querySelector(".ruri-conflict input").value === "b - 副本.txt");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window.decisions.length), 1);
  for (const action of ["overwrite", "rename"]) {
    await paste([first, second]);
    await dialog.getByRole("checkbox").check();
    await button(action === "overwrite" ? "覆盖" : "重命名").click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(await page.evaluate(() => window.decisions.at(-1)),
      [first, second].map(({ source, target, revision }) => ({ source, target, action,
        ...(action === "overwrite" ? { revision } : { name: null }) })));
  }
  console.log("Copy conflict rename, overwrite, skip, cancel and batch decisions passed");
  await page.close();
}

async function checkUpdates(browser, url) {
  const page = await browser.newPage({ viewport: { width: 960, height: 620 } });
  page.setDefaultTimeout(7000);
  await page.addInitScript(simulateTauri);
  await page.goto(url);
  const button = name => page.getByRole("button", { name, exact: true });
  const automatic = page.getByRole("switch", { name: "自动检查并下载" });
  await button("设置").click();
  assert.equal(await automatic.getAttribute("aria-checked"), "false");
  assert.equal(await page.evaluate(() => window.checks || 0), 0);
  await button("检查更新").click();
  await page.getByText("当前已是最新版本").waitFor();
  await page.evaluate(() => { window.offline = true; });
  await button("检查更新").click();
  await page.getByText("无法连接 GitHub").waitFor();
  await page.evaluate(() => {
    window.offline = false;
    window.failUpdate = true;
    sessionStorage.setItem("test-release", JSON.stringify({ version: "v1.2.3", size: 100, path: null }));
  });
  await button("检查更新").click();
  await button("下载新版").click();
  await page.getByText("校验失败", { exact: true }).waitFor();
  await page.evaluate(() => { window.failUpdate = false; });
  await button("重试下载").click();
  const progress = page.getByRole("progressbar", { name: "下载更新" });
  await page.getByText(/正在下载 30%/).waitFor();
  assert.equal(await progress.getAttribute("value"), "30");
  assert.ok(await button("检查更新").isDisabled());
  await button("完成").click();
  await page.evaluate(() => {
    window.samples = ["images", "RuriExplorer-v1.2.3.exe"];
    window.completeUpdate();
  });
  await button("设置").click();
  await button("打开所在目录").click();
  await page.locator('[role="option"][aria-selected="true"]').getByText("RuriExplorer-v1.2.3.exe").waitFor();
  assert.equal(await page.evaluate(() => window.listedPath), "C:\\Downloads");
  await button("设置").click();
  await automatic.click();
  await progress.waitFor();
  assert.equal(await page.evaluate(() => window.downloads), 3);
  await page.evaluate(() => window.completeUpdate());
  await button("打开所在目录").waitFor();
  await page.reload();
  await page.waitForFunction(() => window.downloads === 1);
  await button("设置").click();
  assert.equal(await automatic.getAttribute("aria-checked"), "true");
  await page.evaluate(() => {
    window.completeUpdate();
    sessionStorage.setItem("test-release", JSON.stringify({
      version: "v1.2.3", size: 100, path: "C:\\Downloads\\RuriExplorer-v1.2.3.exe",
    }));
  });
  await button("打开所在目录").waitFor();
  await button("检查更新").click();
  await button("打开所在目录").waitFor();
  assert.equal(await page.evaluate(() => window.downloads), 1);
  await automatic.click();
  assert.equal(await automatic.getAttribute("aria-checked"), "false");
  assert.equal(await page.evaluate(() => window.installs), undefined);
  await page.evaluate(() => { window.failInstall = true; });
  await button("更新并重启").click();
  await page.getByText("新版启动失败，已恢复原程序", { exact: true }).waitFor();
  await page.evaluate(() => { window.failInstall = false; });
  await button("更新并重启").click();
  await button("正在更新并重启…").waitFor();
  assert.ok(await button("正在更新并重启…").isDisabled());
  assert.ok(await button("检查更新").isDisabled());
  assert.ok(await button("打开所在目录").isDisabled());
  assert.deepEqual(await page.evaluate(() => window.installs), [{ version: "v1.2.3" }, { version: "v1.2.3" }]);
  await page.evaluate(() => window.finishInstall());
  console.log("Manual and automatic updates, retry, progress, reveal, persistence and restart passed");
  await page.close();
}

async function checkDeleteProgress(browser, url) {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.addInitScript(simulateTauri);
  await page.goto(url);
  const rows = page.locator(".ruri-file-row");
  await rows.first().waitFor();
  await page.evaluate(() => {
    window.samples = ["images", "one.txt", "two.txt", "three.txt"];
    window.refresh();
  });
  await rows.nth(3).waitFor();
  await rows.nth(1).click();
  await rows.nth(3).click({ modifiers: ["Shift"] });
  await page.keyboard.press("Delete");
  const bar = page.getByRole("progressbar");
  await bar.waitFor();
  assert.equal(await bar.getAttribute("aria-valuemax"), "3");
  await page.evaluate(() => { window.reportCompleted(1); window.refresh(); });
  await page.waitForSelector('[role="progressbar"][aria-valuenow="1"]');
  await page.keyboard.press("Delete");
  assert.equal(await page.evaluate(() => window.calls.filter(c => c.command === "delete_entries").length), 1);
  await page.evaluate(() => window.finishDeletion(2));
  await page.getByText(/临时文件被占用/).waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".ruri-file-row").length === 2);
  await bar.waitFor({ state: "hidden" });
  await rows.last().click({ button: "right" });
  await page.getByRole("menuitem", { name: /删除到回收站/ }).click();
  await bar.waitFor();
  assert.equal(await bar.getAttribute("aria-valuenow"), null);
  await page.evaluate(() => window.finishDeletion(1));
  await page.waitForSelector('[role="progressbar"][aria-valuenow="1"]');
  await page.waitForFunction(() => document.querySelectorAll(".ruri-file-row").length === 1);
  await bar.waitFor({ state: "hidden" });
  console.log("Batch and single deletion feedback, duplicate suppression, partial failure and refresh passed");
  await page.close();
}

async function checkProgress(browser, url) {
  const page = await browser.newPage({ viewport: { width: 470, height: 318 } });
  await page.addInitScript(() => {
    window.calls = [];
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "organize-1" }, currentWebview: { label: "organize-1" } },
      async invoke(command) {
        if (command === "organize_progress") return {
          path: "D:\\样本\\图片", action: { kind: "expire", days: 90, recursive: true, permanent: true },
          progress: { checked: 3490, count: 2898, bytes: 346089104, skipped: 1, errors: ["例子.txt — 文件已变化"],
            current: "图片\\旅行\\示例.jpg", stopped: !!window.stopped, done: !!window.stopped },
        };
        window.calls.push(command);
        if (command === "stop_organize") window.stopped = true;
      },
    };
  });
  await page.goto(url);
  await page.getByText("正在清理过期文件").waitFor();
  assert.equal(await page.getByRole("tab").count(), 0);
  await page.getByRole("button", { name: "停止" }).click();
  await page.getByText("已停止", { exact: true }).waitFor();
  await page.getByRole("button", { name: "完成" }).click();
  assert.deepEqual(await page.evaluate(() => window.calls), ["stop_organize", "plugin:window|close"]);
  await page.close();
}

(async () => {
  const { createServer } = await import("vite");
  const server = await createServer({ define: { "import.meta.env.VITE_USE_NATIVE_FS": '"true"' },
    server: { host: "127.0.0.1", port: 14641, strictPort: false } });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const page = await browser.newPage({ viewport: { width: 960, height: 620 }, deviceScaleFactor: 1.5 });
    page.setDefaultTimeout(4500);
    await checkLargeDetails(browser, server.resolvedUrls.local[0]);
    await checkUpdates(browser, server.resolvedUrls.local[0]);
    await checkProgress(browser, server.resolvedUrls.local[0]);
    await checkDeleteProgress(browser, server.resolvedUrls.local[0]);
    await checkConflicts(browser, server.resolvedUrls.local[0]);
    await check(page, server.resolvedUrls.local[0]);
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
