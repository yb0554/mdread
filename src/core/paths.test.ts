import { describe, expect, it } from 'vitest';

import {
  estimateReadingMinutes,
  fileNameOf,
  formatBytes,
  formatDisplayPath,
  isMarkdownPath,
  joinPath,
  normalizePath,
  workspaceRelativePath,
} from './paths';

describe('paths', () => {
  it('hides the Windows extended-length prefix', () => {
    expect(formatDisplayPath('\\\\?\\D:\\docs\\guide.md')).toBe('D:\\docs\\guide.md');
    expect(formatDisplayPath('\\\\?\\UNC\\server\\share\\guide.md')).toBe('\\\\server\\share\\guide.md');
    expect(formatDisplayPath('/Users/lee/guide.md')).toBe('/Users/lee/guide.md');
  });

  it('extracts file names from both separators', () => {
    expect(fileNameOf('/Users/lee/docs/guide.md')).toBe('guide.md');
    expect(fileNameOf('D:\\docs\\guide.md')).toBe('guide.md');
    expect(fileNameOf('/Users/lee/docs/')).toBe('docs');
  });

  it('joins workspace roots with native separators', () => {
    expect(joinPath('/Users/lee/docs', 'a/b.md')).toBe('/Users/lee/docs/a/b.md');
    expect(joinPath('D:\\docs', 'a/b.md')).toBe('D:\\docs\\a\\b.md');
  });

  it('normalizes for comparison, case-insensitively on Windows only', () => {
    expect(normalizePath('/Users/Lee/docs/')).toBe('/Users/Lee/docs');
    expect(normalizePath('D:\\Docs\\Guide.md')).toBe('d:/docs/guide.md');
  });

  it('shows a document path relative to its workspace', () => {
    expect(workspaceRelativePath('/Users/lee/docs/guide.md', '/Users/lee/docs')).toBe('guide.md');
    expect(workspaceRelativePath('/Users/lee/docs/a/b.md', '/Users/lee/docs/')).toBe('a/b.md');
    expect(workspaceRelativePath('/Users/lee/docs2/a.md', '/Users/lee/docs')).toBeNull();
    expect(workspaceRelativePath('D:\\Docs\\Sub\\Guide.md', 'd:\\docs')).toBe('Sub/Guide.md');
    expect(workspaceRelativePath('/docs/guide.md', '/')).toBe('docs/guide.md');
  });

  it('accepts only Markdown extensions', () => {
    expect(isMarkdownPath('guide.md')).toBe(true);
    expect(isMarkdownPath('guide.MARKDOWN')).toBe(true);
    expect(isMarkdownPath('guide.mdx')).toBe(false);
    expect(isMarkdownPath('guide.txt')).toBe(false);
  });

  it('formats sizes and reading time', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KiB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MiB');
    expect(estimateReadingMinutes('')).toBe(1);
    expect(estimateReadingMinutes('word '.repeat(440))).toBe(2);
    expect(estimateReadingMinutes('字'.repeat(800))).toBe(2);
  });
});
