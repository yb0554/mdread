/** Main-thread client for the Markdown worker, with latest-wins cancellation. */

import type { RenderFailure, RenderSuccess } from './markdown.worker';

export interface ParseResult {
  html: string;
  elapsedMs: number;
}

interface Pending {
  requestId: number;
  resolve: (result: ParseResult) => void;
  reject: (reason: Error) => void;
}

let worker: Worker | null = null;
let pending: Pending | null = null;

function createWorker(): Worker {
  const instance = new Worker(new URL('./markdown.worker.ts', import.meta.url), { type: 'module' });
  instance.onmessage = (event: MessageEvent<RenderSuccess | RenderFailure>) => {
    const message = event.data;
    if (!pending || message.requestId !== pending.requestId) return;
    const current = pending;
    pending = null;
    if (message.kind === 'error') {
      current.reject(new Error(message.message));
      return;
    }
    current.resolve({ html: message.html, elapsedMs: message.elapsedMs });
  };
  instance.onerror = (event) => {
    const current = pending;
    pending = null;
    worker?.terminate();
    worker = null;
    current?.reject(new Error(event.message || 'Markdown 解析线程无法启动'));
  };
  return instance;
}

function abortError(): Error {
  const error = new Error('Markdown rendering cancelled');
  error.name = 'AbortError';
  return error;
}

/** Drop the in-flight parse so a newer document never waits for an old one. */
export function cancelParse(): void {
  if (!pending) return;
  const current = pending;
  pending = null;
  worker?.terminate();
  worker = null;
  current.reject(abortError());
}

export function parseMarkdown(content: string, requestId: number): Promise<ParseResult> {
  cancelParse();
  worker ??= createWorker();
  return new Promise<ParseResult>((resolve, reject) => {
    pending = { requestId, resolve, reject };
    worker!.postMessage({ kind: 'render', requestId, content });
  });
}
