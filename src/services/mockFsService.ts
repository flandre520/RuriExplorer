import type {
  CopyConflict,
  CopyDecision,
  DirectoryListing,
  DriveInfo,
  FileEntry,
  FileKind,
  FileOperationResult,
  FilePreviewData,
  QuickAccessItem,
} from "@/types/explorer";
import type { WindowMaterial } from "@/types/skin";
import type { IFileSystemService } from "./fsService";

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

const ARTWORK_RURI_BG = svgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 600">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#071326"/>
      <stop offset="50%" stop-color="#0f2747"/>
      <stop offset="100%" stop-color="#191638"/>
    </linearGradient>
    <radialGradient id="glow1" cx="28%" cy="32%" r="48%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.72"/>
      <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glow2" cx="76%" cy="68%" r="44%">
      <stop offset="0%" stop-color="#a855f7" stop-opacity="0.58"/>
      <stop offset="100%" stop-color="#a855f7" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="960" height="600" fill="url(#bg)"/>
  <rect width="960" height="600" fill="url(#glow1)"/>
  <rect width="960" height="600" fill="url(#glow2)"/>
  <polygon points="480,105 645,270 480,490 315,270" fill="rgba(186,230,253,0.16)" stroke="rgba(186,230,253,0.62)" stroke-width="2"/>
  <polygon points="480,105 565,270 480,490 395,270" fill="rgba(56,189,248,0.22)" stroke="rgba(224,242,254,0.45)" stroke-width="1.5"/>
  <line x1="315" y1="270" x2="645" y2="270" stroke="rgba(224,242,254,0.42)" stroke-width="1.5"/>
  <circle cx="190" cy="145" r="3" fill="#e0f2fe" opacity="0.8"/>
  <circle cx="760" cy="180" r="2.5" fill="#f5d0fe" opacity="0.75"/>
  <circle cx="710" cy="440" r="3" fill="#bae6fd" opacity="0.7"/>
</svg>
`);

const ARTWORK_MOUNTAIN = svgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 600">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#172554"/>
      <stop offset="48%" stop-color="#3b2f63"/>
      <stop offset="100%" stop-color="#f472b6"/>
    </linearGradient>
    <linearGradient id="m1" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1e1b4b"/>
      <stop offset="100%" stop-color="#0f172a"/>
    </linearGradient>
  </defs>
  <rect width="960" height="600" fill="url(#sky)"/>
  <circle cx="690" cy="215" r="68" fill="#fde68a" opacity="0.88"/>
  <path d="M0 440 L210 270 L390 390 L610 220 L830 370 L960 295 L960 600 L0 600 Z" fill="#312e81" opacity="0.78"/>
  <path d="M0 495 L165 355 L340 455 L520 325 L730 470 L960 360 L960 600 L0 600 Z" fill="url(#m1)"/>
</svg>
`);

const ARTWORK_UI_CONCEPT = svgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 600">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#042f2e"/>
      <stop offset="55%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#1e1b4b"/>
    </linearGradient>
  </defs>
  <rect width="960" height="600" fill="url(#g)"/>
  <rect x="90" y="70" width="780" height="460" rx="20" fill="rgba(15,23,42,0.72)" stroke="rgba(52,211,153,0.45)" stroke-width="2"/>
  <rect x="115" y="128" width="175" height="375" rx="12" fill="rgba(30,41,59,0.68)"/>
  <rect x="310" y="128" width="350" height="375" rx="12" fill="rgba(30,41,59,0.52)"/>
  <rect x="680" y="128" width="165" height="375" rx="12" fill="rgba(52,211,153,0.12)" stroke="rgba(52,211,153,0.32)"/>
  <circle cx="132" cy="98" r="7" fill="#f87171"/>
  <circle cx="156" cy="98" r="7" fill="#fbbf24"/>
  <circle cx="180" cy="98" r="7" fill="#34d399"/>
  <rect x="330" y="156" width="210" height="16" rx="8" fill="rgba(148,163,184,0.35)"/>
  <rect x="330" y="192" width="305" height="12" rx="6" fill="rgba(52,211,153,0.32)"/>
  <rect x="330" y="220" width="270" height="12" rx="6" fill="rgba(148,163,184,0.2)"/>
  <rect x="330" y="248" width="290" height="12" rx="6" fill="rgba(148,163,184,0.2)"/>
