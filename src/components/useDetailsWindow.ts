import { useLayoutEffect, useMemo, useState } from "react";
import { detailsLayout, type DetailsLayout, type DetailsMetrics } from "@/utils/detailsLayout";
import type { FileGroup } from "@/utils/groupEntries";

const BUFFER = 8;

export function useDetailsWindow(
  scroller: React.RefObject<HTMLDivElement | null>,
  layoutRef: React.RefObject<DetailsLayout | null>,
  groups: FileGroup[],
  enabled: boolean,
  editing: number,
) {
  const [metrics, setMetrics] = useState<DetailsMetrics | null>(null);
  const [scroll, setScroll] = useState(0);
  const layout = useMemo(() => enabled && metrics ? detailsLayout(groups, metrics) : null,
    [enabled, metrics, groups]);

  // Mount a real row and heading for the initial measurement. Afterwards
  // both edges are derived from the full list, including offscreen groups.
  const first = layout ? Math.max(0, layout.firstAt(scroll) - BUFFER) : 0;
  const end = layout ? Math.min(layout.count, layout.firstAt(scroll + layout.viewport) + BUFFER + 1) : 1;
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
    const content = list.querySelector<HTMLElement>(".ruri-details-list")!;
    const row = content.querySelector<HTMLElement>(".ruri-file-row")!;
    const heading = content.querySelector<HTMLElement>(".ruri-file-group");
    const measure = () => {
      const next = {
        inset: content.offsetTop,
        row: row.getBoundingClientRect().height,
        gap: parseFloat(getComputedStyle(content).rowGap) || 0,
        heading: heading?.getBoundingClientRect().height ?? 0,
        viewport: list.clientHeight,
      };
      if (!next.row) return;
      setMetrics(prev => prev && prev.inset === next.inset && prev.row === next.row &&
        prev.gap === next.gap && prev.heading === next.heading && prev.viewport === next.viewport ? prev : next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    observer.observe(row, { box: "border-box" });
    if (heading) observer.observe(heading, { box: "border-box" });
    if (!metrics || Boolean(heading) !== Boolean(metrics.heading)) measure();
    return () => observer.disconnect();
  }, [enabled, scroller, groups, sample, metrics]);

  return { layout, indices, setScroll };
}
