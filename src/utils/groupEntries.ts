import type { FileEntry, SortField } from "@/types/explorer";
import { formatKindLabel } from "./format";

export type GroupField = SortField | "none";
export interface FileGroup {
  label: string;
  entries: FileEntry[];
}

const sizes = ["文件夹", "空文件", "小于 1 MB", "1 MB 至 100 MB", "100 MB 至 1 GB", "1 GB 及以上"];
const dates = ["今天", "昨天", "过去 7 天", "过去 30 天", "更早"];

export function groupEntries(entries: FileEntry[], field: GroupField, sortedBy: SortField): FileGroup[] {
  if (field === "none") return [{ label: "", entries }];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const boundaries = [0, 1, 6, 29].map((days) => {
    const start = new Date(today);
    return start.setDate(start.getDate() - days);
  });
  function labelOf(entry: FileEntry) {
    switch (field) {
      case "kind": return formatKindLabel(entry.kind, entry.extension);
      case "name": {
        const first = String.fromCodePoint(entry.name.codePointAt(0) ?? 0).toUpperCase();
        if (/\d/.test(first)) return "0–9";
        return /\p{L}/u.test(first) ? first : "#";
      }
      case "size": {
        const n = entry.size;
        return sizes[entry.isDir ? 0 : n === 0 ? 1 : n < 2 ** 20 ? 2 : n < 100 * 2 ** 20 ? 3 : n < 2 ** 30 ? 4 : 5];
      }
      case "modifiedAt": {
        const i = boundaries.findIndex((time) => entry.modifiedAt >= time);
        return dates[i < 0 ? dates.length - 1 : i];
      }
      default: return "";
    }
  }
  const sections = new Map<string, FileEntry[]>();
  for (const entry of entries) {
    const label = labelOf(entry);
    if (!sections.has(label)) sections.set(label, []);
    sections.get(label)!.push(entry);
  }
  const order = field === "modifiedAt" ? dates : field === "size" ? sizes : null;
  const groups = Array.from(sections, ([label, entries]) => ({ label, entries }));
  if (field === "name" && sortedBy === "name") return groups;
  return groups.sort((a, b) =>
    order ? order.indexOf(a.label) - order.indexOf(b.label) : a.label.localeCompare(b.label, "zh-CN"),
  );
}