</svg>
`);

interface MockNode {
  entry: FileEntry;
  preview?: Omit<FilePreviewData, "path">;
}

function normalizePath(raw: string): string {
  const cleaned = raw.trim().replace(/\//g, "\\");
  if (/^[A-Za-z]:\\?$/.test(cleaned)) {
    return `${cleaned[0].toUpperCase()}:\\`;
  }
  return cleaned.replace(/\\+$/, "");
}

function getParentPath(path: string): string | null {
  const norm = normalizePath(path);
  if (/^[A-Za-z]:\\$/.test(norm)) return null;
  const idx = norm.lastIndexOf("\\");
  if (idx <= 2) return `${norm.slice(0, 2)}\\`;
  return norm.slice(0, idx);
}

function joinPath(parent: string, name: string): string {
  const norm = normalizePath(parent);
  return norm.endsWith("\\") ? `${norm}${name}` : `${norm}\\${name}`;
}

function detectKind(name: string, isDir: boolean): { kind: FileKind; ext: string } {
  if (isDir) return { kind: "folder", ext: "" };
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp", "avif"].includes(ext))
    return { kind: "image", ext };
  if (["md", "mdx"].includes(ext)) return { kind: "markdown", ext };
  if (
    ["ts", "tsx", "js", "jsx", "rs", "toml", "json", "css", "html", "py", "cs", "yml", "yaml"].includes(
      ext,
    )
  )
    return { kind: "code", ext };
  if (["txt", "log", "ini", "env", "csv"].includes(ext)) return { kind: "text", ext };
  if (["mp4", "mkv", "webm", "mov"].includes(ext)) return { kind: "video", ext };
  if (["mp3", "flac", "wav", "ogg", "m4a"].includes(ext)) return { kind: "audio", ext };
  if (ext === "pdf") return { kind: "pdf", ext };
  if (["zip", "7z", "rar", "tar", "gz"].includes(ext)) return { kind: "archive", ext };
  if (["exe", "msi", "bat", "ps1"].includes(ext)) return { kind: "executable", ext };
  return { kind: "other", ext };
}

const now = Date.now();
const hour = 3600 * 1000;
const day = 24 * hour;

function makeEntry(
  path: string,
  opts: Partial<FileEntry> & { isDir?: boolean; size?: number },
): FileEntry {
  const norm = normalizePath(path);
  const name = norm.slice(norm.lastIndexOf("\\") + 1);
  const isDir = Boolean(opts.isDir);
  const { kind, ext } = detectKind(name, isDir);
  return {
    id: norm.toLowerCase(),
    name,
    path: norm,
    kind: opts.kind ?? kind,
    extension: opts.extension ?? ext,
    size: opts.size ?? 0,
    modifiedAt: opts.modifiedAt ?? now - 2 * hour,
    createdAt: opts.createdAt ?? now - 14 * day,
    isDir,
    isHidden: opts.isHidden ?? name.startsWith("."),
    isReadonly: opts.isReadonly ?? false,
    childCount: opts.childCount,
    thumbnailUrl: opts.thumbnailUrl,
  };
}

function buildInitialTree(): Map<string, MockNode> {
  const map = new Map<string, MockNode>();
  const add = (
    path: string,
    opts: Partial<FileEntry> & { isDir?: boolean; size?: number },
    preview?: Omit<FilePreviewData, "path">,
  ) => {
    const entry = makeEntry(path, opts);
    map.set(entry.path.toLowerCase(), { entry, preview });
  };

  // Drive roots (virtual containers)
  for (const root of ["C:\\", "D:\\", "E:\\"]) {
    map.set(root.toLowerCase(), {
      entry: {
        id: root.toLowerCase(),
        name: root,
        path: root,
        kind: "folder",
        extension: "",
        size: 0,
        modifiedAt: now - day,
        createdAt: now - 120 * day,
        isDir: true,
        isHidden: false,
        isReadonly: false,
      },
    });
  }

  // C:\ hierarchy
  add("C:\\Users", { isDir: true, modifiedAt: now - 30 * day });
  add("C:\\Program Files", { isDir: true, modifiedAt: now - 45 * day });
  add("C:\\Windows", { isDir: true, modifiedAt: now - 3 * day });
  add("C:\\Users\\fland", { isDir: true, modifiedAt: now - hour });
  add("C:\\Users\\fland\\Desktop", { isDir: true, modifiedAt: now - 30 * 60 * 1000 });
  add("C:\\Users\\fland\\Downloads", { isDir: true, modifiedAt: now - 15 * 60 * 1000 });
  add("C:\\Users\\fland\\Documents", { isDir: true, modifiedAt: now - 5 * hour });
  add("C:\\Users\\fland\\Pictures", { isDir: true, modifiedAt: now - 2 * day });
  add("C:\\Users\\fland\\Music", { isDir: true, modifiedAt: now - 6 * day });

  // Desktop files
  add(
    "C:\\Users\\fland\\Desktop\\快速备忘.md",
    { size: 1280, modifiedAt: now - 40 * 60 * 1000 },
    {
      kind: "markdown",
      language: "markdown",
      truncated: false,
      lineCount: 14,
      textContent: `# RuriExplorer 开发清单\n\n- [x] 选定 **Tauri v2 + React + Rust** 轻量化架构\n- [x] 完成琉璃毛玻璃主题与皮肤工坊 UI\n- [x] 预览面板支持图片、代码、Markdown、音频/视频卡片\n- [ ] 交由 **Codex** 接入真实 Windows 文件系统与监听\n\n> 目标：启动 < 300ms，万级目录不卡顿。`,
    },
  );
  add(
    "C:\\Users\\fland\\Desktop\\琉璃壁纸概念图.svg",
    { size: 48200, thumbnailUrl: ARTWORK_RURI_BG, modifiedAt: now - 3 * hour },
    {
      kind: "image",
      mimeType: "image/svg+xml",
      assetUrl: ARTWORK_RURI_BG,
      dimensions: [1920, 1200],
      truncated: false,
    },
  );

  // Downloads
  add("C:\\Users\\fland\\Downloads\\ruri-skin-pack-v1.zip", {
    size: 14_820_400,
    modifiedAt: now - 20 * 60 * 1000,
  });
  add(
    "C:\\Users\\fland\\Downloads\\Windows11_Fluent_Design_Spec.pdf",
    { size: 4_392_100, modifiedAt: now - 6 * hour },
    {
      kind: "pdf",
      mimeType: "application/pdf",
      truncated: false,
      textContent: "Windows 11 Mica / Acrylic 视觉规范参考手册（42 页）",
    },
  );
  add("C:\\Users\\fland\\Downloads\\rustup-init.exe", {
    size: 12_540_000,
    modifiedAt: now - 4 * day,
  });
  add(
    "C:\\Users\\fland\\Downloads\\UI_Layout_Mockup.png",
    { size: 1_840_220, thumbnailUrl: ARTWORK_UI_CONCEPT, modifiedAt: now - 2 * hour },
    {
      kind: "image",
      mimeType: "image/png",
      assetUrl: ARTWORK_UI_CONCEPT,
      dimensions: [2560, 1600],
      truncated: false,
    },
  );

  // Pictures
  add(
    "C:\\Users\\fland\\Pictures\\ruri-crystal-wallpaper.png",
    { size: 3_420_000, thumbnailUrl: ARTWORK_RURI_BG, modifiedAt: now - 1 * day },
    {
      kind: "image",
      mimeType: "image/png",
      assetUrl: ARTWORK_RURI_BG,
      dimensions: [3840, 2160],
      truncated: false,
    },
  );
  add(
    "C:\\Users\\fland\\Pictures\\twilight-peaks-4k.webp",
    { size: 2_190_500, thumbnailUrl: ARTWORK_MOUNTAIN, modifiedAt: now - 3 * day },
    {
      kind: "image",
      mimeType: "image/webp",
      assetUrl: ARTWORK_MOUNTAIN,
      dimensions: [3840, 2160],
      truncated: false,
    },
  );
  add(
    "C:\\Users\\fland\\Pictures\\explorer-glass-concept.png",
    { size: 1_650_300, thumbnailUrl: ARTWORK_UI_CONCEPT, modifiedAt: now - 5 * day },
    {
      kind: "image",
      mimeType: "image/png",
      assetUrl: ARTWORK_UI_CONCEPT,
      dimensions: [2560, 1440],
      truncated: false,
    },
  );

  // Documents & Music
  add(
    "C:\\Users\\fland\\Documents\\架构选型对比.md",
    { size: 2890, modifiedAt: now - 12 * hour },
    {
      kind: "markdown",
      language: "markdown",
      truncated: false,
      lineCount: 16,
      textContent: `# 为什么用 Tauri v2 替代 Windows 自带资源管理器？\n\n## 核心痛点\nWindows 原生 Explorer 在高并发目录遍历、缩略图 I/O 和 Shell 扩展加载时容易阻塞 UI 线程。\n\n## RuriExplorer 方案\n1. **Rust 异步遍历**：目录扫描与缩略图解码全部在后台线程池执行。\n2. **零包袱 WebView2**：复刻原生轻量体验，同时拥有 CSS 变量级换肤能力。\n3. **纯粹克制**：聚焦高频浏览、多标签、即时预览与个性化皮肤。`,
    },
  );
  add(
    "C:\\Users\\fland\\Music\\Lofi_Rain_Focus.flac",
    { size: 28_450_000, modifiedAt: now - 9 * day },
    {
      kind: "audio",
      mimeType: "audio/flac",
      durationSeconds: 234,
      truncated: false,
    },
  );

  // D:\allProject\RuriExplorer (default startup folder!)
  add("D:\\allProject", { isDir: true, modifiedAt: now - hour });
  add("D:\\allProject\\RuriExplorer", { isDir: true, modifiedAt: now - 5 * 60 * 1000 });
  add("D:\\allProject\\RuriExplorer\\src", { isDir: true, modifiedAt: now - 10 * 60 * 1000 });
  add("D:\\allProject\\RuriExplorer\\src-tauri", { isDir: true, modifiedAt: now - 12 * 60 * 1000 });
  add("D:\\allProject\\RuriExplorer\\skins", { isDir: true, modifiedAt: now - 25 * 60 * 1000 });
  add("D:\\allProject\\RuriExplorer\\assets", { isDir: true, modifiedAt: now - 40 * 60 * 1000 });
  add("D:\\allProject\\RuriExplorer\\.gitignore", {
    size: 98,
    isHidden: true,
    modifiedAt: now - 2 * hour,
  });

  add(
    "D:\\allProject\\RuriExplorer\\CODEX_HANDOFF.md",
    { size: 4620, modifiedAt: now - 4 * 60 * 1000 },
    {
      kind: "markdown",
      language: "markdown",
      truncated: false,
      lineCount: 20,
      textContent: `# Codex 逻辑接入指南\n\nRuriExplorer 的 UI 与皮肤引擎已就绪，前后端通过 \`IFileSystemService\` 解耦。\n\n## 下一步只需实现\n- \`list_directory\`: 异步遍历 Windows 目录\n- \`get_drives\` / \`get_quick_access\`: 读取磁盘与常用文件夹\n- \`read_file_preview\`: 图片 / 文本 / 媒体轻量预览\n- \`create_folder\` / \`rename_entry\` / \`delete_entries\` / \`copy_entries\` / \`move_entries\`\n- \`apply_window_material\`: 接入 \`window-vibrancy\` 原生 Mica/Acrylic\n\n> 在 \`.env.local\` 中设置 \`VITE_USE_NATIVE_FS=true\` 即可切换至真实 Rust 内核。`,
    },
  );

  add(
    "D:\\allProject\\RuriExplorer\\package.json",
    { size: 682, modifiedAt: now - 18 * 60 * 1000 },
    {
      kind: "code",
      language: "json",
      truncated: false,
      lineCount: 22,
      textContent: `{\n  "name": "ruri-explorer",\n  "version": "0.1.0",\n  "type": "module",\n  "scripts": {\n    "dev": "vite",\n    "build": "tsc -b && vite build",\n    "tauri": "tauri"\n  },\n  "dependencies": {\n    "@tauri-apps/api": "^2.4.0",\n    "lucide-react": "^0.487.0",\n    "react": "^19.0.0"\n  }\n}`,
    },
  );

  add(
    "D:\\allProject\\RuriExplorer\\src\\commands.rs",
    { size: 2140, modifiedAt: now - 14 * 60 * 1000 },
    {
      kind: "code",
      language: "rust",
      truncated: false,
      lineCount: 19,
      textContent: `#[tauri::command]\npub async fn list_directory(\n    path: String,\n    show_hidden: bool,\n) -> Result<DirectoryListing, String> {\n    // TODO(codex): spawn_blocking std::fs::read_dir\n    // with fast Windows metadata classification\n    let started = std::time::Instant::now();\n    Ok(DirectoryListing {\n        path,\n        parent_path: None,\n        entries: vec![],\n        total_count: 0,\n        elapsed_ms: started.elapsed().as_millis() as u64,\n    })\n}`,
    },
  );

  add(
    "D:\\allProject\\RuriExplorer\\ruri-preview-banner.png",
    { size: 2_380_000, thumbnailUrl: ARTWORK_RURI_BG, modifiedAt: now - 35 * 60 * 1000 },
    {
      kind: "image",
      mimeType: "image/png",
      assetUrl: ARTWORK_RURI_BG,
      dimensions: [1920, 1200],
      truncated: false,
    },
  );

  add(
    "D:\\allProject\\RuriExplorer\\twilight-backdrop.webp",
    { size: 1_920_400, thumbnailUrl: ARTWORK_MOUNTAIN, modifiedAt: now - 50 * 60 * 1000 },
    {
      kind: "image",
      mimeType: "image/webp",
      assetUrl: ARTWORK_MOUNTAIN,
      dimensions: [2560, 1440],
      truncated: false,
    },
  );

  add(
    "D:\\allProject\\RuriExplorer\\demo-walkthrough.mp4",
    { size: 42_600_000, modifiedAt: now - 2 * hour },
    {
      kind: "video",
      mimeType: "video/mp4",
      dimensions: [1920, 1080],
      durationSeconds: 78,
      truncated: false,
    },
  );

  add(
    "D:\\allProject\\RuriExplorer\\ambient-ui-chime.mp3",
    { size: 3_120_000, modifiedAt: now - 4 * hour },
    {
      kind: "audio",
      mimeType: "audio/mpeg",
      durationSeconds: 162,
      truncated: false,
    },
  );

  add(
    "D:\\allProject\\RuriExplorer\\design-guide.pdf",
    { size: 1_850_000, modifiedAt: now - 1 * day },
    {
      kind: "pdf",
      mimeType: "application/pdf",
      truncated: false,
      textContent: "RuriExplorer 皮肤规范与玻璃材质层级说明（12 页）",
    },
  );

  add("D:\\allProject\\RuriExplorer\\release-bundle.zip", {
    size: 8_940_000,
    modifiedAt: now - 2 * day,
  });

  // Subfolder files inside src / skins / assets
  add(
    "D:\\allProject\\RuriExplorer\\src\\App.tsx",
    { size: 9420, modifiedAt: now - 8 * 60 * 1000 },
    {
      kind: "code",
      language: "typescript",
      truncated: false,
      lineCount: 12,
      textContent: `import { useExplorerState } from "@/hooks/useExplorerState";\nimport { SkinStudioModal } from "@/components/SkinStudioModal";\n\nexport function App() {\n  // Full interactive explorer shell with pluggable skin engine\n  return <main className="ruri-shell">...</main>;\n}`,
    },
  );
  add(
    "D:\\allProject\\RuriExplorer\\skins\\ruri-mica-dark.ruri-skin.json",
    { size: 1420, modifiedAt: now - 30 * 60 * 1000 },
    {
      kind: "code",
      language: "json",
      truncated: false,
      lineCount: 12,
      textContent: `{\n  "id": "ruri-mica-dark",\n  "name": "琉璃暗影",\n  "mode": "dark",\n  "windowMaterial": "mica",\n  "panelOpacity": 0.78,\n  "blurPx": 20,\n  "palette": {\n    "accent": "#38bdf8"\n  }\n}`,
    },
  );
  add(
    "D:\\allProject\\RuriExplorer\\assets\\concept-shot.png",
    { size: 1_540_000, thumbnailUrl: ARTWORK_UI_CONCEPT, modifiedAt: now - 2 * hour },
    {
      kind: "image",
      mimeType: "image/png",
      assetUrl: ARTWORK_UI_CONCEPT,
      dimensions: [2560, 1600],
      truncated: false,
    },
  );

  // E:\ Media Drive
  add("E:\\壁纸收藏", { isDir: true, modifiedAt: now - 2 * day });
  add("E:\\素材库", { isDir: true, modifiedAt: now - 7 * day });
  add(
    "E:\\壁纸收藏\\aurora-4k.png",
    { size: 5_120_000, thumbnailUrl: ARTWORK_RURI_BG, modifiedAt: now - 3 * day },
    {
      kind: "image",
      mimeType: "image/png",
      assetUrl: ARTWORK_RURI_BG,
      dimensions: [3840, 2160],
      truncated: false,
    },
  );

  return map;
}

