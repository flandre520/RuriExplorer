import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type {
  ClipboardPayload,
  DriveInfo,
  ExplorerTab,
  QuickAccessItem,
  ToastNotice,
} from "@/types/explorer";
import type { SkinConfig } from "@/types/skin";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { FileDropOverlay } from "@/components/FileDropOverlay";
import { RecycleToast, useRecycleTasks } from "@/components/RecycleProgress";
import { CopyConflictDialog, useCopyConflicts } from "@/components/CopyConflictDialog";
import { createFileSystemService, isTauriRuntime } from "@/services/fsService";
import {
  applySkinToDocument,
  getWallpaperBackgroundStyle,
} from "@/skins/skinEngine";
import { persistSkin, withSkin, type SkinLibrary } from "@/skins/skinStorage";
import { getFolderDisplayName } from "@/utils/format";
import { TitleBar } from "@/components/TitleBar";
import { ExplorerPane } from "@/components/ExplorerPane";
import { loadLayout, loadTabs, saveLayout, saveTabs, type ViewSettings } from "@/services/preferences";
import { pathKey, watchFolders, type FolderRequest } from "@/services/folderRequests";
import { SkinStudioDrawer } from "@/components/SkinStudioDrawer";
import { GeneralSettings } from "@/components/GeneralSettings";
import { createUpdater } from "@/services/updates";

const INITIAL_PATH = "D:\\allProject\\RuriExplorer";
const AUTO_RENAME_KEY = "ruri-explorer.auto-rename";
const RENAME_SCOPE_KEY = "ruri-explorer.rename-scope";
const WIN_E_KEY = "ruri-explorer.win-e";

export interface WindowTab extends ExplorerTab {
  view: ViewSettings;
  previousPath?: string;
  external?: FolderRequest;
}

function makeTab(path: string, view: ViewSettings): WindowTab {
  return {
    view,
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    path,
    title: getFolderDisplayName(path),
    history: [path],
    historyIndex: 0,
  };
}

function routeFolders(tabs: WindowTab[], view: ViewSettings, requests: FolderRequest[]) {
  const next = tabs.slice();
  let id = "";
  for (const external of requests) {
    const key = pathKey(external.path);
    const match = next.findIndex(tab => pathKey(tab.path) === key);
    const target = match < 0 ? makeTab(external.path, view) : next[match];
    next[match < 0 ? next.length : match] = { ...target, external };
    id = target.id;
  }
  return { tabs: next, id };
}

function visit(tab: WindowTab, historyIndex: number, history = tab.history): WindowTab {
  const path = history[historyIndex];
  return {
    ...tab,
    external: undefined,
    previousPath: tab.path,
    path,
    title: getFolderDisplayName(path),
    history,
    historyIndex,
  };
}

