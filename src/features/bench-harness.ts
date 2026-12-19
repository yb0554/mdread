/** Browser-only benchmark surface, loaded only when the page has `?bench=1`. */

import { initAppearance } from './appearance';
import {
  findInCurrentDocument,
  getDocumentRenderStats,
  openVirtualDocument,
  scrollDocumentToRatio,
  type DocumentRenderStats,
} from './document';
import { initOutline } from './outline';
import { initShell } from './shell';

interface BenchLoadResult extends DocumentRenderStats {
  scrollHeight: number;
  wallMs: number;
}

interface BenchStats extends DocumentRenderStats {
  scrollHeight: number;
}

interface BenchFindResult {
  matches: number;
  total: number;
  truncated: boolean;
  workerMs: number;
  wallMs: number;
}

interface BenchScrollResult {
  samples: number;
  averageMs: number;
  p95Ms: number;
  maxMs: number;
  mountedChunks: number;
  maxMountedChunks: number;
}

interface BenchApi {
  load: (content: string, name?: string) => Promise<BenchLoadResult>;
  stats: () => BenchStats;
  jump: (ratio: number) => Promise<number>;
  find: (query: string) => Promise<BenchFindResult>;
  scrollFrames: (samples?: number) => Promise<BenchScrollResult>;
}

declare global {
  interface Window {
    __mdreadBench?: BenchApi;
  }
}

function percentile(values: number[], ratio: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1)];
}

export function initBenchHarness(): void {
  initAppearance();
  initShell();
  initOutline();
  const scroller = (): HTMLElement => document.getElementById('content') as HTMLElement;

  window.__mdreadBench = {
    async load(content, name = 'benchmark.md') {
      const startedAt = performance.now();
      const byteSize = new Blob([content]).size;
      const opened = await openVirtualDocument({
        name,
        content,
        encoding: 'utf-8',
        byteSize,
        warnings: [],
      }, `Benchmark · ${name}`);
      if (!opened) throw new Error('Benchmark document failed to open');
      const wallMs = performance.now() - startedAt;
      return { ...getDocumentRenderStats(), scrollHeight: scroller().scrollHeight, wallMs };
    },
    stats() {
      return { ...getDocumentRenderStats(), scrollHeight: scroller().scrollHeight };
    },
    async jump(ratio) {
      const startedAt = performance.now();
      await scrollDocumentToRatio(ratio);
      return performance.now() - startedAt;
    },
    async find(query) {
      const startedAt = performance.now();
      const result = await findInCurrentDocument(query);
      return {
        matches: result.matches.length,
        total: result.total,
        truncated: result.truncated,
        workerMs: result.elapsedMs,
        wallMs: performance.now() - startedAt,
      };
    },
    async scrollFrames(samples = 40) {
      const element = scroller();
      const gaps: number[] = [];
      let maxMountedChunks = 0;
      let previous = performance.now();
      for (let step = 0; step < samples; step += 1) {
        const ratio = step / Math.max(1, samples - 1);
        const maximum = element.scrollHeight - element.clientHeight;
        element.scrollTop = ratio * maximum;
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const now = performance.now();
        gaps.push(now - previous);
        previous = now;
        maxMountedChunks = Math.max(
          maxMountedChunks,
          getDocumentRenderStats().mountedChunks,
        );
      }
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      maxMountedChunks = Math.max(
        maxMountedChunks,
        getDocumentRenderStats().mountedChunks,
      );
      return {
        samples,
        averageMs: gaps.reduce((sum, value) => sum + value, 0) / Math.max(1, gaps.length),
        p95Ms: percentile(gaps, 0.95),
        maxMs: Math.max(...gaps),
        mountedChunks: getDocumentRenderStats().mountedChunks,
        maxMountedChunks,
      };
    },
  };
}