/**
 * Interactive in-memory filesystem service for UI development & preview.
 * Supports navigation, folder creation, rename, delete, copy/move, and rich previews.
 */
export class MockFileSystemService implements IFileSystemService {
  readonly backendKind = "mock" as const;
  private nodes = buildInitialTree();

  private listDirectChildren(dirPath: string): MockNode[] {
    const norm = normalizePath(dirPath).toLowerCase();
    const results: MockNode[] = [];
    for (const node of this.nodes.values()) {
      const parent = getParentPath(node.entry.path);
      if (parent && parent.toLowerCase() === norm && node.entry.path.toLowerCase() !== norm) {
        results.push(node);
      }
    }
    return results;
  }

  async folderImages(path: string, showHidden: boolean): Promise<string[]> {
    return this.listDirectChildren(path)
      .map((node) => node.entry)
      .filter((entry) => entry.kind === "image" && (showHidden || !entry.isHidden))
      .flatMap((entry) => entry.thumbnailUrl ? [entry.thumbnailUrl] : [])
      .slice(0, 4);
  }

  async listDirectory(path: string, showHidden: boolean): Promise<DirectoryListing> {
    const started = performance.now();
    const norm = normalizePath(path);
    const exists = this.nodes.has(norm.toLowerCase());
    if (!exists) {
      throw new Error(`找不到路径 "${norm}"（当前处于 Mock 演示模式）`);
    }

    const children = this.listDirectChildren(norm)
      .map((n) => {
        if (n.entry.isDir) {
          return {
            ...n.entry,
            childCount: this.listDirectChildren(n.entry.path).length,
          };
        }
        return { ...n.entry };
      })
      .filter((e) => showHidden || !e.isHidden);

    return {
      path: norm,
      parentPath: getParentPath(norm),
      entries: children,
      totalCount: children.length,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
    };
  }

