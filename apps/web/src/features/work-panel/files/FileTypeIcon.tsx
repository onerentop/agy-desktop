import { File, FileCode2, FileText, Image as ImageIcon } from "lucide-react";
import { CODE_FILE_EXT_RE, IMAGE_FILE_EXT_RE, MARKDOWN_FILE_EXT_RE } from "./fileUtils.ts";

export function FileTypeIcon({
  name,
  className = "h-3.5 w-3.5 shrink-0",
}: {
  name: string;
  className?: string;
}) {
  if (IMAGE_FILE_EXT_RE.test(name)) {
    return <ImageIcon className={`${className} text-[var(--status-info)]/85`} />;
  }
  if (MARKDOWN_FILE_EXT_RE.test(name)) {
    return <FileText className={`${className} text-[var(--status-approval)]/80`} />;
  }
  if (CODE_FILE_EXT_RE.test(name)) {
    return <FileCode2 className={`${className} text-[var(--text-secondary)] opacity-80`} />;
  }
  return <File className={`${className} opacity-60`} />;
}
