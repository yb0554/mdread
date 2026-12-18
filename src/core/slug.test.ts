import { describe, expect, it } from 'vitest';

import { slugify, uniqueIds } from './slug';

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
});
