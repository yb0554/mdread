import { describe, expect, it } from 'vitest';

import { escapeRegExp, findRanges } from './text';

describe('text', () => {
  it('escapes regular expression syntax', () => {
    expect(escapeRegExp('a.b*c(d)')).toBe('a\\.b\\*c\\(d\\)');
    expect(findRanges('a.b*c', '.')).toEqual([[1, 2]]);
  });

  it('finds case-insensitive matches with source offsets', () => {
    expect(findRanges('Read READ read', 'read')).toEqual([[0, 4], [5, 9], [10, 14]]);
    expect(findRanges('İstanbul — café', 'CAFÉ')).toEqual([[11, 15]]);
  });

  it('respects the limit and empty queries', () => {
    expect(findRanges('aaaa', 'a', 2)).toEqual([[0, 1], [1, 2]]);
    expect(findRanges('aaaa', '')).toEqual([]);
    expect(findRanges('abc', 'z')).toEqual([]);
  });
});