function useExplorerWindow(initialPath: string, initialSkins: SkinLibrary, initialFolders: FolderRequest[]) {
  const fs = useMemo(() => createFileSystemService(), []);
  const { prompt, resolveConflicts } = useCopyConflicts(fs);

  // Skin state
  const [{ active: skin, presets }, setSkins] = useState(initialSkins);
  const setSkin = useCallback((next: SkinConfig) => setSkins(prev => withSkin(prev, next)), []);
  const [settingsPage, setSettingsPage] = useState<"general" | "presets" | null>(null);

  // Tabs & Navigation
  const [layout] = useState(loadLayout);
  const [session] = useState(() => {
    const saved = loadTabs(layout.view);
    const restored = saved.tabs.map(tab => makeTab(tab.path, tab.view));
    if (initialFolders.length) return routeFolders(restored, layout.view, initialFolders);
    if (!restored.length) restored.push(makeTab(initialPath, layout.view));
    return { tabs: restored, id: restored[saved.activeIndex].id };
  });
  const [tabs, setTabs] = useState(session.tabs);
  const [activeTabId, setActiveTabId] = useState(session.id);

  // Directory & Metadata
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [quickAccess, setQuickAccess] = useState<QuickAccessItem[]>([]);
  const [pinBusy, setPinBusy] = useState(false);
  const quickRequest = useRef(0);
  const [clipboard, setClipboard] = useState<ClipboardPayload | null>(null);
  const [autoRename, setAutoRename] = useState(() => {
    try { return localStorage.getItem(AUTO_RENAME_KEY) === "true"; }
    catch { return false; }
  });
  const [qqOnly, setQqOnly] = useState(() => {
    try { return localStorage.getItem(RENAME_SCOPE_KEY) !== "all"; }
    catch { return true; }
  });
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [savingStartup, setSavingStartup] = useState(false);
  const [winE, setWinE] = useState<boolean | null>(null);
  const [savingWinE, setSavingWinE] = useState(false);
  const [folderDefault, setFolderDefault] = useState<boolean | null>(null);
  const [savingFolderDefault, setSavingFolderDefault] = useState(false);
  // Preview pane & resizable layout
  const [previewOpen, setPreviewOpen] = useState(layout.previewOpen);
  const [sidebarWidth, setSidebarWidth] = useState(layout.sidebarWidth);
  const sidebarScrollTop = useRef(0);
  const [previewWidth, setPreviewWidth] = useState(layout.previewWidth);

  // Toasts
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  const notify = useCallback(
    (message: string, tone: ToastNotice["tone"] = "info") => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 2800);
    },
    [],
  );

  const changeRenameScope = (onlyQQ: boolean) => {
    setQqOnly(onlyQQ);
    try { localStorage.setItem(RENAME_SCOPE_KEY, onlyQQ ? "qq" : "all"); }
    catch { notify("无法保存更名范围，本次运行期间有效", "warning"); }
  };

  const toggleAutoRename = () => {
    const next = !autoRename;
    setAutoRename(next);
    try {
      localStorage.setItem(AUTO_RENAME_KEY, String(next));
      notify(!next ? "已关闭自动更名" : qqOnly ? "仅自动更名从 QQ 拖入或粘贴的图片文件" :
        "粘贴或拖入文件时按日期和时间命名，多文件自动编号", "info");
    } catch {
      notify("无法保存自动更名设置，本次运行期间有效", "warning");
    }
  };

  const toggleAutostart = async () => {
    if (autostart === null || savingStartup) return;
    setSavingStartup(true);
    try {
      const enabled = await invoke<boolean>("set_autostart", { enabled: !autostart });
      setAutostart(enabled);
      notify(enabled ? "已开启开机自启，登录后按 Alt+W 唤出窗口" : "已关闭开机自启", "success");
    } catch (err) {
      notify(String(err), "error");
    } finally {
      setSavingStartup(false);
    }
  };

  const toggleWinE = async () => {
    if (winE === null || savingWinE) return;
    setSavingWinE(true);
    try {
      const enabled = await invoke<boolean>("set_win_e_shortcut", { enabled: !winE });
      setWinE(enabled);
      try {
        localStorage.setItem(WIN_E_KEY, String(enabled));
        notify(enabled ? "Win+E 将唤出 RuriExplorer" : "Win+E 已交还 Windows", "success");
      } catch {
        notify("无法保存 Win+E 设置，本次运行期间有效", "warning");
      }
    } catch (err) {
      notify(String(err), "error");
    } finally {
      setSavingWinE(false);
    }
  };

  const toggleFolderDefault = async () => {
    if (savingFolderDefault || folderDefault === null) return;
    setSavingFolderDefault(true);
    try {
      const enabled = await invoke<boolean>("folder_default", { enabled: !folderDefault });
      setFolderDefault(enabled);
      notify(enabled ? "已设为当前用户的默认文件管理器" : "已恢复原来的文件夹打开方式", "success");
    } catch (err) {
      notify(String(err), "error");
    } finally {
      setSavingFolderDefault(false);
    }
  };

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );
  const currentPath = activeTab.path;
  const updates = useMemo(() => createUpdater(notify), [notify]);
  useEffect(() => {
    if (fs.backendKind === "tauri") return updates.start();
  }, [fs, updates]);
  const showFolders = (requests: FolderRequest[]) => {
    const next = routeFolders(tabs, activeTab.view, requests);
    setTabs(next.tabs);
    setActiveTabId(next.id);
    setSettingsPage(null);
  };
  const openFolders = useEffectEvent(showFolders);
  const revealUpdate = (path: string) => {
    const folder = path.slice(0, Math.max(3, path.lastIndexOf("\\")));
    showFolders([{ path: folder, selection: [path], token: 0 }]);
  };
  useEffect(() => {
    if (fs.backendKind !== "tauri") return;
    return watchFolders(requests => openFolders(requests), message => notify(message, "error"));
  }, [fs, notify]);
  const layoutError = useRef(false);
  useEffect(() => {
    try {
      saveTabs(tabs, tabs.indexOf(activeTab));
      saveLayout({ view: activeTab.view, previewOpen, sidebarWidth, previewWidth });
      layoutError.current = false;
    } catch {
      if (!layoutError.current) notify("无法保存标签和视图设置，请检查本地存储空间", "warning");
      layoutError.current = true;
    }
  }, [tabs, activeTab, previewOpen, sidebarWidth, previewWidth, notify]);
  const dropHandler = useRef<((paths: string[], destination: string, fromQQ: boolean) => void) | null>(null);
  const didAutoSelectRef = useRef(false);
  const [recycleVersion, setRecycleVersion] = useState(0);
  const invalidateRecycleBin = useCallback(() => setRecycleVersion((v) => v + 1), []);
  const deletion = useRecycleTasks(fs, invalidateRecycleBin, notify);
  useEffect(() => {
    if (fs.backendKind !== "tauri") return;
    const subscription = listen("recycle-bin-changed", invalidateRecycleBin)
      .catch(err => notify(String(err), "error"));
    return () => { void subscription.then(stop => stop?.()); };
  }, [fs, invalidateRecycleBin, notify]);

  const updateView = useCallback((changes: Partial<ViewSettings>) => {
    setTabs((prev) => prev.map((tab) =>
      tab.id === activeTabId ? { ...tab, view: { ...tab.view, ...changes } } : tab,
    ));
  }, [activeTabId]);

  const skinError = useRef(false);
  useEffect(() => {
    applySkinToDocument(skin);
    persistSkin(skin).then(() => { skinError.current = false; }).catch(() => {
      if (!skinError.current) notify("无法保存皮肤设置，请检查本地存储空间", "warning");
      skinError.current = true;
    });
  }, [skin, notify]);
  useEffect(() => {
    void fs.applyWindowMaterial(skin.windowMaterial, skin.mode === "dark");
  }, [skin.windowMaterial, skin.mode, fs]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    void invoke<boolean>("autostart_enabled").then(enabled => {
      if (active) setAutostart(enabled);
    }).catch(err => { if (active) notify(String(err), "error"); });
    void invoke<boolean>("folder_default", { enabled: null }).then(enabled => {
      if (active) setFolderDefault(enabled);
    }).catch(err => { if (active) notify(String(err), "error"); });
    let useWinE = false;
    try { useWinE = localStorage.getItem(WIN_E_KEY) !== "false"; }
    catch { notify("无法读取 Win+E 设置，已保留系统快捷键", "warning"); }
    void invoke<boolean>("set_win_e_shortcut", { enabled: useWinE }).then(enabled => {
      if (active) setWinE(enabled);
    }).catch(err => {
      if (!active) return;
      setWinE(false);
      notify(String(err), "error");
    });
    void invoke<boolean>("summon_shortcut_registered").catch(() => false).then((registered) => {
      if (active && !registered) {
        notify("无法启用 Alt+W，请检查是否有其他程序占用该快捷键", "error");
      }
    });
    return () => { active = false; };
  }, [notify]);

  const refreshQuickAccess = useCallback(async () => {
    const request = ++quickRequest.current;
    try {
      const items = await fs.getQuickAccess();
      if (request === quickRequest.current) setQuickAccess(items);
    } catch (err) {
      if (request === quickRequest.current) notify(String(err), "error");
    }
  }, [fs, notify]);

  const setPinned = async (path: string, pinned: boolean) => {
    if (pinBusy) return;
    setPinBusy(true);
    try {
      const items = await invoke<QuickAccessItem[]>("set_quick_access", { path, pinned });
      ++quickRequest.current;
      setQuickAccess(items);
      notify(pinned ? "已固定到快速访问" : "已从快速访问取消固定", "success");
    } catch (err) {
      notify(String(err), "error");
      void refreshQuickAccess();
    } finally {
      setPinBusy(false);
    }
  };

  useEffect(() => {
    let active = true;
    void refreshQuickAccess();
    if (fs.backendKind === "tauri") window.addEventListener("focus", refreshQuickAccess);
    fs.getDrives()
      .then(d => { if (active) setDrives(d); })
      .catch((err) => {
        if (!active) return;
        notify(String(err), "error");
      });
    return () => {
      active = false;
      ++quickRequest.current;
      window.removeEventListener("focus", refreshQuickAccess);
    };
  }, [fs, notify, refreshQuickAccess]);

  // Navigation helpers
  const navigateTo = useCallback(
    (nextPath: string) => {
      const cleaned = nextPath.trim();
      if (!cleaned) return;
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== activeTabId) return tab;
          if (tab.path.toLowerCase() === cleaned.toLowerCase()) return tab;
          const history = [...tab.history.slice(0, tab.historyIndex + 1), cleaned];
          return visit(tab, history.length - 1, history);
        }),
      );
    },
    [activeTabId],
  );

  const goBack = useCallback(() => {
    setTabs((prev) =>
      prev.map((tab) => {
        if (tab.id !== activeTabId || tab.historyIndex <= 0) return tab;
        return visit(tab, tab.historyIndex - 1);
      }),
    );
  }, [activeTabId]);

  const goForward = useCallback(() => {
    setTabs((prev) =>
      prev.map((tab) => {
        if (tab.id !== activeTabId || tab.historyIndex >= tab.history.length - 1) {
          return tab;
        }
        return visit(tab, tab.historyIndex + 1);
      }),
    );
  }, [activeTabId]);

  const openTab = useCallback((path: string) => {
    const created = makeTab(path, activeTab.view);
    setTabs((prev) => [...prev, created]);
    setActiveTabId(created.id);
  }, [activeTab.view]);
  const handleNewTab = useCallback(() => openTab(currentPath), [currentPath, openTab]);

  const handleCloseTab = useCallback((id: string) => {
    if (tabs.length <= 1) return;
    const index = tabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    if (id === activeTabId) setActiveTabId(tabs[index === 0 ? 1 : index - 1].id);
    setTabs((prev) => prev.filter((tab) => tab.id !== id));
  }, [tabs, activeTabId]);

  const handleUseAsWallpaper = useCallback(
    (imageUrl: string, label: string) => {
      setSkin({
        ...skin,
        wallpaperMode: "custom",
        wallpaperValue: imageUrl,
        panelOpacity: Math.min(skin.panelOpacity, 0.7),
        blurPx: Math.max(skin.blurPx, 20),
      });
      notify(`已将「${label}」设为背景壁纸`, "success");
    },
    [notify, setSkin, skin],
  );

  // Resizable splitters
  const startResize = (
    which: "sidebar" | "preview",
    event: React.MouseEvent,
  ) => {
    event.preventDefault();
    const startX = event.clientX;
    const initial = which === "sidebar" ? sidebarWidth : previewWidth;

    const onMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      if (which === "sidebar") {
        setSidebarWidth(Math.max(176, Math.min(320, initial + delta)));
      } else {
        setPreviewWidth(Math.max(260, Math.min(480, initial - delta)));
      }
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const cutPaths = useMemo(
    () => (clipboard?.mode === "cut" ? new Set(clipboard.paths) : new Set<string>()),
    [clipboard],
  );

  const wallpaperBg = getWallpaperBackgroundStyle(skin);
  return {
    tabs, activeTabId, setActiveTabId, handleCloseTab, handleNewTab, updateView,
    navigateTo, goBack, goForward, fs, notify, drives, quickAccess, didAutoSelectRef,
    openTab, pinBusy, setPinned, refreshQuickAccess,
    previewOpen, setPreviewOpen, sidebarWidth, sidebarScrollTop, previewWidth, startResize,
    clipboard, setClipboard, cutPaths, handleUseAsWallpaper, invalidateRecycleBin, recycleVersion, deletion,
    autoRename, toggleAutoRename, qqOnly, changeRenameScope, autostart, savingStartup, toggleAutostart,
    winE, savingWinE, toggleWinE,
    folderDefault, savingFolderDefault, toggleFolderDefault, updates, revealUpdate,
    currentPath, activeTab, dropHandler, prompt, resolveConflicts,
    skin, presets, setSkin, settingsPage, setSettingsPage, wallpaperBg, toasts,
  };
}

