import { useLayoutEffect, useRef } from "react";
import {
  Monitor,
  Download,
  FileText,
  Image as ImageIcon,
  Music,
  Film,
  Folder,
  Star,
  HardDrive,
  Trash2,
  Pin,
  PinOff,
} from "lucide-react";
import type { DriveInfo, QuickAccessIcon, QuickAccessItem } from "@/types/explorer";
import { formatBytes } from "@/utils/format";
import type { ContextMenuState } from "./ContextMenu";
import { pathKey } from "@/services/folderRequests";

interface SidebarProps {
  scrollTop: React.RefObject<number>;
  width: number;
  currentPath: string;
  quickAccess: QuickAccessItem[];
  drives: DriveInfo[];
  onNavigate: (path: string) => void;
  onMenu: (menu: ContextMenuState) => void;
  onPin?: (path: string, pinned: boolean) => void;
  pinBusy: boolean;
}

function renderQuickIcon(icon: QuickAccessIcon) {
  const props = { size: 15, strokeWidth: 1.75, className: "ruri-sidebar-icon" };
  switch (icon) {
    case "recycle":
      return <Trash2 {...props} />;
    case "desktop":
      return <Monitor {...props} />;
    case "downloads":
      return <Download {...props} />;
    case "documents":
      return <FileText {...props} />;
    case "pictures":
      return <ImageIcon {...props} />;
    case "music":
      return <Music {...props} />;
    case "videos":
      return <Film {...props} />;
    case "star":
      return <Star {...props} style={{ color: "var(--ruri-accent)" }} />;
    default:
      return <Folder {...props} />;
  }
}

export function Sidebar({
  scrollTop,
  width,
  currentPath,
  quickAccess,
  drives,
  onNavigate,
  onMenu,
  onPin,
  pinBusy,
}: SidebarProps) {
  const normCurrent = pathKey(currentPath);
  const pinned = quickAccess.some(item => item.pinned && pathKey(item.path) === normCurrent);
  const PinIcon = pinned ? PinOff : Pin;
  const openMenu = (e: React.MouseEvent, sidebar: ContextMenuState["sidebar"]) => {
    e.preventDefault();
    e.stopPropagation();
    onMenu({ x: e.clientX, y: e.clientY, target: null, sidebar });
  };
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = scroller.current!;
    node.scrollTop = scrollTop.current;
    return () => { scrollTop.current = node.scrollTop; };
  }, [scrollTop]);

  return (
    <aside className="ruri-sidebar" style={{ width }} onContextMenu={e => e.preventDefault()}>
      <div className="ruri-sidebar-scroll" ref={scroller}>
        <section className="ruri-sidebar-section" onContextMenu={e => openMenu(e, "heading")}>
          <div className="ruri-sidebar-heading ruri-quick-heading">快速访问
            {onPin && <button type="button" className="ruri-quick-pin" disabled={pinBusy}
              title={pinned ? "从快速访问取消固定当前文件夹" : "将当前文件夹固定到快速访问"}
              onClick={() => onPin(currentPath, !pinned)}>
              <PinIcon size={12}/>{pinned ? "取消固定" : "固定当前"}
            </button>}
          </div>
          <ul className="ruri-sidebar-list">
            {quickAccess.map((item) => {
              const active = pathKey(item.path) === normCurrent;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`ruri-sidebar-item ${active ? "is-active" : ""}`}
                    onClick={() => onNavigate(item.path)}
                    data-drop-path={item.path}
                    onContextMenu={e => openMenu(e, item)}
                    title={item.path}
                  >
                    {renderQuickIcon(item.icon)}
                    <span className="ruri-sidebar-label">{item.label}</span>
                    {item.pinned && <Pin size={12} className="ruri-quick-pinned" aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="ruri-sidebar-section">
          <div className="ruri-sidebar-heading">此电脑</div>
          <ul className="ruri-sidebar-list">
            {drives.map((drive) => {
              const usedBytes = Math.max(0, drive.totalBytes - drive.availableBytes);
              const usedRatio =
                drive.totalBytes > 0 ? Math.min(1, usedBytes / drive.totalBytes) : 0;
              const pct = Math.round(usedRatio * 100);
              const driveTone =
                pct >= 88 ? "is-danger" : pct >= 72 ? "is-warning" : "";
              const active =
                drive.mountPoint.toLowerCase().replace(/\\+$/, "") === normCurrent;

              return (
                <li key={drive.id}>
                  <button
                    type="button"
                    className={`ruri-drive-item ${active ? "is-active" : ""}`}
                    onClick={() => onNavigate(drive.mountPoint)}
                    onContextMenu={e => openMenu(e, { path: drive.mountPoint, drive: true })}
                    data-drop-path={drive.mountPoint}
                    title={`${drive.label} — 可用 ${formatBytes(drive.availableBytes)} / 共 ${formatBytes(drive.totalBytes)}`}
                  >
                    <div className="ruri-drive-top">
                      <HardDrive size={15} className="ruri-sidebar-icon" />
                      <span className="ruri-sidebar-label">{drive.label}</span>
                      <span className="ruri-drive-pct">{pct}%</span>
                    </div>
                    <div className="ruri-drive-bar">
                      <div
                        className={`ruri-drive-bar-fill ${driveTone}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="ruri-drive-meta">
                      可用 {formatBytes(drive.availableBytes)} /{" "}
                      {formatBytes(drive.totalBytes)}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </aside>
  );
}
