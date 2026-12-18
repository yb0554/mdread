/** Application chrome: sidebar, focus mode, shortcuts and toasts. */

import { getSettings, subscribeSettings, updateSettings } from '../core/settings';

export type ShortcutAction =
  | 'add-workspace'
  | 'command-palette'
  | 'find'
  | 'print'
  | 'toggle-sidebar'
  | 'toggle-outline'
  | 'toggle-focus'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'back'
  | 'forward';

const MIN_SIDEBAR = 200;
const MAX_SIDEBAR = 520;

let toastTimer: number | null = null;

export function showToast(message: string, tone: 'info' | 'error' = 'info'): void {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.dataset.tone = tone;
  toast.hidden = false;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
    toastTimer = null;
  }, 2600);
}

export function toggleSidebar(force?: boolean): void {
  updateSettings({ sidebarVisible: force ?? !getSettings().sidebarVisible });
}

export function toggleFocus(force?: boolean): void {
  const next = force ?? !getSettings().focus;
  updateSettings({ focus: next });
  if (next) showToast('专注模式 · 按 Esc 退出');
}

function applyLayout(): void {
  const settings = getSettings();
  const app = document.getElementById('app');
  const sidebar = document.getElementById('sidebar');
  const resizer = document.getElementById('sidebar-resizer');
  if (!app || !sidebar || !resizer) return;

  const sidebarVisible = settings.sidebarVisible && !settings.focus;
  sidebar.hidden = !sidebarVisible;
  resizer.hidden = !sidebarVisible;
  sidebar.style.width = `${settings.sidebarWidth}px`;
  app.classList.toggle('focus', settings.focus);
}

function initResizer(): void {
  const resizer = document.getElementById('sidebar-resizer');
  const sidebar = document.getElementById('sidebar');
  if (!resizer || !sidebar) return;

  resizer.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    resizer.setPointerCapture(event.pointerId);
    document.body.classList.add('resizing');
    const move = (moveEvent: PointerEvent): void => {
      const width = Math.min(MAX_SIDEBAR, Math.max(MIN_SIDEBAR, moveEvent.clientX));
      sidebar.style.width = `${width}px`;
    };
    const finish = (): void => {
      resizer.removeEventListener('pointermove', move);
      resizer.removeEventListener('pointerup', finish);
      resizer.removeEventListener('pointercancel', finish);
      document.body.classList.remove('resizing');
      updateSettings({ sidebarWidth: Math.round(sidebar.getBoundingClientRect().width) });
    };
    resizer.addEventListener('pointermove', move);
    resizer.addEventListener('pointerup', finish);
    resizer.addEventListener('pointercancel', finish);
  });

  resizer.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const delta = event.key === 'ArrowLeft' ? -16 : 16;
    const width = Math.min(MAX_SIDEBAR, Math.max(MIN_SIDEBAR, getSettings().sidebarWidth + delta));
    updateSettings({ sidebarWidth: width });
  });
}

export function initShell(): void {
  // Focus mode is a temporary state: never start a session inside it.
  if (getSettings().focus) updateSettings({ focus: false });
  applyLayout();
  subscribeSettings(applyLayout);
  initResizer();
}

export function initShortcuts(handlers: Record<ShortcutAction, () => void>): void {
  document.addEventListener('keydown', (event) => {
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    let action: ShortcutAction | null = null;

    if (ctrl && !event.altKey && !event.shiftKey) {
      if (key === 'o') action = 'add-workspace';
      else if (key === 'k') action = 'command-palette';
      else if (key === 'f') action = 'find';
      else if (key === 'p') action = 'print';
      else if (key === 'b') action = 'toggle-sidebar';
      else if (key === '\\') action = 'toggle-focus';
      else if (key === '=' || key === '+') action = 'zoom-in';
      else if (key === '-') action = 'zoom-out';
      else if (key === '0') action = 'zoom-reset';
    } else if (ctrl && event.shiftKey && key === 'o') {
      action = 'toggle-outline';
    } else if (event.altKey && !ctrl) {
      if (key === 'arrowleft') action = 'back';
      else if (key === 'arrowright') action = 'forward';
    }

    if (!action) return;
    event.preventDefault();
    handlers[action]();
  });
}