  async getDrives(): Promise<DriveInfo[]> {
    return [
      {
        id: "drive-c",
        label: "系统 (C:)",
        mountPoint: "C:\\",
        totalBytes: 512 * 1024 ** 3,
        availableBytes: 142 * 1024 ** 3,
        driveType: "fixed",
      },
      {
        id: "drive-d",
        label: "开发与工作 (D:)",
        mountPoint: "D:\\",
        totalBytes: 2048 * 1024 ** 3,
        availableBytes: 986 * 1024 ** 3,
        driveType: "fixed",
      },
      {
        id: "drive-e",
        label: "媒体与素材 (E:)",
        mountPoint: "E:\\",
        totalBytes: 1024 * 1024 ** 3,
        availableBytes: 118 * 1024 ** 3,
        driveType: "fixed",
      },
    ];
  }

  async getQuickAccess(): Promise<QuickAccessItem[]> {
    return [
      {
        id: "qa-project",
        label: "RuriExplorer",
        path: "D:\\allProject\\RuriExplorer",
        icon: "star",
        pinned: true,
      },
      {
        id: "qa-desktop",
        label: "桌面",
        path: "C:\\Users\\fland\\Desktop",
        icon: "desktop",
        pinned: true,
      },
      {
        id: "qa-downloads",
        label: "下载",
        path: "C:\\Users\\fland\\Downloads",
        icon: "downloads",
        pinned: true,
      },
      {
        id: "qa-documents",
        label: "文档",
        path: "C:\\Users\\fland\\Documents",
        icon: "documents",
        pinned: true,
      },
      {
        id: "qa-pictures",
        label: "图片",
        path: "C:\\Users\\fland\\Pictures",
        icon: "pictures",
        pinned: true,
      },
      {
        id: "qa-music",
        label: "音乐",
        path: "C:\\Users\\fland\\Music",
        icon: "music",
        pinned: true,
      },
    ];
  }

