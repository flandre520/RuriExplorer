import type { FileGroup } from "./groupEntries";

export interface DetailsMetrics {
  inset: number;
  row: number;
  gap: number;
  heading: number;
  viewport: number;
}

// Coordinates include the scroller's top padding. Store one offset per
// section, even when a single section contains tens of thousands of files.
export function detailsLayout(groups: FileGroup[], metrics: DetailsMetrics) {
  const { inset, row, gap, heading } = metrics;
  const stride = row + gap;
  let count = 0, bottom = inset;
  const sections = groups.map(group => {
    const section = { group, start: count, top: bottom + (group.label ? heading : 0) };
    count += group.entries.length;
    bottom = section.top + group.entries.length * stride - gap;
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

  function top(index: number) {
    const section = sectionAt(index);
    return section.top + (index - section.start) * stride;
  }

  // First row whose bottom is strictly below y, or count past the end.
  function firstAt(y: number) {
    let lo = 0, hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (top(mid) + row <= y) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  return { ...metrics, count, height: bottom - inset, sectionAt, top, firstAt };
}

export type DetailsLayout = ReturnType<typeof detailsLayout>;

export function revealDetail(list: HTMLElement, layout: DetailsLayout, index: number, center = false) {
  const top = layout.top(index);
  const bottom = top + layout.row;
  if (center) list.scrollTop = top - (list.clientHeight - layout.row) / 2;
  else if (top < list.scrollTop) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  return top - list.scrollTop;
}
