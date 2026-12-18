import { describe, expect, it } from 'vitest';

import { fuzzyScore } from './palette';

describe('fuzzyScore', () => {
  it('rejects targets that do not contain the query as a subsequence', () => {
    expect(fuzzyScore('xyz', 'guide.md')).toBe(-1);
  });

  it('prefers exact substrings and word boundaries', () => {
    expect(fuzzyScore('guide', 'docs/guide.md')).toBeGreaterThan(fuzzyScore('guide', 'docs/guidance-notes.md'));
    expect(fuzzyScore('read', 'readme.md')).toBeGreaterThan(fuzzyScore('read', 'spread.md'));
  });

  it('is case-insensitive and treats an empty query as neutral', () => {
    expect(fuzzyScore('GUIDE', 'guide.md')).toBeGreaterThan(0);
    expect(fuzzyScore('', 'guide.md')).toBe(0);
  });
});
