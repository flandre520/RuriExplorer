import { useEffect, useRef, useState } from "react";
import {
  X,
  ExternalLink,
  Copy,
  Check,
  Image as ImageIcon,
  ZoomIn,
  ZoomOut,
  FileText,
  Music,
  Film,
  Folder,
  Terminal,
  Sparkles,
  Code2,
  BookOpen,
} from "lucide-react";
import type { FileEntry, FilePreviewData } from "@/types/explorer";
import {
  formatBytes,
  formatDateTime,
  formatDuration,
  formatKindLabel,
} from "@/utils/format";
import { EntryIcon } from "./GridThumbnail";
import type { IFileSystemService } from "@/services/fsService";

function PreviewImage({ src, alt }: { src: string; alt: string }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const image = ref.current!;
    image.src = src;
    return () => image.removeAttribute("src");
  }, [src]);
  return <img ref={ref} alt={alt} />;
}

interface PreviewPanelProps {
  fs: IFileSystemService;
  recycleBin: boolean;
  restoring: boolean;
  onRestore: (entry: FileEntry) => void;
  width: number;
  selectedEntry: FileEntry | null;
  selectedCount: number;
  preview: FilePreviewData | null;
  loading: boolean;
  onClose: () => void;
  onOpenDefault: (entry: FileEntry) => void;
  onOpenTerminal: (path: string) => void;
  onCopyPath: (path: string) => void;
  onUseAsWallpaper: (imageUrl: string, label: string) => void;
}

function renderSimpleMarkdown(source: string) {
  const lines = source.split(/\r?\n/);
  return lines.map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={i} className="ruri-md-spacer" />;
    if (trimmed.startsWith("# ")) {
      return (
        <h3 key={i} className="ruri-md-h1">
          {trimmed.slice(2)}
        </h3>
      );
    }
    if (trimmed.startsWith("## ")) {
      return (
        <h4 key={i} className="ruri-md-h2">
          {trimmed.slice(3)}
        </h4>
      );
    }
    if (trimmed.startsWith("> ")) {
      return (
        <blockquote key={i} className="ruri-md-quote">
          {trimmed.slice(2)}
        </blockquote>
      );
    }
    if (trimmed.startsWith("- [x] ") || trimmed.startsWith("- [ ] ")) {
      const checked = trimmed.startsWith("- [x] ");
      return (
        <div key={i} className="ruri-md-check">
          <span className={`ruri-md-box ${checked ? "is-checked" : ""}`}>
            {checked ? "✓" : ""}
          </span>
          <span>{renderInlineMarkdown(trimmed.slice(6))}</span>
        </div>
      );
    }
    if (trimmed.startsWith("- ") || /^\d+\.\s/.test(trimmed)) {
      const content = trimmed.replace(/^(-\s+|\d+\.\s+)/, "");
      return (
        <div key={i} className="ruri-md-li">
          <span className="ruri-md-bullet">•</span>
          <span>{renderInlineMarkdown(content)}</span>
        </div>
      );
    }
    return (
      <p key={i} className="ruri-md-p">
        {renderInlineMarkdown(trimmed)}
      </p>
    );
  });
}

