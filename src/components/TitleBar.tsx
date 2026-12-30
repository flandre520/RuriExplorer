import { useLayoutEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Minus,
  Square,
  Copy,
  X,
  Plus,
  FilePenLine,
  PanelRight,
  Settings,
  Folder,
} from "lucide-react";
import type { ExplorerTab } from "@/types/explorer";
import { isTauriRuntime } from "@/services/fsService";
import appIcon from "../../src-tauri/icons/64x64.png";

function revealTab(tab: HTMLElement) {
  tab.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function scrollTabs(event: WheelEvent) {
  const strip = event.currentTarget as HTMLDivElement;
  // Leave horizontal trackpad gestures and browser zoom to the WebView.
  if (event.defaultPrevented || event.ctrlKey || event.metaKey ||
      Math.abs(event.deltaY) <= Math.abs(event.deltaX) || strip.scrollWidth <= strip.clientWidth) return;

  const unit = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? strip.clientWidth
    : event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 36 : 1;
  event.preventDefault();
  strip.scrollLeft += event.deltaY * unit;
}

interface TitleBarProps {
  tabs: ExplorerTab[];
  activeTabId: string;
  previewOpen: boolean;
  autoRename: boolean;
  qqOnly: boolean;
  onToggleAutoRename: () => void;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onNewTab: () => void;
  onTogglePreview: () => void;
  onSettings: () => void;
}

export function TitleBar({
  tabs,
  activeTabId,
  previewOpen,
  autoRename,
  qqOnly,
  onToggleAutoRename,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onTogglePreview,
  onSettings,
}: TitleBarProps) {
  const [isMaximized, setIsMaximized] = useState(false);
  const tabStrip = useRef<HTMLDivElement>(null);
  const selectedTab = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const strip = tabStrip.current!;
    strip.addEventListener("wheel", scrollTabs, { passive: false });
    return () => strip.removeEventListener("wheel", scrollTabs);
  }, []);

  useLayoutEffect(() => {
    const strip = tabStrip.current;
    const selected = selectedTab.current;
    if (!strip || !selected) return;
    revealTab(selected);
    const observer = new ResizeObserver(() => revealTab(selected));
    observer.observe(strip);
    return () => observer.disconnect();
  }, [activeTabId]);

  const handleMinimize = async () => {
    if (!isTauriRuntime()) return;
    await getCurrentWindow().minimize();
  };

  const handleToggleMaximize = async () => {
    if (!isTauriRuntime()) {
      setIsMaximized((prev) => !prev);
      return;
    }
    const win = getCurrentWindow();
    await win.toggleMaximize();
    setIsMaximized(await win.isMaximized());
  };

  const handleClose = async () => {
    if (!isTauriRuntime()) return;
    await getCurrentWindow().close();
  };

  return (
    <header className="ruri-titlebar" data-tauri-drag-region>
      <div className="ruri-titlebar-left" data-tauri-drag-region>
        <img className="ruri-brand" src={appIcon} alt="RuriExplorer" title="RuriExplorer 琉璃资源管理器"
          draggable={false} data-tauri-drag-region />

        <div ref={tabStrip} className="ruri-tabstrip" role="tablist" aria-label="标签页">
          {tabs.map((tab, index) => {
            const active = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                ref={active ? selectedTab : undefined}
                role="tab"
                data-drop-path={tab.path}
                aria-selected={active}
                className={`ruri-tab ${active ? "is-active" : ""}`}
                onClick={(e) => {
                  if (active) revealTab(e.currentTarget);
                  onSelectTab(tab.id);
                }}
                onAuxClick={(e) => {
                  if (e.button === 1 && tabs.length > 1) {
                    e.preventDefault();
                    onCloseTab(tab.id);
                  }
                }}
                title={index < 10 ? `${tab.path} (Ctrl+${(index + 1) % 10})` : tab.path}
              >
                <Folder size={13} className="ruri-tab-icon" />
                <span className="ruri-tab-title">{tab.title}</span>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    className="ruri-tab-close"
                    aria-label={`关闭 ${tab.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseTab(tab.id);
                    }}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <button
          type="button"
          className="ruri-tab-add"
          onClick={onNewTab}
          title="新建标签页 (Ctrl+T)"
          aria-label="新建标签页"
        >
          <Plus size={14} />
        </button>
      </div>

      <div className="ruri-titlebar-drag-spacer" data-tauri-drag-region />

      <div className="ruri-titlebar-right">
        <button
          type="button"
          className="ruri-auto-rename"
          aria-label="自动更名"
          aria-pressed={autoRename}
          onClick={onToggleAutoRename}
          title={`自动更名已${autoRename ? "开启" : "关闭"}。适用于${qqOnly ? "从 QQ 拖入或粘贴的图片文件" : "所有拖入或粘贴的文件"}，可在设置中更改范围。`}
        >
          <FilePenLine size={14} />
          <span>自动更名{qqOnly && " · QQ"}</span>
          <span className="ruri-toggle-track" aria-hidden="true" />
        </button>

        <button
          type="button"
          className={`ruri-icon-btn ${previewOpen ? "is-active" : ""}`}
          onClick={onTogglePreview}
          title="切换预览面板 (Space)"
          aria-label="切换预览面板"
        >
          <PanelRight size={15} />
        </button>

        <button type="button" className="ruri-icon-btn" onClick={onSettings}
          title="设置" aria-label="设置" aria-haspopup="dialog">
          <Settings size={15} />
        </button>

        <div className="ruri-win-controls">
          <button
            type="button"
            className="ruri-win-btn"
            onClick={handleMinimize}
            aria-label="最小化"
            title="最小化"
          >
            <Minus size={13} />
          </button>
          <button
            type="button"
            className="ruri-win-btn"
            onClick={handleToggleMaximize}
            aria-label={isMaximized ? "还原" : "最大化"}
            title={isMaximized ? "还原" : "最大化"}
          >
            {isMaximized ? <Copy size={12} /> : <Square size={11} />}
          </button>
          <button
            type="button"
            className="ruri-win-btn is-close"
            onClick={handleClose}
            aria-label="关闭"
            title="关闭"
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </header>
  );
}
