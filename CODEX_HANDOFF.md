# Codex 后端逻辑交接指南（RuriExplorer）

RuriExplorer 的技术选型、完整 UI 界面、基本预览视图与个性化皮肤引擎已经完成，前后端已通过清晰的类型契约解耦。本文件说明 Codex 接手实现真实 Windows 文件系统逻辑所需的一切信息。

---

## 1. 架构总览

- **运行时**：Tauri v2（Rust 原生后端 + Windows WebView2 轻量前端，无边框透明窗口）
- **前端**：React 19 + TypeScript + Vite 6 + CSS 变量皮肤引擎
- **前后端边界**：
  - TypeScript 接口定义：[src/services/fsService.ts](src/services/fsService.ts) (`IFileSystemService`)
  - TypeScript 领域模型：[src/types/explorer.ts](src/types/explorer.ts)
  - Tauri `invoke` 适配器：[src/services/tauriFsService.ts](src/services/tauriFsService.ts)
  - Rust 数据结构：[src-tauri/src/models.rs](src-tauri/src/models.rs)（与 TS 模型 `camelCase` 字段一一对应）
  - Rust 命令存根：[src-tauri/src/commands.rs](src-tauri/src/commands.rs)

---

## 2. Codex 需要实现的 Tauri 命令清单

所有命令均已在 `src-tauri/src/lib.rs` 注册，并保留了精确签名和 `TODO(codex)` 注释：

| Rust 命令 (`src-tauri/src/commands.rs`) | 职责说明 | 推荐 Rust Crate / API |
|---|---|---|
| `list_directory(path, show_hidden)` | 异步扫描目录、分类 `kind`、统计 `elapsed_ms`、计算 `parent_path`（不阻塞主线程） | `tokio::task::spawn_blocking` + `std::fs::read_dir` + Windows `FILE_ATTRIBUTE_HIDDEN` |
| `get_drives()` | 枚举 Windows 逻辑盘符、卷标、总容量与可用容量 | `sysinfo::Disks` 或 `windows-sys` (`GetLogicalDrives` + `GetDiskFreeSpaceExW`) |
| `get_quick_access()` | 解析用户桌面/下载/文档/图片/音乐/视频路径，并合并用户收藏夹 | `dirs` + `%APPDATA%/RuriExplorer/pins.json` |
| `read_file_preview(path, max_bytes)` | 文本/代码/MD 限流读取（默认 128 KB）；图片返回尺寸与 `asset://` URL；音视频/PDF 返回 `asset://` URL；文件夹统计直接子项数量与样本名 | `tokio::fs` + `image::image_dimensions` + Tauri `convertFileSrc`（或返回原始路径由前端转换） |
| `create_folder(parent_path, name)` | 创建新文件夹并返回 `FileOperationResult` | `tokio::fs::create_dir` |
| `rename_entry(path, new_name)` | 重命名文件或目录 | `tokio::fs::rename` |
| `delete_entries(paths, to_trash)` | `to_trash = true` 时移入 Windows 回收站，否则永久删除 | `trash::delete_all` / `tokio::fs::remove_*` |
| `copy_entries(sources, destination_dir)` | 复制文件/递归目录，遇重名自动追加 ` - 副本` | `fs_extra` 或手写递归复制 |
| `move_entries(sources, destination_dir)` | 同盘快速 `rename`，跨盘降级为复制后删除 | `tokio::fs::rename` + fallback |
| `open_with_default(path)` | 调用 Windows 默认关联程序打开文件 | `opener::open` |
| `open_in_terminal(path)` | 在目标目录拉起 Windows Terminal (`wt -d`)，失败回退 `powershell` | `std::process::Command` |
| `apply_window_material(window, material, is_dark)` | 应用 Windows 11 原生 `mica` / `acrylic` / `tabbed` / `none` 窗口材质 | `window-vibrancy` |
| `watch_directory(window, path, remove?)` | 各页签订阅所在目录的变更，同一路径共享监听器。150ms 防抖后触发 `fs-changed`，传入 `remove: true` 取消一次订阅 | `notify` (`RecommendedWatcher`) |

---

## 3. 性能与体验约束（解决 Windows 原生卡顿）

1. **禁止在主线程执行磁盘 I/O**：目录读取、缩略图尺寸探测、文件复制均放入 `tokio::task::spawn_blocking`。
2. **图片/媒体预览零拷贝**：利用 Tauri v2 已启用的 `assetProtocol`（见 `src-tauri/tauri.conf.json`），返回文件路径或前端 `convertFileSrc(path)` 直接渲染，避免把几 MB 图片 base64 塞进 IPC。
3. **超大目录（10,000+ 文件）优化**：首版可限制单次缩略图并发数；如后续需要，前端 `FileViewport` 可无缝替换为虚拟滚动列表。
4. **Windows 路径兼容**：妥善处理 `C:\` 盘符根目录、末尾反斜杠及包含空格/中文的路径。

---

## 4. 如何从 Mock 模式切换为 Native Rust 内核

1. 在 `D:\allProject\RuriExplorer` 根目录新建 `.env.local`：
   ```env
   VITE_USE_NATIVE_FS=true
   ```
   （或在 `src/services/fsService.ts` 中将默认策略改为 `isTauriRuntime()` 自动启用 `TauriFileSystemService`。）
2. 修改 `src/App.tsx` 中的 `INITIAL_PATH` 为启动时读取到的用户主目录或上次访问路径。
3. 运行：
   ```powershell
   pnpm tauri dev
   ```

---

## 5. 前端已有交互与快捷键（无需重复造轮子）

- 多标签页：`Ctrl+T` 新建 / `Ctrl+W` 关闭 / 中键关闭 / `Ctrl+Tab` 下一页签 / `Ctrl+Shift+Tab` 上一页签（首尾循环）
- 导航：`Alt+←` 后退 / `Alt+→` 前进 / `Alt+↑` 或 `Backspace` 上一级 / `Ctrl+L` 编辑路径 / `F5` 刷新
- 标签与视图：`Ctrl+1` 至 `Ctrl+9` 切换到第 1 至 9 个标签，`Ctrl+0` 切换到第 10 个标签。使用工具栏切换视图，`Ctrl+F` 筛选当前目录。
- 文件操作：`Ctrl+Shift+N` 新建文件夹 / `F2` 内联重命名 / `Ctrl+C`、`Ctrl+X`、`Ctrl+V` / `Delete` 删除 / 右键菜单
- 预览与皮肤：`Space` 开关预览面板 / 图片支持一键「设为壁纸」/ 皮肤工坊支持 6 套内置皮肤、自定义壁纸、透明与模糊调节、`.ruri-skin.json` 导入导出与自定义 CSS 注入。
