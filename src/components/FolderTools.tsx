import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArchiveRestore, CalendarClock, FilePenLine, FolderOpen } from "lucide-react";
import type { OrganizeProgress } from "./OrganizeProgressWindow";

type Kind = "flatten" | "expire";
type Props = {
  path: string;
  renameCount: number;
  onRenameSelected?: () => void;
  onOrganized: (recycled: boolean) => void;
  onError: (message: string) => void;
};

export function FolderTools(props: Props) {
  const [kind, setKind] = useState<Kind | null>(null);
  return (
    <>
      <div className="ruri-folder-tools">
        <button type="button" className="ruri-status-skin-btn" aria-label="自动更名选中文件"
          disabled={!props.renameCount || !props.onRenameSelected} onClick={props.onRenameSelected}
          title={props.renameCount
            ? `按日期时间更名选中的 ${props.renameCount} 个文件，多文件按显示顺序编号，文件夹不变。可按 Ctrl+Z 撤销。`
            : "先选择需要更名的文件，文件夹不参与更名"}>
          <FilePenLine size={13} />自动更名
        </button>
        <button type="button" className="ruri-status-skin-btn" onClick={() => setKind("flatten")}
          title="把所有子文件夹中的文件移动到当前目录" aria-haspopup="dialog">
          <ArchiveRestore size={13} />提取到当前目录
        </button>
        <button type="button" className="ruri-status-skin-btn" onClick={() => setKind("expire")}
          title="按最后修改时间清理过期文件" aria-haspopup="dialog">
          <CalendarClock size={13} />清理过期文件
        </button>
      </div>
      {kind && <OrganizeDialog {...props} kind={kind} onClose={() => setKind(null)} />}
    </>
  );
}

function OrganizeDialog({ path, kind, onClose, onOrganized, onError }: Props & { kind: Kind; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [days, setDays] = useState("90");
  const [recursive, setRecursive] = useState(false);
  const [permanent, setPermanent] = useState(false);
  const submitted = useRef(false);
  const flatten = kind === "flatten";
  const valid = flatten || (/^\d+$/.test(days) && Number(days) >= 1 && Number(days) <= 365000);
  const verb = flatten ? "移动" : permanent ? "永久删除" : "移到回收站";
  const Icon = flatten ? ArchiveRestore : CalendarClock;

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  const apply = () => {
    if (!valid || submitted.current) return;
    submitted.current = true;
    const action = flatten ? { kind } : { kind, days: Number(days), recursive, permanent };
    onClose();
    // The native job owns its window and continues if this tab is replaced.
    void invoke<OrganizeProgress>("run_organize", { path, action }).then(done => {
      if (done.count) onOrganized(!flatten && !permanent);
    }).catch(err => onError(String(err)));
  };

  return (
    <dialog className="ruri-organize" aria-labelledby="organize-title" ref={dialog}
      onCancel={e => { e.preventDefault(); onClose(); }}>
      <h2 id="organize-title"><Icon size={19} />{flatten ? "提取到当前目录" : "清理过期文件"}</h2>
      <div className="ruri-organize-path"><FolderOpen size={15} />{path}</div>
      {flatten ? (
        <p>将各级子目录中的文件移到这里，用下划线连接目录名和原文件名。重名时追加 _1、_2。保留当前目录中的原有文件和空文件夹。</p>
      ) : (
        <fieldset>
          <label>最后修改距今超过
            <input aria-label="过期天数" type="number" min="1" max="365000" step="1" value={days}
              onChange={e => setDays(e.target.value)} />天
          </label>
          <label><input type="checkbox" checked={recursive} onChange={e => setRecursive(e.target.checked)} />包含所有子目录</label>
          <label>处理方式
            <select value={permanent ? "delete" : "trash"} onChange={e => setPermanent(e.target.value === "delete")}>
              <option value="trash">移到回收站</option>
              <option value="delete">永久删除</option>
            </select>
          </label>
          {permanent && <strong className="is-warning">不会经过回收站，无法撤销</strong>}
        </fieldset>
      )}
      {!valid && <strong className="is-warning">请输入 1 至 365000 之间的整天数</strong>}
      <p>包含隐藏文件，跳过系统项和链接。选中项目和筛选条件不影响处理范围。</p>
      <footer>
        <button type="button" className="ruri-btn-secondary" onClick={onClose}>取消</button>
        <button type="button" className={"ruri-btn-primary" + (permanent ? " is-destructive" : "")}
          disabled={!valid} onClick={apply}>
          确认{verb}
        </button>
      </footer>
    </dialog>
  );
}