  async readFilePreview(path: string): Promise<FilePreviewData> {
    const norm = normalizePath(path);
    const node = this.nodes.get(norm.toLowerCase());
    if (!node) {
      return { path: norm, kind: "binary", truncated: false };
    }
    if (node.entry.isDir) {
      const children = this.listDirectChildren(norm);
      const folderCount = children.filter((c) => c.entry.isDir).length;
      const fileCount = children.length - folderCount;
      const totalSize = children.reduce((sum, c) => sum + c.entry.size, 0);
      return {
        path: norm,
        kind: "folder",
        truncated: false,
        folderSummary: {
          fileCount,
          folderCount,
          totalSize,
          sampleNames: children.slice(0, 6).map((c) => c.entry.name),
        },
      };
    }
    if (node.preview) {
      return { path: norm, ...node.preview };
    }
    return {
      path: norm,
      kind: "binary",
      truncated: false,
    };
  }

  async createTextFile(parentPath: string, name: string): Promise<FileOperationResult> {
    const path = joinPath(parentPath, name);
    if (this.nodes.has(path.toLowerCase())) {
      return { ok: false, affectedPaths: [], error: "同名文件已存在" };
    }
    this.nodes.set(path.toLowerCase(), {
      entry: makeEntry(path, { isDir: false, size: 0, modifiedAt: Date.now() }),
      preview: { kind: "text", textContent: "", truncated: false },
    });
    return { ok: true, affectedPaths: [path] };
  }

