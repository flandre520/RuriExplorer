import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  CopyDecision,
  DirectoryListing,
  DriveInfo,
  FileOperationResult,
  FilePreviewData,
  QuickAccessItem,
} from "@/types/explorer";
import type { WindowMaterial } from "@/types/skin";
import type { IFileSystemService } from "./fsService";

/**
 * Native Tauri v2 adapter invoking Rust commands defined in `src-tauri/src/commands.rs`.
 */
export class TauriFileSystemService implements IFileSystemService {
  readonly backendKind = "tauri" as const;

  async listDirectory(path: string, showHidden: boolean): Promise<DirectoryListing> {
    const listing = await invoke<DirectoryListing>("list_directory", { path, showHidden });
    for (const entry of listing.entries) {
      // Native paths also identify recycle-bin items. Share the string instead
      // of transmitting the same path twice for every directory entry.
      entry.id ??= entry.path;
      if (entry.thumbnailUrl) entry.thumbnailUrl = convertFileSrc(entry.thumbnailUrl);
    }
    return listing;
  }

  private async thumbnailJob<T>(
    command: string, args: Record<string, unknown>, signal: AbortSignal,
  ): Promise<T> {
    signal.throwIfAborted();
    const jobId = crypto.randomUUID();
    const cancel = () => void invoke("cancel_thumbnail", { jobId }).catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const value = await invoke<T>(command, { ...args, jobId });
      signal.throwIfAborted();
      return value;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  folderImages(path: string, showHidden: boolean, signal: AbortSignal): Promise<string[]> {
    return this.thumbnailJob("folder_images", { path, showHidden }, signal);
  }

  async gridThumbnail(path: string, signal: AbortSignal): Promise<Blob> {
    const bytes = await this.thumbnailJob<ArrayBuffer>("grid_thumbnail", { path }, signal);
    return new Blob([bytes], { type: "image/png" });
  }

  getDrives(): Promise<DriveInfo[]> {
    return invoke<DriveInfo[]>("get_drives");
  }

  getQuickAccess(): Promise<QuickAccessItem[]> {
    return invoke<QuickAccessItem[]>("get_quick_access");
  }

  async readFilePreview(path: string, maxBytes = 131072): Promise<FilePreviewData> {
    const preview = await invoke<FilePreviewData>("read_file_preview", { path, maxBytes });
    if (preview.assetUrl) preview.assetUrl = convertFileSrc(preview.assetUrl);
    return preview;
  }

  createTextFile(parentPath: string, name: string): Promise<FileOperationResult> {
    return invoke<FileOperationResult>("create_text_file", { parentPath, name });
  }

  createFolder(parentPath: string, name: string): Promise<FileOperationResult> {
    return invoke<FileOperationResult>("create_folder", { parentPath, name });
  }

  renameEntry(path: string, newName: string): Promise<FileOperationResult> {
    return invoke<FileOperationResult>("rename_entry", { path, newName });
  }

  deleteEntries(
    paths: string[],
    toTrash: boolean,
    onProgress?: (completed: number) => void,
  ): Promise<FileOperationResult> {
    return invoke<FileOperationResult>("delete_entries", {
      paths, toTrash, onProgress: new Channel<number>(onProgress),
    });
  }

  resolveCopyConflicts(decisions: CopyDecision[]): Promise<FileOperationResult> {
    return invoke<FileOperationResult>("resolve_copy_conflicts", { decisions });
  }

  copyEntries(
    sources: string[],
    destinationDir: string,
    autoRename = false,
  ): Promise<FileOperationResult> {
    return invoke<FileOperationResult>("copy_entries", {
      sources,
      destinationDir,
      autoRename,
    });
  }

  moveEntries(
    sources: string[],
    destinationDir: string,
    autoRename = false,
  ): Promise<FileOperationResult> {
    return invoke<FileOperationResult>("move_entries", {
      sources,
      destinationDir,
      autoRename,
    });
  }

  restoreEntry(id: string): Promise<void> {
    return invoke<void>("restore_entry", { id });
  }

  openWithDefault(path: string): Promise<void> {
    return invoke<void>("open_with_default", { path });
  }

  openInTerminal(path: string): Promise<void> {
    return invoke<void>("open_in_terminal", { path });
  }

  applyWindowMaterial(
    material: WindowMaterial,
    isDark: boolean,
  ): Promise<void> {
    return invoke<void>("apply_window_material", { material, isDark });
  }

  async watchDirectory(path: string, onChanged: () => void): Promise<() => void> {
    const unlisten = await listen<{ path: string }>("fs-changed", (event) => {
      if (event.payload.path === path) onChanged();
    });
    try {
      await invoke<void>("watch_directory", { path });
    } catch (error) {
      unlisten();
      throw error;
    }
    return () => {
      unlisten();
      void invoke<void>("watch_directory", { path, remove: true }).catch(console.error);
    };
  }
}
