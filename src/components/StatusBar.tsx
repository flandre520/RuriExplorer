import { Palette, Cpu, Power, Sparkles } from "lucide-react";
import type { ViewMode } from "@/types/explorer";
import type { BackendKind } from "@/services/fsService";
import { formatBytes } from "@/utils/format";
import { FolderTools } from "./FolderTools";

interface StatusBarProps {
  folderPath?: string;
  renameCount: number;
  onRenameSelected?: () => void;
  onOrganized: (recycled: boolean) => void;
  onOrganizeError: (message: string) => void;
  totalCount: number;
  filteredCount: number;
  selectedCount: number;
  selectedBytes: number;
  elapsedMs: number;
  viewMode: ViewMode;
  gridScale: number;
  backendKind: BackendKind;
  skinName: string;
  autostart: boolean | null;
  savingStartup: boolean;
  onToggleAutostart: () => void;
  onGridScaleChange: (scale: number) => void;
  onOpenSkinStudio: () => void;
}

export function StatusBar({
  folderPath,
  renameCount,
  onRenameSelected,
  onOrganized,
  onOrganizeError,
  totalCount,
  filteredCount,
  selectedCount,
  selectedBytes,
  elapsedMs,
  viewMode,
  gridScale,
  backendKind,
  skinName,
  autostart,
  savingStartup,
  onToggleAutostart,
  onGridScaleChange,
  onOpenSkinStudio,
}: StatusBarProps) {
  return (
    <footer className="ruri-statusbar">
      <div className="ruri-status-left">
        <span>
          {filteredCount !== totalCount
            ? `显示 ${filteredCount} / 共 ${totalCount} 个项目`
            : `${totalCount} 个项目`}
        </span>
        {selectedCount > 0 && (
          <>
            <span className="ruri-status-dot">·</span>
            <span className="ruri-status-selected">
              已选择 {selectedCount} 项
              {selectedBytes > 0 ? `（${formatBytes(selectedBytes)}）` : ""}
            </span>
          </>
        )}
        <span className="ruri-status-dot">·</span>
        <span className="ruri-status-perf" title="目录扫描耗时">
          {elapsedMs} ms
        </span>
      </div>

      <div className="ruri-status-right">
        {viewMode === "grid" && (
          <label className="ruri-zoom-control" title="缩略图尺寸">
            <span>图标</span>
            <input
              type="range"
              min={116}
              max={208}
              step={8}
              value={gridScale}
              onChange={(e) => onGridScaleChange(Number(e.target.value))}
            />
          </label>
        )}

        {backendKind === "tauri" && folderPath && (
          <FolderTools path={folderPath} onOrganized={onOrganized} onError={onOrganizeError}
            renameCount={renameCount} onRenameSelected={onRenameSelected} />
        )}
        {autostart !== null && (
          <button type="button" className="ruri-status-skin-btn ruri-autostart"
            aria-pressed={autostart} disabled={savingStartup} onClick={onToggleAutostart}
            title={`开机自启已${autostart ? "开启" : "关闭"}。登录 Windows 后在后台运行，按 Alt+W 唤出。`}>
            <Power size={12} />
            开机自启
            <span className="ruri-toggle-track" aria-hidden="true" />
          </button>
        )}
        <span
          className={`ruri-backend-badge ${backendKind === "tauri" ? "is-native" : ""}`}
          title={
            backendKind === "tauri"
              ? "已连接 Rust 原生文件系统内核"
              : "UI 演示模式（交由 Codex 接入 Rust 逻辑后自动切换）"
          }
        >
          {backendKind === "tauri" ? <Cpu size={11} /> : <Sparkles size={11} />}
          <span>{backendKind === "tauri" ? "Rust 原生内核" : "Mock 演示模式"}</span>
        </span>

        <button
          type="button"
          className="ruri-status-skin-btn"
          onClick={onOpenSkinStudio}
          title="个性化皮肤工坊"
        >
          <Palette size={12} />
          <span>{skinName}</span>
        </button>
      </div>
    </footer>
  );
}
