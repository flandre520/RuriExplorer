import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AppWindow, ArrowDownAZ, Check, ChevronRight, ClipboardPaste,
  Code2, Copy, ExternalLink, FilePlus2, FileText, FolderCog, FolderOpen,
  FolderPlus, GitBranch, GitFork, History, Image, Info, LayoutGrid, Link2,
  ListFilter, Monitor, Pencil, Pin, PinOff, RefreshCw, Scissors, Share2,
  SlidersHorizontal, SquareTerminal, Terminal, Trash2, Undo2, PanelsTopLeft,
} from "lucide-react";
import type { FileEntry, FileOperationResult, QuickAccessItem, SortField } from "@/types/explorer";
import { pathKey } from "@/services/folderRequests";
import { isRecycleBin } from "@/utils/format";
import type { ViewSettings } from "@/services/preferences";
import { MenuEditor, readLayout, type MenuAction, type MenuScope } from "./MenuEditor";

export interface ContextMenuState {
  x: number;
  y: number;
  target: FileEntry | null;
  sidebar?: QuickAccessItem | { path: string; drive: true } | "heading";
}

interface ContextMenuProps {
  menu: ContextMenuState;
  native: boolean;
  autoRename: boolean;
  qqOnly: boolean;
  paths: string[];
  quickAccess: QuickAccessItem[];
  onPin: (path: string, pinned: boolean) => void;
  pinBusy: boolean;
  onRefreshQuick: () => void;
  onNavigate: (path: string) => void;
  onOpenTab: (path: string) => void;
  view: ViewSettings;
  onViewChange: (changes: Partial<ViewSettings>) => void;
  previewOpen: boolean;
  onTogglePreview: () => void;
  onRefresh: () => void;
  onUndo?: () => void;
  onError: (err: unknown) => void;
  pasteSource: () => Promise<"local" | "system" | null>;
  onClose: () => void;
  onOpen: (entry: FileEntry) => void;
  onOpenDefault: (entry: FileEntry) => void;
  onOpenTerminal: (path: string) => void;
  onCopyPath: (path: string) => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onShellPaste: (result: FileOperationResult, destination: string) => void;
  onRename: (entry: FileEntry) => void;
  onDelete: () => void;
  deleting: boolean;
  onNewFolder: () => void;
  onNewText: () => void;
  onUseAsWallpaper: (entry: FileEntry) => void;
}

const fields: [SortField, string][] = [
  ["name", "名称"], ["modifiedAt", "修改日期"], ["kind", "类型"], ["size", "大小"],
];
const tools = [
  ["AnyCode", "使用 Visual Studio 打开", Code2],
  ["git_gui", "Git GUI Here", GitBranch],
  ["git_shell", "Git Bash Here", SquareTerminal],
  ["UGit", "Open with UGit", GitFork],
  ["UGitGitBash", "Open Git Bash (UGit) Here", Terminal],
  ["UGitShowLog", "Show log in UGit", History],
] as const;

let installed: string[] | undefined;