  async createFolder(parentPath: string, name: string): Promise<FileOperationResult> {
    const cleanName = name.trim();
    if (!cleanName) {
      return { ok: false, affectedPaths: [], error: "文件夹名称不能为空" };
    }
    const target = joinPath(parentPath, cleanName);
    if (this.nodes.has(target.toLowerCase())) {
      return { ok: false, affectedPaths: [], error: `“${cleanName}”已存在` };
    }
    const entry = makeEntry(target, { isDir: true, modifiedAt: Date.now() });
    this.nodes.set(target.toLowerCase(), { entry });
    return { ok: true, affectedPaths: [target] };
  }

  async renameEntry(path: string, newName: string): Promise<FileOperationResult> {
    const cleanName = newName.trim();
    if (!cleanName) return { ok: false, affectedPaths: [], error: "名称不能为空" };
    const oldNorm = normalizePath(path);
    const parent = getParentPath(oldNorm);
    if (!parent) return { ok: false, affectedPaths: [], error: "无法重命名根目录" };
    const nextPath = joinPath(parent, cleanName);
    if (nextPath.toLowerCase() === oldNorm.toLowerCase()) {
      return { ok: true, affectedPaths: [nextPath] };
    }
    if (this.nodes.has(nextPath.toLowerCase())) {
      return { ok: false, affectedPaths: [], error: `目标名称“${cleanName}”已存在` };
    }

    const oldPrefix = `${oldNorm.toLowerCase()}\\`;
    const updates: Array<[string, MockNode]> = [];
    for (const [key, node] of this.nodes.entries()) {
      if (key === oldNorm.toLowerCase()) {
        const updatedEntry = makeEntry(nextPath, {
          ...node.entry,
          name: cleanName,
          path: nextPath,
          modifiedAt: Date.now(),
        });
        updates.push([key, { ...node, entry: updatedEntry }]);
      } else if (key.startsWith(oldPrefix)) {
        const suffix = node.entry.path.slice(oldNorm.length);
        const childNewPath = `${nextPath}${suffix}`;
        updates.push([
          key,
          { ...node, entry: { ...node.entry, id: childNewPath.toLowerCase(), path: childNewPath } },
        ]);
      }
    }
    for (const [oldKey, nextNode] of updates) {
      this.nodes.delete(oldKey);
      this.nodes.set(nextNode.entry.path.toLowerCase(), nextNode);
    }
    return { ok: true, affectedPaths: [nextPath] };
  }

