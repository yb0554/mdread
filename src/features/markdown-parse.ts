/** Main-thread client for the chunk-aware Markdown worker. */

import type {
  ChunkResponse,
  FindResponse,
  PreparedResponse,
  WorkerResponse,
} from './markdown.worker';
import type { FindMatch } from './markdown-chunk';

export type {
  ChunkMeta,
  FindMatch,
  HeadingMeta,
} from './markdown-chunk';

interface PendingOperation {
  resolve: (value: WorkerResponse) => void;
  reject: (reason: Error) => void;
}

let worker: Worker | null = null;
const pending = new Map<number, PendingOperation>();
let operationId = 0;
let activeDocumentId: number | null = null;

function rejectAll(error: Error): void {
  for (const callback of pending.values()) callback.reject(error);
  pending.clear();
}

function abortError(): Error {
  const error = new Error('Markdown rendering cancelled');
  error.name = 'AbortError';
  return error;
}

function createWorker(): Worker {
  const instance = new Worker(new URL('./markdown.worker.ts', import.meta.url), { type: 'module' });
  instance.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const message = event.data;
    const callback = pending.get(message.requestId);
    if (!callback) return;
    pending.delete(message.requestId);
    if (message.kind === 'error') callback.reject(new Error(message.message));
    else callback.resolve(message);
  };
  instance.onerror = (event) => {
    rejectAll(new Error(event.message || 'Markdown 解析线程无法启动'));
    instance.terminate();
    if (worker === instance) worker = null;
  };
  return instance;
}

/** Drop the worker's token cache so a newer document never waits for an old one. */
export function cancelParse(): void {
  activeDocumentId = null;
  if (!worker && pending.size === 0) return;
  rejectAll(abortError());
  worker?.terminate();
  worker = null;
}

function post<T extends WorkerResponse>(
  message: { kind: string; [key: string]: unknown },
): Promise<T> {
  worker ??= createWorker();
  const requestId = ++operationId;
  return new Promise<T>((resolve, reject) => {
    pending.set(requestId, {
      resolve: (value) => resolve(value as T),
      reject,
    });
    worker!.postMessage({ ...message, requestId });
  });
}

export interface PreparedDocument {
  documentId: number;
  chunks: PreparedResponse['chunks'];
  headings: PreparedResponse['headings'];
  totalChars: number;
  totalEstimatedHeight: number;
  elapsedMs: number;
}

export async function prepareMarkdown(content: string, requestId: number): Promise<PreparedDocument> {
  cancelParse();
  activeDocumentId = requestId;
  worker = createWorker();
  const response = await new Promise<PreparedResponse>((resolve, reject) => {
    pending.set(requestId, {
      resolve: (value) => resolve(value as PreparedResponse),
      reject,
    });
    worker!.postMessage({ kind: 'prepare', requestId, content });
  });
  return {
    documentId: response.documentId,
    chunks: response.chunks,
    headings: response.headings,
    totalChars: response.totalChars,
    totalEstimatedHeight: response.totalEstimatedHeight,
    elapsedMs: response.elapsedMs,
  };
}

export async function renderChunks(
  documentId: number,
  indices: number[],
): Promise<ChunkResponse['chunks']> {
  if (activeDocumentId !== documentId) throw abortError();
  if (indices.length === 0) return [];
  const response = await post<ChunkResponse>({ kind: 'render-chunks', documentId, indices });
  return response.chunks;
}

export async function findMarkdown(documentId: number, query: string): Promise<{
  matches: FindMatch[];
  total: number;
  truncated: boolean;
  elapsedMs: number;
}> {
  const response = await post<FindResponse>({ kind: 'find', documentId, query });
  return {
    matches: response.matches,
    total: response.total,
    truncated: response.truncated,
    elapsedMs: response.elapsedMs,
  };
}

export function resetMarkdownClientForTest(): void {
  cancelParse();
  operationId = 0;
  activeDocumentId = null;
}
