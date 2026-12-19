/** Metadata-driven outline; works even when most of the document is unmounted. */

import { button } from '../core/dom';
import { getSettings, updateSettings } from '../core/settings';
import {
  activeDocumentHeadingIndex,
  currentHeadings,
  onContentRendered,
  scrollToDocumentHeading,
} from './document';
import type { HeadingMeta } from './markdown-parse';

const MIN_HEADINGS = 2;
const NARROW_LAYOUT = '(max-width: 900px)';
const ROW_HEIGHT = 28;
const OVERSCAN_PX = 180;

let headings: readonly HeadingMeta[] = [];
let activeIndex: number | null = null;
let minimumLevel = 6;
let frame: number | null = null;
let renderFrame: number | null = null;
let hasOutline = false;
let drawerOpen = false;
let initialized = false;

const narrowQuery = (): MediaQueryList => window.matchMedia(NARROW_LAYOUT);
const outlinePanel = (): HTMLElement | null => document.getElementById('outline');
const outlineTree = (): HTMLElement | null => document.getElementById('outline-tree');
const scroller = (): HTMLElement | null => document.getElementById('content');

export function visibleOutlineRange(
  scrollTop: number,
  clientHeight: number,
  total: number,
): { start: number; end: number } {
  if (total <= 0) return { start: 0, end: 0 };
  const top = Math.max(0, scrollTop);
  const viewport = clientHeight > 0 ? clientHeight : 320;
  const start = Math.max(
    0,
    Math.min(total - 1, Math.floor(Math.max(0, top - OVERSCAN_PX) / ROW_HEIGHT)),
  );
  const end = Math.min(
    total,
    Math.max(
      start + 1,
      Math.ceil((top + viewport + OVERSCAN_PX) / ROW_HEIGHT),
    ),
  );
  return { start, end };
}

function renderWindow(): void {
  renderFrame = null;
  const tree = outlineTree();
  if (!tree) return;
  if (headings.length === 0) {
    tree.replaceChildren();
    return;
  }
  const { start, end } = visibleOutlineRange(
    tree.scrollTop,
    tree.clientHeight,
    headings.length,
  );
  const leading = document.createElement('div');
  leading.className = 'outline-spacer';
  leading.style.height = `${start * ROW_HEIGHT}px`;
  leading.setAttribute('aria-hidden', 'true');
  const trailing = document.createElement('div');
  trailing.className = 'outline-spacer';
  trailing.style.height = `${(headings.length - end) * ROW_HEIGHT}px`;
  trailing.setAttribute('aria-hidden', 'true');

  const fragment = document.createDocumentFragment();
  fragment.appendChild(leading);
  for (let index = start; index < end; index += 1) {
    const heading = headings[index];
    const item = button({
      className: `outline-item${index === activeIndex ? ' active' : ''}`,
      text: heading.text,
      title: heading.text,
      onClick: () => {
        void scrollToDocumentHeading(heading.id).then(() => scheduleUpdate());
        if (narrowQuery().matches) toggleOutline(false);
      },
    });
    item.dataset.target = heading.id;
    item.dataset.level = String(Math.max(0, heading.level - minimumLevel));
    item.dataset.outlineIndex = String(index);
    if (index === activeIndex) item.setAttribute('aria-current', 'true');
    fragment.appendChild(item);
  }
  fragment.appendChild(trailing);
  tree.replaceChildren(fragment);
}

function scheduleWindowRender(): void {
  if (renderFrame !== null) return;
  renderFrame = requestAnimationFrame(renderWindow);
}

function syncVisibility(): void {
  const panel = outlinePanel();
  const toggle = document.getElementById('outline-toggle');
  if (!panel || !toggle) return;

  const narrow = narrowQuery().matches;
  const visible = hasOutline && (narrow ? drawerOpen : getSettings().outlineVisible);
  panel.hidden = !visible;
  panel.classList.toggle('drawer', narrow);
  toggle.hidden = !hasOutline;
  toggle.setAttribute('aria-pressed', String(visible));
  if (narrow) {
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '文档目录');
  } else {
    panel.removeAttribute('role');
    panel.removeAttribute('aria-label');
  }
  if (visible) scheduleWindowRender();
}

