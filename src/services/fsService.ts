import type {
  CopyDecision,
  DirectoryListing,
  DriveInfo,
  FileOperationResult,
  FilePreviewData,
  QuickAccessItem,
} from "@/types/explorer";
import type { WindowMaterial } from "@/types/skin";
import { MockFileSystemService } from "./mockFsService";
import { TauriFileSystemService } from "./tauriFsService";

export type BackendKind = "mock" | "tauri";

/**
 * Core backend boundary between RuriExplorer UI and the operating system.
 *
 * Codex handoff guide:
 * - Implement the Rust commands in `src-tauri/src/commands.rs`.
 * - Set `VITE_USE_NATIVE_FS=true` (or update `createFileSystemService`) to switch
 *   from Mock mode to Native Rust mode.
 */
export interface IFileSystemService {
  readonly backendKind: BackendKind;

  listDirectory(path: string, showHidden: boolean): Promise<DirectoryListing>;
  folderImages(path: string, showHidden: boolean, signal: AbortSignal): Promise<string[]>;
  gridThumbnail?(path: string, signal: AbortSignal): Promise<Blob>;
  getDrives(): Promise<DriveInfo[]>;
  getQuickAccess(): Promise<QuickAccessItem[]>;
  readFilePreview(path: string, maxBytes?: number): Promise<FilePreviewData>;

  createFolder(parentPath: string, name: string): Promise<FileOperationResult>;
  createTextFile(parentPath: string, name: string): Promise<FileOperationResult>;
  renameEntry(path: string, newName: string): Promise<FileOperationResult>;
  deleteEntries(paths: string[], toTrash: boolean, onProgress?: (completed: number) => void): Promise<FileOperationResult>;
  restoreEntry?(id: string): Promise<void>;
  resolveCopyConflicts(decisions: CopyDecision[]): Promise<FileOperationResult>;
  copyEntries(
    sources: string[],
    destinationDir: string,
    autoRename?: boolean,
  ): Promise<FileOperationResult>;
  moveEntries(
    sources: string[],
    destinationDir: string,
    autoRename?: boolean,
  ): Promise<FileOperationResult>;

  openWithDefault(path: string): Promise<void>;
  openInTerminal(path: string): Promise<void>;

  applyWindowMaterial(material: WindowMaterial, isDark: boolean): Promise<void>;
  watchDirectory(path: string, onChanged: () => void): Promise<() => void>;
}

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

export function isNativeFsEnabled(): boolean {
  return import.meta.env.VITE_USE_NATIVE_FS === "true" && isTauriRuntime();
}

export function createFileSystemService(): IFileSystemService {
  if (isNativeFsEnabled()) {
    return new TauriFileSystemService();
  }
  return new MockFileSystemService();
}