export function ContextMenu(props: ContextMenuProps) {
  const { menu, paths, native, view, onViewChange, onError, onClose } = props;
  const entry = menu.target;
  const scope: MenuScope = !entry ? "background" : entry.isDir ? "folder" : "file";
  const [programs, setPrograms] = useState(installed ?? []);
  const [canPaste, setCanPaste] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (menu.sidebar) return;
    if (native && !installed) {
      void invoke<string[]>("explorer_tools").then(list => {
        installed = list;
        setPrograms(list);
      }).catch(onError);
    }
    if (!entry || entry.isDir) void props.pasteSource().then(source => setCanPaste(!!source)).catch(onError);
  }, [native, props.pasteSource, entry, menu.sidebar, onError]);

  const shell = (action: string) => () => {
    const autoRename = action === "system" && props.autoRename &&
      (!entry || (entry.isDir && paths.length === 1));
    void invoke<FileOperationResult | null>("explorer_action", { paths, background: !entry && !menu.sidebar,
      action, autoRename: autoRename && !props.qqOnly,
      ...(autoRename && props.qqOnly ? { qqImagesOnly: true } : {}) })
      .then(result => {
        if (action === "system") props.onRefreshQuick();
        if (action === "system" && result?.affectedPaths) props.onShellPaste(result, paths[0]);
      }).catch(onError);
  };
  const actions: MenuAction[] = [];
  const add = (item: MenuAction) => actions.push(item);
  const addAnalysis = () => {
    if (!native || !paths.length || isRecycleBin(paths[0])) return;
    add({ id: "disk-usage", label: "分析磁盘占用", icon: PanelsTopLeft, section: "tools",
      disabled: paths.length !== 1,
      run: () => void invoke("open_disk_analysis", { path: paths[0] }).catch(onError) });
  };
  const addPin = () => {
    if (!native || paths.length !== 1 || isRecycleBin(paths[0])) return;
    const pinned = props.quickAccess.some(item => item.pinned && pathKey(item.path) === pathKey(paths[0]));
    add({ id: pinned ? "unpin" : "pin", section: "open", icon: pinned ? PinOff : Pin,
      label: pinned ? "从快速访问取消固定" : "固定到快速访问",
      disabled: props.pinBusy, run: () => props.onPin(paths[0], !pinned) });
  };
  const newFolder = { id: "folder", label: "新建文件夹", icon: FolderPlus, section: "browse", run: props.onNewFolder };
  const paste = { id: "paste", label: entry ? "粘贴到此处" : "粘贴", icon: ClipboardPaste,
    section: "edit", shortcut: "Ctrl+V", disabled: !canPaste, run: props.onPaste };
  const terminal = { id: "terminal", label: "在终端中打开", icon: Terminal, section: "tools",
    run: () => props.onOpenTerminal(entry?.path ?? paths[0]) };
  const choice = (id: string, label: string, checked: boolean, run: () => void, section = "field"): MenuAction =>
    ({ id, label, icon: Check, checked, run, section });

  if (menu.sidebar) {
    const path = paths[0];
    const folder = menu.sidebar !== "heading";
    if (folder) {
      add({ id: "open", label: "打开", icon: FolderOpen, section: "open", run: () => props.onNavigate(path) });
      add({ id: "tab", label: "在新页签中打开", icon: AppWindow, section: "open", run: () => props.onOpenTab(path) });
    }
    const drive = menu.sidebar !== "heading" && "drive" in menu.sidebar;
    if (!drive) addPin();
    if (folder && !isRecycleBin(path)) {
      add({ id: "path", label: "复制路径", icon: Link2, section: "edit", run: () => props.onCopyPath(path) });
      addAnalysis();
      add(terminal);
      if (native) add({ id: "properties", label: "属性", icon: Info, section: "tools", run: shell("properties") });
    }
    if (!drive) add({ id: "refresh", label: "刷新快速访问", icon: RefreshCw, section: "refresh", run: props.onRefreshQuick });
    return <Popup items={actions} menu={menu} onClose={onClose} />;
  }

  if (!entry) {
    add({ ...newFolder, shortcut: "Ctrl+Shift+N" });
    addPin();
    add({ id: "view", label: "查看", icon: LayoutGrid, section: "browse", children: [
      choice("large", "大图标", view.viewMode === "grid" && view.gridScale >= 184,
        () => onViewChange({ viewMode: "grid", gridScale: 200 })),
      choice("grid", "缩略图网格", view.viewMode === "grid" && view.gridScale < 184,
        () => onViewChange({ viewMode: "grid", gridScale: 152 })),
      choice("details", "详细列表", view.viewMode === "details", () => onViewChange({ viewMode: "details" })),
      choice("compact", "紧凑多列", view.viewMode === "compact", () => onViewChange({ viewMode: "compact" })),
      { ...choice("preview", "预览面板", props.previewOpen, props.onTogglePreview, "panel"), shortcut: "Space" },
      choice("hidden", "显示隐藏项目", view.showHidden, () => onViewChange({ showHidden: !view.showHidden }), "panel"),
    ] });
    add({ id: "sort", label: "排序方式", icon: ArrowDownAZ, section: "browse", children: [
      ...fields.map(([field, label]) => choice(field, label, view.sort.field === field,
        () => onViewChange({ sort: { ...view.sort, field } }))),
      choice("asc", "升序", view.sort.direction === "asc",
        () => onViewChange({ sort: { ...view.sort, direction: "asc" } }), "order"),
      choice("desc", "降序", view.sort.direction === "desc",
        () => onViewChange({ sort: { ...view.sort, direction: "desc" } }), "order"),
    ] });
    add({ id: "group", label: "分组依据", icon: ListFilter, section: "browse", children: [
      choice("none", "无分组", view.group === "none", () => onViewChange({ group: "none" }), "clear"),
      ...fields.map(([group, label]) => choice(group, label, view.group === group, () => onViewChange({ group }))),
    ] });
    add({ id: "refresh", label: "刷新", icon: RefreshCw, shortcut: "F5", section: "browse", run: props.onRefresh });
    if (native) add({ id: "customize", label: "自定义文件夹…", icon: FolderCog, section: "edit", run: shell("customize") });
    add(paste);
    addAnalysis();
    add(terminal);
    if (native) {
      for (const [id, label, icon] of tools) {
        add({ id, label, icon, section: "tools", unavailable: !programs.includes(id), run: shell(id) });
      }
    }
    add({ id: "undo", label: "撤销重命名", icon: Undo2, section: "actions", shortcut: "Ctrl+Z",
      disabled: !props.onUndo, run: props.onUndo });
    if (native) add({ id: "sharing", label: "授予访问权限…", icon: Share2, section: "actions", run: shell("sharing") });
    add({ id: "new", label: "新建", icon: FilePlus2, section: "actions", children: [
      { ...newFolder, label: "文件夹" },
      { id: "text", label: "文本文档", icon: FileText, section: "browse", run: props.onNewText },
      ...(native ? [{ id: "templates", label: "Windows 新建菜单…", icon: Monitor, section: "shell", run: shell("new") }] : []),
    ] });
  } else {
    const single = paths.length === 1;
    add({ id: "open", label: entry.isDir ? "打开文件夹" : "预览 / 打开", icon: FolderOpen, section: "open",
      disabled: !single, run: () => props.onOpen(entry) });
    if (entry.isDir) addPin();
    if (!entry.isDir) {
      add({ id: "default", label: "使用默认程序打开", icon: ExternalLink, section: "open",
        disabled: !single, run: () => props.onOpenDefault(entry) });
      add({ id: "wallpaper", label: "设为皮肤背景壁纸", icon: Image, section: "open",
        unavailable: entry.kind !== "image" || !entry.thumbnailUrl, disabled: !single, run: () => props.onUseAsWallpaper(entry) });
    }
    add({ id: "copy", label: "复制", icon: Copy, section: "edit", shortcut: "Ctrl+C", run: props.onCopy });
    add({ id: "cut", label: "剪切", icon: Scissors, section: "edit", shortcut: "Ctrl+X", run: props.onCut });
    if (entry.isDir) add({ ...paste, disabled: !single || paste.disabled });
    add({ id: "rename", label: "重命名", icon: Pencil, section: "edit", shortcut: "F2",
      disabled: !single, run: () => props.onRename(entry) });
    add({ id: "path", label: "复制路径", icon: Link2, section: "edit", run: () => props.onCopyPath(paths.join("\r\n")) });
    if (entry.isDir) {
      addAnalysis();
      add({ ...terminal, disabled: !single });
    }
    add({ id: "delete", label: "删除到回收站", icon: Trash2, section: "actions", shortcut: "Del",
      disabled: props.deleting, run: props.onDelete });
  }

  if (native) {
    add({ id: "properties", label: "属性", icon: Info, section: "shell", run: shell("properties") });
    add({ id: "system", label: "Windows 原生菜单…", icon: Monitor, section: "shell", run: shell("system") });
  }

  if (editing) return <MenuEditor scope={scope} actions={actions} native={native} onClose={onClose} />;
  const items: MenuAction[] = [];
  for (const row of readLayout(scope, actions)) {
    if (row.hidden) continue;
    const item = actions.find(action => action.id === row.id);
    if (item && !item.unavailable) items.push({ ...item, label: row.name || item.label });
    if (row.program && native) {
      items.push({ id: row.id, label: row.name || row.program.split(/[\\/]/).pop()!, icon: AppWindow, section: "custom",
        run: () => void invoke("open_menu_program", { program: row.program, paths }).catch(onError) });
    }
  }
  items.push({ id: "settings", label: "自定义右键菜单…", icon: SlidersHorizontal, section: "settings", run: () => setEditing(true) });
  return <Popup items={items} menu={menu} onClose={onClose} />;
}

