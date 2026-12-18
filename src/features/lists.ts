/** Favorites and recent documents in the sidebar. */

import { button, el, iconButton } from '../core/dom';
import { icon } from '../core/icons';
import { fileNameOf, formatDisplayPath } from '../core/paths';
import { clearRecent, getSettings, removeRecent, subscribeSettings } from '../core/settings';

export interface ListHandlers {
  open: (path: string) => void;
}

let handlers: ListHandlers | null = null;
let contextMenu: HTMLElement | null = null;

async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Fall through to the textarea fallback.
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  textarea.remove();
}

function hideContextMenu(): void {
  contextMenu?.remove();
  contextMenu = null;
}

function showContextMenu(path: string, x: number, y: number): void {
  hideContextMenu();
  const menu = el('div', {
    className: 'context-menu',
    attrs: { role: 'menu', 'aria-label': '文件操作' },
  });
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - 200))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - 96))}px`;

  const copy = button({
    className: 'context-menu-item',
    text: '复制完整路径',
    attrs: { role: 'menuitem' },
    onClick: () => {
      void copyText(path).then(() => {
        copy.textContent = '已复制';
        window.setTimeout(hideContextMenu, 500);
      });
    },
  });
  menu.appendChild(copy);
  document.body.appendChild(menu);
  contextMenu = menu;
  copy.focus();
}

function renderSection(
  id: string,
  title: string,
  paths: readonly string[],
  options: { glyph: 'star' | 'file'; removable: boolean; clearable: boolean },
): void {
  const container = document.getElementById(id);
  if (!container) return;
  container.replaceChildren();
  container.hidden = paths.length === 0;
  if (paths.length === 0) return;

  const header = el('div', { className: 'list-header' }, [el('span', { text: title })]);
  if (options.clearable) {
    header.appendChild(button({
      className: 'list-header-action',
      text: '清空',
      title: '清空最近文件',
      label: '清空最近文件',
      onClick: clearRecent,
    }));
  }
  container.appendChild(header);

  for (const path of paths) {
    const name = fileNameOf(path);
    const displayPath = formatDisplayPath(path);
    const row = el('div', { className: 'list-row' });
    const open = button({
      className: 'list-open',
      title: displayPath,
      label: `打开 ${name}`,
      onClick: () => handlers?.open(path),
    }, [
      el('span', { className: 'list-icon' }, [icon(options.glyph)]),
      el('span', { className: 'list-label', text: name }),
    ]);
    open.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      showContextMenu(displayPath, event.clientX, event.clientY);
    });
    open.addEventListener('keydown', (event) => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      event.preventDefault();
      const bounds = open.getBoundingClientRect();
      showContextMenu(displayPath, bounds.left + 12, bounds.bottom + 4);
    });
    row.appendChild(open);
    if (options.removable) {
      row.appendChild(iconButton(icon('close'), `从最近文件中移除 ${name}`, () => removeRecent(path), 'list-remove'));
    }
    container.appendChild(row);
  }
}

export function renderLists(): void {
  const settings = getSettings();
  renderSection('favorites', '收藏', settings.favorites, { glyph: 'star', removable: false, clearable: false });
  renderSection('recent', '最近', settings.recent, { glyph: 'file', removable: true, clearable: true });
}

export function initLists(next: ListHandlers): void {
  handlers = next;
  document.addEventListener('pointerdown', (event) => {
    if (contextMenu && !contextMenu.contains(event.target as Node)) hideContextMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hideContextMenu();
  });
  subscribeSettings(renderLists);
  renderLists();
}
