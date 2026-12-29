import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CheckCircle2, Trash2 } from "lucide-react";
import type { IFileSystemService } from "@/services/fsService";
import { pathKey } from "@/services/folderRequests";
import type { ToastNotice } from "@/types/explorer";

interface Progress {
  total: number;
  completed: number;
  done: boolean;
}

export function RecycleProgress({ total, completed, done }: Progress) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (done) return;
    const start = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [done]);
  const count = done ? total : completed;
  const percent = Math.floor(count / total * 100);
  const label = done ? "已移到回收站" : "正在移到回收站";
  const Icon = done ? CheckCircle2 : Trash2;
  return (
    <div className="ruri-recycle-progress">
      <div className="ruri-recycle-label">
        <Icon size={15} /><b>{label}</b>
        <span>{done ? "100%" : total > 1 ? count + " / " + total + " 项 · " + percent + "%" : "已用 " + elapsed + " 秒"}</span>
      </div>
      <div className={"ruri-recycle-track" + (done ? " is-done" : "")} role="progressbar"
        aria-label={label} aria-valuemin={0} aria-valuemax={total}
        aria-valuenow={total > 1 || done ? count : undefined}>
        <i style={{ width: percent + "%" }} />
      </div>
    </div>
  );
}

interface Task extends Omit<Progress, "completed"> {
  directory: string;
  key: string;
  id: number;
  getCount: () => number;
  subscribe: (listener: () => void) => () => void;
}

export function RecycleToast({ task }: { task: Task }) {
  const completed = useSyncExternalStore(task.subscribe, task.getCount);
  return (
    <div className="ruri-toast ruri-recycle-toast">
      <RecycleProgress total={task.total} completed={completed} done={task.done} />
      <div className="ruri-task-path">{task.directory}</div>
    </div>
  );
}

// Keep progress visible across tab switches and navigation. The native channel
// belongs to one request, so late messages cannot update another operation.
export function useRecycleTasks(fs: IFileSystemService, invalidateBin: () => void,
  notify: (message: string, tone: ToastNotice["tone"]) => void) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const nextId = useRef(0);
  const running = useRef(new Set<string>());
  const recycle = useCallback(async (directory: string, paths: string[], refresh: () => void) => {
    const key = pathKey(directory);
    if (!paths.length || running.current.has(key)) return;
    running.current.add(key);
    // Only the toast should render per progress message, not every file row.
    let completed = 0;
    const listeners = new Set<() => void>();
    const task: Task = {
      directory, key, id: nextId.current++, total: paths.length, done: false,
      getCount: () => completed,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    setTasks(prev => [...prev.filter(t => t.key !== key), task]);
    const dismiss = () => setTasks(prev => prev.filter(t => t.id !== task.id));
    try {
      const result = await fs.deleteEntries(paths, true, count => {
        if (count >= paths.length || count <= completed) return;
        completed = count;
        listeners.forEach(listener => listener());
      });
      if (result.ok) {
        setTasks(prev => prev.map(t => t.id === task.id ? { ...t, done: true } : t));
        window.setTimeout(dismiss, 650);
      } else {
        dismiss();
        const count = result.affectedPaths.length;
        notify((count ? "已移入回收站 " + count + " 项，" : "") + (result.error || "删除失败"), "error");
      }
      if (result.affectedPaths.length) invalidateBin();
    } catch (err) {
      dismiss();
      notify(String(err), "error");
    } finally {
      running.current.delete(key);
      refresh();
    }
  }, [fs, invalidateBin, notify]);
  return { tasks, recycle };
}
