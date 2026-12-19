/** In-document find across virtualized chunks, with global counts and jumps. */

import { iconButton } from '../core/dom';
import { icon } from '../core/icons';
import {
  findInCurrentDocument,
  focusDocumentFindMatch,
  onContentRendered,
  setDocumentFindQuery,
} from './document';
import type { FindMatch } from './markdown-parse';

let matches: FindMatch[] = [];
let currentIndex = -1;
let truncated = false;
let query = '';
let searchToken = 0;
let searching = false;
let initialized = false;

const bar = (): HTMLElement | null => document.getElementById('find-bar');
const input = (): HTMLInputElement | null => document.getElementById('find-input') as HTMLInputElement | null;
const countLabel = (): HTMLElement | null => document.getElementById('find-count');

function updateCount(): void {
  const label = countLabel();
  if (!label) return;
  if (!query) {
    label.textContent = '';
    label.title = '';
  } else if (matches.length === 0) {
    label.textContent = searching ? '…' : '无结果';
    label.title = '';
  } else {
    label.textContent = `${currentIndex + 1} / ${matches.length}${truncated ? '+' : ''}`;
    label.title = matches[currentIndex]?.snippet ?? '';
  }
}

async function focusMatch(index: number): Promise<void> {
  currentIndex = index;
  updateCount();
  const match = matches[currentIndex];
  if (match) await focusDocumentFindMatch(match);
}

export function clearMarks(): void {
  setDocumentFindQuery('');
}

export async function applyQuery(value: string): Promise<void> {
  const token = ++searchToken;
  query = value;
  matches = [];
  currentIndex = -1;
  truncated = false;
  searching = Boolean(value);
  setDocumentFindQuery(value);
  updateCount();
  if (!value) return;

  try {
    const result = await findInCurrentDocument(value);
    if (token !== searchToken) return;
    matches = result.matches;
    truncated = result.truncated;
    searching = false;
  } catch {
    if (token !== searchToken) return;
    matches = [];
    truncated = false;
    searching = false;
  }
  currentIndex = matches.length > 0 ? 0 : -1;
  updateCount();
  if (matches.length > 0) await focusMatch(0);
}

export function step(delta: number): void {
  if (matches.length === 0) return;
  const next = (currentIndex + delta + matches.length) % matches.length;
  void focusMatch(next);
}

export function openFind(): void {
  const element = bar();
  const field = input();
  if (!element || !field) return;
  element.hidden = false;
  field.focus();
  field.select();
  if (field.value && field.value !== query) void applyQuery(field.value);
}

export function closeFind(): void {
  const element = bar();
  if (!element || element.hidden) return;
  element.hidden = true;
  searchToken += 1;
  query = '';
  matches = [];
  currentIndex = -1;
  truncated = false;
  searching = false;
  clearMarks();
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

  field.addEventListener('input', () => { void applyQuery(field.value); });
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
    if (isFindOpen() && value) void applyQuery(value);
    else clearMarks();
  });
}
