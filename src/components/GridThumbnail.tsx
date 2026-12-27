import { memo, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { IFileSystemService } from "@/services/fsService";
import { cachedThumbnails, cacheThumbnails, forgetThumbnail, type Thumbnail } from "@/services/thumbnailCache";
import type { FileEntry } from "@/types/explorer";
import { FileIcon } from "./FileIcon";

// Grid files and folder covers share two slots. Keep the slot until the
// native call returns, even when the user has already scrolled away.
const pending = new Set<() => Promise<void>>();
let active = 0;

function drain() {
  while (active < 2 && pending.size) {
    const job = pending.values().next().value!;
    pending.delete(job);
    active++;
    void job().finally(() => {
      active--;
      drain();
    });
  }
}

interface Props {
  entry: FileEntry;
  fs: IFileSystemService;
  showHidden: boolean;
  size: number;
}

export function hasShellIcon(entry: FileEntry) {
  const ext = entry.extension.toLowerCase();
  return !entry.isDir && !entry.originalPath && (ext === "exe" || ext === "lnk");
}

// Use the same bounded, cancellable Shell requests in every view.
export function EntryIcon({ entry, fs, size }: Omit<Props, "showHidden">) {
  if (hasShellIcon(entry) && fs.gridThumbnail) {
    return <GridThumbnail entry={entry} fs={fs} showHidden={false} size={size} />;
  }
  return <FileIcon kind={entry.kind} size={size} />;
}

export const GridThumbnail = memo(function GridThumbnail({ entry, fs, showHidden, size }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [images, setImages] = useState<string[]>([]);

  useLayoutEffect(() => {
    let disposed = false;
    let controller: AbortController | undefined;
    const blobs = new Set<string>();

    const release = () => {
      pending.delete(load);
      controller?.abort();
      controller = undefined;
      for (const url of blobs) URL.revokeObjectURL(url);
      blobs.clear();
    };

    const show = (items: Thumbnail[]) => {
      setImages(items.map((image) => {
        if (typeof image === "string") return image;
        const url = URL.createObjectURL(image);
        blobs.add(url);
        return url;
      }));
    };

    const load = async () => {
      const { signal } = controller!;
      try {
        const paths = entry.isDir
          ? await fs.folderImages(entry.path, showHidden, signal)
          : [fs.gridThumbnail ? entry.path : entry.thumbnailUrl!];
        const items: Thumbnail[] = [];
        for (const path of paths) {
          if (signal.aborted) return;
          if (fs.gridThumbnail) {
            const blob = await fs.gridThumbnail(path, signal).catch(() => null);
            if (signal.aborted) return;
            if (!blob) continue;
            items.push(blob);
          } else {
            items.push(path);
          }
        }
        if (!signal.aborted) {
          cacheThumbnails(entry, items);
          show(items);
        }
      } catch {
        // A cancelled or unavailable directory keeps its standard icon.
      }
    };

    // Restore the last visible cards before paint. Object URLs live only
    // for as long as this viewport is mounted.
    const cached = cachedThumbnails(entry);
    if (cached) {
      controller = new AbortController();
      show(cached);
    } else {
      setImages([]);
    }
    const observer = new IntersectionObserver((records) => {
      if (disposed) return;
      if (!records[records.length - 1].isIntersecting) {
        if (controller) {
          release();
          forgetThumbnail(entry);
          setImages([]);
        }
      } else if (!controller) {
        controller = new AbortController();
        pending.add(load);
        drain();
      }
    }, { root: container.current!.closest(".ruri-viewport-scroll"), rootMargin: "64px" });
    observer.observe(container.current!);
    return () => {
      disposed = true;
      observer.disconnect();
      release();
    };
  }, [entry, fs, showHidden]);

  const icon = hasShellIcon(entry);
  return (
    <div className={icon ? "ruri-shell-icon" : "ruri-folder-thumb"}
      style={icon ? { width: size, height: size } : undefined}
      ref={container} data-count={images.length}>
      {images.map((url, i) => (
        <img key={i} src={url} alt="" decoding="async" draggable={false}
          onError={() => setImages((prev) => prev.filter((src) => src !== url))} />
      ))}
      {(entry.isDir || !images.length) && (
        <div className="ruri-folder-mark">
          <FileIcon kind={entry.kind} size={images.length ? 18 : size} />
        </div>
      )}
      {icon && entry.extension.toLowerCase() === "lnk" && (
        <ArrowUpRight className="ruri-shortcut-mark" size={Math.max(9, Math.round(size * 0.3))}
          strokeWidth={3.25} aria-hidden="true" />
      )}
    </div>
  );
});
