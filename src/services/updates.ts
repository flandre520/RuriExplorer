import { Channel, invoke } from "@tauri-apps/api/core";
import type { ToastNotice } from "@/types/explorer";

const AUTO_KEY = "ruri-explorer.auto-download-updates";
const DAY = 24 * 60 * 60 * 1000;

interface Release {
  version: string;
  size: number;
  path: string | null;
}

interface UpdateState {
  automatic: boolean;
  phase: "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "installing" | "error";
  release: Release | null;
  received: number;
  error: string;
}

// The main window owns the task. Only the settings panel renders progress,
// and closing it doesn't interrupt an in-flight check or download.
export function createUpdater(notify: (message: string, tone: ToastNotice["tone"]) => void) {
  let automatic = false;
  try { automatic = localStorage.getItem(AUTO_KEY) === "true"; }
  catch { /* This session can still check manually. */ }
  let state: UpdateState = { automatic, phase: "idle", release: null, received: 0, error: "" };
  const listeners = new Set<() => void>();
  function update(changes: Partial<UpdateState>) {
    state = { ...state, ...changes };
    listeners.forEach(listener => listener());
  }

  async function download() {
    const release = state.release;
    if (!release || state.phase !== "available") return;
    update({ phase: "downloading", received: 0, error: "" });
    const onProgress = new Channel<number>();
    onProgress.onmessage = received => {
      if (state.phase === "downloading" && state.release === release) update({ received });
    };
    try {
      const path = await invoke<string>("download_update", { version: release.version, onProgress });
      update({ phase: "ready", release: { ...release, path }, received: release.size });
      notify("新版 " + release.version + " 已下载，可在设置中更新并重启", "success");
    } catch (err) {
      update({ phase: "available", error: String(err) });
      notify("更新下载失败，请在设置中重试", "warning");
    }
  }

  async function install() {
    if (state.phase !== "ready" || !state.release?.path) return;
    const version = state.release.version;
    update({ phase: "installing", error: "" });
    try {
      // The native updater derives both paths and the digest independently.
      await invoke("install_update", { version });
    } catch (err) {
      update({ phase: "ready", error: String(err) });
      notify("更新未完成，可在设置中查看原因", "warning");
    }
  }

  async function check() {
    if (state.phase === "checking" || state.phase === "downloading" || state.phase === "installing") return;
    update({ phase: "checking", error: "", release: null, received: 0 });
    try {
      const release = await invoke<Release | null>("check_for_update");
      update({ release, phase: !release ? "current" : release.path ? "ready" : "available" });
      if (state.automatic) await download();
    } catch (err) {
      update({ phase: "error", error: String(err) });
    }
  }

  function toggle() {
    const enabled = !state.automatic;
    update({ automatic: enabled });
    try { localStorage.setItem(AUTO_KEY, String(enabled)); }
    catch { notify("自动下载设置仅在本次运行中有效", "warning"); }
    if (enabled) void check();
  }

  function start() {
    const run = () => { if (state.automatic) void check(); };
    const startup = state.automatic ? window.setTimeout(run, 1500) : undefined;
    const periodic = window.setInterval(run, DAY);
    return () => {
      window.clearTimeout(startup);
      window.clearInterval(periodic);
    };
  }

  return {
    start, toggle, check, download, install,
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
