/**
 * Single versioned settings object persisted in localStorage.
 *
 * Everything mdread remembers lives here: appearance, layout, workspaces,
 * recent files, favorites and per-document reading positions. Nothing is ever
 * written outside the local machine.
 */

export type ThemePreference = 'system' | 'light' | 'dark' | 'sepia';
export type FontStyle = 'sans' | 'serif' | 'mono' | 'compact';
export type ReadingWidth = 'narrow' | 'standard' | 'wide';

export interface ReadingPosition {
  ratio: number;
  mtime: number;
}

export interface Settings {
  version: 3;
  theme: ThemePreference;
  font: FontStyle;
  width: ReadingWidth;
  scale: number;
  sidebarVisible: boolean;
  sidebarWidth: number;
  outlineVisible: boolean;
  focus: boolean;
  allowRemoteImages: boolean;
  clipboardHotkey: boolean;
  workspaces: string[];
  recent: string[];
  favorites: string[];
  lastDocument: string | null;
  positions: Record<string, ReadingPosition>;
}

const STORAGE_KEY = 'mdread.settings';
const SCHEMA_VERSION = 3;
const MAX_POSITIONS = 300;
const MAX_RECENT = 12;
const MAX_FAVORITES = 100;
export const MIN_SCALE = 0.7;
export const MAX_SCALE = 1.8;

const THEMES: ThemePreference[] = ['system', 'light', 'dark', 'sepia'];
const FONTS: FontStyle[] = ['sans', 'serif', 'mono', 'compact'];
const WIDTHS: ReadingWidth[] = ['narrow', 'standard', 'wide'];

const defaults = (): Settings => ({
  version: SCHEMA_VERSION,
  theme: 'system',
  font: 'sans',
  width: 'standard',
  scale: 1,
  sidebarVisible: true,
  sidebarWidth: 280,
  outlineVisible: true,
  focus: false,
  allowRemoteImages: false,
  clipboardHotkey: true,
  workspaces: [],
  recent: [],
  favorites: [],
  lastDocument: null,
  positions: {},
});

let current: Settings | null = null;
const listeners = new Set<(settings: Settings) => void>();

function safely<T>(fallback: T, operation: () => T): T {
  try {
    return operation();
  } catch {
    return fallback;
  }
}

function readRaw(key: string): string | null {
  return safely(null, () => localStorage.getItem(key));
}

