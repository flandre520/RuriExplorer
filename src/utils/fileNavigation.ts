type NavigationKey = "Home" | "End" | "PageUp" | "PageDown" |
  "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

export function isFileNavigationKey(key: string): key is NavigationKey {
  return key === "Home" || key === "End" || key === "PageUp" || key === "PageDown" ||
    key === "ArrowUp" || key === "ArrowDown" || key === "ArrowLeft" || key === "ArrowRight";
}

// Options follow the flattened, filtered group order. Measure their layout
// only on demand so resizing, zoom and group headings all affect page size.
export function navigateFileList(list: HTMLElement, key: NavigationKey, current: number) {
  const items = list.querySelectorAll<HTMLElement>('[role="option"]');
  if (!items.length) return -1;
  const last = items.length - 1;
  if (key === "Home" || key === "End") {
    list.scrollTop = key === "Home" ? 0 : list.scrollHeight;
    return key === "Home" ? 0 : last;
  }

  const arrow = key.startsWith("Arrow");
  if (current < 0 || current > last) {
    // With no selection, start at the first visible row even after scrolling.
    const top = list.getBoundingClientRect().top;
    let lo = 0, hi = last;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (items[mid].getBoundingClientRect().bottom <= top) lo = mid + 1;
      else hi = mid;
    }
    current = lo;
    if (arrow) {
      items[current].scrollIntoView({ block: "nearest", inline: "nearest" });
      return current;
    }
  }

  if (key === "ArrowLeft" || key === "ArrowRight") {
    const next = Math.max(0, Math.min(last, current + (key === "ArrowLeft" ? -1 : 1)));
    items[next].scrollIntoView({ block: "nearest", inline: "nearest" });
    return next;
  }
  const step = key === "PageDown" || key === "ArrowDown" ? 1 : -1;
  const origin = items[current];
  const page = list.clientHeight - origin.offsetHeight;
  let rowTop = origin.offsetTop;
  let next = current;
  let columnDistance = Infinity;
  // Leave one row of overlap, but always advance at least one row. In a
  // short final row choose the nearest available column.
  for (let i = current + step; i >= 0 && i <= last; i += step) {
    const item = items[i];
    const top = item.offsetTop;
    if (top === origin.offsetTop) continue;
    if (top !== rowTop) {
      if (next !== current && (arrow || Math.abs(top - origin.offsetTop) > page)) break;
      rowTop = top;
      columnDistance = Infinity;
    }
    const distance = Math.abs(item.offsetLeft - origin.offsetLeft);
    if (distance < columnDistance) {
      next = i;
      columnDistance = distance;
    }
  }
  if (arrow) {
    items[next].scrollIntoView({ block: "nearest", inline: "nearest" });
    return next;
  }
  if (next === current) next = step > 0 ? last : 0;
  if (next === 0 || next === last) {
    list.scrollTop = next === 0 ? 0 : list.scrollHeight;
  } else {
    list.scrollTop += items[next].offsetTop - origin.offsetTop;
    items[next].scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  return next;
}
