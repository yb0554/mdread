import { Marked } from 'marked';
import { describe, expect, it } from 'vitest';

import {
  createChunkPlan,
  estimateTokenHeight,
  extractTokenText,
  findInChunk,
  stripFrontmatter,
} from './markdown-chunk';

const parser = new Marked({ gfm: true, breaks: true });

function plan(markdown: string) {
  return createChunkPlan(parser.lexer(markdown));
}

describe('markdown chunk planning', () => {
  it('strips only a complete leading frontmatter block', () => {
    const withFrontmatter = '---\ntitle: 示例\n---\n# 正文';
    expect(stripFrontmatter(withFrontmatter)).toBe('# 正文');
    expect(stripFrontmatter('---\r\n---\r\n# 正文')).toBe('# 正文');
    expect(stripFrontmatter('---\ntitle: 未关闭\n# 正文')).toBe('---\ntitle: 未关闭\n# 正文');
    expect(stripFrontmatter('# 正文\n\n---\n\n结尾')).toBe('# 正文\n\n---\n\n结尾');
    expect(plan(stripFrontmatter(withFrontmatter)).headings.map((heading) => heading.text))
      .toEqual(['正文']);
  });

  it('makes stable unique heading IDs and keeps heading metadata', () => {
    const chunked = plan('# 开始\n\n## 重复\n\n## 重复\n\n## Repeat\n\n## Repeat');
    expect(chunked.headings.map((heading) => heading.id)).toEqual([
      '开始',
      '重复',
      '重复-2',
      'repeat',
      'repeat-2',
    ]);
    expect(chunked.headings.map((heading) => heading.text)).toEqual([
      '开始',
      '重复',
      '重复',
      'Repeat',
      'Repeat',
    ]);
    expect(chunked.chunks.flatMap((chunk) => chunk.headingIds)).toEqual(
      chunked.headings.map((heading) => heading.id),
    );
  });

  it('splits oversized code blocks without losing lines', () => {
    const lines = Array.from({ length: 260 }, (_, index) => `const line${index} = ${index};`);
    const markdown = `\`\`\`typescript\n${lines.join('\n')}\n\`\`\``;
    const chunked = plan(markdown);
    const codeTokens = chunked.chunks.flatMap((chunk) => (
      chunk.tokens.filter((token) => token.type === 'code')
    ));
    expect(codeTokens.length).toBeGreaterThanOrEqual(3);
    expect(codeTokens.flatMap((token) => (
      'text' in token ? token.text.split('\n') : []
    ))).toEqual(lines);
    expect(codeTokens.every((token) => 'lang' in token && token.lang === 'typescript')).toBe(true);
  });

  it('splits wide tables and repeats the header in rendered chunks', () => {
    const rows = Array.from({ length: 250 }, (_, index) => `| ${index} | row ${index} |`);
    const markdown = `| 序号 | 内容 |\n| --- | --- |\n${rows.join('\n')}`;
    const chunked = plan(markdown);
    const tables = chunked.chunks.flatMap((chunk) => (
      chunk.tokens.filter((token) => token.type === 'table')
    ));
    expect(tables.length).toBeGreaterThan(1);
    expect(tables.every((table) => 'header' in table && table.header.length === 2)).toBe(true);
    expect(tables.reduce((sum, table) => (
      sum + ('rows' in table ? table.rows.length : 0)
    ), 0)).toBe(250);
  });

  it('splits long lists and continues ordered numbering', () => {
    const items = Array.from({ length: 180 }, (_, index) => `${index + 1}. item ${index + 1}`);
    const chunked = plan(items.join('\n'));
    const lists = chunked.chunks.flatMap((chunk) => (
      chunk.tokens.filter((token) => token.type === 'list')
    ));
    expect(lists.length).toBeGreaterThan(1);
    const starts = lists.map((list) => ('start' in list ? list.start : undefined));
    expect(starts[0]).toBe(1);
    expect(starts.every((start, index) => index === 0 || (
      typeof start === 'number' && typeof starts[index - 1] === 'number' && start > starts[index - 1]
    ))).toBe(true);
    expect(lists.reduce((sum, list) => (
      sum + ('items' in list ? list.items.length : 0)
    ), 0)).toBe(180);
  });

  it('splits a very long paragraph while keeping inline emphasis intact', () => {
    const phrases = Array.from({ length: 2400 }, (_, index) => `**word${index}**`);
    const chunked = plan(phrases.join(' '));
    expect(chunked.chunks.length).toBeGreaterThan(1);
    expect(chunked.chunks.every((chunk) => chunk.estimatedHeight > 0)).toBe(true);
    expect(chunked.chunks.flatMap((chunk) => extractTokenText(chunk.tokens)).join(' '))
      .toContain('word1000');
  });

  it('keeps reference-link definitions for chunk rendering', () => {
    const chunked = plan('[文档][ref]\n\n[ref]: https://example.com "示例"');
    expect(chunked.links).toHaveProperty('ref');
    expect(chunked.chunks.length).toBe(1);
  });

  it('extracts searchable text and returns snippets with a hard limit', () => {
    const tokens = parser.lexer('第一段 needle\n\n| 列 |\n| --- |\n| needle again |\n\n- needle item').flat();
    const result = findInChunk(tokens, 'needle', 1);
    expect(result.truncated).toBe(true);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].localOrdinal).toBe(0);
    expect(result.matches[0].snippet).toContain('needle');
    expect(extractTokenText(tokens)).toContain('needle again');
  });

  it('estimates every common block kind as a positive height', () => {
    const tokens = parser.lexer(
      '# H\n\nP\n\n```js\nx\n```\n\n| A |\n| - |\n| B |\n\n- item\n\n> quote\n\n---\n\n<div>html</div>',
    );
    expect(tokens.map(estimateTokenHeight).filter((height) => height > 0).length).toBeGreaterThan(4);
  });
});
