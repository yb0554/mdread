/** Pure offset and range math for the virtualized document renderer. */

export interface LayoutState {
  heights: number[];
  offsets: number[];
  totalHeight: number;
}

export interface VisibleRange {
  start: number;
  end: number;
}

export function createLayout(estimatedHeights: readonly number[]): LayoutState {
  const heights = estimatedHeights.map((height) => Math.max(1, height));
  return recomputeLayout(heights);
}

export function recomputeLayout(heights: readonly number[]): LayoutState {
  const offsets = new Array<number>(heights.length + 1);
  offsets[0] = 0;
  for (let index = 0; index < heights.length; index += 1) {
    offsets[index + 1] = offsets[index] + Math.max(1, heights[index]);
  }
  return {
    heights: heights.slice(),
    offsets,
    totalHeight: offsets[offsets.length - 1] ?? 0,
  };
}

export function findVisibleRange(
  offsets: readonly number[],
  viewportTop: number,
  viewportBottom: number,
  overscan: number,
): VisibleRange {
  const count = Math.max(0, offsets.length - 1);
  if (count === 0) return { start: 0, end: 0 };
  const top = viewportTop - overscan;
  const bottom = viewportBottom + overscan;

  let low = 0;
  let high = count;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (offsets[middle + 1] <= top) low = middle + 1;
    else high = middle;
  }
  const start = Math.min(count - 1, low);

  low = start;
  high = count;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (offsets[middle] < bottom) low = middle + 1;
    else high = middle;
  }
  const end = Math.max(start + 1, Math.min(count, low));
  return { start, end };
}

export function chunkAtOffset(offsets: readonly number[], offset: number): number {
  const count = Math.max(0, offsets.length - 1);
  if (count === 0) return -1;
  const target = Math.min(Math.max(0, offset), Math.max(0, offsets[count] - 1));
  let low = 0;
  let high = count - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (offsets[middle + 1] <= target) low = middle + 1;
    else if (offsets[middle] > target) high = middle - 1;
    else return middle;
  }
  return Math.max(0, Math.min(count - 1, low));
}

export function clampRange(
  start: number,
  end: number,
  count: number,
  maximumMounted: number,
): VisibleRange {
  if (count <= 0) return { start: 0, end: 0 };
  let safeStart = Math.max(0, Math.min(count - 1, start));
  let safeEnd = Math.max(safeStart + 1, Math.min(count, end));
  if (safeEnd - safeStart > maximumMounted) {
    safeEnd = safeStart + maximumMounted;
  }
  if (safeEnd > count) {
    safeEnd = count;
    safeStart = Math.max(0, count - maximumMounted);
  }
  return { start: safeStart, end: safeEnd };
}

/**
 * Outer scroller position for a virtual content offset. Offset zero means the
 * top of the document, including the metadata row above the article, so the
 * first paint never scrolls that row out of view.
 */
export function scrollTopForContentOffset(
  contentOffset: number,
  contentOrigin: number,
  scaledOffset: number,
): number {
  if (contentOffset <= 0) return 0;
  return Math.max(0, contentOrigin + scaledOffset);
}
