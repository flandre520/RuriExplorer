export type FileKind =
  | "folder"
  | "image"
  | "code"
  | "text"
  | "markdown"
  | "video"
  | "audio"
  | "pdf"
  | "archive"
  | "executable"
  | "other";

export type ViewMode = "details" | "grid" | "compact";

export type SortField = "name" | "modifiedAt" | "kind" | "size";
export type SortDirection = "asc" | "desc";

export interface SortConfig {
  field: SortField;
  direction: SortDirection;
}

export interface FileEntry {
  id: string;
  name: string;
  path: string;
  kind: FileKind;
  extension: string;
  size: number;
  modifiedAt: number;
  createdAt: number;
  isDir: boolean;
  isHidden: boolean;
  isReadonly: boolean;
  childCount?: number | null;
  originalPath?: string;
  thumbnailUrl?: string;
}

export interface DirectoryListing {
  path: string;
  parentPath: string | null;
  entries: FileEntry[];
  totalCount: number;
  elapsedMs: number;
}

export interface DriveInfo {
  id: string;
  label: string;
  mountPoint: string;
  totalBytes: number;
  availableBytes: number;
  driveType: "fixed" | "removable" | "network" | "unknown";
}

export type QuickAccessIcon =
  | "recycle"
  | "desktop"
  | "downloads"
  | "documents"
  | "pictures"
  | "music"
  | "videos"
  | "folder"
  | "star";

export interface QuickAccessItem {
  id: string;
  label: string;
  path: string;
  icon: QuickAccessIcon;
  pinned: boolean;
}

export interface FolderSummary {
  fileCount: number;
  folderCount: number;
  totalSize: number;
  sampleNames: string[];
}

export interface FilePreviewData {
  path: string;
  kind:
    | "image"
    | "text"
    | "code"
    | "markdown"
    | "audio"
    | "video"
    | "pdf"
    | "folder"
    | "binary";
  mimeType?: string;
  textContent?: string;
  language?: string;
  assetUrl?: string;
  lineCount?: number;
  truncated: boolean;
  dimensions?: [number, number];
  durationSeconds?: number;
  folderSummary?: FolderSummary;
}

export interface FileOperationResult {
  ok: boolean;
  affectedPaths: string[];
  error?: string;
  conflicts?: CopyConflict[];
}

export interface CopyConflict {
  source: string;
  target: string;
  suggestedName: string;
  sourceSize: number | null;
  targetSize: number | null;
  sourceModified: number;
  targetModified: number;
  sameFile: boolean;
  canOverwrite: boolean;
  revision: string;
}

export type CopyDecision = Pick<CopyConflict, "source" | "target"> & (
  | { action: "overwrite"; revision: string }
  | { action: "rename"; name: string | null }
);

export interface ClipboardPayload {
  mode: "copy" | "cut";
  paths: string[];
  sequence?: number;
}

export interface ExplorerTab {
  id: string;
  path: string;
  title: string;
  history: string[];
  historyIndex: number;
}

export interface ToastNotice {
  id: string;
  tone: "info" | "success" | "warning" | "error";
  message: string;
}
