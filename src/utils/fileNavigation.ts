import { revealFile, type FileLayout } from "./fileLayout";

type NavigationKey = "Home" | "End" | "PageUp" | "PageDown" |
  "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

export function isFileNavigationKey(key: string): key is NavigationKey {
  return key === "Home" || key === "End" || key === "PageUp" || key === "PageDown" ||
    key === "ArrowUp" || key === "ArrowDown" || key === "ArrowLeft" || key === "ArrowRight";
}

export function navigateFileList(list: HTMLElement, key: NavigationKey, current: number, layout: FileLayout) {
  const last = layout.count - 1;
  if (key === "Home" || key === "End") {
    list.scrollTop = key === "Home" ? 0 : list.scrollHeight;
    return key === "Home" ? 0 : last;
  }
  const arrow = key.startsWith("Arrow");
  const step = key === "ArrowRight" || key === "ArrowDown" || key === "PageDown" ? 1 : -1;
  if (current < 0 || current > last) {
    current = Math.min(last, layout.firstAt(list.scrollTop));
    if (arrow) {
      revealFile(list, layout, current);
      return current;
    }
  }
  let next = current;
  if (key === "ArrowLeft" || key === "ArrowRight") {
    next = Math.max(0, Math.min(last, current + step));
  } else {
    // Keep the original column through group boundaries and short rows.
    // Page movement includes heading space and keeps one row of overlap.
    const origin = layout.rowAt(current);
    const page = list.clientHeight - layout.row;
    let i = step > 0 ? origin.end : origin.start - 1;
    while (i >= 0 && i <= last) {
      const row = layout.rowAt(i);
      if (next !== current && Math.abs(row.top - origin.top) > page) break;
      next = Math.min(row.start + origin.column, row.end - 1);
      if (arrow) break;
      i = step > 0 ? row.end : row.start - 1;
    }
    if (!arrow) {
      if (next === current) next = step > 0 ? last : 0;
      if (next === 0 || next === last) list.scrollTop = next === 0 ? 0 : list.scrollHeight;
      else list.scrollTop += layout.rowAt(next).top - origin.top;
    }
  }
  revealFile(list, layout, next);
  return next;
}