function setActive(next: number | null): void {
  if (next === activeIndex) return;
  const tree = outlineTree();
  const previous = activeIndex === null
    ? null
    : tree?.querySelector<HTMLButtonElement>(`[data-outline-index="${activeIndex}"]`);
  const nextIndex = next !== null && next >= 0 && next < headings.length ? next : null;
  const current = nextIndex === null
    ? null
    : tree?.querySelector<HTMLButtonElement>(`[data-outline-index="${nextIndex}"]`);
  previous?.classList.remove('active');
  previous?.removeAttribute('aria-current');
  current?.classList.add('active');
  current?.setAttribute('aria-current', 'true');
  activeIndex = nextIndex;
  if (tree && nextIndex !== null && tree.clientHeight > 0) {
    const top = nextIndex * ROW_HEIGHT;
    if (top < tree.scrollTop || top + ROW_HEIGHT > tree.scrollTop + tree.clientHeight) {
      const target = Math.max(0, top - tree.clientHeight / 2 + ROW_HEIGHT / 2);
      if (!current) renderWindow();
      tree.scrollTop = target;
      scheduleWindowRender();
    }
  }
}

function updateActive(): void {
  if (!hasOutline) return;
  setActive(activeDocumentHeadingIndex());
}

function updateProgress(): void {
  const content = scroller();
  const progress = document.getElementById('reading-progress');
  if (!content || !progress) return;
  const maximum = content.scrollHeight - content.clientHeight;
  progress.style.transform = `scaleX(${maximum > 0 ? Math.min(1, content.scrollTop / maximum) : 0})`;
}

function scheduleUpdate(): void {
  if (frame !== null) return;
  frame = requestAnimationFrame(() => {
    frame = null;
    updateActive();
    updateProgress();
  });
}

function clearOutline(): void {
  headings = [];
  activeIndex = null;
  hasOutline = false;
  outlineTree()?.replaceChildren();
  syncVisibility();
}

function buildOutline(): void {
  const content = document.getElementById('markdown-content');
  const tree = outlineTree();
  const nextHeadings = currentHeadings();
  if (!content || !tree || content.hidden || nextHeadings.length < MIN_HEADINGS) {
    clearOutline();
    return;
  }

  headings = nextHeadings;
  minimumLevel = 6;
  for (const heading of nextHeadings) {
    if (heading.level < minimumLevel) minimumLevel = heading.level;
  }
  activeIndex = null;
  tree.scrollTop = 0;
  hasOutline = true;
  syncVisibility();
  renderWindow();
  scheduleUpdate();
}

export function toggleOutline(force?: boolean): void {
  const wasDrawerOpen = drawerOpen;
  if (narrowQuery().matches) {
    drawerOpen = force ?? !drawerOpen;
  } else {
    updateSettings({ outlineVisible: force ?? !getSettings().outlineVisible });
  }
  syncVisibility();
  if (narrowQuery().matches && drawerOpen !== wasDrawerOpen) {
    updateActive();
    scheduleWindowRender();
  }
}

export function initOutline(): void {
  if (initialized) return;
  initialized = true;

  document.getElementById('outline-toggle')?.addEventListener('click', () => toggleOutline());
  document.getElementById('outline-close')?.addEventListener('click', () => toggleOutline(false));
  scroller()?.addEventListener('scroll', scheduleUpdate, { passive: true });
  const tree = outlineTree();
  tree?.addEventListener('scroll', scheduleWindowRender, { passive: true });
  tree?.addEventListener('keydown', (event) => {
    const active = document.activeElement as HTMLElement | null;
    const index = Number(active?.dataset.outlineIndex);
    if (!active?.matches('.outline-item') || !Number.isFinite(index)) return;
    const focusIndex = (next: number): void => {
      if (!tree || headings.length === 0) return;
      const target = Math.min(headings.length - 1, Math.max(0, next));
      const top = target * ROW_HEIGHT;
      if (top < tree.scrollTop || top + ROW_HEIGHT > tree.scrollTop + tree.clientHeight) {
        tree.scrollTop = Math.max(0, top - tree.clientHeight / 2 + ROW_HEIGHT / 2);
      }
      renderWindow();
      tree.querySelector<HTMLButtonElement>(`[data-outline-index="${target}"]`)?.focus();
    };
    const move = (next: number): void => {
      event.preventDefault();
      focusIndex(next);
    };
    if (event.key === 'ArrowDown') move(index + 1);
    else if (event.key === 'ArrowUp') move(index - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(headings.length - 1);
  });
  window.addEventListener('resize', scheduleWindowRender);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && narrowQuery().matches && drawerOpen) toggleOutline(false);
  });
  narrowQuery().addEventListener('change', () => {
    drawerOpen = false;
    syncVisibility();
  });
  onContentRendered(buildOutline);
  syncVisibility();
  updateProgress();
}

export function resetOutlineForTest(): void {
  if (frame !== null) cancelAnimationFrame(frame);
  if (renderFrame !== null) cancelAnimationFrame(renderFrame);
  frame = null;
  renderFrame = null;
  headings = [];
  activeIndex = null;
  minimumLevel = 6;
  hasOutline = false;
  drawerOpen = false;
  initialized = false;
}
