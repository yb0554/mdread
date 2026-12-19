/** mdread entry point: wires the reading shell to its features. */

import { open as openDialog } from '@tauri-apps/plugin-dialog';

import { icon } from './core/icons';
import { estimateReadingMinutes, formatBytes, formatDisplayPath, joinPath } from './core/paths';
import {
  getSettings,
  isFavorite,
  pushRecent,
  subscribeSettings,
  toggleFavorite,
  updateSettings,
} from './core/settings';
import { toAppError, type DocumentPayload, type FileSelection, type StdinDocument } from './core/types';
import {
  FONT_OPTIONS,
  THEME_OPTIONS,
  WIDTH_OPTIONS,
  cycleTheme,
  initAppearance,
  resetZoom,
  setFont,
  setTheme,
  setWidth,
  zoom,
} from './features/appearance';
import {
  CLIPBOARD_HOTKEY_LABEL,
  initClipboardEvents,
  readClipboardDocument,
  setClipboardHotkeyEnabled,
  syncClipboardHotkey,
} from './features/clipboard';
import { initDragDrop } from './features/dragdrop';
import {
  areRemoteImagesAllowed,
  currentDocument,
  currentPath,
  initPositionTracking,
  onDocumentLoaded,
  openByPath,
  openByRef,
  openVirtualDocument,
  refreshDocumentLayout,
  revealCurrentDocument,
  setRemoteImagesAllowed,
  showIdleState,
} from './features/document';
import { closeFind, initFind, isFindOpen, openFind } from './features/find';
import { goBack, goForward, initHistory, pushHistory } from './features/history';
import { initLists } from './features/lists';
import { initOutline, toggleOutline } from './features/outline';
import {
  closePalette,
  initPalette,
  invalidatePaletteDocuments,
  isPaletteOpen,
  openPalette,
  type PaletteItem,
} from './features/palette';
import { printDocument } from './features/print';
import {
  initQuickLook,
  isMacPlatform,
  quickLookStatus,
  toggleQuickLook,
} from './features/quicklook';
import { parseSearchQuery } from './features/search-query';
import { initShell, initShortcuts, showToast, toggleFocus, toggleSidebar } from './features/shell';
import { initSystemOpen } from './features/system-open';
import {
  addWorkspace,
  displayDocumentPath,
  findSelection,
  initWorkspaceTree,
  listAllDocuments,
  onFileSelect,
  registerWorkspacePath,
  search,
  syncSelection,
} from './features/workspace';

interface OpenIntent {
  recordRecent?: boolean;
  pushNavigation?: boolean;
}

const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
const mod = (keys: string): string => (isMac ? `⌘${keys}` : `Ctrl+${keys}`);

function injectStaticIcons(): void {
  const icons: Record<string, Parameters<typeof icon>[0]> = {
    'add-workspace-btn': 'plus',
    'favorite-toggle': 'star',
    'palette-btn': 'command',
    'outline-toggle': 'outline',
    'focus-toggle': 'focus',
    'outline-close': 'close',
    'find-close': 'close',
  };
  for (const [id, name] of Object.entries(icons)) {
    document.getElementById(id)?.appendChild(icon(name));
  }
}

async function openSelection(selection: FileSelection, intent: OpenIntent = {}): Promise<void> {
  const payload = await openByRef(selection.documentRef, { path: selection.absolutePath });
  if (!payload) return;
  await syncSelection(selection.absolutePath);
  finishOpen(selection.absolutePath, intent);
}

async function openPath(path: string, intent: OpenIntent = {}): Promise<void> {
  const selection = findSelection(path);
  const payload = selection
    ? await openByRef(selection.documentRef, { path })
    : await openByPath(path);
  if (!payload) return;
  await syncSelection(path);
  finishOpen(path, intent);
}

function finishOpen(path: string, intent: OpenIntent): void {
  updateSettings({ lastDocument: path });
  if (intent.recordRecent !== false) pushRecent(path);
  if (intent.pushNavigation !== false) pushHistory(path);
  syncFavoriteButton();
}

async function handleAddWorkspace(): Promise<void> {
  try {
    const workspace = await addWorkspace();
    if (workspace) {
      invalidatePaletteDocuments();
      showToast(`已添加「${workspace.name}」`);
    }
  } catch (error) {
    showToast(toAppError(error).message, 'error');
  }
}

