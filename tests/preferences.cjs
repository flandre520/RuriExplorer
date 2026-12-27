// Edge uses an isolated profile. No user settings or Windows startup entries are changed.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

async function check(page, url) {
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  const button = name => page.getByRole("button", { name, exact: true });
  const drawer = page.getByRole("dialog");
  const toggle = name => drawer.getByRole("switch", { name });
  const preset = name => drawer.locator(".ruri-preset-card").filter({ hasText: name });
  const css = prop => page.evaluate(name => document.documentElement.style.getPropertyValue(name), prop);
  const width = target => page.locator(target).evaluate(el => el.style.width);
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seed")) return;
    sessionStorage.setItem("seed", "yes");
    localStorage.setItem("ruri-explorer.layout.v1", "{bad json");
    localStorage.setItem("ruri-explorer.active-skin.v1", JSON.stringify({
      id: "warm-parchment", name: "温润纸墨", palette: { accent: "#336699" }, density: "compact",
    }));
  });
  await page.goto(url);
  await page.locator(".ruri-file-row").first().waitFor();
  assert.equal(await css("--ruri-accent"), "#336699");
  assert.equal(await css("--ruri-row-height"), "30px");
  for (const [idx, dx] of [[0, 35], [1, -42]]) {
    const box = await page.locator(".ruri-resizer").nth(idx).boundingBox();
    await page.mouse.move(box.x + 1, box.y + 80);
    await page.mouse.down();
    await page.mouse.move(box.x + 1 + dx, box.y + 80);
    await page.mouse.up();
  }
  assert.equal(await width(".ruri-sidebar"), "261px");
  assert.equal(await width(".ruri-preview-panel"), "370px");
  await button("设置").click();
  assert.ok(await toggle("开机自启动").isDisabled());
  if (process.env.RURI_SETTINGS_SCREENSHOT) await drawer.screenshot({ path: process.env.RURI_SETTINGS_SCREENSHOT, animations: "disabled" });
  await toggle("自动更名").click();
  await toggle("显示隐藏项目").click();
  await toggle("快速预览").click();
  await drawer.getByRole("button", { name: "缩略图网格" }).click();
  await button("微调与壁纸").click();
  await button("紫晶").click();
  await button("舒展").click();
  await button("圆润").click();
  await button("Acrylic").click();
  await drawer.getByRole("slider").last().press("End");
  await button("导入 / CSS").click();
  await drawer.locator("textarea").fill(".ruri-brand {opacity: .7}");
  await button("精选皮肤").click();
  await preset("琉璃暗影").click();
  await button("完成").click();
  await page.locator(".ruri-grid-card").first().waitFor();
  await page.locator(".ruri-zoom-control input").press("ArrowRight");
  const scale = await page.locator(".ruri-zoom-control input").inputValue();
  await button("排序方式").click();
  await page.locator(".ruri-popover-item").first().click();
  await page.locator(".ruri-viewport-scroll").evaluate(el => el.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 530, clientY: 260 })));
  await page.getByRole("menuitem", { name: "分组依据" }).hover();
  await page.getByRole("menuitemcheckbox", { name: "类型" }).click();
  await page.locator(".ruri-file-group").first().waitFor();
  await page.reload();
  await page.locator(".ruri-grid-card").first().waitFor();
  await page.locator(".ruri-file-group").first().waitFor();
  assert.equal(await page.locator(".ruri-zoom-control input").inputValue(), scale);
  assert.equal(await width(".ruri-sidebar"), "261px");
  assert.equal(await page.locator(".ruri-preview-panel").count(), 0);
  assert.equal(await button("自动更名").getAttribute("aria-pressed"), "true");
  await button("排序方式").click();
  await page.getByText("降序", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await button("设置").click();
  assert.equal(await toggle("显示隐藏项目").getAttribute("aria-checked"), "true");
  await toggle("快速预览").click();
  await button("完成").click();
  assert.equal(await width(".ruri-preview-panel"), "370px");
  await page.getByTitle("个性化皮肤工坊").click();
  await preset("温润纸墨").click();
  await button("完成").click();
  await page.reload();
  await page.locator(".ruri-grid-card").first().waitFor();
  assert.equal(await css("--ruri-accent"), "#C084FC");
  assert.equal(await css("--ruri-row-height"), "42px");
  assert.equal(await css("--ruri-radius-sm"), "9px");
  assert.equal(await css("--ruri-font-size"), "15px");
  assert.equal(await page.locator("#ruri-user-custom-skin-css").textContent(), ".ruri-brand {opacity: .7}");
  await button("设置").click();
  await button("微调与壁纸").click();
  assert.ok(await button("Acrylic").evaluate(el => el.classList.contains("is-active")));
  // A wallpaper larger than localStorage's quota must survive a restart.
  await drawer.locator('input[type="file"]').setInputFiles({
    name: "large.svg", mimeType: "image/svg+xml",
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><!--' + "x".repeat(4200000) + '--></svg>'),
  });
  const wallpaper = () => document.querySelector(".ruri-wallpaper-layer")?.style.backgroundImage.length > 5400000;
  await page.waitForFunction(wallpaper);
  await drawer.getByRole("slider").nth(1).press("End");
  await button("完成").click();
  await page.reload();
  await page.waitForFunction(wallpaper);
  assert.equal(await css("--ruri-blur"), "32px");
  await button("设置").click();
  await button("微调与壁纸").click();
  await button("重置当前皮肤").click();
  await button("导入 / CSS").click();
  for (const name of ["customA", "customB"]) {
    await drawer.locator('input[type="file"]').setInputFiles({
      name: name + ".json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ name, id: name, palette: { accent: "#55AA44" } })),
    });
    await page.getByText("已导入皮肤「" + name + "」").waitFor();
  }
  await button("完成").click();
  await page.reload();
  await page.getByTitle("个性化皮肤工坊").click();
  await preset("customA").waitFor();
  assert.ok(await preset("customB").evaluate(el => el.classList.contains("is-active")));
  await preset("温润纸墨").click();
  await button("完成").click();
  assert.equal(await css("--ruri-blur"), "12px");
  assert.equal(await page.evaluate(wallpaper), false);
  assert.deepEqual(errors, []);
  console.log("Layout, legacy migration, per-theme adjustments, custom CSS and large wallpaper passed");
}

(async () => {
  const { createServer } = await import("vite");
  const server = await createServer({ server: { host: "127.0.0.1", port: 14644, strictPort: false } });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const page = await browser.newPage({ viewport: { width: 1370, height: 800 } });
    page.setDefaultTimeout(5500);
    await check(page, server.resolvedUrls.local[0]);
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