export type ExplorerWindow = ReturnType<typeof useExplorerWindow>;

export function App({ initialPath = INITIAL_PATH, initialSkins, initialFolders = [] }: {
  initialPath?: string; initialSkins: SkinLibrary; initialFolders?: FolderRequest[];
}) {
  const shared = useExplorerWindow(initialPath, initialSkins, initialFolders);
  const {
    tabs, activeTabId, setActiveTabId, handleCloseTab, handleNewTab, previewOpen, setPreviewOpen,
    skin, setSkin, settingsPage, setSettingsPage, wallpaperBg, toasts, notify,
  } = shared;

  return (
    <div className="ruri-window">
      <div
        className="ruri-wallpaper-layer"
        style={{ background: wallpaperBg }}
        aria-hidden="true"
      />
      <div className="ruri-wallpaper-veil" aria-hidden="true" />

      <div className="ruri-chrome" inert={!!settingsPage}>
        <TitleBar
          tabs={tabs}
          activeTabId={activeTabId}
          previewOpen={previewOpen}
          skinAccent={skin.palette.accent}
          autoRename={shared.autoRename}
          qqOnly={shared.qqOnly}
          onToggleAutoRename={shared.toggleAutoRename}
          onSelectTab={setActiveTabId}
          onCloseTab={handleCloseTab}
          onNewTab={handleNewTab}
          onTogglePreview={() => setPreviewOpen((v) => !v)}
          onSettings={() => setSettingsPage("general")}
        />

        {tabs.map((tab) => (
          <ExplorerPane key={tab.id + ":" + tab.path} tab={tab} shared={shared} />
        ))}
      </div>

      {settingsPage && <SkinStudioDrawer
        initialTab={settingsPage}
        general={<GeneralSettings shared={shared} />}
        presets={shared.presets}
        skin={skin}
        onChangeSkin={setSkin}
        onClose={() => setSettingsPage(null)}
        onNotify={notify}
      />}

      {shared.fs.backendKind === "tauri" && isTauriRuntime() && <FileDropOverlay shared={shared} />}
      {shared.prompt && <CopyConflictDialog key={shared.prompt.id} prompt={shared.prompt} />}

      {(toasts.length > 0 || shared.deletion.tasks.length > 0) && (
        <div className="ruri-toast-stack" aria-live="polite">
          {shared.deletion.tasks.map(task => <RecycleToast key={task.id} task={task} />)}
          {toasts.map((t) => (
            <div key={t.id} className={`ruri-toast is-${t.tone}`}>
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default App;

