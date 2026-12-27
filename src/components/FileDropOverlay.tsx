import { useEffect, useEffectEvent, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { invoke } from "@tauri-apps/api/core";
import { Files } from "lucide-react";
import type { ExplorerWindow } from "@/App";
import { pathKey } from "@/services/folderRequests";
import { isRecycleBin } from "@/utils/format";

function filesForDrop(paths: string[], destination: string) {
  const target = pathKey(destination);
  const files = [];
  for (const path of paths) {
    const source = pathKey(path);
    // Releasing a multi-selection on itself must not move the other selected files.
    if (source === target || target.startsWith(source + "\\")) return [];
    if (source.slice(0, source.lastIndexOf("\\")) !== target) files.push(path);
  }
  return files;
}

// Keep hover updates out of the file list, which can contain thousands of rows.
export function FileDropOverlay({ shared }: { shared: ExplorerWindow }) {
  const { currentPath, autoRename, qqOnly, notify, dropHandler } = shared;
  const [fromQQ, setFromQQ] = useState(false);
  const [preview, setPreview] = useState<{ count: number; path: string } | null>(null);
  const activeDirectory = useEffectEvent(() => currentPath);

  useEffect(() => {
    let closed = false;
    let stop: (() => void) | undefined;
    let highlighted: HTMLElement | null = null;
    let sources: string[] = [];
    let origin: Promise<boolean> | null = null;
    let lastPath: string | undefined;
    function clear() {
      highlighted?.classList.remove("is-drop-target");
      highlighted = null;
      lastPath = undefined;
      sources = [];
      origin = null;
      setFromQQ(false);
      setPreview(null);
    }
    void getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (closed) return;
      if (payload.type === "leave" || document.querySelector("dialog[open], .ruri-studio-backdrop")) {
        clear();
        return;
      }
      const { x, y } = payload.position;
      const target = document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio)
        ?.closest<HTMLElement>("[data-drop-path]") ?? null;
      const path = target?.dataset.dropPath ?? activeDirectory();
      if (payload.type === "drop") {
        const source = origin;
        const handle = dropHandler.current;
        clear();
        const files = filesForDrop(payload.paths, path);
        if (files.length && handle) {
          if (source) void source.then(qq => handle(files, path, qq));
          else handle(files, path, false);
        }
        return;
      }
      if (payload.type === "enter") {
        sources = payload.paths;
        setFromQQ(false);
        if (autoRename && qqOnly) {
          const request = invoke<boolean>("drag_from_qq").catch(() => false);
          origin = request;
          void request.then(qq => {
            if (!closed && origin === request) setFromQQ(qq);
          });
        }
      }
      else if (target === highlighted && path === lastPath) return;
      highlighted?.classList.remove("is-drop-target");
      highlighted = target;
      lastPath = path;
      const count = filesForDrop(sources, path).length;
      if (count) highlighted?.classList.add("is-drop-target");
      setPreview(count ? { count, path } : null);
    }).then(unlisten => {
      if (closed) unlisten();
      else stop = unlisten;
    }).catch(err => {
      if (!closed) notify("无法监听文件拖入，" + String(err), "error");
    });
    return () => {
      closed = true;
      highlighted?.classList.remove("is-drop-target");
      stop?.();
    };
  }, [dropHandler, notify, autoRename, qqOnly]);

  if (!preview) return null;
  const blocked = isRecycleBin(currentPath) || isRecycleBin(preview.path);
  return (
    <div className="ruri-drop-overlay" role="status">
      <div>
        <Files size={22} />
        {blocked ? <strong>无法拖入回收站</strong> : <>
          <strong>松开以移动 {preview.count} 项</strong>
          <span>{preview.path}</span>
          {autoRename && <small>{!qqOnly ? "文件将按日期和时间自动更名" :
            fromQQ ? "来自 QQ，图片文件将自动更名" : "未识别为 QQ 来源，保留原名"}</small>}
        </>}
      </div>
    </div>
  );
}
