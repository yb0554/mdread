/** Document outline with a scroll spy that always reflects what is on screen. */

import { button } from '../core/dom';
import { getSettings, updateSettings } from '../core/settings';
import { uniqueIds } from '../core/slug';
import { onContentRendered } from './document';

const MIN_HEADINGS = 2;
const NARROW_LAYOUT = '(max-width: 900px)';
const ACTIVE_OFFSET = 120;

let headings: HTMLElement[] = [];
let items: HTMLButtonElement[] = [];
let activeIndex = -1;
let frame: number | null = null;
let hasOutline = false;
let drawerOpen = false;
let initialized = false;

const narrowQuery = (): MediaQueryList => window.matchMedia(NARROW_LAYOUT);
const outlinePanel = (): HTMLElement | null => document.getElementById('outline');
const outlineTree = (): HTMLElement | null => document.getElementById('outline-tree');
const scroller = (): HTMLElement | null => document.getElementById('content');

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
}

function updateActive(): void {
  const content = scroller();
  if (!content || headings.length === 0) return;
  const threshold = content.getBoundingClientRect().top + ACTIVE_OFFSET;
  let index = 0;
  for (let cursor = 0; cursor < headings.length; cursor += 1) {
    if (headings[cursor].getBoundingClientRect().top <= threshold) index = cursor;
    else break;
  }
  if (index === activeIndex) return;
  items[activeIndex]?.classList.remove('active');
  items[index]?.classList.add('active');
  items[index]?.setAttribute('aria-current', 'true');
  items[activeIndex]?.removeAttribute('aria-current');
  activeIndex = index;
  const tree = outlineTree();
  const item = items[index];
  if (tree && item) {
    const top = item.offsetTop;
    if (top < tree.scrollTop || top > tree.scrollTop + tree.clientHeight - item.offsetHeight) {
      tree.scrollTop = Math.max(0, top - tree.clientHeight / 2);
    }
  }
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
  items = [];
  activeIndex = -1;
  hasOutline = false;
  outlineTree()?.replaceChildren();
  syncVisibility();
}

function buildOutline(): void {
  const content = document.getElementById('markdown-content');
  const tree = outlineTree();
  if (!content || !tree || content.hidden) {
    clearOutline();
    return;
  }

  const found = [...content.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
  if (found.length < MIN_HEADINGS) {
    clearOutline();
    return;
  }

  const ids = uniqueIds(found.map((heading) => heading.textContent ?? ''));
  const minLevel = Math.min(...found.map((heading) => Number(heading.tagName[1])));
  headings = found;
  items = found.map((heading, index) => {
    heading.id = ids[index];
    const item = button({
      className: 'outline-item',
      text: heading.textContent || `(标题 ${index + 1})`,
      title: heading.textContent || '',
      onClick: () => {
        heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (narrowQuery().matches) toggleOutline(false);
      },
    });
    item.dataset.target = ids[index];
    item.dataset.level = String(Number(heading.tagName[1]) - minLevel);
    return item;
  });
  activeIndex = -1;
  tree.replaceChildren(...items);
  hasOutline = true;
  syncVisibility();
  scheduleUpdate();
}

export function toggleOutline(force?: boolean): void {
  if (narrowQuery().matches) {
    drawerOpen = force ?? !drawerOpen;
  } else {
    updateSettings({ outlineVisible: force ?? !getSettings().outlineVisible });
  }
  syncVisibility();
}

export function initOutline(): void {
  if (initialized) return;
  initialized = true;

  document.getElementById('outline-toggle')?.addEventListener('click', () => toggleOutline());
  document.getElementById('outline-close')?.addEventListener('click', () => toggleOutline(false));
  scroller()?.addEventListener('scroll', scheduleUpdate, { passive: true });
  outlineTree()?.addEventListener('keydown', (event) => {
    const active = document.activeElement as HTMLElement | null;
    if (!active?.matches('.outline-item')) return;
    const index = items.indexOf(active as HTMLButtonElement);
    if (index < 0) return;
    const move = (next: number): void => {
      event.preventDefault();
      items[Math.min(items.length - 1, Math.max(0, next))]?.focus();
    };
    if (event.key === 'ArrowDown') move(index + 1);
    else if (event.key === 'ArrowUp') move(index - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(items.length - 1);
  });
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
