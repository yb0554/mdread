/** Theme, typography, reading width and font scale. */

import {
  getSettings,
  MAX_SCALE,
  MIN_SCALE,
  subscribeSettings,
  updateSettings,
  type FontStyle,
  type ReadingWidth,
  type ThemePreference,
} from '../core/settings';

export const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'sepia', label: '护眼' },
];

export const FONT_OPTIONS: { value: FontStyle; label: string }[] = [
  { value: 'sans', label: '无衬线' },
  { value: 'serif', label: '衬线' },
  { value: 'mono', label: '等宽' },
  { value: 'compact', label: '紧凑' },
];

export const WIDTH_OPTIONS: { value: ReadingWidth; label: string }[] = [
  { value: 'narrow', label: '窄' },
  { value: 'standard', label: '标准' },
  { value: 'wide', label: '宽' },
];

const media = window.matchMedia?.('(prefers-color-scheme: dark)');

function resolvedTheme(preference: ThemePreference): string {
  if (preference !== 'system') return preference;
  return media?.matches ? 'dark' : 'light';
}

function apply(): void {
  const settings = getSettings();
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme(settings.theme);
  root.dataset.font = settings.font;
  root.dataset.width = settings.width;
  root.style.setProperty('--font-scale', String(settings.scale));
}

export function initAppearance(): void {
  apply();
  subscribeSettings(apply);
  media?.addEventListener('change', () => {
    if (getSettings().theme === 'system') apply();
  });
}

export function setTheme(theme: ThemePreference): void {
  updateSettings({ theme });
}

export function setFont(font: FontStyle): void {
  updateSettings({ font });
}

export function setWidth(width: ReadingWidth): void {
  updateSettings({ width });
}

export function zoom(direction: number): void {
  const next = Math.round((getSettings().scale + direction * 0.1) * 10) / 10;
  updateSettings({ scale: Math.min(MAX_SCALE, Math.max(MIN_SCALE, next)) });
}

export function resetZoom(): void {
  updateSettings({ scale: 1 });
}

export function cycleTheme(): ThemePreference {
  const current = getSettings().theme;
  const next = THEME_OPTIONS[(THEME_OPTIONS.findIndex((option) => option.value === current) + 1) % THEME_OPTIONS.length].value;
  setTheme(next);
  return next;
}
