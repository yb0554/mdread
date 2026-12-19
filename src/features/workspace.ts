/** Workspace tree: lazy directories, retryable failures, search and listings. */

import { open } from '@tauri-apps/plugin-dialog';

import { button, el, iconButton } from '../core/dom';
import { icon } from '../core/icons';
import { api } from '../core/ipc';
import { formatDisplayPath, joinPath, normalizePath, workspaceRelativePath } from '../core/paths';
import { getSettings, updateSettings } from '../core/settings';
import type {
  FileEntry,
  FileSelection,
  SearchResult,
  WorkspaceDescriptor,
  WorkspaceDocument,
} from '../core/types';

export interface WorkspaceDocumentItem {
  workspace: WorkspaceDescriptor;
  document: WorkspaceDocument;
}

const workspaces = new Map<string, WorkspaceDescriptor>();
const directoryCache = new Map<string, FileEntry[]>();
const documentCache = new Map<string, WorkspaceDocument[]>();

let container: HTMLElement | null = null;
let selectListener: ((selection: FileSelection) => void) | null = null;
let searchRequest = 0;
let activeSearchRequestId: string | null = null;

const cacheKey = (workspaceId: string, relativePath: string): string => `${workspaceId}:${relativePath}`;

function persistWorkspaces(): void {
  updateSettings({ workspaces: [...workspaces.values()].map((workspace) => workspace.path) });
}

function invalidateWorkspace(workspaceId: string): void {
  for (const key of [...directoryCache.keys()]) {
    if (key.startsWith(`${workspaceId}:`)) directoryCache.delete(key);
  }
  documentCache.delete(workspaceId);
}

async function listDirectory(
  workspaceId: string,
  relativePath: string,
  forceRefresh = false,
): Promise<FileEntry[]> {
  const key = cacheKey(workspaceId, relativePath);
  if (!forceRefresh && directoryCache.has(key)) return directoryCache.get(key)!;
  const entries = await api.listDirectory(workspaceId, relativePath || null);
  directoryCache.set(key, entries);
  return entries;
}

function treeNote(text: string): HTMLElement {
  return el('div', { className: 'tree-note', text });
}

function createRow(entry: FileEntry, workspace: WorkspaceDescriptor): HTMLButtonElement {
  const row = button({ className: 'tree-row', title: entry.name, label: entry.name });
  row.dataset.relativePath = entry.relativePath;
  row.dataset.workspaceId = workspace.id;
  row.dataset.absolutePath = joinPath(workspace.path, entry.relativePath);

  const chevron = el('span', { className: 'tree-chevron' }, [icon('chevron')]);
  const glyph = el('span', { className: 'tree-icon' }, [icon(entry.isDir ? 'folder' : 'file')]);
  const label = el('span', { className: 'tree-label', text: entry.name });
  row.append(chevron, glyph, label);
  return row;
}

function createFileNode(entry: FileEntry, workspace: WorkspaceDescriptor): HTMLElement {
  const node = el('div', { className: 'tree-node file', attrs: { role: 'treeitem' } });
  const row = createRow(entry, workspace);
  row.addEventListener('click', () => {
    selectFile({
      documentRef: { workspaceId: workspace.id, relativePath: entry.relativePath },
      absolutePath: row.dataset.absolutePath ?? '',
    }, node);
  });
  node.appendChild(row);
  return node;
}

function createFolderNode(entry: FileEntry, workspace: WorkspaceDescriptor): HTMLElement {
  const node = el('div', { className: 'tree-node folder', attrs: { role: 'treeitem' } });
  const row = createRow(entry, workspace);
  const children = el('div', { className: 'tree-children', attrs: { role: 'group' } });
  children.hidden = true;
  row.setAttribute('aria-expanded', 'false');
  node.append(row, children);

  let expanded = false;
  let loaded = false;
  row.addEventListener('click', async () => {
    expanded = !expanded;
    row.setAttribute('aria-expanded', String(expanded));
    node.classList.toggle('expanded', expanded);
    children.hidden = !expanded;
    if (expanded && !loaded) {
      loaded = await loadChildren(children, workspace, entry.relativePath);
    }
  });
  return node;
}

