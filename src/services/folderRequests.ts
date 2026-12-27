import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface FolderRequest {
  path: string;
  selection: string[];
  token: number;
}

export const pathKey = (path: string) => path.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase();
export const takeFolders = () => invoke<FolderRequest[]>("take_folder_requests");

export function watchFolders(open: (requests: FolderRequest[]) => void, error: (message: string) => void) {
  let closed = false;
  let stop: (() => void) | undefined;
  const drain = async () => {
    if (closed) return;
    try {
      const requests = await takeFolders();
      if (requests.length) open(requests);
    } catch (err) {
      error(String(err));
    }
  };
  void listen("folder-open", drain).then(unlisten => {
    if (closed) return unlisten();
    stop = unlisten;
    // Covers requests arriving between initial startup and subscription.
    void drain();
  }).catch(err => error(String(err)));
  return () => { closed = true; stop?.(); };
}
