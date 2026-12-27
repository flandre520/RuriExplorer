import { memo } from "react";
import type { FileKind } from "@/types/explorer";
import {
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  TerminalSquare,
  BookOpen,
} from "lucide-react";

interface FileIconProps {
  kind: FileKind;
  size?: number;
  className?: string;
}

const KIND_COLOR: Record<FileKind, string> = {
  folder: "#f5b841",
  image: "#38bdf8",
  code: "#a78bfa",
  markdown: "#60a5fa",
  text: "#94a3b8",
  video: "#f472b6",
  audio: "#34d399",
  pdf: "#fb7185",
  archive: "#fbbf24",
  executable: "#2dd4bf",
  other: "#94a3b8",
};

export const FileIcon = memo(function FileIcon({ kind, size = 18, className }: FileIconProps) {
  const color = KIND_COLOR[kind];
  const props = { size, strokeWidth: 1.75, className, style: { color, flexShrink: 0 } };

  switch (kind) {
    case "folder":
      return (
        <Folder
          {...props}
          fill="rgba(245, 184, 65, 0.24)"
        />
      );
    case "image":
      return <FileImage {...props} />;
    case "code":
      return <FileCode2 {...props} />;
    case "markdown":
      return <BookOpen {...props} />;
    case "text":
      return <FileText {...props} />;
    case "video":
      return <FileVideo {...props} />;
    case "audio":
      return <FileAudio {...props} />;
    case "pdf":
      return <FileText {...props} />;
    case "archive":
      return <FileArchive {...props} />;
    case "executable":
      return <TerminalSquare {...props} />;
    default:
      return <File {...props} />;
  }
});
