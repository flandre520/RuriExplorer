import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ClipboardPayload, FileEntry, FileOperationResult, FilePreviewData } from "@/types/explorer";
import type { ExplorerWindow, WindowTab } from "@/App";
import { isRecycleBin } from "@/utils/format";
import { isFileNavigationKey, navigateFileList } from "@/utils/fileNavigation";
import type { FileLayout } from "@/utils/fileLayout";
import { groupEntries } from "@/utils/groupEntries";
import { forgetThumbnail } from "@/services/thumbnailCache";
import { pathKey } from "@/services/folderRequests";
import { NavigationBar } from "@/components/NavigationBar";
import { Sidebar } from "@/components/Sidebar";
import { FileViewport, type RenameTarget } from "@/components/FileViewport";
import { PreviewPanel } from "@/components/PreviewPanel";
import { ContextMenu, type ContextMenuState } from "@/components/ContextMenu";
import { StatusBar } from "@/components/StatusBar";

// Each open tab keeps its data and interaction state, but only the active
// tab mounts the file list, thumbnail jobs and preview controls.
export function ExplorerPane({ tab, shared }: { tab: WindowTab; shared: ExplorerWindow }) {
  const {
    fs, notify, drives, quickAccess, didAutoSelectRef, tabs, activeTabId,
    setActiveTabId, handleCloseTab, handleNewTab, navigateTo, goBack, goForward,
    updateView, clipboard, setClipboard, cutPaths, previewOpen, setPreviewOpen,
    sidebarWidth, previewWidth, startResize, handleUseAsWallpaper,
    invalidateRecycleBin, recycleVersion, skin, settingsPage, setSettingsPage,
    autoRename, qqOnly, dropHandler, resolveConflicts, autostart, savingStartup, toggleAutostart,
  } = shared;
  const active = tab.id === activeTabId;
  const currentPath = tab.path;
  const { viewMode, gridScale, sort, showHidden } = tab.view;
  const scroller = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<FileLayout | null>(null);
  const scrollTop = useRef(0);
  const pendingReveal = useRef<{ paths: Set<string>; folderOnly?: boolean; token?: number } | null>(null);
  const [openedToken, setOpenedToken] = useState(0);
  const revealSelection = useRef(false);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  useEffect(() => () => entries.forEach(forgetThumbnail), [entries]);
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(1);
  const [loading, setLoading] = useState(true);
  const [dirError, setDirError] = useState<string | null>(null);

  // View & Interaction
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [lastSelectedPath, setLastSelectedPath] = useState<string | null>(null);
  // Shift keeps lastSelectedPath as its anchor and moves the other end.
  const rangeEnd = useRef<{ selection: Set<string>; path: string } | null>(null);
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [lastRename, setLastRename] = useState<{ path: string; oldName: string; createdAt: number }[] | null>(null);
  const [renaming, setRenaming] = useState(false);

  const [previewData, setPreviewData] = useState<FilePreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  // Keyboard focus triggers
  const [pathEditTrigger, setPathEditTrigger] = useState(0);
  const [searchFocusTrigger, setSearchFocusTrigger] = useState(0);

  const recycleBin = isRecycleBin(currentPath);
  const requestId = useRef(0);
  const [restoring, setRestoring] = useState(false);

  // A pane is keyed by tab and path. Only its initial load should reveal
  // the child we came from, including when a breadcrumb skips levels.
  useEffect(() => {
    if (!tab.previousPath) return;
    const parent = pathKey(currentPath) + "\\";
    const previous = pathKey(tab.previousPath);
    if (!previous.startsWith(parent)) return;
    const child = previous.slice(parent.length).split("\\", 1)[0];
    if (child) pendingReveal.current = { paths: new Set([parent + child]), folderOnly: true };
  }, [currentPath, tab.previousPath]);

  // Directory loader
  const refreshDirectory = useCallback(
    async (targetPath = currentPath, keepSelection = false) => {
      const request = ++requestId.current;
      const reveal = pendingReveal.current;
      if (!keepSelection) {
        setEntries([]);
        setSelectedPaths(new Set());
        setParentPath(null);
        setContextMenu(null);
      }
      setLoading(true);
      setDirError(null);
      try {
        // A file selected in disk analysis may be hidden. Reveal just that
        // selection without changing this tab's hidden-files preference.
        const revealHidden = !showHidden && reveal?.token !== undefined && reveal.paths.size > 0;
        const listing = await fs.listDirectory(targetPath, showHidden || revealHidden);
        if (request !== requestId.current) return;
        if (revealHidden) {
          listing.entries = listing.entries.filter(entry => !entry.isHidden || reveal.paths.has(pathKey(entry.path)));
        }
        setEntries(listing.entries);
        // A watcher can supersede the original request. Only the latest
        // listing started with this target may consume it.
        const matches = reveal && reveal === pendingReveal.current
          ? listing.entries.filter(entry => (!reveal.folderOnly || entry.isDir) && reveal.paths.has(pathKey(entry.path)))
          : [];
        if (reveal && reveal === pendingReveal.current) {
          pendingReveal.current = null;
          if (reveal.token && matches.length === reveal.paths.size) setOpenedToken(reveal.token);
        }
        if (matches.length) {
          revealSelection.current = true;
          didAutoSelectRef.current = true;
          setSelectedPaths(new Set(matches.map(entry => entry.path)));
          setLastSelectedPath(matches[0].path);
          setSearchQuery(query => {
            const filter = query.trim().toLowerCase();
            return filter && matches.some(entry => !entry.name.toLowerCase().includes(filter)) ? "" : query;
          });
        } else if (keepSelection && request > 1) {
          // A new pane has no old selection to reconcile on its first load.
          const paths = new Set(listing.entries.map((entry) => entry.path));
          setSelectedPaths((prev) => new Set([...prev].filter((path) => paths.has(path))));
          setLastSelectedPath((prev) => prev && paths.has(prev) ? prev : null);
        }
        setParentPath(listing.parentPath);
        setElapsedMs(listing.elapsedMs);
        if (!keepSelection && !matches.length) {
          setLastSelectedPath(null);
        }
      } catch (err) {
        if (request !== requestId.current) return;
        setEntries([]);
        setDirError(err instanceof Error ? err.message : String(err));
      } finally {
        if (request === requestId.current) setLoading(false);
      }
    },
    [currentPath, fs, showHidden, didAutoSelectRef],
  );

  // Mark background tabs stale without scanning them. Switching tabs alone
  // doesn't invalidate a listing, even if its first request is still in flight.
  // A watcher may run in the same React batch as the start of a read.
  // A boolean can coalesce false -> true back to true and lose the next read.
  const [revision, markDirty] = useReducer((n: number) => n + 1, 0);
  const [startedRevision, setStartedRevision] = useState(0);
  const dirty = revision !== startedRevision;
  // Do not touch disks or network shares for restored tabs until first shown.
  const [visited, setVisited] = useState(active);
  useEffect(() => { if (active) setVisited(true); }, [active]);
  const refreshAndReveal = useCallback((paths: string[], token = 0) => {
    pendingReveal.current = { paths: new Set(paths.map(pathKey)), token };
    markDirty();
  }, []);
  const binVersion = recycleBin ? recycleVersion : 0;
  useEffect(() => {
    markDirty();
  }, [showHidden, binVersion]);

  useEffect(() => {
    if (!tab.external) return;
    setContextMenu(null);
    setSearchQuery("");
    refreshAndReveal(tab.external.selection, tab.external.token);
  }, [tab.external, refreshAndReveal]);

  // The native QQ bridge may release its new Explorer window only after
  // the requested folder and any selected files were successfully rendered.
  useEffect(() => {
    if (!active || dirty || loading || dirError || !openedToken || openedToken !== tab.external?.token) return;
    void invoke("confirm_folder_open", { token: openedToken }).catch(err => notify(String(err), "error"));
    setOpenedToken(0);
  }, [active, dirty, loading, dirError, openedToken, tab.external, notify]);

  const deleting = shared.deletion.tasks.some(task => !task.done && task.key === pathKey(currentPath));
  useEffect(() => {
    if (active && dirty && (!deleting || requestId.current === 0)) {
      setStartedRevision(revision);
      void refreshDirectory(currentPath, true);
    }
  }, [active, dirty, revision, deleting, currentPath, refreshDirectory]);

  useEffect(() => {
    if (!active) {
      setContextMenu(null);
      setRenameTarget(null);
      setPathEditTrigger(0);
      setSearchFocusTrigger(0);
    }
  }, [active]);

  useEffect(() => {
    if (recycleBin || !visited) return;
    let closed = false;
    let stop: (() => void) | undefined;
    fs.watchDirectory(currentPath, () => {
      if (!closed) markDirty();
    }).then((unlisten) => {
      if (closed) unlisten();
      else stop = unlisten;
    }).catch((error) => {
      if (!closed) notify(String(error), "error");
    });
    return () => {
      closed = true;
      stop?.();
    };
  }, [currentPath, recycleBin, visited, fs, notify]);

  // The native listing is already in Windows Shell name order. Keep this
  // order when filtering and as the tie breaker for other columns.
  const byName = useMemo(() => {
    if (fs.backendKind === "tauri") return entries;
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    return [...entries].sort((a, b) => Number(b.isDir) - Number(a.isDir) || collator.compare(a.name, b.name));
  }, [entries, fs]);
  const sortedEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? byName.filter((e) => e.name.toLowerCase().includes(q))
      : byName;
    if (sort.field === "name") return sort.direction === "asc" ? filtered : [...filtered].reverse();
    const factor = sort.direction === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      switch (sort.field) {
        case "modifiedAt":
          return (a.modifiedAt - b.modifiedAt) * factor;
        case "size":
          return (a.size - b.size) * factor;
        case "kind":
          return a.kind.localeCompare(b.kind) * factor;
        default:
          return 0;
      }
    });
  }, [byName, searchQuery, sort]);
  const groups = useMemo(() => groupEntries(sortedEntries, tab.view.group, sort.field), [sortedEntries, tab.view.group, sort.field]);
  const visibleEntries = useMemo(() => tab.view.group === "none"
    ? sortedEntries : groups.flatMap((section) => section.entries), [groups, sortedEntries, tab.view.group]);
  const visibleIndex = useMemo(() => {
    const index = new Map<string, number>();
    visibleEntries.forEach((entry, i) => index.set(entry.path, i));
    return index;
  }, [visibleEntries]);
  const firstSelectedIndex = useMemo(() => {
    if (!selectedPaths.size) return -1;
    const [first] = selectedPaths;
    if (selectedPaths.size === 1) return visibleIndex.get(first) ?? -1;
    return visibleEntries.findIndex(entry => selectedPaths.has(entry.path));
  }, [visibleIndex, visibleEntries, selectedPaths]);

  // Pre-select the banner or README once on initial startup so the preview panel shines immediately
  useEffect(() => {
    if (!active || didAutoSelectRef.current || visibleEntries.length === 0) return;
    const featured =
      visibleEntries.find((e) => e.name === "ruri-preview-banner.png") ??
      visibleEntries.find((e) => e.kind === "markdown") ??
      visibleEntries[0];
    if (featured) {
      didAutoSelectRef.current = true;
      setSelectedPaths(new Set([featured.path]));
      setLastSelectedPath(featured.path);
    }
  }, [active, didAutoSelectRef, visibleEntries]);

  const primarySelectedEntry = useMemo(() => {
    if (selectedPaths.size !== 1) return null;
    const [only] = selectedPaths;
    // Filtering does not clear the selection or its preview.
    return firstSelectedIndex >= 0 ? visibleEntries[firstSelectedIndex] : entries.find(e => e.path === only) ?? null;
  }, [entries, selectedPaths, visibleEntries, firstSelectedIndex]);

  const selectedBytes = useMemo(() => {
    if (!selectedPaths.size) return 0;
    if (primarySelectedEntry) return primarySelectedEntry.isDir ? 0 : primarySelectedEntry.size;
    let total = 0;
    for (const e of entries) {
      if (selectedPaths.has(e.path) && !e.isDir) total += e.size;
    }
    return total;
  }, [entries, selectedPaths, primarySelectedEntry]);

  // Keep the current request even if its tab goes into the background.
  // Replacing the selection or refreshing the listing invalidates the result.
  const previewRequest = useRef<{ entry: FileEntry } | null>(null);
  useEffect(() => {
    if (!active || dirty || loading || !previewOpen) return;
    if (!primarySelectedEntry || primarySelectedEntry.originalPath) {
      previewRequest.current = null;
      setPreviewData(null);
      setPreviewLoading(false);
      return;
    }
    if (previewRequest.current?.entry === primarySelectedEntry) return;
    const request = { entry: primarySelectedEntry };
    previewRequest.current = request;
    setPreviewLoading(true);
    fs.readFilePreview(primarySelectedEntry.path)
      .then((data) => {
        if (previewRequest.current === request) setPreviewData(data);
      })
      .catch(() => {
        if (previewRequest.current === request) {
          previewRequest.current = null;
          setPreviewData(null);
        }
      })
      .finally(() => {
        if (!previewRequest.current || previewRequest.current === request) setPreviewLoading(false);
      });
  }, [active, dirty, loading, previewOpen, primarySelectedEntry, fs]);

  const goUp = useCallback(() => {
    if (parentPath) navigateTo(parentPath);
  }, [parentPath, navigateTo]);

  // Selection & Operations
  const clearSelection = useCallback(() => {
    rangeEnd.current = null;
    setSelectedPaths(new Set());
    setLastSelectedPath(null);
  }, []);

  const selectOne = useCallback((entry: FileEntry) => {
    rangeEnd.current = null;
    setSelectedPaths(new Set([entry.path]));
    setLastSelectedPath(entry.path);
  }, []);

  const selectRange = useCallback((start: number, end: number, additive = false) => {
    const next = new Set(additive ? selectedPaths : []);
    for (let i = Math.min(start, end); i <= Math.max(start, end); i++) {
      next.add(visibleEntries[i].path);
    }
    rangeEnd.current = { selection: next, path: visibleEntries[end].path };
    setLastSelectedPath(visibleEntries[start].path);
    setSelectedPaths(next);
  }, [selectedPaths, visibleEntries]);

  const handleSelectEntry = (entry: FileEntry, event: React.MouseEvent) => {
    if (event.shiftKey && lastSelectedPath) {
      const start = visibleIndex.get(lastSelectedPath);
      const end = visibleIndex.get(entry.path);
      if (start !== undefined && end !== undefined) {
        selectRange(start, end, event.ctrlKey || event.metaKey);
        return;
      }
    }

    if (event.ctrlKey || event.metaKey) {
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        if (next.has(entry.path)) next.delete(entry.path);
        else next.add(entry.path);
        return next;
      });
      setLastSelectedPath(entry.path);
      return;
    }

    selectOne(entry);
  };

  const handleOpenEntry = useCallback(
    async (entry: FileEntry) => {
      if (entry.originalPath) {
        setPreviewOpen(true);
        return;
      }
      if (entry.isDir) {
        navigateTo(entry.path);
        return;
      }
      if (fs.backendKind === "mock") {
        setPreviewOpen(true);
        notify(`演示模式：已在右侧预览「${entry.name}」`, "info");
        return;
      }
      try {
        await fs.openWithDefault(entry.path);
      } catch (err) {
        notify(String(err), "error");
      }
    },
    [fs, navigateTo, notify],
  );

  const handleOpenDefault = useCallback(
    async (entry: FileEntry) => {
      if (fs.backendKind === "mock") {
        notify(`Mock 模式：接入 Rust open_with_default 后将调用系统程序打开「${entry.name}」`, "info");
        return;
      }
      try {
        await fs.openWithDefault(entry.path);
      } catch (err) {
        notify(String(err), "error");
      }
    },
    [fs, notify],
  );

  const handleOpenTerminal = useCallback(
    async (path: string) => {
      if (fs.backendKind === "mock") {
        notify(`Mock 模式：接入 Rust open_in_terminal 后将在 ${path} 启动终端`, "info");
        return;
      }
      try {
        await fs.openInTerminal(path);
      } catch (err) {
        notify(String(err), "error");
      }
    },
    [fs, notify],
  );

  const handleCopyPath = useCallback(
    async (path: string) => {
      try {
        await navigator.clipboard.writeText(path);
        notify("已复制路径到剪贴板", "success");
      } catch {
        notify(`路径：${path}`, "info");
      }
    },
    [notify],
  );

  const handleCreate = useCallback(async (text = false) => {
    if (isRecycleBin(currentPath)) return;
    const title = text ? "新建文本文档" : "新建文件夹";
    const extension = text ? ".txt" : "";
    let base = title + extension;
    let idx = 1;
    const existingNames = new Set(entries.map((e) => e.name.toLowerCase()));
    while (existingNames.has(base.toLowerCase())) {
      idx += 1;
      base = `${title} (${idx})${extension}`;
    }
    const res = text ? await fs.createTextFile(currentPath, base) : await fs.createFolder(currentPath, base);
    if (!res.ok) {
      notify(res.error ?? "新建失败", "error");
      return;
    }
    setSearchQuery("");
    await refreshDirectory(currentPath, true);
    const createdPath = res.affectedPaths[0];
    if (createdPath) {
      setSelectedPaths(new Set([createdPath]));
      setRenameTarget({ path: createdPath, selectStem: true });
    }
    notify(`已创建「${base}」`, "success");
  }, [currentPath, entries, fs, notify, refreshDirectory]);

  const handleCommitRename = useCallback(
    async (entry: FileEntry, nextName: string) => {
      setRenameTarget(null);
      const trimmed = nextName.trim();
      if (!trimmed || trimmed === entry.name) return;
      const res = await fs.renameEntry(entry.path, trimmed);
      if (!res.ok) {
        notify(res.error ?? "重命名失败", "error");
        return;
      }
      refreshAndReveal(res.affectedPaths);
      if (res.affectedPaths[0]) {
        setLastRename([{ path: res.affectedPaths[0], oldName: entry.name, createdAt: entry.createdAt }]);
      }
      notify(`已重命名为「${trimmed}」`, "success");
    },
    [fs, notify, refreshAndReveal],
  );

  const selectedFiles = useMemo(() => {
    if (!selectedPaths.size) return [];
    if (primarySelectedEntry) {
      return !primarySelectedEntry.isDir && firstSelectedIndex >= 0 ? [primarySelectedEntry] : [];
    }
    // Batch renaming follows the displayed order, regardless of click order.
    return visibleEntries.filter(entry => !entry.isDir && selectedPaths.has(entry.path));
  }, [visibleEntries, selectedPaths, primarySelectedEntry, firstSelectedIndex]);

  const renameSelected = async () => {
    if (renaming || !selectedFiles.length || recycleBin) return;
    setRenaming(true);
    try {
      const result = await invoke<FileOperationResult>("rename_selected_files", {
        directory: currentPath, paths: selectedFiles.map(entry => entry.path),
      });
      const count = result.affectedPaths.length;
      if (count) {
        // A later item may have reused a name made available by an earlier rename.
        setLastRename(result.affectedPaths.map((path, index) => ({
          path, oldName: selectedFiles[index].name, createdAt: selectedFiles[index].createdAt,
        })).reverse());
        refreshAndReveal(result.affectedPaths);
      }
      if (result.ok) notify(`已更名 ${count} 个文件，按 Ctrl+Z 撤销`, "success");
      else notify(`已更名 ${count} 个文件，${result.error ?? "更名失败"}`, "error");
    } catch (error) {
      notify(String(error), "error");
    } finally {
      setRenaming(false);
    }
  };

  const handleUndo = useCallback(async () => {
    if (!lastRename || renaming) return;
    const creationTimes = new Map(entries.map(entry => [entry.path, entry.createdAt]));
    if (lastRename.some(item => creationTimes.get(item.path) !== item.createdAt)) {
      setLastRename(null);
      notify("项目已变动，无法撤销重命名", "warning");
      return;
    }
    setRenaming(true);
    const restored: string[] = [];
    try {
      for (const item of lastRename) {
        const result = await fs.renameEntry(item.path, item.oldName);
        if (!result.ok) throw new Error(result.error ?? "撤销重命名失败");
        restored.push(...result.affectedPaths);
      }
      setLastRename(null);
      notify("已撤销重命名", "success");
    } catch (error) {
      setLastRename(lastRename.slice(restored.length));
      notify(String(error), "error");
    } finally {
      if (restored.length) refreshAndReveal(restored);
      setRenaming(false);
    }
  }, [lastRename, renaming, entries, fs, notify, refreshAndReveal]);

  const handleRestore = async (entry: FileEntry) => {
    if (!fs.restoreEntry || !entry.originalPath || restoring) return;
    setRestoring(true);
    try {
      await fs.restoreEntry(entry.id);
      notify(`已还原到 ${entry.originalPath}`, "info");
      invalidateRecycleBin();
    } catch (err) {
      notify(String(err), "error");
    } finally {
      setRestoring(false);
    }
  };

  const handleDeleteSelected = useCallback(() => {
    if (deleting || recycleBin || !selectedPaths.size) return;
    void shared.deletion.recycle(currentPath, Array.from(selectedPaths), markDirty);
  }, [currentPath, deleting, recycleBin, selectedPaths, shared.deletion.recycle]);

  const menuError = useCallback((err: unknown) => notify(String(err), "error"), [notify]);
  const dragFiles = (entry: FileEntry) => {
    const selected = selectedPaths.has(entry.path);
    if (!selected) selectOne(entry);
    const paths = selected ? Array.from(selectedPaths) : [entry.path];
    void invoke("drag_files", { paths }).catch(menuError);
  };

  const stageClipboard = useCallback(async (mode: "copy" | "cut") => {
    if (selectedPaths.size === 0) return;
    try {
      const paths = Array.from(selectedPaths);
      let sequence: number | undefined;
      if (fs.backendKind === "tauri") {
        sequence = mode === "copy"
          ? await invoke<number>("copy_files_to_clipboard", { paths })
          : (await invoke<[number, boolean]>("clipboard_state"))[0];
      }
      setClipboard({ mode, paths, sequence });
      notify(`已${mode === "copy" ? "复制" : "剪切"} ${selectedPaths.size} 个项目`, "info");
    } catch (err) {
      menuError(err);
    }
  }, [selectedPaths, notify, fs, menuError, setClipboard]);

  // Files copied in another program supersede an earlier local copy or cut.
  const pasteSource = useCallback(async () => {
    if (fs.backendKind === "mock") return clipboard ? "local" : null;
    const [sequence, files] = await invoke<[number, boolean]>("clipboard_state");
    if (clipboard && clipboard.sequence === sequence) return "local";
    if (clipboard) setClipboard(prev => prev === clipboard ? null : prev);
    return files ? "system" : null;
  }, [clipboard, fs, setClipboard]);

  const finishTransfer = useCallback(async (initial: FileOperationResult, destination: string, moving = false) => {
    const res = initial.conflicts?.length ? await resolveConflicts(initial) : initial;
    const count = res.affectedPaths.length;
    if (count && destination === currentPath) {
      refreshAndReveal(res.affectedPaths);
    }
    if (!res.ok) {
      notify((count ? `已完成 ${count} 项，` : "") + (res.error ?? "粘贴失败"), "error");
    } else if (count) {
      notify(`${moving ? "已移动" : "已粘贴"} ${count} 个项目`, "success");
    }
  }, [currentPath, notify, refreshAndReveal, resolveConflicts]);

  const transferFiles = useCallback(async (payload: ClipboardPayload | "system", destination: string, fromQQ = false) => {
    if (recycleBin || isRecycleBin(destination)) {
      notify("无法向回收站粘贴或拖入文件", "warning");
      return;
    }
    try {
      const renameAll = autoRename && !qqOnly;
      if (payload === "system" && !renameAll) {
        const result = await invoke<FileOperationResult>("explorer_action", {
          paths: [destination], background: true, action: "paste",
          ...(autoRename && qqOnly ? { qqImagesOnly: true } : {}),
        });
        await finishTransfer(result, destination);
        return;
      }
      const moving = payload !== "system" && payload.mode === "cut";
      const res = payload === "system"
        ? await invoke<FileOperationResult>("paste_named", { destinationDir: destination })
        : moving && autoRename && qqOnly && fromQQ
          ? await invoke<FileOperationResult>("move_qq_files", { sources: payload.paths, destinationDir: destination })
          : moving
            ? await fs.moveEntries(payload.paths, destination, renameAll)
            : await fs.copyEntries(payload.paths, destination, renameAll);
      const count = res.affectedPaths.length;
      if (moving && count) {
        // Preserve a newer copy made during a long transfer. A partial move can be retried.
        setClipboard(prev => prev !== payload ? prev : count === payload.paths.length
          ? null : { ...payload, paths: payload.paths.slice(count) });
      }
      await finishTransfer(res, destination, moving);
    } catch (err) {
      menuError(err);
    }
  }, [autoRename, qqOnly, finishTransfer, fs, menuError, notify, recycleBin, setClipboard]);

  const handlePaste = useCallback(async (destination = currentPath) => {
    try {
      const source = await pasteSource();
      if (source === "system") await transferFiles("system", destination);
      else if (source === "local" && clipboard) await transferFiles(clipboard, destination);
    } catch (err) {
      menuError(err);
    }
  }, [clipboard, currentPath, menuError, pasteSource, transferFiles]);

  useLayoutEffect(() => {
    if (!active) return;
    dropHandler.current = (paths, destination, fromQQ) => {
      setContextMenu(null);
      void transferFiles({ mode: "cut", paths }, destination, fromQQ);
    };
    return () => { dropHandler.current = null; };
  }, [active, dropHandler, transferFiles]);

  // Global keyboard shortcuts
  useEffect(() => {
    if (!active || contextMenu || settingsPage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || document.querySelector("dialog[open]")) return;
      const target = e.target as HTMLElement | null;
      const inInput =
        target && !target.classList.contains("ruri-name-jump-input") &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        goBack();
        return;
      }
      if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        goForward();
        return;
      }
      if (e.altKey && e.key === "ArrowUp") {
        e.preventDefault();
        goUp();
        return;
      }
      if (e.ctrlKey && !e.altKey && e.key === "Tab") {
        e.preventDefault();
        const step = e.shiftKey ? -1 : 1;
        setActiveTabId((id) => {
          const index = tabs.findIndex((tab) => tab.id === id);
          return tabs[(index + step + tabs.length) % tabs.length].id;
        });
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "t") {
        e.preventDefault();
        handleNewTab();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "w") {
        e.preventDefault();
        handleCloseTab(activeTabId);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
        e.preventDefault();
        setPathEditTrigger((n) => n + 1);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchFocusTrigger((n) => n + 1);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && /^[0-9]$/.test(e.key)) {
        e.preventDefault();
        const tab = tabs[(Number(e.key) || 10) - 1];
        if (tab) setActiveTabId(tab.id);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        void handleCreate();
        return;
      }
      if (e.key === "F5") {
        e.preventDefault();
        void refreshDirectory(currentPath, true);
        return;
      }

      if (inInput) return;

      const selectAll = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey &&
        (e.key.toLowerCase() === "a" || e.code === "KeyA");
      const navKey = isFileNavigationKey(e.key) && !e.altKey && !e.ctrlKey && !e.metaKey ? e.key : null;
      if (selectAll || navKey) {
        const list = scroller.current;
        if (!list || renameTarget || target?.closest("select, .ruri-preview-panel") ||
            document.querySelector(".ruri-popover-menu")) return;
        e.preventDefault();
        if (!navKey) {
          if (e.repeat) return;
          if (visibleEntries.length) selectRange(0, visibleEntries.length - 1);
          else clearSelection();
          return;
        }
        if (!visibleEntries.length) return;
        const anchor = lastSelectedPath && selectedPaths.has(lastSelectedPath)
          ? visibleIndex.get(lastSelectedPath) ?? -1
          : firstSelectedIndex;
        const current = rangeEnd.current?.selection === selectedPaths
          ? visibleIndex.get(rangeEnd.current.path) ?? -1
          : anchor;
        if (!layoutRef.current) return;
        const next = navigateFileList(list, navKey, current, layoutRef.current);
        if (next < 0) return;
        if (e.shiftKey && anchor >= 0) selectRange(anchor, next);
        else selectOne(visibleEntries[next]);
        if (!target?.classList.contains("ruri-name-jump-input")) list.focus({ preventScroll: true });
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void handleUndo();
        return;
      }

      if (isRecycleBin(currentPath) && (e.key === "F2" || e.key === "Delete" ||
          ((e.ctrlKey || e.metaKey) && ["c", "x", "v"].includes(e.key.toLowerCase())))) {
        e.preventDefault();
        return;
      }

      if (e.key === " " && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setPreviewOpen((v) => !v);
      } else if (e.key === "F2" && primarySelectedEntry) {
        e.preventDefault();
        setRenameTarget({ path: primarySelectedEntry.path });
      } else if (e.key === "Delete" && selectedPaths.size > 0) {
        e.preventDefault();
        if (!e.repeat) handleDeleteSelected();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        e.preventDefault();
        void stageClipboard("copy");
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x") {
        e.preventDefault();
        void stageClipboard("cut");
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
        e.preventDefault();
        void handlePaste();
      } else if (e.key === "Enter" && primarySelectedEntry) {
        e.preventDefault();
        void handleOpenEntry(primarySelectedEntry);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        goUp();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    active,
    activeTabId,
    setActiveTabId,
    setPreviewOpen,
    tabs,
    currentPath,
    goBack,
    goForward,
    goUp,
    handleCloseTab,
    stageClipboard,
    handleDeleteSelected,
    contextMenu,
    handleCreate,
    handleUndo,
    handleNewTab,
    handleOpenEntry,
    handlePaste,
    lastSelectedPath,
    primarySelectedEntry,
    refreshDirectory,
    clearSelection,
    selectOne,
    selectRange,
    selectedPaths,
    renameTarget,
    settingsPage,
    visibleEntries,
    visibleIndex,
    firstSelectedIndex,
  ]);

  if (!active) return null;

  return (
    <>
      <NavigationBar
        currentPath={currentPath}
        canGoBack={tab.historyIndex > 0}
        canGoForward={tab.historyIndex < tab.history.length - 1}
        canGoUp={Boolean(parentPath)}
        loading={loading}
        searchQuery={searchQuery}
        viewMode={viewMode}
        sort={sort}
        showHidden={showHidden}
        pathEditTrigger={pathEditTrigger}
        searchFocusTrigger={searchFocusTrigger}
        onGoBack={goBack}
        onGoForward={goForward}
        onGoUp={goUp}
        onRefresh={() => void refreshDirectory(currentPath, true)}
        onNavigate={navigateTo}
        onSearchChange={setSearchQuery}
        onViewModeChange={(viewMode) => updateView({ viewMode })}
        onSortChange={(sort) => updateView({ sort })}
        onNewFolder={() => void handleCreate()}
        onToggleHidden={() => updateView({ showHidden: !showHidden })}
      />

      <main className="ruri-workspace">
        <Sidebar
          scrollTop={shared.sidebarScrollTop}
          width={sidebarWidth}
          currentPath={currentPath}
          quickAccess={quickAccess}
          drives={drives}
          onNavigate={navigateTo}
          onMenu={setContextMenu}
          onPin={fs.backendKind === "tauri" && !recycleBin && !dirError ? shared.setPinned : undefined}
          pinBusy={shared.pinBusy}
        />

        <div
          className="ruri-resizer"
          onMouseDown={(e) => startResize("sidebar", e)}
          role="separator"
          aria-orientation="vertical"
        />

        <FileViewport
          scroller={scroller}
          layoutRef={layoutRef}
          scrollTop={scrollTop}
          revealSelection={revealSelection}
          fs={fs}
          showHidden={showHidden}
          recycleBin={recycleBin}
          entries={visibleEntries}
          firstSelectedIndex={firstSelectedIndex}
          editing={renameTarget ? visibleIndex.get(renameTarget.path) ?? -1 : -1}
          groups={groups}
          viewMode={viewMode}
          gridScale={gridScale}
          sort={sort}
          selectedPaths={selectedPaths}
          cutPaths={cutPaths}
          renameTarget={renameTarget}
          searchQuery={searchQuery}
          loading={loading}
          error={dirError}
          onSelect={handleSelectEntry}
          onDragFiles={dragFiles}
          onBoxSelect={paths => {
            rangeEnd.current = null;
            setSelectedPaths(paths);
            setLastSelectedPath(Array.from(paths).at(-1) ?? null);
          }}
          onJump={selectOne}
          onClearSelection={clearSelection}
          onOpen={(entry) => void handleOpenEntry(entry)}
          onSortChange={(sort) => updateView({ sort })}
          onContextMenu={(event, entry) => {
            if (recycleBin) {
              if (entry) {
                setSelectedPaths(new Set([entry.path]));
                setPreviewOpen(true);
              }
              return;
            }
            if (entry && !selectedPaths.has(entry.path)) {
              setSelectedPaths(new Set([entry.path]));
              setLastSelectedPath(entry.path);
            }
            setContextMenu({ x: event.clientX, y: event.clientY, target: entry });
          }}
          onCommitRename={(entry, nextName) => void handleCommitRename(entry, nextName)}
          onCancelRename={() => setRenameTarget(null)}
        />

        {previewOpen && (
          <>
            <div
              className="ruri-resizer"
              onMouseDown={(e) => startResize("preview", e)}
              role="separator"
              aria-orientation="vertical"
            />
            <PreviewPanel
              fs={fs}
              recycleBin={recycleBin}
              restoring={restoring}
              onRestore={handleRestore}
              width={previewWidth}
              selectedEntry={primarySelectedEntry}
              selectedCount={selectedPaths.size}
              preview={previewData}
              loading={previewLoading}
              onClose={() => setPreviewOpen(false)}
              onOpenDefault={(entry) => void handleOpenDefault(entry)}
              onOpenTerminal={(path) => void handleOpenTerminal(path)}
              onCopyPath={(path) => void handleCopyPath(path)}
              onUseAsWallpaper={handleUseAsWallpaper}
            />
          </>
        )}
      </main>

      <StatusBar
        folderPath={!recycleBin && !dirError ? currentPath : undefined}
        renameCount={selectedFiles.length}
        onRenameSelected={renaming || renameTarget || loading ? undefined : renameSelected}
        onOrganizeError={message => notify(message, "error")}
        onOrganized={(recycled) => {
          markDirty();
          if (recycled) invalidateRecycleBin();
        }}
        totalCount={entries.length}
        filteredCount={visibleEntries.length}
        selectedCount={selectedPaths.size}
        selectedBytes={selectedBytes}
        elapsedMs={elapsedMs}
        viewMode={viewMode}
        gridScale={gridScale}
        backendKind={fs.backendKind}
        autostart={autostart}
        savingStartup={savingStartup}
        onToggleAutostart={toggleAutostart}
        skinName={skin.name}
        onGridScaleChange={(gridScale) => updateView({ gridScale })}
        onOpenSkinStudio={() => setSettingsPage("presets")}
      />

      {contextMenu && (
        <ContextMenu
          key={`${contextMenu.target?.id ?? "bg"}:${contextMenu.x}:${contextMenu.y}`}
          menu={contextMenu}
          native={fs.backendKind === "tauri"}
          autoRename={autoRename}
          qqOnly={qqOnly}
          paths={contextMenu.sidebar && contextMenu.sidebar !== "heading"
            ? [contextMenu.sidebar.path] : contextMenu.target ? Array.from(selectedPaths) : [currentPath]}
          quickAccess={quickAccess}
          onPin={shared.setPinned}
          pinBusy={shared.pinBusy}
          onRefreshQuick={shared.refreshQuickAccess}
          onNavigate={navigateTo}
          onOpenTab={shared.openTab}
          view={tab.view}
          onViewChange={updateView}
          previewOpen={previewOpen}
          onTogglePreview={() => setPreviewOpen((value) => !value)}
          onRefresh={() => void refreshDirectory(currentPath, true)}
          onUndo={lastRename ? handleUndo : undefined}
          onError={menuError}
          onShellPaste={finishTransfer}
          pasteSource={pasteSource}
          onClose={() => setContextMenu(null)}
          onOpen={(entry) => void handleOpenEntry(entry)}
          onOpenDefault={(entry) => void handleOpenDefault(entry)}
          onOpenTerminal={(path) => void handleOpenTerminal(path)}
          onCopyPath={(path) => void handleCopyPath(path)}
          onCopy={() => void stageClipboard("copy")}
          onCut={() => void stageClipboard("cut")}
          onPaste={() => void handlePaste(contextMenu.target?.isDir ? contextMenu.target.path : currentPath)}
          onRename={(entry) => setRenameTarget({ path: entry.path })}
          onDelete={handleDeleteSelected}
          deleting={deleting}
          onNewFolder={() => void handleCreate()}
          onNewText={() => void handleCreate(true)}
          onUseAsWallpaper={(entry) => {
            if (entry.thumbnailUrl) {
              handleUseAsWallpaper(entry.thumbnailUrl, entry.name);
            }
          }}
        />
      )}
    </>
  );
}

