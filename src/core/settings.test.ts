import { beforeEach, describe, expect, it } from 'vitest';

import {
  clearRecent,
  getSettings,
  isFavorite,
  pushRecent,
  recallPosition,
  rememberPosition,
  resetSettingsForTest,
  subscribeSettings,
  toggleFavorite,
  updateSettings,
} from './settings';

describe('settings', () => {
  beforeEach(() => {
    localStorage.clear();
    resetSettingsForTest();
  });

  it('starts from safe defaults', () => {
    const settings = getSettings();
    expect(settings.version).toBe(3);
    expect(settings.theme).toBe('system');
    expect(settings.allowRemoteImages).toBe(false);
    expect(settings.clipboardHotkey).toBe(true);
    expect(settings.workspaces).toEqual([]);
    expect(settings.positions).toEqual({});
  });

  it('repairs invalid persisted values', () => {
    localStorage.setItem('mdread.settings', JSON.stringify({
      version: 3,
      theme: 'dracula',
      font: 'comic',
      width: 'giant',
      scale: 42,
      sidebarWidth: 5000,
      clipboardHotkey: false,
      recent: ['a.md', 7, 'b.md'],
      positions: { 'a.md': { ratio: 2, mtime: 1 }, 'b.md': { ratio: 0.5, mtime: 2 } },
    }));
    resetSettingsForTest();

    const settings = getSettings();
    expect(settings.theme).toBe('system');
    expect(settings.font).toBe('sans');
    expect(settings.width).toBe('standard');
    expect(settings.scale).toBe(1.8);
    expect(settings.sidebarWidth).toBe(520);
    expect(settings.clipboardHotkey).toBe(false);
    expect(settings.recent).toEqual(['a.md', 'b.md']);
    expect(settings.positions).toEqual({ 'b.md': { ratio: 0.5, mtime: 2 } });
  });

  it('migrates v1 keys once', () => {
    localStorage.setItem('mdread-state-v2', JSON.stringify({
      schemaVersion: 2,
      lastDocument: '/docs/guide.md',
      favorites: ['/docs/guide.md'],
      allowRemoteImages: true,
    }));
    localStorage.setItem('mdread-folders', JSON.stringify([{ path: '/docs' }]));
    localStorage.setItem('mdread-theme', 'dracula');
    localStorage.setItem('mdread-font-style', 'serif');
    localStorage.setItem('mdread-font-scale', '1.2');
    localStorage.setItem('mdread-recent-files', JSON.stringify(['/docs/guide.md']));

    const settings = getSettings();
    expect(settings.workspaces).toEqual(['/docs']);
    expect(settings.favorites).toEqual(['/docs/guide.md']);
    expect(settings.lastDocument).toBe('/docs/guide.md');
    expect(settings.allowRemoteImages).toBe(true);
    expect(settings.theme).toBe('dark');
    expect(settings.font).toBe('serif');
    expect(settings.scale).toBe(1.2);
  });

  it('notifies subscribers and persists updates', () => {
    const seen: string[] = [];
    subscribeSettings((settings) => seen.push(settings.theme));
    updateSettings({ theme: 'sepia' });
    expect(seen).toEqual(['sepia']);
    expect(JSON.parse(localStorage.getItem('mdread.settings') ?? '{}').theme).toBe('sepia');
  });

  it('remembers a reading position only for the same file version', () => {
    rememberPosition('/docs/guide.md', 0.42, 1000);
    expect(recallPosition('/docs/guide.md', 1000)).toBeCloseTo(0.42);
    expect(recallPosition('/docs/guide.md', 2000)).toBeNull();
    expect(recallPosition('/docs/other.md', 1000)).toBeNull();
  });

  it('keeps recent files unique and bounded', () => {
    for (const path of ['a.md', 'b.md', 'a.md']) pushRecent(path);
    expect(getSettings().recent).toEqual(['a.md', 'b.md']);
    for (let index = 0; index < 20; index += 1) pushRecent(`doc-${index}.md`);
    expect(getSettings().recent.length).toBeLessThanOrEqual(12);
    clearRecent();
    expect(getSettings().recent).toEqual([]);
  });

  it('toggles favorites', () => {
    expect(toggleFavorite('/docs/guide.md')).toBe(true);
    expect(isFavorite('/docs/guide.md')).toBe(true);
    expect(toggleFavorite('/docs/guide.md')).toBe(false);
    expect(isFavorite('/docs/guide.md')).toBe(false);
    expect(isFavorite(null)).toBe(false);
  });
});
