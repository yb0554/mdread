import { describe, expect, it } from 'vitest';

import {
  chunkAtOffset,
  clampRange,
  createLayout,
  findVisibleRange,
  recomputeLayout,
  scrollTopForContentOffset,
} from './virtual-layout';

describe('virtual layout', () => {
  it('builds cumulative offsets and normalizes non-positive heights', () => {
    const layout = createLayout([120, 0, -5, 80]);
    expect(layout.heights).toEqual([120, 1, 1, 80]);
    expect(layout.offsets).toEqual([0, 120, 121, 122, 202]);
    expect(layout.totalHeight).toBe(202);
  });

  it('recomputes a new layout without mutating the input', () => {
    const heights = [50, 70];
    const layout = recomputeLayout(heights);
    heights[0] = 999;
    expect(layout.heights).toEqual([50, 70]);
    expect(layout.offsets).toEqual([0, 50, 120]);
  });

  it('finds the visible range with overscan using binary search', () => {
    const offsets = [0, 100, 200, 300, 400, 500];
    expect(findVisibleRange(offsets, 220, 310, 0)).toEqual({ start: 2, end: 4 });
    expect(findVisibleRange(offsets, 220, 310, 100)).toEqual({ start: 1, end: 5 });
    expect(findVisibleRange(offsets, -400, -200, 0)).toEqual({ start: 0, end: 1 });
    expect(findVisibleRange(offsets, 900, 1000, 0)).toEqual({ start: 4, end: 5 });
    expect(findVisibleRange([0], 0, 500, 0)).toEqual({ start: 0, end: 0 });
  });

  it('locates the chunk containing an offset across boundaries', () => {
    const offsets = [0, 100, 200, 300];
    expect(chunkAtOffset(offsets, -30)).toBe(0);
    expect(chunkAtOffset(offsets, 0)).toBe(0);
    expect(chunkAtOffset(offsets, 99.9)).toBe(0);
    expect(chunkAtOffset(offsets, 100)).toBe(1);
    expect(chunkAtOffset(offsets, 299)).toBe(2);
    expect(chunkAtOffset(offsets, 9999)).toBe(2);
    expect(chunkAtOffset([0], 0)).toBe(-1);
  });

  it('clamps ranges while preserving the maximum mounted chunk budget', () => {
    expect(clampRange(-4, 3, 10, 4)).toEqual({ start: 0, end: 3 });
    expect(clampRange(2, 20, 10, 4)).toEqual({ start: 2, end: 6 });
    expect(clampRange(8, 10, 10, 4)).toEqual({ start: 8, end: 10 });
    expect(clampRange(2, 2, 10, 4)).toEqual({ start: 2, end: 3 });
    expect(clampRange(0, 12, 0, 4)).toEqual({ start: 0, end: 0 });
  });

  it('keeps the metadata row visible at content offset zero', () => {
    expect(scrollTopForContentOffset(0, 72, 0)).toBe(0);
    expect(scrollTopForContentOffset(-14, 72, 0)).toBe(0);
    expect(scrollTopForContentOffset(120, 72, 120)).toBe(192);
    expect(scrollTopForContentOffset(1, 72, -50)).toBe(22);
  });
});