function readJSON<T>(key: string, fallback: T): T {
  const raw = readRaw(key);
  if (!raw) return fallback;
  return safely(fallback, () => JSON.parse(raw) as T);
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

function oneOf<T extends string>(value: unknown, allowed: T[], fallback: T): T {
  return typeof value === 'string' && (allowed as string[]).includes(value) ? (value as T) : fallback;
}

function clampScale(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number.parseFloat(String(value));
  if (!Number.isFinite(numeric)) return 1;
  return Math.round(Math.min(MAX_SCALE, Math.max(MIN_SCALE, numeric)) * 10) / 10;
}

function clampWidth(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number.parseFloat(String(value));
  if (!Number.isFinite(numeric)) return 280;
  return Math.min(520, Math.max(200, Math.round(numeric)));
}

function positions(value: unknown): Record<string, ReadingPosition> {
  if (typeof value !== 'object' || value === null) return {};
  const result: Record<string, ReadingPosition> = {};
  for (const [path, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry !== 'object' || entry === null) continue;
    const ratio = (entry as ReadingPosition).ratio;
    const mtime = (entry as ReadingPosition).mtime;
    if (typeof ratio === 'number' && typeof mtime === 'number' && ratio >= 0 && ratio <= 1) {
      result[path] = { ratio, mtime };
    }
  }
  return result;
}

function sanitize(value: unknown): Settings {
  const base = defaults();
  if (typeof value !== 'object' || value === null) return base;
  const raw = value as Partial<Settings>;
  return {
    version: SCHEMA_VERSION,
    theme: oneOf(raw.theme, THEMES, base.theme),
    font: oneOf(raw.font, FONTS, base.font),
    width: oneOf(raw.width, WIDTHS, base.width),
    scale: clampScale(raw.scale),
    sidebarVisible: raw.sidebarVisible !== false,
    sidebarWidth: clampWidth(raw.sidebarWidth),
    outlineVisible: raw.outlineVisible !== false,
    focus: raw.focus === true,
    allowRemoteImages: raw.allowRemoteImages === true,
    clipboardHotkey: raw.clipboardHotkey !== false,
    workspaces: stringList(raw.workspaces),
    recent: stringList(raw.recent).slice(0, MAX_RECENT),
    favorites: stringList(raw.favorites).slice(0, MAX_FAVORITES),
    lastDocument: typeof raw.lastDocument === 'string' && raw.lastDocument ? raw.lastDocument : null,
    positions: positions(raw.positions),
  };
}

/** Read v1.x keys once so upgrading users keep their setup. */
function migrateLegacy(): Settings | null {
  const legacyKeys = [
    'mdread-state-v2',
    'mdread-folders',
    'mdread-last-folder',
    'mdread-theme',
    'mdread-font-style',
    'mdread-font-scale',
    'mdread-outline-visible',
    'mdread-sidebar-visible',
    'mdread-sidebar-width',
    'mdread-recent-files',
  ];
  if (!legacyKeys.some((key) => readRaw(key) !== null)) return null;

  const state = readJSON<Record<string, unknown> | null>('mdread-state-v2', null);
  const folders = readJSON<unknown[]>('mdread-folders', []);
  const workspaces = Array.isArray(folders)
    ? folders
      .map((item) => (typeof item === 'string' ? item : (item as { path?: unknown })?.path))
      .filter((path): path is string => typeof path === 'string' && path.length > 0)
    : [];
  const legacyFolder = readRaw('mdread-last-folder');
  if (legacyFolder) workspaces.push(legacyFolder);

  const legacyTheme = readRaw('mdread-theme');
  const legacyFont = readRaw('mdread-font-style');
  const fontMap: Record<string, FontStyle> = {
    default: 'sans',
    sans: 'sans',
    serif: 'serif',
    mono: 'mono',
    compact: 'compact',
  };

  return sanitize({
    theme: legacyTheme === 'dracula' || legacyTheme === 'one-dark' ? 'dark' : legacyTheme,
    font: legacyFont ? fontMap[legacyFont] : undefined,
    scale: readRaw('mdread-font-scale') ?? undefined,
    sidebarVisible: readRaw('mdread-sidebar-visible') !== 'false',
    sidebarWidth: readRaw('mdread-sidebar-width') ?? undefined,
    outlineVisible: readRaw('mdread-outline-visible') !== 'false',
    allowRemoteImages: state?.allowRemoteImages === true || readRaw('mdread-remote-images') === 'true',
    workspaces,
    recent: readJSON<unknown>('mdread-recent-files', []),
    favorites: state?.favorites,
    lastDocument: typeof state?.lastDocument === 'string' ? state.lastDocument : null,
  });
}

function persist(settings: Settings): void {
  safely(undefined, () => localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)));
}

export function getSettings(): Settings {
  if (current) return current;
  const stored = readJSON<unknown>(STORAGE_KEY, null);
  current = stored && typeof stored === 'object' && (stored as Settings).version === SCHEMA_VERSION
    ? sanitize(stored)
    : migrateLegacy() ?? defaults();
  persist(current);
  return current;
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const next = sanitize({ ...getSettings(), ...patch });
  current = next;
  persist(next);
  listeners.forEach((listener) => listener(next));
  return next;
}

export function subscribeSettings(listener: (settings: Settings) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function rememberPosition(path: string, ratio: number, mtime: number): void {
  if (!path || !Number.isFinite(ratio)) return;
  const settings = getSettings();
  const positions = { ...settings.positions, [path]: { ratio: Math.min(1, Math.max(0, ratio)), mtime } };
  const keys = Object.keys(positions);
  if (keys.length > MAX_POSITIONS) {
    for (const key of keys.slice(0, keys.length - MAX_POSITIONS)) delete positions[key];
  }
  updateSettings({ positions });
}

/** Restore a saved position only when the file has not changed since. */
export function recallPosition(path: string, mtime: number): number | null {
  const saved = getSettings().positions[path];
  if (!saved || saved.mtime !== mtime) return null;
  return saved.ratio;
}

export function pushRecent(path: string): void {
  const recent = [path, ...getSettings().recent.filter((item) => item !== path)].slice(0, MAX_RECENT);
  updateSettings({ recent });
}

export function removeRecent(path: string): void {
  updateSettings({ recent: getSettings().recent.filter((item) => item !== path) });
}

export function clearRecent(): void {
  updateSettings({ recent: [] });
}

export function toggleFavorite(path: string): boolean {
  const favorites = getSettings().favorites;
  const exists = favorites.includes(path);
  updateSettings({
    favorites: exists
      ? favorites.filter((item) => item !== path)
      : [path, ...favorites].slice(0, MAX_FAVORITES),
  });
  return !exists;
}

export function isFavorite(path: string | null): boolean {
  return Boolean(path && getSettings().favorites.includes(path));
}

export function resetSettingsForTest(): void {
  current = null;
  listeners.clear();
}
