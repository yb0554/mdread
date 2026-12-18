/** In-document find: highlights every match and steps through them. */

import { icon } from '../core/icons';
import { iconButton } from '../core/dom';
import { findRanges } from '../core/text';
import { onContentRendered } from './document';

const MAX_MARKS = 3000;

let marks: HTMLElement[] = [];
let currentIndex = -1;
let query = '';
let initialized = false;

const bar = (): HTMLElement | null => document.getElementById('find-bar');
const input = (): HTMLInputElement | null => document.getElementById('find-input') as HTMLInputElement | null;
const countLabel = (): HTMLElement | null => document.getElementById('find-count');

export function clearMarks(): void {
  const parents = new Set<Node>();
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(document.createTextNode(mark.textContent ?? ''), mark);
    parents.add(parent);
  }
  parents.forEach((parent) => parent.normalize());
  marks = [];
  currentIndex = -1;
}

function focusCurrent(scroll: boolean): void {
  marks[currentIndex]?.classList.remove('current');
  const mark = marks[currentIndex];
  if (!mark) return;
  mark.classList.add('current');
  if (scroll) mark.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function updateCount(): void {
  const label = countLabel();
  if (!label) return;
  if (!query) label.textContent = '';
  else if (marks.length === 0) label.textContent = '无结果';
  else label.textContent = `${currentIndex + 1} / ${marks.length}${marks.length >= MAX_MARKS ? '+' : ''}`;
}

export function applyQuery(value: string): void {
  clearMarks();
  query = value;
  if (!value) {
    updateCount();
    return;
  }

  const root = document.getElementById('markdown-content');
  if (!root) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = (node as Text).parentElement;
      if (!parent || parent.closest('mark, script, style, .copy-btn')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);

  for (const node of nodes) {
    if (marks.length >= MAX_MARKS) break;
    const text = node.data;
    const ranges = findRanges(text, value, MAX_MARKS - marks.length);
    if (ranges.length === 0) continue;

    const fragment = document.createDocumentFragment();
    let cursor = 0;
    for (const [start, end] of ranges) {
      if (start > cursor) fragment.appendChild(document.createTextNode(text.slice(cursor, start)));
      const mark = document.createElement('mark');
      mark.className = 'find-hit';
      mark.textContent = text.slice(start, end);
      fragment.appendChild(mark);
      marks.push(mark);
      cursor = end;
    }
    if (cursor < text.length) fragment.appendChild(document.createTextNode(text.slice(cursor)));
    node.parentNode?.replaceChild(fragment, node);
  }

  currentIndex = marks.length > 0 ? 0 : -1;
  focusCurrent(true);
  updateCount();
}

export function step(delta: number): void {
  if (marks.length === 0) return;
  currentIndex = (currentIndex + delta + marks.length) % marks.length;
  focusCurrent(true);
  updateCount();
}

export function openFind(): void {
  const element = bar();
  const field = input();
  if (!element || !field) return;
  element.hidden = false;
  field.focus();
  field.select();
  if (field.value && field.value !== query) applyQuery(field.value);
}

export function closeFind(): void {
  const element = bar();
  if (!element || element.hidden) return;
  element.hidden = true;
  clearMarks();
  query = '';
  updateCount();
  document.getElementById('markdown-content')?.focus({ preventScroll: true });
}

export function isFindOpen(): boolean {
  return bar()?.hidden === false;
}

export function initFind(): void {
  if (initialized) return;
  initialized = true;
  const field = input();
  if (!field) return;

  field.addEventListener('input', () => applyQuery(field.value));
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeFind();
    }
  });

  document.getElementById('find-prev')?.replaceWith(
    iconButton(icon('back'), '上一个匹配 (Shift+Enter)', () => step(-1), 'find-step'),
  );
  document.getElementById('find-next')?.replaceWith(
    iconButton(icon('forward'), '下一个匹配 (Enter)', () => step(1), 'find-step'),
  );
  document.getElementById('find-close')?.addEventListener('click', closeFind);

  onContentRendered(() => {
    const value = field.value;
    if (isFindOpen() && value) applyQuery(value);
    else clearMarks();
  });
}
