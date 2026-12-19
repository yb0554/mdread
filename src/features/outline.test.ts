import { describe, expect, it } from 'vitest';

import { visibleOutlineRange } from './outline';

describe('visibleOutlineRange', () => {
  it('keeps only a windowed subset of a very large outline', () => {
    const range = visibleOutlineRange(28_000, 560, 100_000);
    expect(range.start).toBe(993);
    expect(range.end).toBe(1027);
    expect(range.end - range.start).toBeLessThan(100);
  });

  it('stays within bounds at the top and bottom', () => {
    expect(visibleOutlineRange(-20, 0, 10)).toEqual({ start: 0, end: 10 });
    expect(visibleOutlineRange(999_999, 560, 10)).toEqual({ start: 9, end: 10 });
    expect(visibleOutlineRange(0, 500, 0)).toEqual({ start: 0, end: 0 });
  });
});
