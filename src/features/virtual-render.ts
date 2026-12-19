/**
 * Chunked virtual rendering for large documents. Only a viewport-sized window
 * of sanitized chunks lives in the DOM; the scrollbar stays proportional to
 * the full document through lightweight top and bottom spacers.
 */

import { findRanges } from '../core/text';
import { resolveHeadingId } from '../core/slug';
import type { FindMatch } from './markdown-chunk';
import {
  findMarkdown,
  renderChunks,
  type ChunkMeta,
  type HeadingMeta,
} from './markdown-parse';
import { sanitizeAndTransformMarkdown } from './markdown-sanitize';
import { addCopyButtons } from './code-copy';
import {
  clampRange,
  chunkAtOffset,
  createLayout,
  findVisibleRange,
  recomputeLayout,
  scrollTopForContentOffset,
  type LayoutState,
  type VisibleRange,
} from './virtual-layout';

const OVERSCAN_PX = 720;
const MAX_MOUNTED_CHUNKS = 18;
const HTML_CACHE_LIMIT = 72;
const MAX_PRINT_CHUNKS = 400;
const MAX_VIRTUAL_HEIGHT = 12_000_000;

export interface VirtualRendererOptions {
  container: HTMLElement;
  scroller: HTMLElement;
  documentId: number;
  chunks: ChunkMeta[];
  headings: HeadingMeta[];
  documentPath: string;
  allowRemoteImages: boolean;
  assetUrl: (path: string) => string;
  openedAt: number;
}

export interface VirtualStats {
  totalChunks: number;
  mountedChunks: number;
  cachedChunks: number;
  measuredChunks: number;
  totalHeight: number;
  visibleStart: number;
  visibleEnd: number;
  firstPaintMs: number;
  openMs: number;
}

export interface PrintSession {
  restore: () => void;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function absoluteTopWithin(scroller: HTMLElement, element: HTMLElement): number {
  return scroller.scrollTop + element.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
}

export class DocumentVirtualizer {
  private readonly container: HTMLElement;
  private readonly scroller: HTMLElement;
  private readonly documentId: number;
  private readonly chunks: ChunkMeta[];
  private readonly headings: HeadingMeta[];
  private readonly documentPath: string;
  private readonly assetUrl: (path: string) => string;
  private readonly openedAt: number;
  private allowRemoteImages: boolean;

  private layout: LayoutState;
  private range: VisibleRange = { start: 0, end: 0 };
  private readonly cache = new Map<number, string>();
  private readonly inFlight = new Map<number, Promise<string>>();
  private readonly nodes = new Map<number, HTMLElement>();
  private readonly measured = new Set<number>();
  private readonly observer: ResizeObserver | null;
  private readonly topSpacer: HTMLDivElement;
  private readonly windowElement: HTMLDivElement;
  private readonly bottomSpacer: HTMLDivElement;
  private readonly contentInsetTop: number;

  private findQuery = '';
  private destroyed = false;
  private opening = false;
  private printing = false;
  private scrollGuard = 0;
  private syncFrame: number | null = null;
  private measureFrame: number | null = null;
  private firstPaintAt = 0;
  private openCompletedAt = 0;
  private syncGeneration = 0;

