import type { FileGroup } from "./groupEntries";
import type { ViewMode } from "@/types/explorer";

export interface FileMetrics {
  mode: ViewMode;
  inset: number;
  paddingTop: number;
  paddingBottom: number;
  left: number;
  width: number;
  columns: number;
  columnGap: number;
  row: number;
  gap: number;
  heading: number;
  viewport: number;
}

// Coordinates include the scroller's top padding. Store one offset per
// section, even when a single section contains tens of thousands of files.
export function fileLayout(groups: FileGroup[], metrics: FileMetrics) {
  const { inset, row, gap, heading, columns, paddingTop, paddingBottom } = metrics;
  const stride = row + gap;
  let count = 0, bottom = inset;
  const sections = groups.map(group => {
    const section = { group, start: count, headingTop: bottom, top: bottom + (group.label ? heading : 0) + paddingTop };
    count += group.entries.length;
    bottom = section.top + Math.ceil(group.entries.length / columns) * stride - gap + paddingBottom;
    return section;
  });

  function sectionAt(index: number) {
    let lo = 0, hi = sections.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (sections[mid].start <= index) lo = mid;
      else hi = mid;
    }
    return sections[lo];
  }

  // Each group starts a new row, even after a partially filled row.
  function rowAt(index: number) {
    const section = sectionAt(index);
    const column = (index - section.start) % columns;
    const start = index - column;
    const end = Math.min(start + columns, section.start + section.group.entries.length);
    const top = section.top + (start - section.start) / columns * stride;
    return { start, end, column, top };
  }

  // First row whose bottom is strictly below y, or count past the end.
  function firstAt(y: number) {
    let lo = 0, hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rowAt(mid).top + row <= y) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function windowAt(scroll: number) {
    const buffer = metrics.mode === "grid" ? 2 : metrics.mode === "compact" ? 4 : 8;
    const first = Math.min(firstAt(scroll - buffer * stride), rowAt(count - 1).start);
    const end = firstAt(scroll + metrics.viewport + buffer * stride + row);
    return { first, end };
  }

  return { ...metrics, count, height: bottom - inset, sectionAt, rowAt, firstAt, windowAt };
}

export type FileLayout = ReturnType<typeof fileLayout>;

export function revealFile(list: HTMLElement, layout: FileLayout, index: number, center = false) {
  const { top } = layout.rowAt(index);
  const bottom = top + layout.row;
  if (center) list.scrollTop = top - (list.clientHeight - layout.row) / 2;
  else if (top < list.scrollTop) list.scrollTop = Math.floor(top);
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = Math.ceil(bottom - list.clientHeight);
  return top - list.scrollTop;
}
