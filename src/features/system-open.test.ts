import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listener: null as null | ((event: { payload: unknown }) => void),
  listen: vi.fn(),
  authorizeDocument: vi.fn(),
  takeInitialLaunch: vi.fn(),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: mocks.listen,
}));

vi.mock('../core/ipc', () => ({
  api: {
    authorizeDocument: mocks.authorizeDocument,
    takeInitialLaunch: mocks.takeInitialLaunch,
  },
}));

import type { LaunchPayload, StdinDocument } from '../core/types';
import {
  initSystemOpen,
  resetPendingWatchersForTest,
  selectMarkdownPath,
  waitForPendingMarkdown,
} from './system-open';

const stdin: StdinDocument = {
  name: 'stdin.md',
  content: '# stdin',
  encoding: 'utf-8',
  byteSize: 7,
  warnings: [],
};

function payload(patch: Partial<LaunchPayload> = {}): LaunchPayload {
  return {
    files: [],
    directories: [],
    pending: [],
    stdin: null,
    watch: false,
    ...patch,
  };
}

describe('system launch integration', () => {
  beforeEach(() => {
    mocks.listener = null;
    mocks.listen.mockImplementation(async (_name: string, listener: typeof mocks.listener) => {
      mocks.listener = listener;
      return () => undefined;
    });
    mocks.authorizeDocument.mockReset();
    mocks.takeInitialLaunch.mockReset();
  });

  afterEach(() => {
    resetPendingWatchersForTest();
    vi.useRealTimers();
  });

  it('selects the first Markdown file and ignores malformed entries', () => {
    expect(selectMarkdownPath(undefined)).toBeNull();
    expect(selectMarkdownPath(['', '/tmp/a.txt', '  ', '/tmp/guide.MD'])).toBe('/tmp/guide.MD');
    expect(selectMarkdownPath(['/tmp/a.markdown'])).toBe('/tmp/a.markdown');
  });

  it('polls until a pending file becomes authorized', async () => {
    vi.useFakeTimers();
    mocks.authorizeDocument
      .mockRejectedValueOnce({ code: 'NOT_FOUND', message: 'missing' })
      .mockResolvedValueOnce({ documentId: 'doc-1' });
    const onReady = vi.fn();

    waitForPendingMarkdown('/tmp/new.md', onReady);
    await vi.advanceTimersByTimeAsync(300);
    await Promise.resolve();

    expect(mocks.authorizeDocument).toHaveBeenCalledTimes(2);
    expect(onReady).toHaveBeenCalledWith('/tmp/new.md');
  });

  it('stops polling unexpected errors and reports them', async () => {
    vi.useFakeTimers();
    mocks.authorizeDocument.mockRejectedValue({ code: 'NOT_AUTHORIZED', message: '拒绝访问' });
    const onError = vi.fn();
    const stop = waitForPendingMarkdown('/tmp/bad.txt', vi.fn(), onError);
    await Promise.resolve();
    await Promise.resolve();
    expect(onError).toHaveBeenCalledWith('拒绝访问');
    stop();
    expect(mocks.authorizeDocument).toHaveBeenCalledTimes(1);
  });

  it('drains queued OS events before the initial launch payload', async () => {
    const calls: string[] = [];
    mocks.takeInitialLaunch.mockResolvedValue(payload({ files: ['/tmp/initial.md'] }));
    const controller = await initSystemOpen({
      onFile: async (path) => { calls.push(`file:${path}`); },
      onWorkspace: async (path) => { calls.push(`workspace:${path}`); },
      onStdin: async (document) => { calls.push(`stdin:${document.name}`); },
    });
    expect(mocks.listener).not.toBeNull();
    mocks.listener?.({ payload: payload({
      directories: ['/tmp/project'],
      stdin,
      files: ['/tmp/queued.md'],
    }) });

    await expect(controller.takeInitialLaunch()).resolves.toBe(true);
    expect(calls).toEqual([
      'workspace:/tmp/project',
      'stdin:stdin.md',
      'file:/tmp/queued.md',
      'file:/tmp/initial.md',
    ]);
  });
});
