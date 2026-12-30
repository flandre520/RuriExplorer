import { Fragment, memo, useLayoutEffect, useRef } from "react";
import { revealDetail, type DetailsLayout } from "@/utils/detailsLayout";
import { useDetailsWindow } from "./useDetailsWindow";
import type { FileGroup } from "@/utils/groupEntries";
import { ArrowDown, ArrowUp, FolderOpen, SearchX } from "lucide-react";
import type { FileEntry, SortConfig, SortField, ViewMode } from "@/types/explorer";
import { formatBytes, formatDateTime, formatKindLabel } from "@/utils/format";
import { FileNameJump } from "./FileNameJump";
import { beginBoxSelection, canStartBox } from "@/utils/boxSelection";
import { EntryIcon, GridThumbnail, hasShellIcon } from "./GridThumbnail";
import type { IFileSystemService } from "@/services/fsService";

export interface RenameTarget {
  path: string;
  selectStem?: boolean;
}

interface FileViewportProps {
  scroller: React.RefObject<HTMLDivElement | null>;
  details: React.RefObject<DetailsLayout | null>;
  scrollTop: React.RefObject<number>;
  revealSelection: React.RefObject<boolean>;
  fs: IFileSystemService;
  showHidden: boolean;
  recycleBin: boolean;
  entries: FileEntry[];
  firstSelectedIndex: number;
  editing: number;
  groups: FileGroup[];
  viewMode: ViewMode;
  gridScale: number;
  sort: SortConfig;
  selectedPaths: Set<string>;
  cutPaths: Set<string>;
  renameTarget: RenameTarget | null;
  searchQuery: string;
  loading: boolean;
  error: string | null;
  onSelect: (entry: FileEntry, event: React.MouseEvent) => void;
  onDragFiles: (entry: FileEntry) => void;
  onBoxSelect: (paths: Set<string>) => void;
  onJump: (entry: FileEntry) => void;
  onClearSelection: () => void;
  onOpen: (entry: FileEntry) => void;
  onSortChange: (sort: SortConfig) => void;
  onContextMenu: (event: React.MouseEvent, entry: FileEntry | null) => void;
  onCommitRename: (entry: FileEntry, nextName: string) => void;
  onCancelRename: () => void;
}

function fileName(entry: FileEntry) {
  return <span className="ruri-file-name" title={entry.originalPath ?? entry.name}>{entry.name}</span>;
}

// Delegate events to the list so unchanged rows keep stable props during
// selection changes and while the scroll window moves by a few rows.
const DetailRow = memo(function DetailRow({ entry, fs, top, index, count, selected, cut, editor }: {
  entry: FileEntry;
  fs: IFileSystemService;
  top: number;
  index: number;
  count: number;
  selected: boolean;
  cut: boolean;
  editor: React.ReactNode;
}) {
  return (
    <div
      style={{ top }}
      role="option"
      aria-posinset={index + 1}
      aria-setsize={count}
      aria-selected={selected}
      className={`ruri-file-row ${selected ? "is-selected" : ""} ${entry.isHidden ? "is-hidden" : ""} ${cut ? "is-cut" : ""}`}
      data-drop-path={entry.isDir ? entry.path : undefined}
    >
      <div className="ruri-cell is-name">
        <EntryIcon entry={entry} fs={fs} size={17} />
        {editor ?? fileName(entry)}
      </div>
      <div className="ruri-cell is-date">{formatDateTime(entry.modifiedAt)}</div>
      <div className="ruri-cell is-type">{formatKindLabel(entry.kind, entry.extension)}</div>
      <div className="ruri-cell is-size">
        {entry.isDir ? entry.childCount != null ? `${entry.childCount} 项` : "—" : formatBytes(entry.size)}
      </div>
    </div>
  );
});

