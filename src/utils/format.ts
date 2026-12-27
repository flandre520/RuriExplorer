import type { FileKind } from "@/types/explorer";

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, i);
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

export function formatDateTime(timestamp: number): string {
  const date = new Date(timestamp);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

export function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function formatKindLabel(kind: FileKind, extension: string): string {
  switch (kind) {
    case "folder":
      return "文件夹";
    case "image":
      return extension ? `${extension.toUpperCase()} 图像` : "图像";
    case "code":
      return extension ? `${extension.toUpperCase()} 源码` : "代码文件";
    case "markdown":
      return "Markdown 文档";
    case "text":
      return "文本文档";
    case "video":
      return extension ? `${extension.toUpperCase()} 视频` : "视频";
    case "audio":
      return extension ? `${extension.toUpperCase()} 音频` : "音频";
    case "pdf":
      return "PDF 文档";
    case "archive":
      return extension ? `${extension.toUpperCase()} 压缩包` : "压缩包";
    case "executable":
      return "应用程序";
    default:
      if (extension.toLowerCase() === "lnk") return "快捷方式";
      return extension ? `${extension.toUpperCase()} 文件` : "文件";
  }
}

export interface BreadcrumbSegment {
  label: string;
  path: string;
}

export const isRecycleBin = (path: string) =>
  path.toUpperCase() === "::{645FF040-5081-101B-9F08-00AA002F954E}";

export function parseBreadcrumbs(rawPath: string): BreadcrumbSegment[] {
  if (isRecycleBin(rawPath)) return [{ label: "回收站", path: rawPath }];
  const cleaned = rawPath.trim().replace(/\//g, "\\").replace(/\\+$/, "");
  if (!cleaned) return [];
  const parts = cleaned.split("\\").filter(Boolean);
  const segments: BreadcrumbSegment[] = [];
  let acc = "";
  parts.forEach((part, idx) => {
    if (idx === 0 && /^[A-Za-z]:$/.test(part)) {
      acc = `${part}\\`;
      segments.push({ label: part, path: acc });
    } else {
      acc = acc.endsWith("\\") ? `${acc}${part}` : `${acc}\\${part}`;
      segments.push({ label: part, path: acc });
    }
  });
  return segments;
}

export function getFolderDisplayName(path: string): string {
  if (isRecycleBin(path)) return "回收站";
  const cleaned = path.trim().replace(/\//g, "\\");
  if (/^[A-Za-z]:\\?$/.test(cleaned)) {
    return `${cleaned[0].toUpperCase()}:\\`;
  }
  const trimmed = cleaned.replace(/\\+$/, "");
  const idx = trimmed.lastIndexOf("\\");
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}
