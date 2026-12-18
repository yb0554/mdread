/** Documents delivered by the OS: launch arguments and second instances. */

import { listen } from '@tauri-apps/api/event';

import { api } from '../core/ipc';
import { isMarkdownPath } from '../core/paths';

export interface OpenDocumentsPayload {
  paths: string[];
}

/**
 * Pick the first Markdown path from an OS-delivered payload. The Rust side
 * performs authoritative canonicalization and authorization; this guard only
 * keeps malformed payloads from producing confusing UI errors.
 */
export function selectMarkdownPath(paths: readonly string[] | undefined): string | null {
  if (!paths) return null;
  for (const path of paths) {
    const normalized = path.trim();
    if (normalized && isMarkdownPath(normalized)) return normalized;
  }
  return null;
}

export async function initSystemOpen(onOpen: (path: string) => void): Promise<boolean> {
  await listen<OpenDocumentsPayload>('open-documents', (event) => {
    const path = selectMarkdownPath(event.payload.paths);
    if (path) onOpen(path);
  });

  try {
    const paths = await api.takeInitialLaunchPaths();
    const path = selectMarkdownPath(paths);
    if (path) {
      onOpen(path);
      return true;
    }
  } catch (error) {
    console.warn('无法读取系统启动文件:', error);
  }
  return false;
}
