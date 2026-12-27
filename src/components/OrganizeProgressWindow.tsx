import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArchiveRestore, CalendarClock, CheckCircle2, CircleAlert } from "lucide-react";
import { formatBytes } from "@/utils/format";

export interface OrganizeProgress {
  checked: number;
  count: number;
  bytes: number;
  skipped: number;
  errors: string[];
  current: string;
  done: boolean;
  stopped: boolean;
  failure: string | null;
}

interface Job {
  path: string;
  action: { kind: "flatten" } | { kind: "expire"; permanent: boolean; days: number; recursive: boolean };
  progress: OrganizeProgress;
}

export function OrganizeProgressWindow() {
  const [job, setJob] = useState<Job>();
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let closed = false;
    let timer: number;
    // Read the latest snapshot even if the worker finished before this WebView loaded.
    async function update() {
      try {
        const next = await invoke<Job>("organize_progress");
        if (closed) return;
        setJob(next);
        setError("");
        if (next.progress.done) return;
      } catch (err) {
        if (closed) return;
        setError(String(err));
      }
      timer = window.setTimeout(update, 250);
    }
    void update();
    return () => { closed = true; clearTimeout(timer); };
  }, []);

  const stop = () => {
    setStopping(true);
    void invoke("stop_organize").catch(err => {
      setStopping(false);
      setError(String(err));
    });
  };
  if (!job) return <main className="ruri-task">{error || "正在启动任务…"}</main>;
  const { progress: p, action } = job;
  const moving = action.kind === "flatten";
  const verb = moving ? "移动" : action.permanent ? "永久删除" : "移到回收站";
  const Icon = p.failure || p.stopped ? CircleAlert : p.done ? CheckCircle2 : moving ? ArchiveRestore : CalendarClock;
  const title = p.failure ? "任务失败" : p.stopped ? "已停止" : p.done ? "处理完成"
    : stopping ? "正在停止…" : moving ? "正在提取文件" : "正在清理过期文件";
  return (
    <main className="ruri-task">
      <h2><Icon size={20} />{title}</h2>
      <div className="ruri-task-path" title={job.path}>{job.path}</div>
      <div>{moving ? "将子目录文件移到当前目录"
        : "超过 " + action.days + " 天 · " + (action.recursive ? "包含子目录" : "仅当前目录") + " · " + verb}</div>
      <div className={"ruri-task-track" + (p.done ? " is-done" : "")} aria-hidden="true" />
      <div className="ruri-task-counts">
        <span>已检查<strong>{p.checked.toLocaleString()}</strong></span>
        <span>已{verb}<strong>{p.count.toLocaleString()}</strong></span>
        <span>处理大小<strong>{formatBytes(p.bytes)}</strong></span>
        <span>已跳过<strong>{p.skipped.toLocaleString()}</strong></span>
      </div>
      <div className="ruri-task-detail">
        {!p.done && <div className="ruri-task-path" title={p.current}>{p.current}</div>}
        {(p.failure || error) && <div className="is-warning">{p.failure || error}</div>}
        {p.done && p.errors.map((message, i) => <div key={i}>{message}</div>)}
      </div>
      <footer>
        <span>{p.done ? (p.stopped ? "已处理的文件不会撤销" : "")
          : "最小化可在后台继续，关闭窗口会停止任务"}</span>
        {p.done
          ? <button className="ruri-btn-primary" onClick={() => void getCurrentWindow().close()}>完成</button>
          : <button className="ruri-btn-secondary" disabled={stopping} onClick={stop}>停止</button>}
      </footer>
    </main>
  );
}
