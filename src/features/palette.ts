/** Command palette: one keyboard-first entry point for documents and actions. */

import { el } from '../core/dom';
import { icon, type IconName } from '../core/icons';

export interface PaletteItem {
  id: string;
  title: string;
  subtitle?: string;
  shortcut?: string;
  glyph?: IconName;
  group: 'command' | 'document';
  run: () => void | Promise<void>;
}

export interface PaletteSources {
  commands: () => PaletteItem[];
  documents: () => Promise<PaletteItem[]>;
}

const MAX_ITEMS = 60;

let sources: PaletteSources | null = null;
let results: PaletteItem[] = [];
let selectedIndex = 0;
let documentsCache: PaletteItem[] | null = null;
let renderToken = 0;

const root = (): HTMLElement | null => document.getElementById('palette');
const field = (): HTMLInputElement | null => document.getElementById('palette-input') as HTMLInputElement | null;
const list = (): HTMLElement | null => document.getElementById('palette-list');

/**
 * Subsequence match with bonuses for consecutive characters and word
 * boundaries. Returns -1 when the query cannot be found in the target.
 */
export function fuzzyScore(query: string, target: string): number {
  if (!query) return 0;
  const needle = query.toLowerCase();
  const haystack = target.toLowerCase();
  let score = 0;
  let cursor = 0;
  let streak = 0;
  for (const character of needle) {
    const index = haystack.indexOf(character, cursor);
    if (index === -1) return -1;
    streak = index === cursor ? streak + 1 : 0;
    score += 1 + streak * 2;
    const previous = haystack[index - 1];
    if (index === 0 || (previous && /[\s/\-_.]/.test(previous))) score += 4;
    cursor = index + 1;
  }
  if (haystack.includes(needle)) score += 12;
  return score - target.length * 0.02;
}

function rank(items: PaletteItem[], query: string): PaletteItem[] {
  if (!query.trim()) return items.slice(0, MAX_ITEMS);
  return items
    .map((item) => {
      const title = fuzzyScore(query, item.title);
      const subtitle = item.subtitle ? fuzzyScore(query, item.subtitle) : -1;
      const score = Math.max(title, subtitle);
      return { item, score };
    })
    .filter((entry) => entry.score >= 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, MAX_ITEMS)
    .map((entry) => entry.item);
}

function render(): void {
  const container = list();
  if (!container) return;
  container.replaceChildren();
  if (results.length === 0) {
    container.appendChild(el('p', { className: 'palette-empty', text: '没有匹配的结果' }));
    return;
  }
  results.forEach((item, index) => {
    const row = el('div', {
      className: `palette-item${index === selectedIndex ? ' selected' : ''}`,
      attrs: { role: 'option', 'aria-selected': String(index === selectedIndex) },
    });
    row.dataset.index = String(index);
    const glyph = el('span', { className: 'palette-glyph' }, [icon(item.glyph ?? (item.group === 'document' ? 'file' : 'command'))]);
    const text = el('span', { className: 'palette-text' }, [
      el('span', { className: 'palette-title', text: item.title }),
      item.subtitle ? el('span', { className: 'palette-subtitle', text: item.subtitle }) : null,
    ]);
    row.append(glyph, text);
    if (item.shortcut) row.appendChild(el('kbd', { className: 'palette-shortcut', text: item.shortcut }));
    row.addEventListener('click', () => runSelected(index));
    row.addEventListener('mousemove', () => {
      if (selectedIndex === index) return;
      selectedIndex = index;
      syncSelection();
    });
    container.appendChild(row);
  });
  syncSelection();
}

function syncSelection(): void {
  const container = list();
  if (!container) return;
  [...container.querySelectorAll<HTMLElement>('.palette-item')].forEach((row, index) => {
    const isSelected = index === selectedIndex;
    row.classList.toggle('selected', isSelected);
    row.setAttribute('aria-selected', String(isSelected));
    if (isSelected) row.scrollIntoView({ block: 'nearest' });
  });
}

async function refresh(): Promise<void> {
  const token = ++renderToken;
  const query = field()?.value ?? '';
  const commands = sources?.commands() ?? [];
  results = rank(commands, query);
  selectedIndex = 0;
  render();

  documentsCache ??= await (sources?.documents() ?? Promise.resolve([]));
  if (token !== renderToken) return;
  results = rank([...commands, ...documentsCache], query);
  selectedIndex = 0;
  render();
}

function runSelected(index: number): void {
  const item = results[index];
  if (!item) return;
  closePalette();
  void item.run();
}

export function openPalette(): void {
  const element = root();
  const input = field();
  if (!element || !input) return;
  element.hidden = false;
  input.value = '';
  void refresh();
  input.focus();
}

export function closePalette(): void {
  const element = root();
  if (!element || element.hidden) return;
  element.hidden = true;
  results = [];
  selectedIndex = 0;
}

export function isPaletteOpen(): boolean {
  return root()?.hidden === false;
}

export function invalidatePaletteDocuments(): void {
  documentsCache = null;
}

export function initPalette(nextSources: PaletteSources): void {
  sources = nextSources;
  const element = root();
  const input = field();
  if (!element || !input) return;

  input.addEventListener('input', () => { void refresh(); });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      selectedIndex = Math.min(results.length - 1, selectedIndex + 1);
      syncSelection();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      selectedIndex = Math.max(0, selectedIndex - 1);
      syncSelection();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      runSelected(selectedIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closePalette();
    }
  });
  element.addEventListener('mousedown', (event) => {
    if (event.target === element) closePalette();
  });
}
