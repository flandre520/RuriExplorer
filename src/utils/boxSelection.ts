import type { FileEntry } from "@/types/explorer";
import type { FileLayout } from "./fileLayout";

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
  layout: FileLayout,
) {
  const bounds = list.getBoundingClientRect();
  const startX = down.clientX - bounds.left + list.scrollLeft;
  const startY = down.clientY - bounds.top + list.scrollTop;
  const controller = new AbortController();
  const { signal } = controller;
  const box = document.createElement("div");
  box.className = "ruri-selection-box";
  let frame = 0;
  let pointer = down;
  let started = false;
  let first = 0, end = 0, left = 0, right = 0;

  function hit(index: number) {
    if (index < first || index >= end) return false;
    const { column } = layout.rowAt(index);
    const x = layout.left + column * (layout.width + layout.columnGap);
    return x <= right && x + layout.width >= left;
  }

  function active(initial: boolean, hit: boolean) {
    return down.ctrlKey || down.metaKey ? hit !== initial : hit || (down.shiftKey && initial);
  }

  // Preview only mounted rows. The committed selection also includes rows
  // scrolled out of the window since the gesture started.
  function preview(reset: boolean) {
    for (const node of list.querySelectorAll<HTMLElement>("[aria-posinset]")) {
      const index = Number(node.ariaPosInSet) - 1;
      const initial = node.ariaSelected === "true";
      node.classList.toggle("is-selected", reset ? initial : active(initial, hit(index)));
    }
  }

  function draw(scroll: boolean) {
    if (!started) return;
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
    left = Math.min(startX, endX);
    right = Math.max(startX, endX);
    const top = Math.min(startY, endY), bottom = Math.max(startY, endY);
    Object.assign(box.style, { left: left + "px", top: top + "px",
      width: right - left + "px", height: bottom - top + "px" });
    first = layout.firstAt(top);
    end = layout.firstAt(bottom);
    if (end < layout.count) {
      const row = layout.rowAt(end);
      if (row.top <= bottom) end = row.end;
    }
    preview(false);
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(true); });
  }

  function finish(commit: boolean) {
    if (signal.aborted) return;
    controller.abort();
    cancelAnimationFrame(frame);
    if (list.hasPointerCapture(down.pointerId)) list.releasePointerCapture(down.pointerId);
    if (!started) return;
    if (commit) draw(false);
    box.remove();
    preview(true);
    if (!commit) return;
    const paths = new Set<string>();
    const keep = down.ctrlKey || down.metaKey || down.shiftKey;
    for (let i = keep ? 0 : first; i < (keep ? entries.length : end); i++) {
      const path = entries[i].path;
      if (active(selected.has(path), hit(i))) paths.add(path);
    }
    onCommit(paths);
  }

  const cancel = () => finish(false);
  list.addEventListener("lostpointercapture", cancel, { signal });
  window.addEventListener("pointermove", e => {
    if (e.pointerId !== down.pointerId) return;
    if (!(e.buttons & 1)) return cancel();
    pointer = e;
    if (!started) {
      if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return;
      onStart();
      // Capture on the persistent scroller only after a drag, so simple
      // clicks still go to the original file even in empty columns.
      list.setPointerCapture(down.pointerId);
      started = true;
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
