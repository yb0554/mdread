/** Drag & drop: drop a Markdown file on the window to read it. */

import { listen, type UnlistenFn } from '@tauri-apps/api/event';

import { isMarkdownPath } from '../core/paths';

const unlistenFns: UnlistenFn[] = [];

export async function initDragDrop(onDrop: (path: string) => void): Promise<void> {
  const app = document.getElementById('app');

  try {
    unlistenFns.push(await listen<{ paths: string[] }>('tauri://drag-drop', (event) => {
      app?.classList.remove('drag-over');
      const path = event.payload.paths?.find(isMarkdownPath);
      if (path) onDrop(path);
    }));
    unlistenFns.push(await listen('tauri://drag-enter', () => app?.classList.add('drag-over')));
    unlistenFns.push(await listen('tauri://drag-leave', () => app?.classList.remove('drag-over')));
  } catch {
    // Drag events are optional; the app stays fully usable without them.
  }
}

export function cleanupDragDrop(): void {
  for (const unlisten of unlistenFns) unlisten();
  unlistenFns.length = 0;
}