async function loadChildren(
  target: HTMLElement,
  workspace: WorkspaceDescriptor,
  relativePath: string,
  forceRefresh = false,
): Promise<boolean> {
  target.replaceChildren(treeNote('加载中…'));
  try {
    const entries = await listDirectory(workspace.id, relativePath, forceRefresh);
    target.replaceChildren();
    if (entries.length === 0) {
      target.appendChild(treeNote('没有可阅读的 Markdown'));
      return true;
    }
    for (const entry of entries) {
      target.appendChild(entry.isDir
        ? createFolderNode(entry, workspace)
        : createFileNode(entry, workspace));
    }
    return true;
  } catch (error) {
    const retry = button({
      className: 'tree-retry',
      text: '加载失败，点击重试',
      title: `重新加载目录：${String(error)}`,
      onClick: () => { void loadChildren(target, workspace, relativePath, true); },
    });
    target.replaceChildren(retry);
    return false;
  }
}

function createRootNode(workspace: WorkspaceDescriptor): HTMLElement {
  const root = el('section', {
    className: 'tree-root',
    attrs: { role: 'treeitem' },
  });
  root.dataset.workspaceId = workspace.id;
  root.dataset.workspacePath = workspace.path;

  const header = el('div', { className: 'tree-root-header' });
  const toggle = button({ className: 'tree-root-toggle', title: `折叠 ${workspace.name}`, label: `折叠工作区 ${workspace.name}` }, [icon('chevron')]);
  toggle.setAttribute('aria-expanded', 'true');
  const name = el('span', { className: 'tree-root-name', text: workspace.name, title: workspace.path });
  const actions = el('div', { className: 'tree-root-actions' });
  const refresh = iconButton(icon('refresh'), `刷新 ${workspace.name}`, () => { void refreshWorkspace(workspace, children); });
  const remove = iconButton(icon('close'), `移除 ${workspace.name}`, () => { void removeWorkspace(workspace, root); });
  actions.append(refresh, remove);
  header.append(toggle, name, actions);

  const children = el('div', { className: 'tree-children', attrs: { role: 'group' } });
  root.append(header, children);

  let expanded = true;
  const setExpanded = (value: boolean): void => {
    expanded = value;
    toggle.setAttribute('aria-expanded', String(value));
    toggle.title = `${value ? '折叠' : '展开'} ${workspace.name}`;
    toggle.setAttribute('aria-label', `${value ? '折叠' : '展开'}工作区 ${workspace.name}`);
    root.classList.toggle('collapsed', !value);
    children.hidden = !value;
  };

  toggle.addEventListener('click', () => setExpanded(!expanded));
  void loadChildren(children, workspace, '');
  return root;
}

async function refreshWorkspace(
  workspace: WorkspaceDescriptor,
  children: HTMLElement,
): Promise<void> {
  invalidateWorkspace(workspace.id);
  await loadChildren(children, workspace, '', true);
}

async function removeWorkspace(workspace: WorkspaceDescriptor, root: HTMLElement): Promise<void> {
  if (!window.confirm(`从 mdread 移除「${workspace.name}」？\n不会删除任何文件。`)) return;
  await api.removeWorkspace(workspace.id).catch(() => undefined);
  workspaces.delete(workspace.id);
  invalidateWorkspace(workspace.id);
  persistWorkspaces();
  root.remove();
  if (workspaces.size === 0) renderEmptyTree();
}

function renderEmptyTree(): void {
  container?.replaceChildren(el('p', {
    className: 'sidebar-hint',
    text: '还没有文件夹。添加一个开始阅读。',
  }));
}

function selectFile(selection: FileSelection, node?: HTMLElement): void {
  document.querySelectorAll('.tree-node.file.selected').forEach((item) => item.classList.remove('selected'));
  node?.classList.add('selected');
  selectListener?.(selection);
}

function installKeyboardNavigation(target: HTMLElement): void {
  target.addEventListener('keydown', (event) => {
    const active = document.activeElement as HTMLElement | null;
    if (!active?.matches('.tree-row, .tree-root-toggle')) return;
    const rows = [...target.querySelectorAll<HTMLElement>('.tree-row, .tree-root-toggle')]
      .filter((row) => !row.closest('[hidden]'));
    const index = rows.indexOf(active);
    if (index < 0) return;

    const move = (nextIndex: number): void => {
      event.preventDefault();
      rows[Math.min(rows.length - 1, Math.max(0, nextIndex))]?.focus();
    };
    switch (event.key) {
      case 'ArrowDown': return move(index + 1);
      case 'ArrowUp': return move(index - 1);
      case 'Home': return move(0);
      case 'End': return move(rows.length - 1);
      case 'ArrowRight':
        if (active.getAttribute('aria-expanded') === 'false') {
          event.preventDefault();
          active.click();
        }
        return;
      case 'ArrowLeft':
        if (active.getAttribute('aria-expanded') === 'true') {
          event.preventDefault();
          active.click();
        }
        return;
      default:
    }
  });
}