export function FileViewport({
  scroller,
  details,
  scrollTop,
  revealSelection,
  fs,
  showHidden,
  recycleBin,
  entries,
  firstSelectedIndex,
  editing,
  groups,
  viewMode,
  gridScale,
  sort,
  selectedPaths,
  cutPaths,
  renameTarget,
  searchQuery,
  loading,
  error,
  onSelect,
  onDragFiles,
  onBoxSelect,
  onJump,
  onClearSelection,
  onOpen,
  onSortChange,
  onContextMenu,
  onCommitRename,
  onCancelRename,
}: FileViewportProps) {
  const jumpInputRef = useRef<HTMLInputElement>(null);
  const pressed = useRef<{ id: number; x: number; y: number; entry: FileEntry } | null>(null);
  const dragged = useRef(false);
  const cancelBox = useRef<(() => void) | undefined>(undefined);
  const virtual = viewMode === "details" && !error && entries.length > 0;
  const { layout, indices, setScroll } = useDetailsWindow(scroller, details, groups, virtual, editing);
  const measuring = virtual && !layout;
  useLayoutEffect(() => () => {
    cancelBox.current?.();
    cancelBox.current = undefined;
  }, [entries, selectedPaths, viewMode, gridScale, layout]);

  function prepareBox(e: React.PointerEvent<HTMLDivElement>) {
    const list = e.currentTarget;
    if (e.button !== 0 || e.pointerType !== "mouse" || renameTarget || !entries.length ||
        !canStartBox(e.target as Element) || e.clientX >= list.getBoundingClientRect().left + list.clientWidth) return;
    cancelBox.current?.();
    cancelBox.current = beginBoxSelection(list, e.nativeEvent, entries, selectedPaths, () => {
      dragged.current = true;
      jumpInputRef.current?.focus({ preventScroll: true });
    }, onBoxSelect, layout);
  }

  function detailAt(event: React.SyntheticEvent) {
    const row = (event.target as Element).closest("[aria-posinset]");
    return row ? entries[Number(row.ariaPosInSet) - 1] : undefined;
  }

  function prepareDrag(e: React.PointerEvent<HTMLElement>, entry: FileEntry) {
    if (fs.backendKind !== "tauri" || recycleBin || renameTarget || e.button !== 0 ||
        e.pointerType !== "mouse" || canStartBox(e.target as Element) ||
        (e.target as Element).closest("input, button")) return;
    pressed.current = { id: e.pointerId, x: e.clientX, y: e.clientY, entry };
    (e.target as Element).closest('[role="option"]')?.setPointerCapture(e.pointerId);
  }

  function startDrag(e: React.PointerEvent) {
    const down = pressed.current;
    if (!down || down.id !== e.pointerId || !(e.buttons & 1)) return;
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) return;
    pressed.current = null;
    dragged.current = true;
    // Hand the pointer to the Windows drag loop only after a real drag.
    (e.target as Element).releasePointerCapture(e.pointerId);
    onDragFiles(down.entry);
  }

  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node || measuring) return;
    node.scrollTop = scrollTop.current;
  }, [scroller, scrollTop, error, measuring]);

  useLayoutEffect(() => {
    const list = scroller.current;
    if (!list || measuring) return;
    // Consume the request once. Watchers and tab switches preserve user scrolling.
    if (revealSelection.current && !loading) {
      revealSelection.current = false;
      if (layout) {
        if (firstSelectedIndex >= 0) revealDetail(list, layout, firstSelectedIndex, true);
      } else {
        list.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
          ?.scrollIntoView({ block: "center", inline: "nearest" });
      }
    }
    if (layout && editing >= 0) revealDetail(list, layout, editing);
    // Sync programmatic jumps before paint, including a shorter filtered list.
    scrollTop.current = list.scrollTop;
    if (layout) setScroll(list.scrollTop);
  }, [entries, selectedPaths, firstSelectedIndex, loading, revealSelection, scroller, measuring, layout, editing, setScroll, scrollTop]);

  const toggleSort = (field: SortField) => {
    onSortChange({
      field,
      direction:
        sort.field === field && sort.direction === "asc" ? "desc" : "asc",
    });
  };

  const renderSortCaret = (field: SortField) => {
    if (sort.field !== field) return null;
    return sort.direction === "asc" ? (
      <ArrowUp size={12} className="ruri-sort-caret" />
    ) : (
      <ArrowDown size={12} className="ruri-sort-caret" />
    );
  };

  const renderNameCell = (entry: FileEntry) => {
    if (renameTarget?.path === entry.path) {
      const dot = entry.isDir ? -1 : entry.name.lastIndexOf(".");
      const caret = dot > 0 && dot < entry.name.length - 1 ? dot : entry.name.length;
      return (
        <input
          className="ruri-inline-rename"
          autoFocus
          defaultValue={entry.name}
          onFocus={e => e.currentTarget.setSelectionRange(renameTarget.selectStem ? 0 : caret, caret)}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onBlur={e => onCommitRename(entry, e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") {
              e.preventDefault();
              onCommitRename(entry, e.currentTarget.value);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onCancelRename();
            }
          }}
        />
      );
    }
    return fileName(entry);
  };

  if (error) {
    return (
      <section className="ruri-viewport">
        <div className="ruri-empty-state">
          <SearchX size={36} strokeWidth={1.4} />
          <div className="ruri-empty-title">无法读取目录</div>
          <div className="ruri-empty-desc">{error}</div>
        </div>
      </section>
    );
  }

  return (
    <section
      className="ruri-viewport"
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('[role="option"],button,input')) {
          onClearSelection();
        }
      }}
      onContextMenu={(e) => {
        if (!(e.target as HTMLElement).closest('input')) {
          e.preventDefault();
          onContextMenu(e, null);
        }
      }}
    >
      {viewMode === "details" && (
        <div className="ruri-details-header">
          <button
            type="button"
            className="ruri-col-head is-name"
            onClick={() => toggleSort("name")}
          >
            <span>名称</span>
            {renderSortCaret("name")}
          </button>
          <button
            type="button"
            className="ruri-col-head is-date"
            onClick={() => toggleSort("modifiedAt")}
          >
            <span>{recycleBin ? "删除日期" : "修改日期"}</span>
            {renderSortCaret("modifiedAt")}
          </button>
          <button
            type="button"
            className="ruri-col-head is-type"
            onClick={() => toggleSort("kind")}
          >
            <span>类型</span>
            {renderSortCaret("kind")}
          </button>
          <button
            type="button"
            className="ruri-col-head is-size"
            onClick={() => toggleSort("size")}
          >
            <span>大小</span>
            {renderSortCaret("size")}
          </button>
        </div>
      )}

      <div
        className="ruri-viewport-scroll"
        ref={scroller}
        tabIndex={-1}
        onScroll={e => {
          // During unmount the toolbar may already be gone, changing the scroll limit.
          scrollTop.current = e.currentTarget.scrollTop;
          if (layout) setScroll(scrollTop.current);
        }}
        onPointerDownCapture={() => { dragged.current = false; }}
        onPointerDown={prepareBox}
        onPointerMove={startDrag}
        onLostPointerCapture={() => { pressed.current = null; }}
        onDragStart={e => e.preventDefault()}
        onFocus={e => {
          if (e.target === e.currentTarget) jumpInputRef.current?.focus({ preventScroll: true });
        }}
        onClickCapture={e => {
          if (dragged.current && e.detail > 0) {
            e.stopPropagation();
            return;
          }
          if (!(e.target as HTMLElement).closest("input, button, textarea, [contenteditable]")) {
            jumpInputRef.current?.focus({ preventScroll: true });
          }
        }}
      >
        {!loading && entries.length === 0 ? (
          <div className="ruri-empty-state">
            {searchQuery ? (
              <>
                <SearchX size={36} strokeWidth={1.4} />
                <div className="ruri-empty-title">没有匹配 “{searchQuery}” 的项目</div>
                <div className="ruri-empty-desc">尝试缩短关键词或清空筛选条件</div>
              </>
            ) : (
              <>
                <FolderOpen size={36} strokeWidth={1.4} />
                <div className="ruri-empty-title">{recycleBin ? "回收站为空" : "此文件夹为空"}</div>
                <div className="ruri-empty-desc">{recycleBin ? "按 F5 刷新回收站" : "右键点击空白处可新建文件夹或粘贴内容"}</div>
              </>
            )}
          </div>
        ) : viewMode === "details" ? (
          <div className="ruri-details-list" role="listbox" aria-multiselectable="true"
            style={{ height: layout?.height }}
            onPointerDown={e => {
              const entry = detailAt(e);
              if (entry) prepareDrag(e, entry);
            }}
            onClick={e => {
              const entry = detailAt(e);
              if (entry) onSelect(entry, e);
            }}
            onDoubleClick={e => {
              const entry = detailAt(e);
              if (entry) onOpen(entry);
            }}
            onContextMenu={e => {
              const entry = detailAt(e);
              if (!entry) return;
              e.preventDefault();
              e.stopPropagation();
              onContextMenu(e, entry);
            }}
          >
            {virtual && indices.map((index, i) => {
              const entry = entries[index];
              const section = layout?.sectionAt(index);
              const group = section?.group ?? groups[0];
              const heading = group.label && (!i || index === section?.start);
              return (
                <Fragment key={entry.id}>
                  {heading && <div className="ruri-file-group"
                    style={{ top: layout && section ? section.top - layout.inset - layout.heading : 0 }}>
                    {group.label}<span>{group.entries.length}</span>
                  </div>}
                  <DetailRow entry={entry} fs={fs} index={index} count={entries.length}
                    top={layout ? layout.top(index) - layout.inset : 0}
                    selected={selectedPaths.has(entry.path)} cut={cutPaths.has(entry.path)}
                    editor={index === editing ? renderNameCell(entry) : null} />
                </Fragment>
              );
            })}
          </div>
        ) : groups.map(({ label, entries }) => (
          <Fragment key={label}>
            {label && <div className="ruri-file-group">{label}<span>{entries.length}</span></div>}
            {viewMode === "grid" ? (
              <div
                className="ruri-grid-list"
                style={{
                  gridTemplateColumns: `repeat(auto-fill, minmax(${gridScale}px, 1fr))`,
                }}
                role="listbox"
                aria-multiselectable="true"
              >
                {entries.map((entry) => {
                  const selected = selectedPaths.has(entry.path);
                  const isCut = cutPaths.has(entry.path);
                  return (
                    <div
                      key={entry.id}
                      role="option"
                      aria-selected={selected}
                      className={`ruri-grid-card ${selected ? "is-selected" : ""} ${entry.isHidden ? "is-hidden" : ""} ${isCut ? "is-cut" : ""}`}
                      data-drop-path={entry.isDir ? entry.path : undefined}
                      onPointerDown={e => prepareDrag(e, entry)}
                      onClick={(e) => onSelect(entry, e)}
                      onDoubleClick={() => onOpen(entry)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onContextMenu(e, entry);
                      }}
                    >
                      <div className="ruri-grid-thumb">
                        {!recycleBin && (entry.isDir || entry.thumbnailUrl) ? (
                          <GridThumbnail entry={entry} fs={fs} showHidden={showHidden}
                            size={Math.round(gridScale * 0.3)} />
                        ) : (
                          <div className="ruri-grid-icon-wrap">
                            <EntryIcon entry={entry} fs={fs} size={Math.round(gridScale * (hasShellIcon(entry) ? 0.44 : 0.3))} />
                            {entry.extension && !hasShellIcon(entry) && (
                              <span className="ruri-grid-ext">
                                {entry.extension.toUpperCase()}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="ruri-grid-caption">
                        {renderNameCell(entry)}
                        <span className="ruri-grid-sub">
                          {entry.isDir
                            ? entry.childCount != null
                              ? `${entry.childCount} 项`
                              : "文件夹"
                            : formatBytes(entry.size)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="ruri-compact-list" role="listbox" aria-multiselectable="true">
                {entries.map((entry) => {
                  const selected = selectedPaths.has(entry.path);
                  const isCut = cutPaths.has(entry.path);
                  return (
                    <div
                      key={entry.id}
                      role="option"
                      aria-selected={selected}
                      className={`ruri-compact-item ${selected ? "is-selected" : ""} ${entry.isHidden ? "is-hidden" : ""} ${isCut ? "is-cut" : ""}`}
                      data-drop-path={entry.isDir ? entry.path : undefined}
                      onPointerDown={e => prepareDrag(e, entry)}
                      onClick={(e) => onSelect(entry, e)}
                      onDoubleClick={() => onOpen(entry)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onContextMenu(e, entry);
                      }}
                    >
                      <EntryIcon entry={entry} fs={fs} size={16} />
                      {renderNameCell(entry)}
                    </div>
                  );
                })}
              </div>
            )}
          </Fragment>
        ))}
      </div>
      <FileNameJump inputRef={jumpInputRef} listRef={scroller} layout={layout}
        entries={entries} current={firstSelectedIndex} selectedPaths={selectedPaths} onJump={onJump} />
    </section>
  );
}
