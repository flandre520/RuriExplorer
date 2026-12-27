import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowDown, ArrowUp, AppWindow, Plus, RotateCcw, SlidersHorizontal, Trash2, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type MenuScope = "background" | "folder" | "file";
export interface MenuAction {
  id: string;
  label: string;
  icon: LucideIcon;
  section: string;
  shortcut?: string;
  disabled?: boolean;
  unavailable?: boolean;
  checked?: boolean;
  run?: () => void;
  children?: MenuAction[];
}
export interface Preference {
  id: string;
  name?: string;
  hidden?: boolean;
  program?: string;
}

const key = (scope: MenuScope) => "ruri-explorer.menu.v1." + scope;
const scopeLabel = { background: "文件夹空白处", folder: "文件夹", file: "文件" };

export function readLayout(scope: MenuScope, actions: MenuAction[]): Preference[] {
  const missing = new Set(actions.map(item => item.id));
  const result: Preference[] = [];
  try {
    const saved: Preference[] = JSON.parse(localStorage.getItem(key(scope)) ?? "[]");
    if (Array.isArray(saved)) {
      for (const item of saved) {
        if (typeof item?.id !== "string" || result.some(row => row.id === item.id)) continue;
        const name = typeof item.name === "string" ? item.name.trim() : "";
        const hidden = item.hidden === true;
        if (missing.delete(item.id)) result.push({ id: item.id, name, hidden });
        else if (item.id.startsWith("app-") && typeof item.program === "string" && /\.exe$/i.test(item.program)) {
          result.push({ id: item.id, name, hidden, program: item.program });
        }
      }
    }
  } catch {
    // A malformed preference must not make the menu inaccessible.
  }
  return [...result, ...Array.from(missing, id => ({ id }))];
}

interface Props {
  scope: MenuScope;
  actions: MenuAction[];
  native: boolean;
  onClose: () => void;
}

export function MenuEditor({ scope, actions, native, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState(() => readLayout(scope, actions));
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  const edit = (index: number, patch: Partial<Preference>) => {
    setRows(prev => prev.map((row, i) => i === index ? { ...row, ...patch } : row));
  };
  const move = (index: number, step: number) => {
    const next = [...rows];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    setRows(next);
  };
  const addProgram = async () => {
    setPicking(true);
    try {
      const program = await invoke<string | null>("choose_menu_program");
      if (program) {
        const name = program.split(/[\\/]/).pop()!.replace(/\.exe$/i, "");
        setRows(prev => [...prev, { id: "app-" + crypto.randomUUID(), name, program }]);
        requestAnimationFrame(() => dialog.current?.querySelector<HTMLInputElement>(".ruri-editor-row:last-child input[type=text]")?.select());
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setPicking(false);
    }
  };
  const save = () => {
    try {
      localStorage.setItem(key(scope), JSON.stringify(rows.map(row => ({ ...row, name: row.name?.trim() }))));
      onClose();
    } catch {
      setError("无法保存设置，请检查本地存储空间。");
    }
  };
  return (
    <dialog className="ruri-menu-editor" ref={dialog} aria-labelledby="menu-editor-title"
      onCancel={onClose} onContextMenu={e => e.stopPropagation()}>
      <header>
        <SlidersHorizontal size={18} />
        <h2 id="menu-editor-title">自定义右键菜单</h2>
        <span>{scopeLabel[scope]}</span>
        <button type="button" className="ruri-icon-btn" aria-label="关闭" onClick={onClose}><X size={17}/></button>
      </header>
      <p>勾选要显示的项目，直接编辑名称，使用箭头调整顺序。仅影响 RuriExplorer。</p>
      <div className="ruri-editor-list">
        {rows.map((row, index) => {
          const item = actions.find(a => a.id === row.id);
          const Icon = item?.icon ?? AppWindow;
          const title = item?.label ?? row.program?.split(/[\\/]/).pop() ?? "";
          return (
            <div className="ruri-editor-row" key={row.id} title={row.program ?? title}>
              <input type="checkbox" checked={!row.hidden} aria-label={"显示" + title}
                onChange={e => edit(index, { hidden: !e.target.checked })}/>
              <Icon size={15}/>
              <input type="text" value={row.name ?? ""} placeholder={title} aria-label={title + "名称"}
                maxLength={48} onChange={e => edit(index, { name: e.target.value })}/>
              {item?.unavailable && <small>{item.id === "wallpaper" ? "仅限图片" : "未安装"}</small>}
              {row.program && <button type="button" className="ruri-icon-btn is-sm" title="移除程序"
                onClick={() => setRows(rows.filter(r => r !== row))}><Trash2 size={14}/></button>}
              <button type="button" className="ruri-icon-btn is-sm" disabled={!index} title="上移"
                aria-label={"上移" + title} onClick={() => move(index, -1)}><ArrowUp size={14}/></button>
              <button type="button" className="ruri-icon-btn is-sm" disabled={index === rows.length - 1} title="下移"
                aria-label={"下移" + title} onClick={() => move(index, 1)}><ArrowDown size={14}/></button>
            </div>
          );
        })}
      </div>
      {error && <p role="alert">{error}</p>}
      {native && <p>添加程序后，点击该项会将{scope === "background" ? "当前目录" : "选中项"}的完整路径传给程序。</p>}
      <footer>
        {native && <button type="button" className="ruri-btn-secondary" disabled={picking} onClick={addProgram}><Plus size={14}/>添加程序</button>}
        <button type="button" className="ruri-btn-ghost" onClick={() => setRows(actions.map(({ id }) => ({ id })))}>
          <RotateCcw size={13}/>恢复默认
        </button>
        <button type="button" className="ruri-btn-secondary" onClick={onClose}>取消</button>
        <button type="button" className="ruri-btn-primary" onClick={save}>保存</button>
      </footer>
    </dialog>
  );
}
