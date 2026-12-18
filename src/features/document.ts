/**
 * Document lifecycle: authorize → read → parse in a worker → sanitize →
 * paint, with latest-wins request ids so a slow document can never overwrite
 * a newer one, and a single file watcher for the document on screen.
 */

import { convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl } from '@tauri-apps/plugin-opener';

import { api } from '../core/ipc';
import { getSettings, recallPosition, rememberPosition, updateSettings } from '../core/settings';
import { toAppError, type AppError, type DocumentPayload, type DocumentRef } from '../core/types';
import { addCopyButtons } from './code-copy';
import { cancelParse, parseMarkdown } from './markdown-parse';
import { isSafeExternalUrl, sanitizeAndTransformMarkdown } from './markdown-sanitize';

interface FileChangedEvent {
  sessionId: string;
  documentRef: DocumentRef;
}

export interface OpenOptions {
  path: string;
  preserveScroll?: boolean;
  allowLarge?: boolean;
}

const renderedListeners = new Set<() => void>();
const loadedListeners = new Set<(payload: DocumentPayload, path: string) => void>();
const documentPaths = new Map<string, string>();

let latestRequestId = 0;
let activePayload: DocumentPayload | null = null;
let activePath: string | null = null;
let activeLoadRequestId: number | null = null;
let activeWatchSessionId: string | null = null;
let watchGeneration = 0;
let watchChain: Promise<void> = Promise.resolve();
let watcherInitialized = false;
let positionTimer: number | null = null;
let idleNodes: Node[] | null = null;

const contentElement = (): HTMLElement => document.getElementById('markdown-content') as HTMLElement;
const emptyElement = (): HTMLElement => document.getElementById('empty-state') as HTMLElement;
const scroller = (): HTMLElement => document.getElementById('content') as HTMLElement;

function captureIdleState(): void {
  idleNodes ??= [...emptyElement().childNodes].map((node) => node.cloneNode(true));
}

export function showIdleState(): void {
  captureIdleState();
  const empty = emptyElement();
  empty.replaceChildren(...(idleNodes ?? []).map((node) => node.cloneNode(true)));
  empty.hidden = false;
  empty.dataset.state = 'idle';
  contentElement().hidden = true;
}

function showLoading(message = '正在加载…'): void {
  const empty = emptyElement();
  empty.replaceChildren();
  const title = document.createElement('p');
  title.className = 'empty-title';
  title.textContent = message;
  empty.appendChild(title);
  empty.hidden = false;
  empty.dataset.state = 'loading';
  contentElement().hidden = true;
}

function showError(error: AppError): void {
  const empty = emptyElement();
  empty.replaceChildren();
  const title = document.createElement('p');
  title.className = 'empty-title';
  title.textContent = '无法打开这个文档';
  const hint = document.createElement('p');
  hint.className = 'empty-hint';
  hint.textContent = error.message;
  empty.append(title, hint);
  empty.hidden = false;
  empty.dataset.state = 'error';
  contentElement().hidden = true;
  renderedListeners.forEach((listener) => listener());
}

/** An empty file must never look like a broken window. */
function showEmptyDocument(): void {
  const empty = emptyElement();
  empty.replaceChildren();
  const title = document.createElement('p');
  title.className = 'empty-title';
  title.textContent = '这个文档是空的';
  const hint = document.createElement('p');
  hint.className = 'empty-hint';
  hint.textContent = '文件里还没有内容。在编辑器中写入后，这里会自动刷新。';
  empty.append(title, hint);
  empty.hidden = false;
  empty.dataset.state = 'empty';
  contentElement().hidden = true;
}

async function setDocumentTitle(name: string): Promise<void> {
  const title = `${name} — mdread`;
  document.title = title;
  await getCurrentWindow().setTitle(title).catch(() => undefined);
}

function notifyRendered(): void {
  requestAnimationFrame(() => renderedListeners.forEach((listener) => listener()));
}

