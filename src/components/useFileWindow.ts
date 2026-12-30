import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { fileLayout, type FileLayout, type FileMetrics } from "@/utils/fileLayout";
import type { FileGroup } from "@/utils/groupEntries";
import type { ViewMode } from "@/types/explorer";

export function useFileWindow(
  scroller: React.RefObject<HTMLDivElement | null>,
  layoutRef: React.RefObject<FileLayout | null>,
  groups: FileGroup[],
  mode: ViewMode,
  gridScale: number,
  enabled: boolean,
  editing: number,
) {
  const [metrics, setMetrics] = useState<FileMetrics | null>(null);
  const [scroll, setScroll] = useState(0);
  const layout = useMemo(() => enabled && metrics?.mode === mode ? fileLayout(groups, metrics) : null,
    [enabled, mode, metrics, groups]);

  // Mount a real row and heading for the initial measurement. Afterwards
  // both edges are derived from the full list, including offscreen groups.
  const { first, end } = layout?.windowAt(scroll) ?? { first: 0, end: 1 };
  const syncWindow = useCallback((next: number) => {
    if (!layout) return;
    const range = layout.windowAt(next);
    setScroll(prev => {
      const old = layout.windowAt(prev);
      return range.first === old.first && range.end === old.end ? prev : next;
    });
  }, [layout]);
  const indices = Array.from({ length: end - first }, (_, i) => first + i);
  if (editing >= end) indices.push(editing);
  if (editing >= 0 && editing < first) indices.unshift(editing);

  useLayoutEffect(() => {
    layoutRef.current = layout;
    return () => { layoutRef.current = null; };
  }, [layout, layoutRef]);

  const sample = indices[0];
  useLayoutEffect(() => {
    const list = scroller.current;
    if (!enabled || !list) return;
    const content = list.querySelector<HTMLElement>('[role="listbox"]')!;
    const row = content.querySelector<HTMLElement>('[role="option"]')!;
    const heading = content.querySelector<HTMLElement>(".ruri-file-group");
    const measure = () => {
      // CSS auto-fill resolves to a list of pixel tracks. Read the actual
      // tracks so zoom, padding and the scrollbar agree with hit testing.
      const css = getComputedStyle(content);
      const columns = css.gridTemplateColumns.split(" ").length;
      const rect = row.getBoundingClientRect();
      const next: FileMetrics = {
        mode,
        inset: content.offsetTop,
        paddingTop: parseFloat(css.paddingTop),
        paddingBottom: parseFloat(css.paddingBottom),
        left: content.offsetLeft + parseFloat(css.paddingLeft),
        columns,
        width: rect.width,
        columnGap: parseFloat(css.columnGap) || 0,
        row: rect.height,
        gap: parseFloat(css.rowGap) || 0,
        heading: heading?.getBoundingClientRect().height ?? 0,
        viewport: list.clientHeight,
      };
      if (!next.row) return;
      setMetrics(prev => prev && (Object.keys(next) as (keyof FileMetrics)[]).every(key => prev[key] === next[key])
        ? prev : next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    observer.observe(row, { box: "border-box" });
    if (heading) observer.observe(heading, { box: "border-box" });
    if (!layout || Boolean(heading) !== Boolean(layout.heading)) measure();
    return () => observer.disconnect();
  }, [enabled, scroller, layout, sample, mode, gridScale]);

  return { layout, indices, syncWindow };
}
