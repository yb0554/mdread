import { describe, expect, it } from 'vitest';

import { decodeAnchorFragment, resolveHeadingId, slugify, uniqueIds } from './slug';

describe('slug', () => {
  it('keeps CJK and ASCII words readable', () => {
    expect(slugify('Hello World')).toBe('hello-world');
    expect(slugify('阅读体验 2.0')).toBe('阅读体验-2-0');
    expect(slugify('  ***  ')).toBe('section');
  });

  it('makes duplicate headings unique', () => {
    expect(uniqueIds(['Intro', 'Intro', 'Intro'])).toEqual(['intro', 'intro-2', 'intro-3']);
    expect(uniqueIds(['', 'A'])).toEqual(['section-1', 'a']);
  });

  it('resolves encoded, case-insensitive and punctuation-tolerant anchors', () => {
    const headings = [
      { id: 'gfm-表格', text: 'GFM 表格' },
      { id: 'gfm-表格-含对齐', text: 'GFM 表格（含对齐）' },
    ];
    expect(decodeAnchorFragment('#gfm-%E8%A1%A8%E6%A0%BC')).toBe('gfm-表格');
    expect(resolveHeadingId('gfm-%E8%A1%A8%E6%A0%BC', headings)).toBe('gfm-表格');
    expect(resolveHeadingId('#GFM 表格（含对齐）', headings)).toBe('gfm-表格-含对齐');
    expect(resolveHeadingId('gfm-表格含对齐', headings)).toBe('gfm-表格-含对齐');
    expect(resolveHeadingId('missing', headings)).toBeNull();
  });
});