async function handleOpenFile(): Promise<void> {
  try {
    const selected = await openDialog({
      multiple: false,
      filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
    });
    if (typeof selected === 'string') {
      await openPath(selected, { recordRecent: true, pushNavigation: true });
    }
  } catch (error) {
    showToast(toAppError(error).message, 'error');
  }
}

async function openClipboardDocument(document: StdinDocument): Promise<void> {
  const payload = await openVirtualDocument(document, '来自剪贴板');
  if (payload) showToast('已打开剪贴板文档 · 不会写入磁盘');
}

async function handleReadClipboard(): Promise<void> {
  try {
    await openClipboardDocument(await readClipboardDocument());
  } catch (error) {
    showToast(toAppError(error).message, 'error');
  }
}

async function handleToggleClipboardHotkey(): Promise<void> {
  const enabled = !getSettings().clipboardHotkey;
  try {
    const status = await setClipboardHotkeyEnabled(enabled);
    if (enabled && !status.registered) {
      updateSettings({ clipboardHotkey: false });
      showToast(`全局热键注册失败：${status.error ?? '快捷键不可用'}`, 'error');
      return;
    }
    showToast(enabled ? `剪贴板热键已开启 · ${CLIPBOARD_HOTKEY_LABEL}` : '剪贴板热键已关闭');
  } catch (error) {
    showToast(toAppError(error).message, 'error');
  }
}

async function handleToggleQuickLook(): Promise<void> {
  try {
    const status = await toggleQuickLook();
    showToast(status.message);
  } catch (error) {
    showToast(toAppError(error).message, 'error');
  }
}

function handleToggleFavorite(): void {
  const path = currentPath();
  if (!path) {
    showToast('内存文档不会加入收藏');
    return;
  }
  const added = toggleFavorite(path);
  showToast(added ? '已加入收藏' : '已取消收藏');
}

function syncFavoriteButton(): void {
  const button = document.getElementById('favorite-toggle') as HTMLButtonElement | null;
  if (!button) return;
  const path = currentPath();
  const favorite = isFavorite(path);
  button.disabled = !path;
  button.classList.toggle('active', favorite);
  button.setAttribute('aria-pressed', String(favorite));
  button.title = favorite ? '取消收藏' : '收藏当前文档';
  button.setAttribute('aria-label', button.title);
}

function renderMeta(payload: DocumentPayload, path: string): void {
  const meta = document.getElementById('document-meta');
  if (!meta) return;
  const displayPath = displayDocumentPath(path);
  meta.replaceChildren(document.createTextNode([
    displayPath,
    formatBytes(payload.byteSize),
    `约 ${estimateReadingMinutes(payload.content)} 分钟`,
  ].join('  ·  ')));
  for (const warning of payload.warnings) {
    const note = document.createElement('span');
    note.className = 'meta-warning';
    note.textContent = warning;
    meta.appendChild(note);
  }
  meta.title = formatDisplayPath(path);
  meta.hidden = false;
}

function initSearchBox(): void {
  const input = document.getElementById('file-search') as HTMLInputElement | null;
  if (!input) return;
  input.title = '按文件名搜索；输入 content: 关键词 可扫描 Markdown 正文';
  let timer: number | null = null;
  input.addEventListener('input', () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      const { query, mode } = parseSearchQuery(input.value);
      void search(query, mode);
    }, 250);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    input.value = '';
    void search('', 'filename');
    input.blur();
  });
}

function labelOf<T extends string>(options: { value: T; label: string }[], value: T): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