export async function initWorkspaceTree(target: HTMLElement): Promise<void> {
  container = target;
  target.setAttribute('role', 'tree');
  target.setAttribute('aria-label', 'Markdown 文件树');
  installKeyboardNavigation(target);
  target.replaceChildren();
  workspaces.clear();
  directoryCache.clear();
  documentCache.clear();

  for (const path of [...new Set(getSettings().workspaces)]) {
    try {
      const workspace = await api.registerWorkspace(path);
      if (workspaces.has(workspace.id)) continue;
      workspaces.set(workspace.id, workspace);
      target.appendChild(createRootNode(workspace));
    } catch {
      // Missing or revoked folders are dropped from the session.
    }
  }
  persistWorkspaces();
  if (workspaces.size === 0) renderEmptyTree();
}

export async function addWorkspace(): Promise<WorkspaceDescriptor | null> {
  const selected = await open({ directory: true, multiple: false });
  if (!selected || typeof selected !== 'string') return null;
  return registerWorkspacePath(selected);
}

export async function registerWorkspacePath(
  path: string,
): Promise<WorkspaceDescriptor | null> {
  const normalized = normalizePath(path);
  const existing = [...workspaces.values()].find(
    (candidate) => normalizePath(candidate.path) === normalized,
  );
  if (existing) return null;
  const workspace = await api.registerWorkspace(path);
  if (workspaces.has(workspace.id)) return null;
  workspaces.set(workspace.id, workspace);
  persistWorkspaces();
  if (container) {
    container.querySelector('.sidebar-hint')?.remove();
    container.appendChild(createRootNode(workspace));
  }
  return workspace;
}

export function onFileSelect(listener: (selection: FileSelection) => void): void {
  selectListener = listener;
}

export function getWorkspaces(): WorkspaceDescriptor[] {
  return [...workspaces.values()];
}

/** Prefer `workspace / relative/path` over an absolute path in the reading header. */
export function displayDocumentPath(path: string): string {
  const match = [...workspaces.values()]
    .map((workspace) => ({ workspace, relative: workspaceRelativePath(path, workspace.path) }))
    .filter((entry): entry is { workspace: WorkspaceDescriptor; relative: string } => entry.relative !== null)
    .sort((left, right) => right.workspace.path.length - left.workspace.path.length)[0];
  return match ? `${match.workspace.name} / ${match.relative}` : formatDisplayPath(path);
}

export function findSelection(path: string): FileSelection | null {
  const normalized = normalizePath(path);
  const workspace = [...workspaces.values()]
    .filter((candidate) => normalized.startsWith(`${normalizePath(candidate.path)}/`))
    .sort((left, right) => right.path.length - left.path.length)[0];
  if (!workspace) return null;
  const relativePath = normalized.slice(normalizePath(workspace.path).length + 1);
  return {
    documentRef: { workspaceId: workspace.id, relativePath },
    absolutePath: path,
  };
}

function directChildNode(children: HTMLElement, relativePath: string): HTMLElement | null {
  return [...children.children].find((candidate): candidate is HTMLElement => {
    if (!(candidate instanceof HTMLElement) || !candidate.classList.contains('tree-node')) return false;
    return (candidate.firstElementChild as HTMLElement | null)?.dataset.relativePath === relativePath;
  }) ?? null;
}

async function waitForChildren(children: HTMLElement): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const busy = [...children.children].some((child) => child.classList.contains('tree-note'));
    if (!busy) return;
    await new Promise<void>((resolve) => window.setTimeout(resolve, 20));
  }
}

