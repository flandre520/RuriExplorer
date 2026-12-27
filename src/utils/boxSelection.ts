import type { FileEntry } from "@/types/explorer";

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
) {
  const bounds = list.getBoundingClientRect();
  const startX = down.clientX - bounds.left + list.scrollLeft;
  const startY = down.clientY - bounds.top + list.scrollTop;
  const capture = (down.target as Element).closest<HTMLElement>('[role="option"]') ?? list;
  const controller = new AbortController();
  const { signal } = controller;
  const box = document.createElement("div");
  box.className = "ruri-selection-box";
  let frame = 0;
  let pointer = down;
  let rows: ReturnType<typeof measure> | undefined;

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
    for (const row of rows) {
      const hit = row.left <= right && row.right >= left && row.top <= bottom && row.bottom >= top;
      const active = down.ctrlKey || down.metaKey ? hit !== row.initial : hit || (down.shiftKey && row.initial);
      if (active !== row.active) {
        row.active = active;
        row.node.classList.toggle("is-selected", active);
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
    if (capture.hasPointerCapture(down.pointerId)) capture.releasePointerCapture(down.pointerId);
    if (!rows) return;
    if (commit) draw(false);
    box.remove();
    const paths = new Set<string>();
    for (const row of rows) {
      if (row.initial !== row.active) row.node.classList.toggle("is-selected", row.initial);
      if (commit && row.active) paths.add(row.path);
    }
    rows = undefined;
    if (commit) onCommit(paths);
  }

  const cancel = () => finish(false);
  capture.setPointerCapture(down.pointerId);
  capture.addEventListener("lostpointercapture", cancel, { signal });
  window.addEventListener("pointermove", e => {
    if (e.pointerId !== down.pointerId) return;
    if (!(e.buttons & 1)) return cancel();
    pointer = e;
    if (!rows) {
      if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return;
      onStart();
      rows = measure();
      list.append(box);
    }
    schedule();
  }, { signal });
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