function commands(): PaletteItem[] {
  const settings = getSettings();
  const hasDocument = Boolean(currentDocument());
  const hasDiskDocument = Boolean(currentPath());
  const quickLook = quickLookStatus();
  const item = (
    id: string,
    title: string,
    run: () => void | Promise<void>,
    extra: Partial<PaletteItem> = {},
  ): PaletteItem => ({ id, title, group: 'command', run, ...extra });

  return [
    item('add-workspace', '添加文件夹', handleAddWorkspace, { glyph: 'plus', shortcut: mod('O') }),
    item('open-file', '打开文件…', handleOpenFile, { glyph: 'file' }),
    item('read-clipboard', '读取剪贴板 Markdown', handleReadClipboard, {
      glyph: 'copy',
      shortcut: CLIPBOARD_HOTKEY_LABEL,
    }),
    item(
      'clipboard-hotkey',
      `剪贴板全局热键：${settings.clipboardHotkey ? '已开启' : '已关闭'}`,
      handleToggleClipboardHotkey,
      { glyph: 'command' },
    ),
    ...(isMacPlatform ? [
      item(
        'quicklook',
        quickLook.installed ? '移除 Quick Look 空格预览' : '安装 Quick Look 空格预览',
        handleToggleQuickLook,
        { glyph: 'external' },
      ),
    ] : []),
    item('find', '在文档中查找', openFind, { glyph: 'search', shortcut: mod('F') }),
    item('print', '打印 / 导出 PDF', printDocument, { glyph: 'print', shortcut: mod('P') }),
    item('reveal', '在文件管理器中显示当前文档', async () => {
      if (!hasDiskDocument) {
        showToast(hasDocument ? '内存文档没有磁盘路径' : '当前没有打开的文档');
        return;
      }
      await revealCurrentDocument().catch((error: unknown) => showToast(toAppError(error).message, 'error'));
    }, { glyph: 'external' }),
    item('favorite', isFavorite(currentPath()) ? '取消收藏当前文档' : '收藏当前文档', handleToggleFavorite, { glyph: 'star' }),
    item('theme-cycle', `切换主题（当前：${labelOf(THEME_OPTIONS, settings.theme)}）`, () => {
      const next = cycleTheme();
      showToast(`主题：${labelOf(THEME_OPTIONS, next)}`);
    }),
    ...THEME_OPTIONS.map((option) => item(`theme-${option.value}`, `主题：${option.label}`, () => setTheme(option.value))),
    ...FONT_OPTIONS.map((option) => item(`font-${option.value}`, `字体：${option.label}`, () => setFont(option.value))),
    ...WIDTH_OPTIONS.map((option) => item(`width-${option.value}`, `阅读宽度：${option.label}`, () => setWidth(option.value))),
    item('zoom-in', '放大字号', () => zoom(1), { shortcut: mod('=') }),
    item('zoom-out', '缩小字号', () => zoom(-1), { shortcut: mod('-') }),
    item('zoom-reset', '重置字号', resetZoom, { shortcut: mod('0') }),
    item('sidebar', '显示 / 隐藏侧栏', () => toggleSidebar(), { glyph: 'sidebar', shortcut: mod('B') }),
    item('outline', '显示 / 隐藏目录', () => toggleOutline(), { glyph: 'outline', shortcut: isMac ? '⇧⌘O' : 'Ctrl+Shift+O' }),
    item('focus', '专注模式', () => toggleFocus(), { glyph: 'focus', shortcut: isMac ? '⌘\\' : 'Ctrl+\\' }),
    item('back', '后退', goBack, { glyph: 'back', shortcut: 'Alt+←' }),
    item('forward', '前进', goForward, { glyph: 'forward', shortcut: 'Alt+→' }),
    item('remote-images', areRemoteImagesAllowed() ? '禁止远程图片' : '允许远程图片', () => {
      void setRemoteImagesAllowed(!areRemoteImagesAllowed()).then(() => {
        showToast(areRemoteImagesAllowed() ? '已允许远程图片' : '已阻止远程图片');
      });
    }, { glyph: 'image' }),
    item('clear-recent', '清空最近文件', () => { updateSettings({ recent: [] }); }),
  ];
}

async function documentItems(): Promise<PaletteItem[]> {
  const documents = await listAllDocuments();
  return documents.map(({ workspace, document }) => ({
    id: `${workspace.id}:${document.relativePath}`,
    title: document.name,
    subtitle: `${workspace.name} / ${document.relativePath}`,
    glyph: 'file' as const,
    group: 'document' as const,
    run: () => openSelection({
      documentRef: document.documentRef,
      absolutePath: joinPath(workspace.path, document.relativePath),
    }, { recordRecent: true, pushNavigation: true }),
  }));
}