function renderInlineMarkdown(text: string) {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((tok, idx) => {
    if (tok.startsWith("`") && tok.endsWith("`")) {
      return (
        <code key={idx} className="ruri-md-code">
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith("**") && tok.endsWith("**")) {
      return <strong key={idx}>{tok.slice(2, -2)}</strong>;
    }
    return <span key={idx}>{tok}</span>;
  });
}

export function PreviewPanel({
  fs,
  recycleBin,
  restoring,
  onRestore,
  width,
  selectedEntry,
  selectedCount,
  preview,
  loading,
  onClose,
  onOpenDefault,
  onOpenTerminal,
  onCopyPath,
  onUseAsWallpaper,
}: PreviewPanelProps) {
  const [imageZoomed, setImageZoomed] = useState(false);
  const [mdRawMode, setMdRawMode] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1500);
    } catch {
      // Ignore clipboard API failure
    }
  };

  return (
    <aside className="ruri-preview-panel" style={{ width }}>
      <div className="ruri-preview-header">
        <span className="ruri-preview-title">{recycleBin ? "回收站详情" : "快速预览"}</span>
        <button
          type="button"
          className="ruri-icon-btn is-sm"
          onClick={onClose}
          title="隐藏预览面板 (Space)"
          aria-label="隐藏预览面板"
        >
          <X size={14} />
        </button>
      </div>

      {!selectedEntry ? (
        <div className="ruri-preview-empty">
          <Sparkles size={28} strokeWidth={1.5} />
          <div className="ruri-preview-empty-title">
            {selectedCount > 1
              ? `已选中 ${selectedCount} 个项目`
              : recycleBin ? "选择项目查看原位置" : "选择任意文件进行即时预览"}
          </div>
          <div className="ruri-preview-empty-desc">
            {recycleBin ? "一次选择一个项目即可还原" : "支持图片、Markdown、源码文本、音频、视频、PDF 与文件夹速览"}
          </div>
        </div>
      ) : selectedEntry.originalPath ? (
        <div className="ruri-preview-body">
          <div className="ruri-preview-file-head">
            <EntryIcon entry={selectedEntry} fs={fs} size={22} />
            <div className="ruri-preview-file-meta">
              <div className="ruri-preview-filename" title={selectedEntry.name}>{selectedEntry.name}</div>
              <div className="ruri-preview-filekind">
                {formatKindLabel(selectedEntry.kind, selectedEntry.extension)}
                {!selectedEntry.isDir && ` · ${formatBytes(selectedEntry.size)}`}
              </div>
            </div>
          </div>
          <dl className="ruri-meta-list">
            <div><dt>原位置</dt><dd title={selectedEntry.originalPath}>{selectedEntry.originalPath}</dd></div>
            <div><dt>删除时间</dt><dd>{formatDateTime(selectedEntry.modifiedAt)}</dd></div>
          </dl>
          <div className="ruri-preview-actions">
            <button type="button" className="ruri-btn-primary" disabled={restoring}
              onClick={() => onRestore(selectedEntry)}>
              {restoring ? "正在还原…" : "还原到原位置"}
            </button>
          </div>
        </div>
      ) : (
        <div className="ruri-preview-body">
          <div className="ruri-preview-file-head">
            <EntryIcon entry={selectedEntry} fs={fs} size={22} />
            <div className="ruri-preview-file-meta">
              <div className="ruri-preview-filename" title={selectedEntry.name}>
                {selectedEntry.name}
              </div>
              <div className="ruri-preview-filekind">
                {formatKindLabel(selectedEntry.kind, selectedEntry.extension)}
                {!selectedEntry.isDir && ` · ${formatBytes(selectedEntry.size)}`}
              </div>
            </div>
          </div>

          <div className="ruri-preview-stage">
            {loading || !preview || preview.path !== selectedEntry.path ? (
              <div className="ruri-preview-loading">正在加载预览...</div>
            ) : preview.kind === "image" && preview.assetUrl ? (
              <div className="ruri-preview-image-box">
                <div
                  className={`ruri-image-canvas ${imageZoomed ? "is-zoomed" : ""}`}
                  onClick={() => setImageZoomed((z) => !z)}
                >
                  <PreviewImage src={preview.assetUrl} alt={selectedEntry.name} />
                </div>
                <div className="ruri-preview-media-bar">
                  <span>
                    {preview.dimensions
                      ? `${preview.dimensions[0]} × ${preview.dimensions[1]}`
                      : "图像"}
                  </span>
                  <div className="ruri-preview-media-btns">
                    <button
                      type="button"
                      className="ruri-mini-btn"
                      onClick={() => setImageZoomed((z) => !z)}
                    >
                      {imageZoomed ? <ZoomOut size={12} /> : <ZoomIn size={12} />}
                      <span>{imageZoomed ? "适应" : "放大"}</span>
                    </button>
                    <button
                      type="button"
                      className="ruri-mini-btn is-accent"
                      onClick={() =>
                        onUseAsWallpaper(preview.assetUrl!, selectedEntry.name)
                      }
                    >
                      <ImageIcon size={12} />
                      <span>设为壁纸</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : preview?.kind === "markdown" && preview.textContent ? (
              <div className="ruri-preview-code-box">
                <div className="ruri-preview-code-bar">
                  <span className="ruri-code-badge">
                    {mdRawMode ? <Code2 size={12} /> : <BookOpen size={12} />}
                    <span>Markdown</span>
                  </span>
                  <div className="ruri-preview-media-btns">
                    <button
                      type="button"
                      className="ruri-mini-btn"
                      onClick={() => setMdRawMode((m) => !m)}
                    >
                      {mdRawMode ? "渲染视图" : "源码"}
                    </button>
                    <button
                      type="button"
                      className="ruri-mini-btn"
                      onClick={() => handleCopyText(preview.textContent!)}
                    >
                      {copiedCode ? <Check size={12} /> : <Copy size={12} />}
                      <span>{copiedCode ? "已复制" : "复制"}</span>
                    </button>
                  </div>
                </div>
                {mdRawMode ? (
                  <pre className="ruri-code-pre">{preview.textContent}</pre>
                ) : (
                  <div className="ruri-md-view">
                    {renderSimpleMarkdown(preview.textContent)}
                  </div>
                )}
              </div>
            ) : (preview?.kind === "code" || preview?.kind === "text") &&
              preview.textContent ? (
              <div className="ruri-preview-code-box">
                <div className="ruri-preview-code-bar">
                  <span className="ruri-code-badge">
                    <Code2 size={12} />
                    <span>{preview.language ?? "text"}</span>
                    {preview.lineCount && <span>· {preview.lineCount} 行</span>}
                  </span>
                  <button
                    type="button"
                    className="ruri-mini-btn"
                    onClick={() => handleCopyText(preview.textContent!)}
                  >
                    {copiedCode ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedCode ? "已复制" : "复制"}</span>
                  </button>
                </div>
                <pre className="ruri-code-pre">
                  {preview.textContent.split("\n").map((line, idx) => (
                    <div key={idx} className="ruri-code-line">
                      <span className="ruri-code-ln">{idx + 1}</span>
                      <span className="ruri-code-txt">{line || " "}</span>
                    </div>
                  ))}
                </pre>
                {preview.truncated && (
                  <div className="ruri-code-truncated">仅预览前 128 KB 内容</div>
                )}
              </div>
            ) : preview?.kind === "audio" ? (
              <div className="ruri-preview-card-media">
                <div className="ruri-audio-visual">
                  <Music size={28} />
                  <div className="ruri-waveform" aria-hidden="true">
                    {[38, 65, 92, 52, 78, 100, 62, 44, 85, 70, 48, 60].map(
                      (h, idx) => (
                        <span key={idx} style={{ height: `${h}%` }} />
                      ),
                    )}
                  </div>
                </div>
                {preview.assetUrl ? (
                  <audio controls src={preview.assetUrl} className="ruri-native-audio" />
                ) : (
                  <div className="ruri-media-caption">
                    <span>{preview.mimeType ?? "音频文件"}</span>
                    {preview.durationSeconds && (
                      <span>时长 {formatDuration(preview.durationSeconds)}</span>
                    )}
                  </div>
                )}
              </div>
            ) : preview?.kind === "video" ? (
              <div className="ruri-preview-card-media">
                {preview.assetUrl ? (
                  <video controls src={preview.assetUrl} className="ruri-native-video" />
                ) : (
                  <div className="ruri-video-placeholder">
                    <Film size={32} />
                    <span>视频快速预览</span>
                  </div>
                )}
                <div className="ruri-media-caption">
                  <span>
                    {preview.dimensions
                      ? `${preview.dimensions[0]} × ${preview.dimensions[1]}`
                      : preview.mimeType ?? "视频"}
                  </span>
                  {preview.durationSeconds && (
                    <span>时长 {formatDuration(preview.durationSeconds)}</span>
                  )}
                </div>
              </div>
            ) : preview?.kind === "pdf" ? (
              <div className="ruri-preview-card-media">
                <div className="ruri-pdf-sheet">
                  <FileText size={30} />
                  <div className="ruri-pdf-title">{selectedEntry.name}</div>
                  {preview.textContent && (
                    <div className="ruri-pdf-note">{preview.textContent}</div>
                  )}
                </div>
              </div>
            ) : preview?.kind === "folder" && preview.folderSummary ? (
              <div className="ruri-preview-folder-box">
                <div className="ruri-folder-stats">
                  <div className="ruri-stat-pill">
                    <span>子文件夹</span>
                    <strong>{preview.folderSummary.folderCount}</strong>
                  </div>
                  <div className="ruri-stat-pill">
                    <span>文件</span>
                    <strong>{preview.folderSummary.fileCount}</strong>
                  </div>
                  <div className="ruri-stat-pill">
                    <span>直接大小</span>
                    <strong>{formatBytes(preview.folderSummary.totalSize)}</strong>
                  </div>
                </div>
                {preview.folderSummary.sampleNames.length > 0 && (
                  <div className="ruri-folder-peek">
                    <div className="ruri-folder-peek-title">包含内容速览</div>
                    <ul>
                      {preview.folderSummary.sampleNames.map((n) => (
                        <li key={n}>
                          <Folder size={12} />
                          <span>{n}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <div className="ruri-preview-binary">
                <EntryIcon entry={selectedEntry} fs={fs} size={44} />
                <div className="ruri-binary-hint">此文件类型暂不支持内嵌预览</div>
              </div>
            )}
          </div>

          <div className="ruri-preview-actions">
            {!selectedEntry.isDir ? (
              <button
                type="button"
                className="ruri-btn-primary"
                onClick={() => onOpenDefault(selectedEntry)}
              >
                <ExternalLink size={14} />
                <span>默认程序打开</span>
              </button>
            ) : (
              <button
                type="button"
                className="ruri-btn-primary"
                onClick={() => onOpenTerminal(selectedEntry.path)}
              >
                <Terminal size={14} />
                <span>在此打开终端</span>
              </button>
            )}
            <button
              type="button"
              className="ruri-btn-secondary"
              onClick={() => onCopyPath(selectedEntry.path)}
            >
              <Copy size={14} />
              <span>复制路径</span>
            </button>
          </div>

          <dl className="ruri-meta-list">
            <div>
              <dt>位置</dt>
              <dd title={selectedEntry.path}>{selectedEntry.path}</dd>
            </div>
            <div>
              <dt>修改时间</dt>
              <dd>{formatDateTime(selectedEntry.modifiedAt)}</dd>
            </div>
            <div>
              <dt>创建时间</dt>
              <dd>{formatDateTime(selectedEntry.createdAt)}</dd>
            </div>
            <div>
              <dt>属性</dt>
              <dd>
                {[
                  selectedEntry.isReadonly ? "只读" : "可写",
                  selectedEntry.isHidden ? "隐藏" : "常规",
                ].join(" · ")}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </aside>
  );
}
