/**
 * Document lifecycle: authorize → read → chunk in a worker → sanitize and
 * virtualize, with latest-wins request ids and a watcher for disk documents.
 */

import { convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl } from '@tauri-apps/plugin-opener';

import { sameDocumentRef } from '../core/document-ref';
import { api } from '../core/ipc';
import { decodeAnchorFragment, resolveHeadingId } from '../core/slug';
import { getSettings, recallPosition, rememberPosition, updateSettings } from '../core/settings';
import { toAppError, type AppError, type DocumentPayload, type DocumentRef } from '../core/types';
import { cancelParse, prepareMarkdown, type FindMatch, type HeadingMeta } from './markdown-parse';
import { isSafeExternalUrl } from './markdown-sanitize';
import {
  DocumentVirtualizer,
  type PrintSession,
  type VirtualStats,
} from './virtual-render';

interface FileChangedEvent {
  sessionId: string;
  documentRef: DocumentRef;
}

export interface OpenOptions {
  path: string;
  preserveScroll?: boolean;
  allowLarge?: boolean;
}

export interface VirtualDocumentInput {
  name: string;
  content: string;
  encoding: string;
  byteSize: number;
  warnings: string[];
}

export interface DocumentRenderStats extends VirtualStats {
  prepareMs: number;
  contentChars: number;
  virtual: boolean;
  headingCount: number;
}

const renderedListeners = new Set<() => void>();
const loadedListeners = new Set<(payload: DocumentPayload, path: string) => void>();
const documentPaths = new Map<string, string>();

let latestRequestId = 0;
let activePayload: DocumentPayload | null = null;
let activePath: string | null = null;
let activeDisplayPath = '';
let activeVirtual = false;
let activeLoadRequestId: number | null = null;
let activeWatchSessionId: string | null = null;
let activeWatchDocumentRef: DocumentRef | null = null;
let watchGeneration = 0;
let watchChain: Promise<void> = Promise.resolve();
let watcherInitialized = false;
let reloadInFlight = false;
let reloadPendingSessionId: string | null = null;
let reloadPendingDocumentRef: DocumentRef | null = null;
let positionTimer: number | null = null;
let idleNodes: Node[] | null = null;
let activeVirtualizer: DocumentVirtualizer | null = null;
let activeHeadings: HeadingMeta[] = [];
let interactionsBound = false;
let renderStats: DocumentRenderStats = {
  totalChunks: 0,
  mountedChunks: 0,
  cachedChunks: 0,
  measuredChunks: 0,
  totalHeight: 0,
  visibleStart: 0,
  visibleEnd: 0,
  firstPaintMs: 0,
  openMs: 0,
  prepareMs: 0,
  contentChars: 0,
  virtual: false,
  headingCount: 0,
};

const contentElement = (): HTMLElement => document.getElementById('markdown-content') as HTMLElement;
const emptyElement = (): HTMLElement => document.getElementById('empty-state') as HTMLElement;
const scroller = (): HTMLElement => document.getElementById('content') as HTMLElement;

function captureIdleState(): void {
  idleNodes ??= [...emptyElement().childNodes].map((node) => node.cloneNode(true));
}

function destroyVirtualizer(): void {
  activeVirtualizer?.destroy();
  activeVirtualizer = null;
  activeHeadings = [];
}

function notifyRendered(): void {
  requestAnimationFrame(() => renderedListeners.forEach((listener) => listener()));
}

export function showIdleState(): void {
  captureIdleState();
  destroyVirtualizer();
  const empty = emptyElement();
  empty.replaceChildren(...(idleNodes ?? []).map((node) => node.cloneNode(true)));
  empty.hidden = false;
  empty.dataset.state = 'idle';
  contentElement().hidden = true;
  notifyRendered();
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
  destroyVirtualizer();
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
  destroyVirtualizer();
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
  notifyRendered();
}