  async deleteEntries(paths: string[], _toTrash: boolean, onProgress?: (completed: number) => void): Promise<FileOperationResult> {
    const affected: string[] = [];
    for (const raw of paths) {
      const norm = normalizePath(raw).toLowerCase();
      const prefix = `${norm}\\`;
      for (const key of Array.from(this.nodes.keys())) {
        if (key === norm || key.startsWith(prefix)) {
          this.nodes.delete(key);
        }
      }
      affected.push(raw);
      onProgress?.(affected.length);
    }
    return { ok: true, affectedPaths: affected };
  }

  async copyEntries(sources: string[], destinationDir: string, autoRename = false): Promise<FileOperationResult> {
    return this.copyBatch(sources, destinationDir, autoRename);
  }

  async resolveCopyConflicts(decisions: CopyDecision[]): Promise<FileOperationResult> {
    const result: FileOperationResult = { ok: true, affectedPaths: [], conflicts: [] };
    for (const decision of decisions) {
      const dest = getParentPath(decision.target);
      if (!dest) throw Error("目标目录无效");
      const part = this.copyBatch([decision.source], dest, false, decision);
      result.affectedPaths.push(...part.affectedPaths);
      result.conflicts!.push(...part.conflicts ?? []);
    }
    return result;
  }

  private copyBatch(sources: string[], destinationDir: string, autoRename: boolean, decision?: CopyDecision | "move"): FileOperationResult {
    const affected: string[] = [];
    const conflicts: CopyConflict[] = [];
    const now = new Date();
    const two = (n: number) => String(n).padStart(2, "0");
    const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}_${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
    let sequence = sources.filter(src => this.nodes.get(normalizePath(src).toLowerCase())?.entry.isDir === false).length > 1 ? 1 : 0;
    for (const src of sources) {
      const node = this.nodes.get(normalizePath(src).toLowerCase());
      if (!node) continue;
      let targetName = decision && decision !== "move"
        ? (decision.action === "rename" && decision.name) || decision.target.split(/[\\/]/).pop()!
        : node.entry.name;
      let targetPath = joinPath(destinationDir, targetName);
      if (autoRename && !node.entry.isDir) {
        const dot = node.entry.name.lastIndexOf(".");
        const extension = dot > 0 ? node.entry.name.slice(dot) : "";
        do {
          const suffix = sequence ? "_" + String(sequence).padStart(3, "0") : "";
          sequence++;
          targetName = stamp + suffix + extension;
          targetPath = joinPath(destinationDir, targetName);
        } while (this.nodes.has(targetPath.toLowerCase()));
      }
      const old = this.nodes.get(targetPath.toLowerCase())?.entry;
      const sameFile = normalizePath(src).toLowerCase() === targetPath.toLowerCase();
      const canOverwrite = !!old && !old.isDir && !node.entry.isDir && !sameFile;
      const replace = decision && decision !== "move" && decision.action === "overwrite" &&
        canOverwrite && decision.revision === String(old?.modifiedAt);
      const original = targetName;
      const target = targetPath;
      let index = 1;
      while (!replace && this.nodes.has(targetPath.toLowerCase())) {
        const dot = original.lastIndexOf(".");
        if (!node.entry.isDir && dot > 0) {
          targetName = `${original.slice(0, dot)} - 副本${index > 1 ? ` (${index})` : ""}${original.slice(dot)}`;
        } else {
          targetName = `${original} - 副本${index > 1 ? ` (${index})` : ""}`;
        }
        targetPath = joinPath(destinationDir, targetName);
        index += 1;
      }
      if (old && !replace && decision !== "move" && !(decision?.action === "rename" && !decision.name)) {
        conflicts.push({ source: src, target, suggestedName: targetName, sameFile, canOverwrite,
          sourceSize: node.entry.isDir ? null : node.entry.size, targetSize: old.isDir ? null : old.size,
          sourceModified: node.entry.modifiedAt, targetModified: old.modifiedAt, revision: String(old.modifiedAt) });
        continue;
      }
      const cloned = makeEntry(targetPath, {
        ...node.entry,
        name: targetName,
        path: targetPath,
        modifiedAt: Date.now(),
      });
      this.nodes.set(targetPath.toLowerCase(), { entry: cloned, preview: node.preview });
      affected.push(targetPath);
    }
    return { ok: true, affectedPaths: affected, conflicts };
  }

  async moveEntries(sources: string[], destinationDir: string, autoRename = false): Promise<FileOperationResult> {
    const copied = this.copyBatch(sources, destinationDir, autoRename, "move");
    if (!copied.ok) return copied;
    await this.deleteEntries(sources, false);
    return copied;
  }

  async openWithDefault(_path: string): Promise<void> {
    // No-op in browser mock mode; UI displays a toast explaining Codex native handoff
  }

  async openInTerminal(_path: string): Promise<void> {
    // No-op in browser mock mode
  }

  async applyWindowMaterial(_material: WindowMaterial, _isDark: boolean): Promise<void> {
    // Handled natively once running inside Tauri with window-vibrancy
  }

  async watchDirectory(_path: string, _onChanged: () => void): Promise<() => void> {
    return () => {};
  }
}