export function Popup({ items, menu, onClose, heading }: {
  items: MenuAction[]; menu: Pick<ContextMenuState, "x" | "y">; onClose: () => void; heading?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const child = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLButtonElement | null>(null);
  const [opened, setOpened] = useState("");
  const children = items.find(item => item.id === opened)?.children;

  useEffect(() => {
    const outside = (event: MouseEvent) => {
      if (!container.current?.contains(event.target as Node)) onClose();
    };
    window.addEventListener("mousedown", outside);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("mousedown", outside);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  useLayoutEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    const place = (node: HTMLElement, x: number, y: number) => {
      node.style.left = Math.max(6, Math.min(x, innerWidth - node.offsetWidth - 6)) + "px";
      node.style.top = Math.max(6, Math.min(y, innerHeight - node.offsetHeight - 6)) + "px";
    };
    const main = root.current!;
    place(main, menu.x, menu.y);
    if (child.current && anchor.current) {
      const box = anchor.current.getBoundingClientRect();
      const parent = main.getBoundingClientRect();
      const x = parent.right + child.current.offsetWidth + 6 < innerWidth
        ? parent.right - 2 : parent.left - child.current.offsetWidth + 2;
      place(child.current, x, box.top - 5);
    }
  }, [menu, items, children]);

  const panel = (list: MenuAction[], nested = false) => (
    <div ref={nested ? child : root} className={"ruri-context-menu" + (nested ? " is-submenu" : "")}
      role="menu" tabIndex={-1} onScroll={() => {
        // A short viewport can scroll the item into view just as its submenu opens.
        if (!nested && !anchor.current?.matches(":hover, :focus")) setOpened("");
      }}
      onKeyDown={e => {
        const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === "Escape" || (nested && e.key === "ArrowLeft")) {
          if (!opened) onClose();
          else { setOpened(""); anchor.current?.focus(); }
        } else if (e.key === "ArrowRight" && !nested && buttons[current]?.getAttribute("aria-haspopup")) {
          buttons[current].click();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Tab") {
          const down = e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey);
          const next = current < 0 ? (down ? 0 : buttons.length - 1) : (current + (down ? 1 : -1) + buttons.length) % buttons.length;
          if (!nested) setOpened("");
          buttons[next]?.focus();
        } else return;
        e.preventDefault();
      }}>
      {!nested && heading && <div className="ruri-ctx-heading" title={heading}>{heading}</div>}
      {list.map((action, i) => {
        const Icon = action.icon;
        const checked = action.checked;
        const expanded = action.id === opened;
        const open = (button: HTMLButtonElement) => {
          if (nested) return;
          anchor.current = button;
          setOpened(action.children ? action.id : "");
        };
        return <button type="button" key={action.id} disabled={action.disabled}
          role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
          aria-checked={checked} aria-haspopup={action.children ? "menu" : undefined}
          aria-expanded={action.children ? expanded : undefined}
          className={"ruri-ctx-item" + (expanded ? " is-expanded" : "") +
            (action.id === "delete" ? " is-danger" : "") + (i && action.section !== list[i-1].section ? " is-separated" : "")}
          onMouseEnter={e => open(e.currentTarget)}
          onClick={e => {
            if (action.children) {
              open(e.currentTarget);
              if (e.detail === 0) requestAnimationFrame(() => child.current?.querySelector("button")?.focus());
              return;
            }
            if (action.id !== "settings") onClose();
            action.run?.();
          }}>
          <Icon size={15} style={checked === false ? { visibility: "hidden" } : undefined}/>
          <span>{action.label}</span>
          {action.shortcut && <kbd>{action.shortcut}</kbd>}
          {action.children && <ChevronRight size={13}/>}
        </button>;
      })}
    </div>
  );
  return <div ref={container} onContextMenu={e => e.preventDefault()}>
    {panel(items)}
    {children && panel(children, true)}
  </div>;
}
