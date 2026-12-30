import type { FileEntry } from "@/types/explorer";
import type { DetailsLayout } from "./detailsLayout";

// The details row spans the whole pane. Leave its unused space available
// for selection without taking drags away from icons, names or selected rows.
export function canStartBox(target: Element) {
  if (target.closest("input, textarea, button, [contenteditable]")) return false;
  const row = target.closest('[role="option"]');
  if (!row) return true;
  if (row.matches('.ruri-grid-card, [aria-selected="true"]')) return false;
  return target === row || target.matches(".ruri-cell");
}

export function beginBoxSelection(
  list: HTMLElement, down: PointerEvent, entries: FileEntry[], selected: Set<string>,
  onStart: () => void, onCommit: (paths: Set<string>) => void,
  layout: DetailsLayout | null,
) {
  const bounds = list.getBoundingClientRect();
  const startX = down.clientX - bounds.left + list.scrollLeft;
  const startY = down.clientY - bounds.top + list.scrollTop;
  const content = layout && list.querySelector<HTMLElement>(".ruri-details-list");
  const controller = new AbortController();
  const { signal } = controller;
  const box = document.createElement("div");
  box.className = "ruri-selection-box";
  let frame = 0;
  let pointer = down;
  let rows: ReturnType<typeof measure> | undefined;
  let first = 0, end = 0;

  function active(initial: boolean, hit: boolean) {
    return down.ctrlKey || down.metaKey ? hit !== initial : hit || (down.shiftKey && initial);
  }

  // Preview only mounted rows. The committed selection also includes rows
  // scrolled out of the window since the gesture started.
  function previewDetails(reset: boolean) {
    for (const node of list.querySelectorAll<HTMLElement>("[aria-posinset]")) {
      const index = Number(node.ariaPosInSet) - 1;
      const initial = node.ariaSelected === "true";
      node.classList.toggle("is-selected", reset ? initial : active(initial, index >= first && index < end));
    }
  }

  // Measure once per gesture. Preview only the changed rows so large grids
  // don't rerender or request a new file preview on every pointer move.
  function measure() {
    return Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'), (node, i) => {
      const path = entries[i].path;
      const left = node.offsetLeft, top = node.offsetTop;
      const initial = selected.has(path);
      return { node, path, left, top, right: left + node.offsetWidth, bottom: top + node.offsetHeight,
        initial, active: initial };
    });
  }

  function draw(scroll: boolean) {
    if (!rows) return;
    const x = pointer.clientX - bounds.left;
    const y = pointer.clientY - bounds.top;
    if (scroll) {
      const before = list.scrollTop;
      const edge = 24;
      const dy = y < edge ? y - edge : Math.max(0, y - list.clientHeight + edge);
      if (dy) list.scrollTop += Math.max(-28, Math.min(28, dy));
      if (before !== list.scrollTop) schedule();
    }
    const endX = list.scrollLeft + Math.max(0, Math.min(list.clientWidth, x));
    const endY = list.scrollTop + Math.max(0, Math.min(list.clientHeight, y));
    const left = Math.min(startX, endX), right = Math.max(startX, endX);
    const top = Math.min(startY, endY), bottom = Math.max(startY, endY);
    Object.assign(box.style, { left: left + "px", top: top + "px",
      width: right - left + "px", height: bottom - top + "px" });
    if (layout && content) {
      first = layout.firstAt(top);
      end = layout.firstAt(bottom);
      if (end < layout.count && layout.top(end) <= bottom) end++;
      if (right < content.offsetLeft || left > content.offsetLeft + content.offsetWidth) end = first;
      previewDetails(false);
      return;
    }
    for (const row of rows) {
      const hit = row.left <= right && row.right >= left && row.top <= bottom && row.bottom >= top;
      const next = active(row.initial, hit);
      if (next !== row.active) {
        row.active = next;
        row.node.classList.toggle("is-selected", next);
      }
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(true); });
  }

  function finish(commit: boolean) {
    if (signal.aborted) return;
    controller.abort();
    cancelAnimationFrame(frame);
    if (list.hasPointerCapture(down.pointerId)) list.releasePointerCapture(down.pointerId);
    if (!rows) return;
    if (commit) draw(false);
    box.remove();
    const paths = new Set<string>();
    if (layout) {
      previewDetails(true);
      if (commit) {
        entries.forEach(({ path }, i) => {
          if (active(selected.has(path), i >= first && i < end)) paths.add(path);
        });
      }
    }
    for (const row of rows) {
      if (row.initial !== row.active) row.node.classList.toggle("is-selected", row.initial);
      if (commit && row.active) paths.add(row.path);
    }
    rows = undefined;
    if (commit) onCommit(paths);
  }

  const cancel = () => finish(false);
  list.addEventListener("lostpointercapture", cancel, { signal });
  window.addEventListener("pointermove", e => {
    if (e.pointerId !== down.pointerId) return;
    if (!(e.buttons & 1)) return cancel();
    pointer = e;
    if (!rows) {
      if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return;
      onStart();
      // Capture on the persistent scroller only after a drag, so simple
      // clicks still go to the original file even in empty columns.
      list.setPointerCapture(down.pointerId);
      rows = layout ? [] : measure();
      list.append(box);
    }
    schedule();
  }, { signal });
  list.addEventListener("scroll", schedule, { signal });
  window.addEventListener("pointerup", e => {
    if (e.pointerId !== down.pointerId) return;
    pointer = e;
    finish(true);
  }, { signal });
  window.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    }
  }, { signal, capture: true });
  window.addEventListener("pointercancel", cancel, { signal });
  window.addEventListener("blur", cancel, { signal });
  window.addEventListener("resize", cancel, { signal });
  return cancel;
}
