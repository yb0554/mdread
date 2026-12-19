/** Path helpers for display and comparison. Native paths stay untouched for IPC. */

/** Strip the Windows extended-length prefix so paths read naturally. */
export function formatDisplayPath(path: string): string {
  if (/^\\\\\?\\UNC\\/i.test(path)) return path.replace(/^\\\\\?\\UNC\\/i, '\\\\');
  return path.replace(/^\\\\\?\\/, '');
}

export function fileNameOf(path: string): string {
  const display = formatDisplayPath(path).replace(/[\\/]+$/, '');
  return display.split(/[\\/]/).filter(Boolean).pop() || display;
}

export function joinPath(root: string, relativePath: string): string {
  const separator = root.includes('\\') ? '\\' : '/';
  return `${root}${separator}${relativePath.replace(/\//g, separator)}`;
}

/** Path of `filePath` inside `workspacePath`, or null when it lives elsewhere. */
export function workspaceRelativePath(filePath: string, workspacePath: string): string | null {
  const file = formatDisplayPath(filePath);
  const root = formatDisplayPath(workspacePath).replace(/[\\/]+$/, '');
  const normalizedFile = normalizePath(file);
  const normalizedRoot = normalizePath(root);
  const prefix = normalizedRoot.endsWith('/') ? normalizedRoot : `${normalizedRoot}/`;
  if (!normalizedFile.startsWith(prefix)) return null;
  const offset = root.length === 0 ? 1 : root.length + 1;
  return file.slice(offset).replace(/\\/g, '/');
}

/** Comparable form of a path: unified separators, case-insensitive on Windows. */
export function normalizePath(path: string): string {
  const unified = formatDisplayPath(path).replace(/[\\/]+/g, '/').replace(/\/$/, '');
  const looksWindows = /^[a-z]:\//i.test(unified) || path.includes('\\');
  return looksWindows ? unified.toLowerCase() : unified;
}

export function isMarkdownPath(path: string): boolean {
  return /\.(?:md|markdown)$/i.test(path.trim());
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/** Rough reading time for mixed CJK / Latin text. */
export function estimateReadingMinutes(content: string): number {
  const cjk = (content.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const words = content
    .replace(/[\u4e00-\u9fff]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  const minutes = cjk / 400 + words / 220;
  return Math.max(1, Math.ceil(minutes));
}
