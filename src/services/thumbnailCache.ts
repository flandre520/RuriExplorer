import type { FileEntry } from "@/types/explorer";

// Only retain compressed thumbnails (or mock URLs), never decoded originals
// or live object URLs. A fresh listing has new FileEntry identities.
export type Thumbnail = Blob | string;
const MAX_BYTES = 24 * 1024 * 1024;
const MAX_CARDS = 512;
const cards = new Map<FileEntry, { images: Thumbnail[]; bytes: number }>();
let totalBytes = 0;

export function forgetThumbnail(entry: FileEntry) {
  const card = cards.get(entry);
  if (!card) return;
  totalBytes -= card.bytes;
  cards.delete(entry);
}

export function cachedThumbnails(entry: FileEntry) {
  const card = cards.get(entry);
  if (!card) return;
  cards.delete(entry);
  cards.set(entry, card);
  return card.images;
}

export function cacheThumbnails(entry: FileEntry, images: Thumbnail[]) {
  const bytes = images.reduce((sum, image) =>
    sum + (typeof image === "string" ? image.length * 2 : image.size), 0);
  forgetThumbnail(entry);
  if (bytes > MAX_BYTES) return;
  while (cards.size >= MAX_CARDS || totalBytes + bytes > MAX_BYTES) {
    forgetThumbnail(cards.keys().next().value!);
  }
  cards.set(entry, { images, bytes });
  totalBytes += bytes;
}
