import { describe, expect, it } from 'vitest';

import { parseSearchQuery } from './search-query';

describe('parseSearchQuery', () => {
  it('searches file names by default', () => {
    expect(parseSearchQuery('guide')).toEqual({ query: 'guide', mode: 'filename' });
  });

  it('switches to content search with the prefix', () => {
    expect(parseSearchQuery('content: 本地优先')).toEqual({ query: '本地优先', mode: 'content' });
    expect(parseSearchQuery('CONTENT:keep local')).toEqual({ query: 'keep local', mode: 'content' });
  });
});