function bindContentInteractions(content: HTMLElement): void {
  content.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((anchor) => {
    anchor.addEventListener('click', (event) => {
      const href = anchor.getAttribute('href') || '';
      if (href.startsWith('#')) {
        event.preventDefault();
        document.getElementById(decodeURIComponent(href.slice(1)))
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      if (isSafeExternalUrl(href)) {
        event.preventDefault();
        void openUrl(href).catch(() => window.open(href, '_blank', 'noopener,noreferrer'));
      }
    });
  });
}

async function renderPayload(
  payload: DocumentPayload,
  path: string,
  options: { requestId: number; preserveScroll: boolean },
): Promise<boolean> {
  const content = contentElement();
  const empty = emptyElement();

  const { html: rawHtml } = await parseMarkdown(payload.content, options.requestId);
  if (options.requestId !== latestRequestId) return false;

  const html = sanitizeAndTransformMarkdown(rawHtml, {
    documentPath: path,
    allowRemoteImages: getSettings().allowRemoteImages,
    assetUrl: convertFileSrc,
  });
  if (options.requestId !== latestRequestId) return false;

  await setDocumentTitle(payload.name);
  if (options.requestId !== latestRequestId) return false;

  content.innerHTML = html;
  bindContentInteractions(content);
  addCopyButtons(content);
  if (payload.content.trim().length === 0) {
    showEmptyDocument();
  } else {
    empty.hidden = true;
    content.hidden = false;
  }
  activePayload = payload;
  activePath = path;

  if (!options.preserveScroll) {
    const element = scroller();
    const ratio = recallPosition(path, payload.modifiedAt);
    element.scrollTop = ratio === null ? 0 : ratio * (element.scrollHeight - element.clientHeight);
  }

  notifyRendered();
  loadedListeners.forEach((listener) => listener(payload, path));
  return true;
}

function sameDocument(left: DocumentRef | null | undefined, right: DocumentRef | null | undefined): boolean {
  return Boolean(left?.documentId && right?.documentId && left.documentId === right.documentId);
}

async function release(documentRef: DocumentRef | null | undefined): Promise<void> {
  const documentId = documentRef?.documentId;
  if (!documentId) return;
  documentPaths.delete(documentId);
  await api.releaseDocument(documentId).catch(() => undefined);
}

function replaceWatch(documentRef: DocumentRef): void {
  const generation = ++watchGeneration;
  watchChain = watchChain.catch(() => undefined).then(async () => {
    const previous = activeWatchSessionId;
    activeWatchSessionId = null;
    if (previous) await api.unwatchDocument(previous).catch(() => undefined);
    if (generation !== watchGeneration) return;

    const watch = await api.watchDocument(documentRef).catch(() => null);
    if (!watch) return;
    const stillCurrent = generation === watchGeneration
      && sameDocument(documentRef, activePayload?.documentRef);
    if (!stillCurrent) {
      await api.unwatchDocument(watch.id).catch(() => undefined);
      return;
    }
    activeWatchSessionId = watch.id;
  });
}

function initWatcher(): void {
  if (watcherInitialized) return;
  watcherInitialized = true;
  void listen<FileChangedEvent>('file-changed', (event) => {
    if (activeLoadRequestId !== null) return;
    if (event.payload.sessionId === activeWatchSessionId && activePayload && activePath) {
      void reload();
    }
  }).catch(() => {
    watcherInitialized = false;
  });
}

async function reload(): Promise<void> {
  if (!activePayload || !activePath) return;
  await openByRef(activePayload.documentRef, {
    path: activePath,
    preserveScroll: true,
    allowLarge: true,
  });
}

export async function openByRef(
  documentRef: DocumentRef,
  options: OpenOptions,
): Promise<DocumentPayload | null> {
  const requestId = ++latestRequestId;
  const previous = activePayload;
  activeLoadRequestId = requestId;
  cancelParse();
  if (!options.preserveScroll) showLoading();
  initWatcher();

  try {
    let payload: DocumentPayload;
    try {
      payload = await api.openDocument(documentRef, options.allowLarge === true);
    } catch (error) {
      const structured = toAppError(error);
      if (structured.code !== 'FILE_TOO_LARGE' || options.allowLarge) throw structured;
      const size = structured.byteSize
        ? `${(structured.byteSize / 1024 / 1024).toFixed(1)} MiB`
        : '这个文件';
      if (!window.confirm(`${size} 的 Markdown 可能影响性能。是否继续打开？`)) {
        if (requestId === latestRequestId) showIdleState();
        return null;
      }
      payload = await api.openDocument(documentRef, true);
    }

    if (requestId !== latestRequestId) {
      if (!sameDocument(payload.documentRef, activePayload?.documentRef)) await release(payload.documentRef);
      return null;
    }

    const rendered = await renderPayload(payload, options.path, {
      requestId,
      preserveScroll: options.preserveScroll === true,
    });
    if (!rendered) {
      if (!sameDocument(payload.documentRef, activePayload?.documentRef)) await release(payload.documentRef);
      return null;
    }

    replaceWatch(payload.documentRef);
    if (!sameDocument(previous?.documentRef, payload.documentRef)) await release(previous?.documentRef);
    return payload;
  } catch (error) {
    if (requestId === latestRequestId) showError(toAppError(error));
    if (!sameDocument(documentRef, activePayload?.documentRef)) await release(documentRef);
    return null;
  } finally {
    if (activeLoadRequestId === requestId) activeLoadRequestId = null;
  }
}

/** Compatibility path for recent files, favorites, drag & drop and the OS. */
export async function openByPath(
  path: string,
  options: Omit<OpenOptions, 'path'> = {},
): Promise<DocumentPayload | null> {
  const documentRef = await api.authorizeDocument(path);
  if (documentRef.documentId) documentPaths.set(documentRef.documentId, path);
  return openByRef(documentRef, { ...options, path });
}

export function currentDocument(): DocumentPayload | null {
  return activePayload;
}

export function currentPath(): string | null {
  return activePath;
}

export function knownDocumentPath(documentId: string): string | undefined {
  return documentPaths.get(documentId);
}

export async function revealCurrentDocument(): Promise<void> {
  if (!activePayload) return;
  await api.revealDocument(activePayload.documentRef);
}

export function onContentRendered(listener: () => void): () => void {
  renderedListeners.add(listener);
  return () => renderedListeners.delete(listener);
}

export function onDocumentLoaded(listener: (payload: DocumentPayload, path: string) => void): () => void {
  loadedListeners.add(listener);
  return () => loadedListeners.delete(listener);
}

export function areRemoteImagesAllowed(): boolean {
  return getSettings().allowRemoteImages;
}

export async function setRemoteImagesAllowed(allowed: boolean): Promise<void> {
  updateSettings({ allowRemoteImages: allowed });
  // A document that is still loading must not be invalidated by a preference
  // change; it will pick the new value up when it renders.
  if (!activePayload || !activePath || activeLoadRequestId !== null) return;
  const requestId = ++latestRequestId;
  await renderPayload(activePayload, activePath, { requestId, preserveScroll: true });
}

/** Persist the reading position of the current document (debounced). */
export function initPositionTracking(): void {
  const element = scroller();
  element.addEventListener('scroll', () => {
    if (positionTimer !== null) window.clearTimeout(positionTimer);
    positionTimer = window.setTimeout(() => {
      positionTimer = null;
      if (!activePayload || !activePath) return;
      const maximum = element.scrollHeight - element.clientHeight;
      rememberPosition(activePath, maximum > 0 ? element.scrollTop / maximum : 0, activePayload.modifiedAt);
    }, 500);
  }, { passive: true });
}

export function resetDocumentForTest(): void {
  latestRequestId = 0;
  activePayload = null;
  activePath = null;
  activeLoadRequestId = null;
  activeWatchSessionId = null;
  watchGeneration = 0;
  watcherInitialized = false;
  documentPaths.clear();
  renderedListeners.clear();
  loadedListeners.clear();
  idleNodes = null;
}
