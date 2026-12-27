export interface UsageItem {
  name: string;
  bytes: number;
  folder: number | null;
  children?: UsageItem[];
}

export interface Tile {
  item: UsageItem;
  index: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

// Squarified treemap. Pack the next band against the short side until adding
// the next rectangle would make the worst aspect ratio in the band worse.
export function treemap(items: UsageItem[], total: number, width: number, height: number): Tile[] {
  if (width <= 0 || height <= 0 || total <= 0) return [];
  const scale = width * height / total;
  const parts = items.map((item, index) => ({ item, index, area: item.bytes * scale }))
    .filter(part => part.area >= 100);
  const rest = total - parts.reduce((sum, part) => sum + part.item.bytes, 0);
  if (rest > 0) {
    parts.push({ item: { name: "其他项目", bytes: rest, folder: null }, index: -1, area: rest * scale });
  }
  parts.sort((a, b) => b.area - a.area);
  const result: Tile[] = [];
  let left = 0, top = 0;
  for (let i = 0; i < parts.length;) {
    const column = width >= height;
    const side = column ? height : width;
    if (side <= 0) break;
    const largest = parts[i].area;
    let sum = largest;
    let end = i + 1;
    const aspect = (area: number, smallest: number) => {
      const square = (area / side) ** 2;
      return Math.max(largest / square, square / smallest);
    };
    while (end < parts.length && aspect(sum + parts[end].area, parts[end].area)
      <= aspect(sum, parts[end - 1].area)) {
      sum += parts[end++].area;
    }
    const thickness = sum / side;
    let position = 0;
    for (; i < end; i++) {
      const { item, index, area } = parts[i];
      const length = area / thickness;
      result.push({
        item, index, left: left + (column ? 0 : position), top: top + (column ? position : 0),
        width: column ? thickness : length, height: column ? length : thickness,
      });
      position += length;
    }
    if (column) { left += thickness; width -= thickness; }
    else { top += thickness; height -= thickness; }
  }
  return result;
}
