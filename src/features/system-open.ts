/** Files, folders, stdin and pending --watch targets delivered by the OS/CLI. */

import { listen } from '@tauri-apps/api/event';

import { api } from '../core/ipc';
import { isMarkdownPath } from '../core/paths';
import { toAppError, type LaunchPayload, type StdinDocument } from '../core/types';

export interface SystemOpenHandlers {
  onFile: (path: string) => void | Promise<void>;
  onWorkspace: (path: string) => void | Promise<void>;
  onStdin: (document: StdinDocument) => void | Promise<void>;
  onPending?: (path: string) => void;
}

export interface SystemOpenController {
  takeInitialLaunch: () => Promise<boolean>;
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

const pendingWatchers = new Map<string, number>();

export function waitForPendingMarkdown(
  path: string,
  onReady: (path: string) => void | Promise<void>,
  onError?: (message: string) => void,
): () => void {
  const existing = pendingWatchers.get(path);
  if (existing !== undefined) window.clearTimeout(existing);
  let stopped = false;
  let attempt = 0;

  const poll = async (): Promise<void> => {
    if (stopped) return;
    try {
      await api.authorizeDocument(path);
      stopped = true;
      pendingWatchers.delete(path);
      await onReady(path);
    } catch (error) {
      const structured = toAppError(error);
      if (structured.code !== 'NOT_FOUND' && structured.code !== 'IO_ERROR') {
        stopped = true;
        pendingWatchers.delete(path);
        onError?.(structured.message);
        return;
      }
      attempt += 1;
      const delay = Math.min(1500, 250 + attempt * 50);
      const timer = window.setTimeout(() => { void poll(); }, delay);
      pendingWatchers.set(path, timer);
    }
  };
  void poll();
  return () => {
    stopped = true;
    const timer = pendingWatchers.get(path);
    if (timer !== undefined) window.clearTimeout(timer);
    pendingWatchers.delete(path);
  };
}

function hasTargets(payload: LaunchPayload): boolean {
  return payload.files.length > 0
    || payload.directories.length > 0
    || payload.pending.length > 0
    || payload.stdin !== null;
}

export async function initSystemOpen(handlers: SystemOpenHandlers): Promise<SystemOpenController> {
  let active = false;
  const queued: LaunchPayload[] = [];

  const dispatch = async (payload: LaunchPayload): Promise<void> => {
    for (const directory of payload.directories ?? []) {
      try {
        await handlers.onWorkspace(directory);
      } catch (error) {
        console.warn('无法打开工作区:', error);
      }
    }

    if (payload.stdin) {
      await handlers.onStdin(payload.stdin);
    }

    const path = selectMarkdownPath(payload.files);
    if (path) await handlers.onFile(path);

    if (payload.watch) {
      for (const pending of payload.pending ?? []) {
        handlers.onPending?.(pending);
        waitForPendingMarkdown(
          pending,
          (readyPath) => handlers.onFile(readyPath),
          (message) => console.warn('等待文件失败:', message),
        );
      }
    }
  };

  const receive = (payload: LaunchPayload): void => {
    if (!active) {
      queued.push(payload);
      return;
    }
    void dispatch(payload).catch((error: unknown) => console.warn('无法处理启动请求:', error));
  };

  try {
    await listen<LaunchPayload>('open-launch', (event) => receive(event.payload));
  } catch (error) {
    console.warn('无法监听系统打开事件:', error);
  }

  return {
    takeInitialLaunch: async () => {
      let initial: LaunchPayload | null = null;
      try {
        initial = await api.takeInitialLaunch();
      } catch (error) {
        console.warn('无法读取系统启动参数:', error);
      }
      active = true;
      const pending = [...queued];
      queued.length = 0;
      for (const payload of pending) await dispatch(payload).catch(() => undefined);
      if (initial) await dispatch(initial).catch(() => undefined);
      return Boolean(initial && hasTargets(initial)) || pending.some(hasTargets);
    },
  };
}

export function resetPendingWatchersForTest(): void {
  for (const timer of pendingWatchers.values()) window.clearTimeout(timer);
  pendingWatchers.clear();
}