  constructor(options: VirtualRendererOptions) {
    this.container = options.container;
    this.scroller = options.scroller;
    this.documentId = options.documentId;
    this.chunks = options.chunks;
    this.headings = options.headings;
    this.documentPath = options.documentPath;
    this.allowRemoteImages = options.allowRemoteImages;
    this.assetUrl = options.assetUrl;
    this.openedAt = options.openedAt;
    const containerStyle = getComputedStyle(this.container);
    this.contentInsetTop = this.container.clientTop
      + (Number.parseFloat(containerStyle.paddingTop) || 0);
    this.layout = createLayout(options.chunks.map((chunk) => chunk.estimatedHeight));

    this.container.replaceChildren();
    this.container.classList.add('is-virtualized');
    this.topSpacer = document.createElement('div');
    this.topSpacer.className = 'virtual-spacer virtual-spacer-top';
    this.topSpacer.setAttribute('aria-hidden', 'true');
    this.windowElement = document.createElement('div');
    this.windowElement.className = 'virtual-window';
    this.bottomSpacer = document.createElement('div');
    this.bottomSpacer.className = 'virtual-spacer virtual-spacer-bottom';
    this.bottomSpacer.setAttribute('aria-hidden', 'true');
    this.container.append(this.topSpacer, this.windowElement, this.bottomSpacer);

    this.observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
        if (!this.destroyed && !this.printing) this.scheduleMeasure();
      });
    this.scroller.addEventListener('scroll', this.handleScroll, { passive: true });
  }

  private handleScroll = (): void => {
    if (this.destroyed || this.printing || this.opening || this.scrollGuard > 0) return;
    this.scheduleSync();
  };

  private contentTop(): number {
    return this.scroller.scrollTop
      + this.container.getBoundingClientRect().top
      - this.scroller.getBoundingClientRect().top;
  }

  /** Scroll position where content offset 0 would reach the viewport top. */
  private contentOrigin(): number {
    return Math.max(0, this.contentTop() + this.contentInsetTop);
  }

  private scheduleSync(): void {
    if (this.syncFrame !== null) return;
    this.syncFrame = requestAnimationFrame(() => {
      this.syncFrame = null;
      void this.syncCurrentRange(false).catch(() => undefined);
    });
  }

  private scheduleMeasure(): void {
    if (this.measureFrame !== null) return;
    this.measureFrame = requestAnimationFrame(() => {
      this.measureFrame = null;
      this.measureMounted(true);
    });
  }

  private cacheGet(index: number): string | undefined {
    const value = this.cache.get(index);
    if (value === undefined) return undefined;
    this.cache.delete(index);
    this.cache.set(index, value);
    return value;
  }

  private cacheSet(index: number, html: string): void {
    this.cache.delete(index);
    this.cache.set(index, html);
    if (this.cache.size <= HTML_CACHE_LIMIT) return;
    for (const key of this.cache.keys()) {
      if (this.nodes.has(key)) continue;
      this.cache.delete(key);
      if (this.cache.size <= HTML_CACHE_LIMIT) break;
    }
  }

  private ensureHtml(index: number): Promise<string> {
    const cached = this.cacheGet(index);
    if (cached !== undefined) return Promise.resolve(cached);
    const existing = this.inFlight.get(index);
    if (existing) return existing;

    let promise: Promise<string>;
    promise = renderChunks(this.documentId, [index])
      .then((rendered) => {
        const html = rendered[0]?.html ?? '';
        const sanitized = sanitizeAndTransformMarkdown(html, {
          documentPath: this.documentPath,
          allowRemoteImages: this.allowRemoteImages,
          assetUrl: this.assetUrl,
          headingIds: this.chunks[index]?.headingIds,
        });
        this.cacheSet(index, sanitized);
        return sanitized;
      })
      .finally(() => {
        if (this.inFlight.get(index) === promise) this.inFlight.delete(index);
      });
    this.inFlight.set(index, promise);
    return promise;
  }

  private async ensureHtmlBatch(indices: number[]): Promise<void> {
    const requested = [...new Set(indices)];
    const missing = requested.filter(
      (index) => this.cacheGet(index) === undefined && !this.inFlight.has(index),
    );
    if (missing.length > 0) {
      const batch = renderChunks(this.documentId, missing).then((rendered) => {
        const htmlByIndex = new Map(rendered.map((chunk) => [chunk.index, chunk.html]));
        for (const index of missing) {
          const sanitized = sanitizeAndTransformMarkdown(htmlByIndex.get(index) ?? '', {
            documentPath: this.documentPath,
            allowRemoteImages: this.allowRemoteImages,
            assetUrl: this.assetUrl,
            headingIds: this.chunks[index]?.headingIds,
          });
          this.cacheSet(index, sanitized);
        }
      });

      for (const index of missing) {
        let promise: Promise<string>;
        promise = batch
          .then(() => this.cacheGet(index) ?? '')
          .finally(() => {
            if (this.inFlight.get(index) === promise) this.inFlight.delete(index);
          });
        this.inFlight.set(index, promise);
      }
    }

    const pending = requested
      .map((index) => this.inFlight.get(index))
      .filter((promise): promise is Promise<string> => Boolean(promise));
    await Promise.all(pending);
  }

  private clearFindMarks(element: HTMLElement): void {
    const marks = [...element.querySelectorAll<HTMLElement>('mark.find-hit')];
    if (marks.length === 0) return;
    const parents = new Set<Node>();
    for (const mark of marks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      parent.replaceChild(document.createTextNode(mark.textContent ?? ''), mark);
      parents.add(parent);
    }
    parents.forEach((parent) => parent.normalize());
  }

  private highlightElement(element: HTMLElement): void {
    if (!this.findQuery) return;
    this.clearFindMarks(element);
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = (node as Text).parentElement;
        if (!parent || parent.closest('mark, script, style, .copy-btn')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);

    for (const node of nodes) {
      const ranges = findRanges(node.data, this.findQuery);
      if (ranges.length === 0) continue;
      const fragment = document.createDocumentFragment();
      let cursor = 0;
      for (const [start, end] of ranges) {
        if (start > cursor) fragment.appendChild(document.createTextNode(node.data.slice(cursor, start)));
        const mark = document.createElement('mark');
        mark.className = 'find-hit';
        mark.textContent = node.data.slice(start, end);
        fragment.appendChild(mark);
        cursor = end;
      }
      if (cursor < node.data.length) fragment.appendChild(document.createTextNode(node.data.slice(cursor)));
      node.parentNode?.replaceChild(fragment, node);
    }
  }

  private createChunkElement(index: number, html: string): HTMLElement {
    const element = document.createElement('section');
    element.className = `md-chunk${index === 0 ? ' is-first' : ''}`;
    element.dataset.chunkIndex = String(index);
    element.innerHTML = html;
    addCopyButtons(element);
    this.highlightElement(element);
    return element;
  }

  private createPlaceholder(index: number): HTMLElement {
    const placeholder = document.createElement('div');
    placeholder.className = 'md-chunk md-chunk-placeholder';
    placeholder.dataset.chunkIndex = String(index);
    placeholder.dataset.loading = 'true';
    placeholder.style.height = `${this.layout.heights[index] ?? 1}px`;
    placeholder.setAttribute('aria-hidden', 'true');
    return placeholder;
  }

  private clearWindowNodes(): void {
    for (const element of this.nodes.values()) {
      if (!element.classList.contains('md-chunk-placeholder')) this.observer?.unobserve(element);
    }
    this.nodes.clear();
    this.windowElement.replaceChildren();
  }

  private rebuildWindow(): void {
    for (const [index, element] of this.nodes) {
      if (index >= this.range.start && index < this.range.end) continue;
      if (!element.classList.contains('md-chunk-placeholder')) this.observer?.unobserve(element);
      element.remove();
      this.nodes.delete(index);
    }
    const fragment = document.createDocumentFragment();
    for (let index = this.range.start; index < this.range.end; index += 1) {
      let element = this.nodes.get(index);
      if (element?.classList.contains('md-chunk-placeholder')) {
        const html = this.cacheGet(index);
        if (html !== undefined) {
          const rendered = this.createChunkElement(index, html);
          element.replaceWith(rendered);
          this.observer?.observe(rendered);
          this.nodes.set(index, rendered);
          element = rendered;
        }
      } else if (element) {
        this.cacheGet(index);
      }
      if (!element) {
        const html = this.cacheGet(index);
        if (html === undefined) {
          element = this.createPlaceholder(index);
        } else {
          element = this.createChunkElement(index, html);
          this.observer?.observe(element);
        }
        this.nodes.set(index, element);
      }
      fragment.appendChild(element);
    }
    this.windowElement.appendChild(fragment);
    this.updateSpacers();
  }

  private layoutScale(layout: LayoutState = this.layout): number {
    if (layout.totalHeight <= MAX_VIRTUAL_HEIGHT) return 1;
    return MAX_VIRTUAL_HEIGHT / layout.totalHeight;
  }

  private contentOffsetFromViewport(
    viewport: number,
    layout: LayoutState = this.layout,
    range: VisibleRange = this.range,
  ): number {
    const scale = this.layoutScale(layout);
    const startOffset = layout.offsets[range.start] ?? 0;
    const endOffset = layout.offsets[range.end] ?? startOffset;
    if (range.end <= range.start || endOffset <= startOffset) return viewport / scale;
    const scaledStart = startOffset * scale;
    const scaledWindowHeight = endOffset - startOffset;
    if (viewport < scaledStart) return viewport / scale;
    if (viewport <= scaledStart + scaledWindowHeight) {
      return startOffset + viewport - scaledStart;
    }
    return endOffset + (viewport - scaledStart - scaledWindowHeight) / scale;
  }

  private viewportFromContentOffset(
    contentOffset: number,
    layout: LayoutState = this.layout,
    range: VisibleRange = this.range,
  ): number {
    const scale = this.layoutScale(layout);
    const startOffset = layout.offsets[range.start] ?? 0;
    const endOffset = layout.offsets[range.end] ?? startOffset;
    const scaledStart = startOffset * scale;
    const windowHeight = endOffset - startOffset;
    if (range.end <= range.start || windowHeight <= 0) return contentOffset * scale;
    if (contentOffset <= startOffset) return contentOffset * scale;
    if (contentOffset <= endOffset) return scaledStart + contentOffset - startOffset;
    return scaledStart + windowHeight + (contentOffset - endOffset) * scale;
  }

  private viewportOffset(): number {
    const raw = this.scroller.getBoundingClientRect().top
      - this.container.getBoundingClientRect().top
      - this.contentInsetTop;
    const maximumScroll = Math.max(0, this.scroller.scrollHeight - this.scroller.clientHeight);
    if (raw <= 0) return 0;
    if (maximumScroll > 0 && this.scroller.scrollTop >= maximumScroll - 1) {
      return Math.max(0, this.layout.totalHeight - this.scroller.clientHeight);
    }
    return this.contentOffsetFromViewport(raw);
  }

  private scrollToContentOffset(contentOffset: number, preserveGuard = false): void {
    if (!preserveGuard) this.scrollGuard += 1;
    // Offset 0 is the top of the document, including the metadata row above
    // the article. Positive offsets scroll within the virtualized article.
    const virtualOffset = contentOffset <= 0
      ? 0
      : this.viewportFromContentOffset(contentOffset);
    this.scroller.scrollTop = scrollTopForContentOffset(
      contentOffset,
      this.contentOrigin(),
      virtualOffset,
    );
    if (!preserveGuard) {
      requestAnimationFrame(() => {
        this.scrollGuard = Math.max(0, this.scrollGuard - 1);
      });
    }
  }

  private updateSpacers(): void {
    if (this.printing) {
      this.topSpacer.style.height = '0px';
      this.bottomSpacer.style.height = '0px';
      return;
    }
    const start = this.range.start;
    const end = this.range.end;
    const scale = this.layoutScale();
    this.topSpacer.style.height = `${(this.layout.offsets[start] ?? 0) * scale}px`;
    this.bottomSpacer.style.height = `${Math.max(
      0,
      this.layout.totalHeight - (this.layout.offsets[end] ?? this.layout.totalHeight),
    ) * scale}px`;
  }

  private materializeVisible(index: number): void {
    if (this.destroyed || this.printing) return;
    if (index < this.range.start || index >= this.range.end) return;
    const existing = this.nodes.get(index);
    if (!existing || !existing.classList.contains('md-chunk-placeholder')) return;
    const html = this.cacheGet(index);
    if (html === undefined) return;
    const element = this.createChunkElement(index, html);
    existing.replaceWith(element);
    this.nodes.set(index, element);
    this.observer?.observe(element);
    this.measureMounted(true);
  }

  private measureMounted(preserveAnchor: boolean): void {
    if (this.destroyed || this.printing) return;
    const maximumScroll = Math.max(0, this.scroller.scrollHeight - this.scroller.clientHeight);
    const atBottom = maximumScroll > 0 && this.scroller.scrollTop >= maximumScroll - 1;
    const previousViewport = this.viewportOffset();
    const nextHeights = this.layout.heights.slice();
    let changed = false;

    for (const [index, element] of this.nodes) {
      if (element.classList.contains('md-chunk-placeholder')) continue;
      const measuredHeight = Math.max(1, Math.round(element.getBoundingClientRect().height * 10) / 10);
      if (Math.abs(measuredHeight - nextHeights[index]) < 0.5) {
        this.measured.add(index);
        continue;
      }
      nextHeights[index] = measuredHeight;
      this.measured.add(index);
      changed = true;
    }
    if (!changed) return;

    this.layout = recomputeLayout(nextHeights);
    this.updateSpacers();
    if (preserveAnchor) {
      this.scrollToContentOffset(
        atBottom
          ? Math.max(0, this.layout.totalHeight - this.scroller.clientHeight)
          : previousViewport,
      );
    }
  }

  private computeRange(viewportOffset: number): VisibleRange {
    const raw = findVisibleRange(
      this.layout.offsets,
      viewportOffset,
      viewportOffset + this.scroller.clientHeight,
      OVERSCAN_PX,
    );
    return clampRange(raw.start, raw.end, this.chunks.length, MAX_MOUNTED_CHUNKS);
  }

  private async syncCurrentRange(awaitMissing: boolean): Promise<void> {
    if (this.destroyed || this.printing) return;
    const generation = ++this.syncGeneration;
    const anchor = this.viewportOffset();
    const next = this.computeRange(anchor);
    const rangeChanged = next.start !== this.range.start || next.end !== this.range.end;
    this.range = next;
    if (rangeChanged || this.nodes.size === 0) {
      this.rebuildWindow();
      this.scrollToContentOffset(anchor);
    }

    const missing: number[] = [];
    for (let index = this.range.start; index < this.range.end; index += 1) {
      if (this.cacheGet(index) === undefined) missing.push(index);
    }
    if (missing.length === 0) {
      this.measureMounted(true);
      return;
    }

    if (awaitMissing) {
      await this.ensureHtmlBatch(missing);
      if (this.destroyed || generation !== this.syncGeneration) return;
      this.rebuildWindow();
      this.scrollToContentOffset(anchor);
      await nextFrame();
      this.measureMounted(true);
      return;
    }

    void this.ensureHtmlBatch(missing)
      .then(() => {
        if (generation !== this.syncGeneration) return;
        for (const index of missing) this.materializeVisible(index);
      })
      .catch((error: unknown) => {
        if (!this.destroyed && !isAbortError(error)) {
          console.error('无法渲染 Markdown 分块:', error);
        }
      });
  }

  async open(initialRatio: number | null): Promise<void> {
    this.opening = true;
    try {
      if (initialRatio === null) {
        this.scrollToContentOffset(0);
      } else {
        const maximum = Math.max(0, this.layout.totalHeight - this.scroller.clientHeight);
        this.scrollToContentOffset(initialRatio * maximum);
      }
      await this.syncCurrentRange(true);
      await nextFrame();
      this.measureMounted(true);
      this.firstPaintAt = performance.now();
      this.openCompletedAt = this.firstPaintAt;
    } finally {
      this.opening = false;
    }
  }

  async scrollToChunk(index: number, placement: 'start' | 'center' = 'start'): Promise<void> {
    if (this.destroyed || this.chunks.length === 0) return;
    const safeIndex = Math.max(0, Math.min(this.chunks.length - 1, index));
    const height = this.layout.heights[safeIndex] ?? 1;
    const relative = placement === 'center'
      ? this.layout.offsets[safeIndex] + height / 2 - this.scroller.clientHeight / 2
      : this.layout.offsets[safeIndex] - 14;
    this.scrollGuard += 1;
    try {
      this.scrollToContentOffset(relative, true);
      await this.syncCurrentRange(true);
      await nextFrame();
      this.measureMounted(true);
    } finally {
      this.scrollGuard = Math.max(0, this.scrollGuard - 1);
    }
  }

  async scrollToHeading(fragment: string): Promise<boolean> {
    const id = resolveHeadingId(fragment, this.headings);
    const heading = id
      ? this.headings.find((candidate) => candidate.id === id)
      : undefined;
    if (!heading) return false;
    await this.scrollToChunk(heading.chunkIndex, 'start');
    const element = this.windowElement.querySelector<HTMLElement>(
      `[id="${CSS.escape(heading.id)}"]`,
    );
    if (!element) return false;
    this.scrollGuard += 1;
    this.scroller.scrollTop = Math.max(0, absoluteTopWithin(this.scroller, element) - 24);
    await nextFrame();
    this.scrollGuard = Math.max(0, this.scrollGuard - 1);
    return true;
  }

  async scrollToRatio(ratio: number): Promise<void> {
    if (this.destroyed || this.printing) return;
    const clamped = Math.min(1, Math.max(0, ratio));
    const maximum = Math.max(0, this.layout.totalHeight - this.scroller.clientHeight);
    this.scrollGuard += 1;
    try {
      this.scrollToContentOffset(clamped * maximum, true);
      if (clamped >= 1) this.scroller.scrollTop = this.scroller.scrollHeight;
      await this.syncCurrentRange(true);
      await nextFrame();
      this.measureMounted(true);
    } finally {
      this.scrollGuard = Math.max(0, this.scrollGuard - 1);
    }
  }

  setFindQuery(query: string): void {
    if (query === this.findQuery) return;
    for (const element of this.nodes.values()) {
      if (!element.classList.contains('md-chunk-placeholder')) this.clearFindMarks(element);
    }
    this.findQuery = query;
    if (query) {
      for (const element of this.nodes.values()) {
        if (!element.classList.contains('md-chunk-placeholder')) this.highlightElement(element);
      }
    }
  }

  async focusFindMatch(match: FindMatch): Promise<void> {
    await this.scrollToChunk(match.chunkIndex, 'center');
    this.measureMounted(true);
    await nextFrame();
    const element = this.nodes.get(match.chunkIndex);
    if (!element || element.classList.contains('md-chunk-placeholder')) return;
    if (this.findQuery) this.highlightElement(element);
    const marks = [...element.querySelectorAll<HTMLElement>('mark.find-hit')];
    if (marks.length === 0) return;
    this.container.querySelectorAll('mark.find-hit.current').forEach((mark) => mark.classList.remove('current'));
    const mark = marks[Math.min(match.localOrdinal, marks.length - 1)];
    mark.classList.add('current');
    this.scrollGuard += 1;
    this.scroller.scrollTop = Math.max(
      0,
      absoluteTopWithin(this.scroller, mark)
        - this.scroller.clientHeight / 2
        + mark.getBoundingClientRect().height / 2,
    );
    requestAnimationFrame(() => {
      this.scrollGuard = Math.max(0, this.scrollGuard - 1);
    });
  }

  async find(query: string): Promise<{
    matches: FindMatch[];
    total: number;
    truncated: boolean;
    elapsedMs: number;
  }> {
    return findMarkdown(this.documentId, query);
  }

  activeHeadingIndex(): number {
    if (this.headings.length === 0) return -1;
    const threshold = this.viewportOffset() + 120;
    const currentChunk = chunkAtOffset(this.layout.offsets, threshold);
    if (currentChunk < 0) return 0;

    let low = 0;
    let high = this.headings.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.headings[middle].chunkIndex < currentChunk) low = middle + 1;
      else high = middle;
    }

    let active = low - 1;
    const node = this.nodes.get(currentChunk);
    const mounted = node && !node.classList.contains('md-chunk-placeholder') ? node : null;
    for (let index = low; index < this.headings.length; index += 1) {
      const heading = this.headings[index];
      if (heading.chunkIndex !== currentChunk) break;
      if (!mounted) {
        active = index;
        continue;
      }
      const headingElement = mounted.querySelector<HTMLElement>(
        `[id="${CSS.escape(heading.id)}"]`,
      );
      if (!headingElement) {
        active = index;
        continue;
      }
      const top = (this.layout.offsets[currentChunk] ?? 0)
        + headingElement.getBoundingClientRect().top
        - mounted.getBoundingClientRect().top;
      if (top <= threshold) active = index;
      else break;
    }
    return Math.max(0, active);
  }

  async prepareForPrint(): Promise<PrintSession | null> {
    if (this.destroyed || this.chunks.length > MAX_PRINT_CHUNKS) return null;
    const savedScroll = this.scroller.scrollTop;
    this.printing = true;
    if (this.syncFrame !== null) cancelAnimationFrame(this.syncFrame);
    if (this.measureFrame !== null) cancelAnimationFrame(this.measureFrame);
    this.syncFrame = null;
    this.measureFrame = null;
    this.clearWindowNodes();
    this.observer?.disconnect();
    this.topSpacer.style.height = '0px';
    this.bottomSpacer.style.height = '0px';
    this.container.classList.add('printing');

    const fragment = document.createDocumentFragment();
    for (let index = 0; index < this.chunks.length; index += 1) {
      const html = await this.ensureHtml(index);
      fragment.appendChild(this.createChunkElement(index, html));
    }
    this.windowElement.replaceChildren(fragment);

    return {
      restore: () => {
        if (this.destroyed) return;
        this.printing = false;
        this.container.classList.remove('printing');
        this.windowElement.replaceChildren();
        this.scroller.scrollTop = savedScroll;
        void this.syncCurrentRange(true).catch(() => undefined);
      },
    };
  }

  stats(): VirtualStats {
    return {
      totalChunks: this.chunks.length,
      mountedChunks: [...this.nodes.values()].filter((node) => !node.classList.contains('md-chunk-placeholder')).length,
      cachedChunks: this.cache.size,
      measuredChunks: this.measured.size,
      totalHeight: this.layout.totalHeight,
      visibleStart: this.range.start,
      visibleEnd: this.range.end,
      firstPaintMs: this.firstPaintAt > 0 ? this.firstPaintAt - this.openedAt : 0,
      openMs: this.openCompletedAt > 0 ? this.openCompletedAt - this.openedAt : 0,
    };
  }

  async refreshLayout(): Promise<void> {
    if (this.destroyed || this.printing) return;
    const previousViewport = Math.max(0, this.viewportOffset());
    this.layout = createLayout(this.chunks.map((chunk) => chunk.estimatedHeight));
    this.measured.clear();
    this.updateSpacers();
    this.scrollGuard += 1;
    try {
      this.scrollToContentOffset(Math.min(previousViewport, this.layout.totalHeight), true);
      await this.syncCurrentRange(true);
      await nextFrame();
      this.measureMounted(true);
    } finally {
      this.scrollGuard = Math.max(0, this.scrollGuard - 1);
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.syncFrame !== null) cancelAnimationFrame(this.syncFrame);
    if (this.measureFrame !== null) cancelAnimationFrame(this.measureFrame);
    this.scroller.removeEventListener('scroll', this.handleScroll);
    this.observer?.disconnect();
    this.clearWindowNodes();
    this.inFlight.clear();
    this.container.classList.remove('is-virtualized', 'printing');
    this.container.replaceChildren();
  }
}