/** Expand the tree down to a document and mark it as selected. */
export async function syncSelection(absolutePath: string): Promise<void> {
  const selection = findSelection(absolutePath);
  if (selection && container) {
    const { workspaceId, relativePath } = selection.documentRef;
    if (workspaceId && relativePath) {
      const root = container.querySelector<HTMLElement>(`.tree-root[data-workspace-id="${CSS.escape(workspaceId)}"]`);
      const rootToggle = root?.querySelector<HTMLButtonElement>(':scope > .tree-root-header .tree-root-toggle');
      const rootChildren = root?.querySelector<HTMLElement>(':scope > .tree-children');
      if (root && rootToggle && rootChildren) {
        if (rootToggle.getAttribute('aria-expanded') !== 'true') rootToggle.click();
        await waitForChildren(rootChildren);
        const segments = relativePath.split('/').filter(Boolean);
        let parent = rootChildren;
        for (let index = 0; index < segments.length - 1; index += 1) {
          const folder = directChildNode(parent, segments.slice(0, index + 1).join('/'));
          const row = folder?.firstElementChild as HTMLButtonElement | null;
          const children = folder?.querySelector<HTMLElement>(':scope > .tree-children');
          if (!row || !children) break;
          if (row.getAttribute('aria-expanded') !== 'true') row.click();
          await waitForChildren(children);
          parent = children;
        }
      }
    }
  }

  const wanted = normalizePath(absolutePath);
  let selected: HTMLElement | null = null;
  document.querySelectorAll<HTMLElement>('.tree-node.file').forEach((node) => {
    const candidate = node.querySelector<HTMLElement>(':scope > .tree-row')?.dataset.absolutePath;
    const isSelected = candidate ? normalizePath(candidate) === wanted : false;
    node.classList.toggle('selected', isSelected);
    if (isSelected) selected = node;
  });
  (selected as HTMLElement | null)?.scrollIntoView({ block: 'nearest' });
}

async function cancelActiveSearch(): Promise<void> {
  const requestId = activeSearchRequestId;
  activeSearchRequestId = null;
  if (requestId) await api.cancelSearch(requestId).catch(() => undefined);
}

/** Filename search, or on-demand content scan with the `content:` prefix. */
export async function search(query: string, mode: 'filename' | 'content'): Promise<void> {
  if (!container) return;
  const requestId = ++searchRequest;
  void cancelActiveSearch();
  container.querySelector('.search-results')?.remove();
  const roots = container.querySelectorAll<HTMLElement>('.tree-root');
  const trimmed = query.trim();
  if (!trimmed) {
    roots.forEach((root) => { root.hidden = false; });
    return;
  }

  roots.forEach((root) => { root.hidden = true; });
  const panel = el('div', {
    className: 'search-results',
    attrs: {
      role: 'status',
      'aria-live': 'polite',
      'aria-label': `${mode === 'content' ? '正文' : '文件名'}搜索结果：${trimmed}`,
    },
  });
  panel.appendChild(treeNote('搜索中…'));
  container.appendChild(panel);

  const backendRequestId = `search-${Date.now()}-${requestId}`;
  activeSearchRequestId = backendRequestId;
  const groups = await Promise.all(getWorkspaces().map(async (workspace) => {
    try {
      const response = await api.searchWorkspace(workspace.id, trimmed, mode, backendRequestId);
      return { workspace, results: response.results, cancelled: response.cancelled };
    } catch {
      return { workspace, results: [] as SearchResult[], cancelled: false };
    }
  }));
  if (requestId !== searchRequest) return;
  if (activeSearchRequestId === backendRequestId) activeSearchRequestId = null;

  panel.replaceChildren();
  if (groups.length > 0 && groups.every((group) => group.cancelled)) {
    panel.appendChild(treeNote('搜索已取消'));
    return;
  }
  const matches = groups.flatMap((group) => group.results.map((result) => ({ workspace: group.workspace, result })));
  if (matches.length === 0) {
    panel.appendChild(treeNote('没有匹配的 Markdown 文件'));
    return;
  }

  for (const { workspace, result } of matches) {
    const row = button({
      className: 'tree-row search-result',
      title: `${workspace.name} / ${result.relativePath}`,
      label: result.relativePath,
      onClick: () => selectFile({
        documentRef: result.documentRef,
        absolutePath: joinPath(workspace.path, result.relativePath),
      }),
    });
    row.append(
      el('span', { className: 'tree-chevron' }),
      el('span', { className: 'tree-icon' }, [icon('file')]),
      el('span', { className: 'tree-label', text: result.relativePath }),
    );
    if (result.snippet) {
      row.appendChild(el('span', { className: 'search-snippet', text: result.snippet }));
    }
    panel.appendChild(row);
  }
}

/** Flat document list across all workspaces, cached per workspace. */
export async function listAllDocuments(): Promise<WorkspaceDocumentItem[]> {
  const items: WorkspaceDocumentItem[] = [];
  for (const workspace of getWorkspaces()) {
    let documents = documentCache.get(workspace.id);
    if (!documents) {
      documents = await api.listDocuments(workspace.id).catch(() => []);
      documentCache.set(workspace.id, documents);
    }
    for (const document of documents) items.push({ workspace, document });
  }
  return items;
}
