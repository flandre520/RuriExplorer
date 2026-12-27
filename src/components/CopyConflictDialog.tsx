import { useCallback, useEffect, useRef, useState } from "react";
import { Files } from "lucide-react";
import type { CopyConflict, CopyDecision, FileOperationResult } from "@/types/explorer";
import type { IFileSystemService } from "@/services/fsService";
import { formatBytes, formatDateTime } from "@/utils/format";

type Answer = { action: "rename" | "overwrite" | "skip" | "cancel"; all: boolean; name?: string };
type Prompt = { id: number; item: CopyConflict; remaining: number; answer: (choice: Answer) => void };

// Keep prompts at window level. An external folder request can change the
// active tab while a copy is running, but must never redirect its destination.
export function useCopyConflicts(fs: IFileSystemService) {
  const [queue, setQueue] = useState<Prompt[]>([]);
  const nextId = useRef(0);
  const resolveConflicts = useCallback(async (initial: FileOperationResult) => {
    const pending = [...initial.conflicts ?? []];
    const result: FileOperationResult = { ok: initial.ok, affectedPaths: [...initial.affectedPaths], error: initial.error };
    while (pending.length) {
      const choice = await new Promise<Answer>(resolve => {
        const prompt: Prompt = {
          id: nextId.current++, item: pending[0], remaining: pending.length,
          answer: choice => {
            setQueue(prev => prev.filter(p => p !== prompt));
            resolve(choice);
          },
        };
        setQueue(prev => [...prev, prompt]);
      });
      if (choice.action === "cancel") break;
      const items = pending.splice(0, choice.all ? pending.length : 1);
      if (choice.action === "skip") continue;
      const decisions: CopyDecision[] = [];
      for (const item of items) {
        const { source, target } = item;
        if (choice.action === "overwrite") {
          if (!item.canOverwrite) pending.push(item);
          else decisions.push({ source, target, action: "overwrite", revision: item.revision });
        } else {
          decisions.push({ source, target, action: "rename", name: choice.all ? null : choice.name! });
        }
      }
      try {
        const part = await fs.resolveCopyConflicts(decisions);
        result.affectedPaths.push(...part.affectedPaths);
        if (!part.ok) return { ...result, ok: false, error: part.error };
        // A destination can change while the prompt is open.
        if (part.conflicts?.length) pending.unshift(...part.conflicts);
      } catch (error) {
        return { ...result, ok: false, error: String(error) };
      }
    }
    return result;
  }, [fs]);
  return { prompt: queue[0], resolveConflicts };
}

function FileInfo({ label, path, size, modified }: {
  label: string; path: string; size: number | null; modified: number;
}) {
  return (
    <div className="ruri-conflict-info">
      <strong>{label}</strong>
      <span>{path}</span>
      <small>{size === null ? "文件夹" : formatBytes(size)}　{formatDateTime(modified)}</small>
    </div>
  );
}

export function CopyConflictDialog({ prompt }: { prompt: Prompt }) {
  const { item, remaining, answer } = prompt;
  const dialog = useRef<HTMLDialogElement>(null);
  const [all, setAll] = useState(false);
  const [name, setName] = useState(item.suggestedName);
  const original = item.target.split(/[\\/]/).pop()!;
  const invalid = !name.trim() || name.endsWith(".") || name.endsWith(" ") ||
    /[<>:"/\\|?*\u0000-\u001f]/.test(name) || name.toLowerCase() === original.toLowerCase() ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  return (
    <dialog className="ruri-organize ruri-conflict" ref={dialog} aria-labelledby="conflict-title"
      onCancel={e => { e.preventDefault(); answer({ action: "cancel", all: false }); }}>
      <h2 id="conflict-title"><Files size={19} />目标位置已有同名项目</h2>
      <FileInfo label="正在复制" path={item.source} size={item.sourceSize} modified={item.sourceModified} />
      <FileInfo label="目标位置" path={item.target} size={item.targetSize} modified={item.targetModified} />
      <p>{item.sameFile ? "源和目标是同一项目，只能重命名保留副本或跳过。" :
        item.canOverwrite ? "覆盖将替换目标文件。重命名可保留两份文件。" :
          "文件夹、只读文件或链接不能直接覆盖。请选择重命名或跳过。"}</p>
      <label>新名称
        <input type="text" value={all ? item.suggestedName : name} disabled={all} aria-invalid={!all && invalid}
          onChange={event => setName(event.target.value)}
          onFocus={event => {
            const dot = name.lastIndexOf(".");
            event.currentTarget.setSelectionRange(0, item.sourceSize !== null && dot > 0 ? dot : name.length);
          }}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && !invalid) {
              event.preventDefault();
              answer({ action: "rename", name, all: false });
            }
          }} />
      </label>
      {!all && invalid && <strong className="is-warning">请输入与原名不同的有效文件名</strong>}
      {remaining > 1 && <label className="ruri-conflict-all">
        <input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />
        应用于剩余 {remaining} 个冲突（重命名时自动编号）
      </label>}
      <footer>
        <button className="ruri-btn-ghost" onClick={() => answer({ action: "cancel", all: false })}>取消</button>
        <button className="ruri-btn-secondary" onClick={() => answer({ action: "skip", all })}>跳过</button>
        <button className="ruri-btn-primary is-destructive" disabled={!item.canOverwrite}
          onClick={() => answer({ action: "overwrite", all })}>覆盖</button>
        <button className="ruri-btn-primary" disabled={!all && invalid}
          onClick={() => answer({ action: "rename", name, all })}>重命名</button>
      </footer>
    </dialog>
  );
}