function handleActionClick(event: MouseEvent): void {
  const target = (event.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!target) return;
  switch (target.dataset.action) {
    case 'add-workspace': void handleAddWorkspace(); break;
    case 'read-clipboard': void handleReadClipboard(); break;
    case 'open-palette': openPalette(); break;
    case 'toggle-favorite': handleToggleFavorite(); break;
    case 'toggle-outline': toggleOutline(); break;
    case 'toggle-focus': toggleFocus(); break;
    default:
  }
}

function layoutSignature(): string {
  const settings = getSettings();
  return [
    settings.font,
    settings.width,
    settings.scale,
    settings.sidebarVisible,
    settings.sidebarWidth,
    settings.outlineVisible,
    settings.focus,
  ].join(':');
}

async function bootstrap(): Promise<void> {
  injectStaticIcons();
  initAppearance();
  initShell();
  initFind();
  initOutline();
  initSearchBox();
  initPositionTracking();
  initLists({ open: (path) => { void openPath(path, { recordRecent: true, pushNavigation: true }); } });
  initHistory((path) => { void openPath(path, { recordRecent: false, pushNavigation: false }); });
  initPalette({ commands, documents: documentItems });

  // Register OS + clipboard listeners before reading the launch payload.
  const systemOpen = await initSystemOpen({
    onFile: (path) => openPath(path, { recordRecent: true, pushNavigation: true }),
    onWorkspace: async (path) => {
      const workspace = await registerWorkspacePath(path);
      invalidatePaletteDocuments();
      if (workspace) showToast(`已添加「${workspace.name}」`);
    },
    onStdin: async (document) => {
      await openVirtualDocument(document, '来自标准输入');
    },
    onPending: (path) => {
      const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
      showToast(`正在等待「${name}」出现…`);
    },
  });
  await initClipboardEvents(
    async (document) => { await openClipboardDocument(document); },
    (message) => showToast(message, 'error'),
  );

  document.addEventListener('click', handleActionClick);
  subscribeSettings(syncFavoriteButton);
  let lastLayout = layoutSignature();
  subscribeSettings(() => {
    const nextLayout = layoutSignature();
    if (nextLayout !== lastLayout) {
      lastLayout = nextLayout;
      refreshDocumentLayout();
    }
  });
  onDocumentLoaded((payload, path) => {
    renderMeta(payload, path);
    syncFavoriteButton();
  });

  initShortcuts({
    'add-workspace': () => { void handleAddWorkspace(); },
    'command-palette': () => (isPaletteOpen() ? closePalette() : openPalette()),
    find: openFind,
    print: () => { void printDocument(); },
    'toggle-sidebar': () => toggleSidebar(),
    'toggle-outline': () => toggleOutline(),
    'toggle-focus': () => toggleFocus(),
    'zoom-in': () => zoom(1),
    'zoom-out': () => zoom(-1),
    'zoom-reset': resetZoom,
    back: goBack,
    forward: goForward,
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (isPaletteOpen()) closePalette();
    else if (isFindOpen()) closeFind();
    else if (getSettings().focus) toggleFocus(false);
  });

  const tree = document.getElementById('file-tree');
  if (tree) {
    await initWorkspaceTree(tree);
    onFileSelect((selection) => { void openSelection(selection, { recordRecent: true, pushNavigation: true }); });
  }
  void initDragDrop((path) => { void openPath(path, { recordRecent: true, pushNavigation: true }); });

  await initQuickLook();
  void syncClipboardHotkey().then((status) => {
    if (getSettings().clipboardHotkey && !status.registered) {
      updateSettings({ clipboardHotkey: false });
      showToast(`剪贴板热键不可用：${status.error ?? '快捷键被占用'}`, 'error');
    }
  }).catch(() => undefined);

  if (!tree) return;
  const openedBySystem = await systemOpen.takeInitialLaunch();
  const lastDocument = getSettings().lastDocument;
  if (!openedBySystem && lastDocument) {
    await openPath(lastDocument, { recordRecent: false, pushNavigation: false });
  } else if (!openedBySystem && !lastDocument) {
    showIdleState();
  }
}

if (new URLSearchParams(window.location.search).has('bench')) {
  void import('./features/bench-harness')
    .then((module) => module.initBenchHarness())
    .catch((error: unknown) => console.error('Benchmark harness failed:', error));
} else {
  void bootstrap();
}