async function setDocumentTitle(name: string): Promise<void> {
  const title = `${name} — mdread`;
  document.title = title;
  try {
    await getCurrentWindow().setTitle(title).catch(() => undefined);
  } catch {
    // The benchmark harness runs outside Tauri.
  }
}

function bindContentInteractions(content: HTMLElement): void {
  if (interactionsBound) return;
  interactionsBound = true;
  content.addEventListener('click', (event) => {
    const rawTarget = event.target;
    const target = rawTarget instanceof Element
      ? rawTarget
      : rawTarget instanceof Node
        ? rawTarget.parentElement
        : null;
    const anchor = target?.closest<HTMLAnchorElement>('a[href]');
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (href.startsWith('#')) {
      event.preventDefault();
      const fragment = href.slice(1);
      const fallbackId = resolveHeadingId(fragment, activeHeadings)
        ?? decodeAnchorFragment(fragment);
      const navigation = activeVirtualizer
        ? activeVirtualizer.scrollToHeading(fragment).catch(() => false)
        : Promise.resolve(false);
      void navigation.then((handled) => {
        if (!handled) {
          document.getElementById(fallbackId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      return;
    }
    if (isSafeExternalUrl(href)) {
      event.preventDefault();
      void openUrl(href).catch(() => window.open(href, '_blank', 'noopener,noreferrer'));
    }
  }, true);
}

function currentScrollRatio(): number {
  const element = scroller();
  const maximum = element.scrollHeight - element.clientHeight;
  return maximum > 0 ? element.scrollTop / maximum : 0;
}

async function renderPayload(
  payload: DocumentPayload,
  path: string,
  options: {
    requestId: number;
    preserveScroll: boolean;
    virtual: boolean;
  },
): Promise<boolean> {
  const content = contentElement();
  const empty = emptyElement();
  const startedAt = performance.now();
  const previousRatio = currentScrollRatio();
  const { chunks, headings, totalChars, elapsedMs, documentId } = await prepareMarkdown(
    payload.content,
    options.requestId,
  );
  if (options.requestId !== latestRequestId) return false;

  await setDocumentTitle(payload.name);
  if (options.requestId !== latestRequestId) return false;

  destroyVirtualizer();
  activePayload = payload;
  activePath = options.virtual ? null : path;
  activeDisplayPath = path;
  activeVirtual = options.virtual;
  activeHeadings = headings;
  bindContentInteractions(content);

  if (payload.content.trim().length === 0) {
    showEmptyDocument();
    renderStats = {
      ...renderStats,
      totalChunks: 0,
      mountedChunks: 0,
      cachedChunks: 0,
      measuredChunks: 0,
      totalHeight: 0,
      visibleStart: 0,
      visibleEnd: 0,
      firstPaintMs: performance.now() - startedAt,
      openMs: performance.now() - startedAt,
      prepareMs: elapsedMs,
      contentChars: totalChars,
      virtual: options.virtual,
      headingCount: headings.length,
    };
    loadedListeners.forEach((listener) => listener(payload, path));
    return true;
  }

  empty.hidden = true;
  content.hidden = false;
  const renderer = new DocumentVirtualizer({
    container: content,
    scroller: scroller(),
    documentId,
    chunks,
    headings,
    documentPath: path,
    allowRemoteImages: getSettings().allowRemoteImages,
    assetUrl: convertFileSrc,
    openedAt: startedAt,
  });
  activeVirtualizer = renderer;

  let initialRatio: number | null = null;
  if (options.preserveScroll) initialRatio = previousRatio;
  else if (!options.virtual) initialRatio = recallPosition(path, payload.modifiedAt);

  await renderer.open(initialRatio);
  if (options.requestId !== latestRequestId) {
    renderer.destroy();
    return false;
  }

  const stats = renderer.stats();
  renderStats = {
    ...stats,
    prepareMs: elapsedMs,
    contentChars: totalChars,
    virtual: options.virtual,
    headingCount: headings.length,
  };
  notifyRendered();
  loadedListeners.forEach((listener) => listener(payload, path));
  return true;
}

function sameDocument(left: DocumentRef | null | undefined, right: DocumentRef | null | undefined): boolean {
  return sameDocumentRef(left, right);
}

async function release(documentRef: DocumentRef | null | undefined): Promise<void> {
  const documentId = documentRef?.documentId;
  if (!documentId) return;
  documentPaths.delete(documentId);
  await api.releaseDocument(documentId).catch(() => undefined);
}

function stopWatch(): Promise<void> {
  reloadPendingSessionId = null;
  reloadPendingDocumentRef = null;
  const generation = ++watchGeneration;
  watchChain = watchChain.catch(() => undefined).then(async () => {
    const previous = activeWatchSessionId;
    activeWatchSessionId = null;
    activeWatchDocumentRef = null;
    if (previous) await api.unwatchDocument(previous).catch(() => undefined);
    if (generation !== watchGeneration) return;
  });
  return watchChain;
}

function replaceWatch(documentRef: DocumentRef): void {
  if (activeWatchSessionId && sameDocumentRef(activeWatchDocumentRef, documentRef)) return;
  const generation = ++watchGeneration;
  watchChain = watchChain.catch(() => undefined).then(async () => {
    const previous = activeWatchSessionId;
    activeWatchSessionId = null;
    activeWatchDocumentRef = null;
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
    activeWatchDocumentRef = documentRef;
  });
}

function initWatcher(): void {
  if (watcherInitialized) return;
  watcherInitialized = true;
  void listen<FileChangedEvent>('file-changed', (event) => {
    if (activeVirtual || !activePayload || !activePath) return;
    if (event.payload.sessionId !== activeWatchSessionId) return;
    if (!sameDocument(event.payload.documentRef, activePayload.documentRef)) return;
    reloadPendingSessionId = event.payload.sessionId;
    reloadPendingDocumentRef = event.payload.documentRef;
    if (reloadInFlight || activeLoadRequestId !== null) return;
    void reload();
  }).catch(() => {
    watcherInitialized = false;
  });
}

async function reload(): Promise<void> {
  if (reloadInFlight || activeLoadRequestId !== null) return;
  reloadInFlight = true;
  try {
    while (reloadPendingSessionId) {
      const sessionId = reloadPendingSessionId;
      const documentRef = reloadPendingDocumentRef;
      reloadPendingSessionId = null;
      reloadPendingDocumentRef = null;
      if (
        sessionId !== activeWatchSessionId
        || !activePayload
        || !sameDocument(documentRef, activePayload.documentRef)
        || !activePath
        || activeVirtual
      ) continue;
      await openByRef(activePayload.documentRef, {
        path: activePath,
        preserveScroll: true,
        allowLarge: true,
      });
    }
  } finally {
    reloadInFlight = false;
    if (reloadPendingSessionId && activeLoadRequestId === null) void reload();
  }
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
      if (!window.confirm(`${size} 的 Markdown 可能占用大量内存。是否继续打开？`)) {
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
      virtual: false,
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
    if (activeLoadRequestId === requestId) {
      activeLoadRequestId = null;
      if (reloadPendingSessionId && !reloadInFlight) void reload();
    }
  }
}

export async function openVirtualDocument(
  input: VirtualDocumentInput,
  label: string,
): Promise<DocumentPayload | null> {
  const requestId = ++latestRequestId;
  const previous = activePayload;
  activeLoadRequestId = requestId;
  cancelParse();
  showLoading();
  const payload: DocumentPayload = {
    documentRef: {},
    name: input.name,
    content: input.content,
    encoding: input.encoding,
    byteSize: input.byteSize,
    modifiedAt: 0,
    warnings: input.warnings,
  };

  try {
    await stopWatch();
    const rendered = await renderPayload(payload, label, {
      requestId,
      preserveScroll: false,
      virtual: true,
    });
    if (!rendered) return null;
    if (previous?.documentRef.documentId) await release(previous.documentRef);
    return payload;
  } catch (error) {
    if (requestId === latestRequestId) showError(toAppError(error));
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

export function currentDisplayPath(): string {
  return activeDisplayPath;
}

export function currentHeadings(): readonly HeadingMeta[] {
  return activeHeadings;
}

export function knownDocumentPath(documentId: string): string | undefined {
  return documentPaths.get(documentId);
}

export async function revealCurrentDocument(): Promise<void> {
  if (!activePayload || activeVirtual) return;
  await api.revealDocument(activePayload.documentRef);
}

export async function scrollToDocumentHeading(id: string): Promise<boolean> {
  return activeVirtualizer?.scrollToHeading(id) ?? false;
}

export async function scrollDocumentToRatio(ratio: number): Promise<void> {
  await activeVirtualizer?.scrollToRatio(ratio);
}

export function activeDocumentHeadingIndex(): number {
  return activeVirtualizer?.activeHeadingIndex() ?? -1;
}

export function setDocumentFindQuery(query: string): void {
  activeVirtualizer?.setFindQuery(query);
}

export async function focusDocumentFindMatch(match: FindMatch): Promise<void> {
  await activeVirtualizer?.focusFindMatch(match);
}

export async function findInCurrentDocument(query: string): Promise<{
  matches: FindMatch[];
  total: number;
  truncated: boolean;
  elapsedMs: number;
}> {
  if (!activeVirtualizer) {
    return { matches: [], total: 0, truncated: false, elapsedMs: 0 };
  }
  return activeVirtualizer.find(query);
}

export function getDocumentRenderStats(): DocumentRenderStats {
  if (activeVirtualizer) {
    renderStats = {
      ...renderStats,
      ...activeVirtualizer.stats(),
    };
  }
  return { ...renderStats };
}

export function virtualDocumentStats(): VirtualStats | null {
  return activeVirtualizer?.stats() ?? null;
}

export async function prepareDocumentPrint(): Promise<PrintSession | null> {
  return activeVirtualizer?.prepareForPrint() ?? null;
}

export function refreshDocumentLayout(): void {
  void activeVirtualizer?.refreshLayout();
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
  if (!activePayload || activeLoadRequestId !== null) return;
  const requestId = ++latestRequestId;
  try {
    await renderPayload(activePayload, activeDisplayPath, {
      requestId,
      preserveScroll: true,
      virtual: activeVirtual,
    });
  } catch (error) {
    if (requestId === latestRequestId) showError(toAppError(error));
  }
}

/** Persist the reading position of the current disk document (debounced). */
export function initPositionTracking(): void {
  const element = scroller();
  element.addEventListener('scroll', () => {
    if (positionTimer !== null) window.clearTimeout(positionTimer);
    positionTimer = window.setTimeout(() => {
      positionTimer = null;
      if (!activePayload || !activePath || activeVirtual) return;
      const maximum = element.scrollHeight - element.clientHeight;
      rememberPosition(activePath, maximum > 0 ? element.scrollTop / maximum : 0, activePayload.modifiedAt);
    }, 500);
  }, { passive: true });
}

export function resetDocumentForTest(): void {
  destroyVirtualizer();
  latestRequestId = 0;
  activePayload = null;
  activePath = null;
  activeDisplayPath = '';
  activeVirtual = false;
  activeLoadRequestId = null;
  activeWatchSessionId = null;
  activeWatchDocumentRef = null;
  watchGeneration = 0;
  watcherInitialized = false;
  reloadInFlight = false;
  reloadPendingSessionId = null;
  reloadPendingDocumentRef = null;
  interactionsBound = false;
  documentPaths.clear();
  renderedListeners.clear();
  loadedListeners.clear();
  idleNodes = null;
}
