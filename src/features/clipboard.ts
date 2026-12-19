/** Global clipboard-to-reader shortcut and native clipboard bridge. */

import { listen } from '@tauri-apps/api/event';

import { api } from '../core/ipc';
import { getSettings, updateSettings } from '../core/settings';
import type {
  ClipboardReadEvent,
  HotkeyStatus,
  StdinDocument,
} from '../core/types';

export const CLIPBOARD_HOTKEY_LABEL = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)
  ? '⌥⇧⌘M'
  : 'Ctrl+Alt+Shift+M';

export async function initClipboardEvents(
  onDocument: (document: StdinDocument) => void | Promise<void>,
  onError: (message: string) => void,
): Promise<void> {
  try {
    await listen<ClipboardReadEvent>('clipboard-read', (event) => {
      if (event.payload.document) {
        void Promise.resolve(onDocument(event.payload.document));
      } else if (event.payload.error) {
        onError(event.payload.error.message);
      }
    });
  } catch (error) {
    console.warn('无法监听剪贴板热键:', error);
  }
}

export async function readClipboardDocument(): Promise<StdinDocument> {
  return api.readClipboardMarkdown();
}

export async function syncClipboardHotkey(): Promise<HotkeyStatus> {
  return api.setClipboardHotkey(getSettings().clipboardHotkey);
}

export async function setClipboardHotkeyEnabled(enabled: boolean): Promise<HotkeyStatus> {
  const status = await api.setClipboardHotkey(enabled);
  updateSettings({ clipboardHotkey: enabled });
  return status;
}

export async function clipboardHotkeyStatus(): Promise<HotkeyStatus> {
  return api.clipboardHotkeyStatus();
}
