import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  RotateCw,
  ChevronRight,
  Search,
  X,
  LayoutList,
  LayoutGrid,
  Columns3,
  FolderPlus,
  Eye,
  EyeOff,
  ArrowDownAZ,
  ArrowUpZA,
  HardDrive,
} from "lucide-react";
import type { SortConfig, SortField, ViewMode } from "@/types/explorer";
import { isRecycleBin, parseBreadcrumbs } from "@/utils/format";

interface NavigationBarProps {
  currentPath: string;
  canGoBack: boolean;
  canGoForward: boolean;
  canGoUp: boolean;
  loading: boolean;
  searchQuery: string;
  viewMode: ViewMode;
  sort: SortConfig;
  showHidden: boolean;
  pathEditTrigger: number;
  searchFocusTrigger: number;
  onGoBack: () => void;
  onGoForward: () => void;
  onGoUp: () => void;
  onRefresh: () => void;
  onNavigate: (path: string) => void;
  onSearchChange: (q: string) => void;
  onViewModeChange: (mode: ViewMode) => void;
  onSortChange: (sort: SortConfig) => void;
  onNewFolder: () => void;
  onToggleHidden: () => void;
}

const SORT_OPTIONS: Array<{ field: SortField; label: string }> = [
  { field: "name", label: "名称" },
  { field: "modifiedAt", label: "修改日期" },
  { field: "kind", label: "类型" },
  { field: "size", label: "大小" },
];

export function NavigationBar({
  currentPath,
  canGoBack,
  canGoForward,
  canGoUp,
  loading,
  searchQuery,
  viewMode,
  sort,
  showHidden,
  pathEditTrigger,
  searchFocusTrigger,
  onGoBack,
  onGoForward,
  onGoUp,
  onRefresh,
  onNavigate,
  onSearchChange,
  onViewModeChange,
  onSortChange,
  onNewFolder,
  onToggleHidden,
}: NavigationBarProps) {
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState(currentPath);
  const [sortOpen, setSortOpen] = useState(false);

  const pathInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPathDraft(currentPath);
    setEditingPath(false);
  }, [currentPath]);

  useEffect(() => {
    if (pathEditTrigger > 0) {
      setPathDraft(currentPath);
      setEditingPath(true);
      requestAnimationFrame(() => {
        pathInputRef.current?.focus();
        pathInputRef.current?.select();
      });
    }
  }, [pathEditTrigger, currentPath]);

  useEffect(() => {
    if (searchFocusTrigger > 0) {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }
  }, [searchFocusTrigger]);

  useEffect(() => {
    if (!sortOpen) return;
    const close = (e: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setSortOpen(false);
      }
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [sortOpen]);

  const segments = parseBreadcrumbs(currentPath);

  const commitPath = () => {
    const trimmed = pathDraft.trim();
    setEditingPath(false);
    if (trimmed && trimmed !== currentPath) {
      onNavigate(trimmed);
    }
  };

  return (
    <div className="ruri-navbar">
      <div className="ruri-nav-history">
        <button
          type="button"
          className="ruri-icon-btn"
          disabled={!canGoBack}
          onClick={onGoBack}
          title="后退 (Alt+←)"
          aria-label="后退"
        >
          <ArrowLeft size={15} />
        </button>
        <button
          type="button"
          className="ruri-icon-btn"
          disabled={!canGoForward}
          onClick={onGoForward}
          title="前进 (Alt+→)"
          aria-label="前进"
        >
          <ArrowRight size={15} />
        </button>
        <button
          type="button"
          className="ruri-icon-btn"
          disabled={!canGoUp}
          onClick={onGoUp}
          title="上一级 (Alt+↑)"
          aria-label="上一级"
        >
          <ArrowUp size={15} />
        </button>
        <button
          type="button"
          className={`ruri-icon-btn ${loading ? "is-spinning" : ""}`}
          onClick={onRefresh}
          title="刷新 (F5)"
          aria-label="刷新"
        >
          <RotateCw size={14} />
        </button>
      </div>

      <div
        className={`ruri-pathbar ${editingPath ? "is-editing" : ""}`}
        onClick={() => {
          if (!editingPath) {
            setPathDraft(currentPath);
            setEditingPath(true);
            requestAnimationFrame(() => {
              pathInputRef.current?.focus();
              pathInputRef.current?.select();
            });
          }
        }}
      >
        {editingPath ? (
          <input
            ref={pathInputRef}
            className="ruri-path-input"
            value={pathDraft}
            onChange={(e) => setPathDraft(e.target.value)}
            onBlur={commitPath}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitPath();
              if (e.key === "Escape") {
                setPathDraft(currentPath);
                setEditingPath(false);
              }
            }}
            spellCheck={false}
          />
        ) : (
          <div className="ruri-breadcrumbs">
            <HardDrive size={13} className="ruri-path-lead-icon" />
            {segments.map((seg, idx) => (
              <span key={seg.path} className="ruri-crumb-group">
                {idx > 0 && <ChevronRight size={12} className="ruri-crumb-sep" />}
                <button
                  type="button"
                  className={`ruri-crumb-btn ${idx === segments.length - 1 ? "is-current" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onNavigate(seg.path);
                  }}
                >
                  {seg.label}
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="ruri-searchbox">
        <Search size={13} className="ruri-search-icon" />
        <input
          ref={searchInputRef}
          type="text"
          className="ruri-search-input"
          placeholder="当前目录筛选 (Ctrl+F)"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
        />
        {searchQuery && (
          <button
            type="button"
            className="ruri-search-clear"
            onClick={() => onSearchChange("")}
            aria-label="清空筛选"
          >
            <X size={12} />
          </button>
        )}
      </div>

      <div className="ruri-toolbar-actions">
        <button
          type="button"
          className="ruri-icon-btn"
          onClick={onNewFolder}
          disabled={isRecycleBin(currentPath)}
          title="新建文件夹 (Ctrl+Shift+N)"
          aria-label="新建文件夹"
        >
          <FolderPlus size={15} />
        </button>

        <button
          type="button"
          className={`ruri-icon-btn ${showHidden ? "is-active" : ""}`}
          onClick={onToggleHidden}
          title={showHidden ? "隐藏系统/隐藏文件" : "显示隐藏文件"}
          aria-label="切换隐藏文件显示"
        >
          {showHidden ? <Eye size={15} /> : <EyeOff size={15} />}
        </button>

        <div className="ruri-sort-wrapper" ref={sortMenuRef}
          onBlur={e => {
            if (!e.currentTarget.contains(e.relatedTarget)) setSortOpen(false);
          }}
          onKeyDown={e => {
            if (e.key === "Enter" || e.key === " ") e.stopPropagation();
            if (sortOpen && e.key === "Escape") {
              e.stopPropagation();
              setSortOpen(false);
              sortMenuRef.current?.querySelector("button")?.focus();
            }
          }}>
          <button
            type="button"
            className={`ruri-icon-btn ${sortOpen ? "is-active" : ""}`}
            onClick={() => setSortOpen((v) => !v)}
            title="排序方式"
            aria-label="排序方式"
            aria-expanded={sortOpen}
          >
            {sort.direction === "asc" ? (
              <ArrowDownAZ size={15} />
            ) : (
              <ArrowUpZA size={15} />
            )}
          </button>
          {sortOpen && (
            <div className="ruri-popover-menu">
              <div className="ruri-popover-title">排序字段</div>
              {SORT_OPTIONS.map((opt) => (
                <button
                  key={opt.field}
                  type="button"
                  className={`ruri-popover-item ${sort.field === opt.field ? "is-selected" : ""}`}
                  onClick={() => {
                    onSortChange({
                      field: opt.field,
                      direction:
                        sort.field === opt.field
                          ? sort.direction === "asc"
                            ? "desc"
                            : "asc"
                          : "asc",
                    });
                    setSortOpen(false);
                  }}
                >
                  <span>{opt.label}</span>
                  {sort.field === opt.field && (
                    <span className="ruri-popover-badge">
                      {sort.direction === "asc" ? "升序" : "降序"}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="ruri-segmented" role="group" aria-label="视图模式">
          <button
            type="button"
            className={`ruri-seg-btn ${viewMode === "details" ? "is-active" : ""}`}
            onClick={() => onViewModeChange("details")}
            title="详细列表"
            aria-label="详细列表"
          >
            <LayoutList size={14} />
          </button>
          <button
            type="button"
            className={`ruri-seg-btn ${viewMode === "grid" ? "is-active" : ""}`}
            onClick={() => onViewModeChange("grid")}
            title="缩略图网格"
            aria-label="缩略图网格"
          >
            <LayoutGrid size={14} />
          </button>
          <button
            type="button"
            className={`ruri-seg-btn ${viewMode === "compact" ? "is-active" : ""}`}
            onClick={() => onViewModeChange("compact")}
            title="紧凑多列"
            aria-label="紧凑多列"
          >
            <Columns3 size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
