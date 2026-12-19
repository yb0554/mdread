import { describe, expect, it } from 'vitest';

import tauriConfig from '../../src-tauri/tauri.conf.json';
import { isSafeExternalUrl, resolveLocalAsset, sanitizeAndTransformMarkdown } from './markdown-sanitize';

const options = {
  documentPath: '/docs/guide.md',
  allowRemoteImages: false,
  assetUrl: (path: string) => `asset://${path}`,
};

describe('markdown sanitizing', () => {
  it('removes scripts, styles and inline handlers', () => {
    const html = sanitizeAndTransformMarkdown(
      '<p onclick="steal()">hi</p><script>alert(1)</script><style>p{}</style>',
      options,
    );
    expect(html).not.toContain('script');
    expect(html).not.toContain('onclick');
    expect(html).toContain('hi');
  });

  it('keeps safe external links and blocks everything else', () => {
    expect(isSafeExternalUrl('https://example.com')).toBe(true);
    expect(isSafeExternalUrl('mailto:a@example.com')).toBe(true);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);

    const html = sanitizeAndTransformMarkdown(
      '<a href="https://example.com">ok</a><a href="javascript:alert(1)">bad</a><a href="file:///etc/passwd">local</a>',
      options,
    );
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('file:');
    expect(html).toContain('blocked-link');
  });

  it('blocks remote images unless explicitly allowed', () => {
    const blocked = sanitizeAndTransformMarkdown('<img src="https://example.com/a.png" alt="a">', options);
    expect(blocked).toContain('已阻止远程图片');
    expect(blocked).not.toContain('<img');

    const allowed = sanitizeAndTransformMarkdown(
      '<img src="https://example.com/a.png" alt="a">',
      { ...options, allowRemoteImages: true },
    );
    expect(allowed).toContain('src="https://example.com/a.png"');
  });

  it('rewrites relative images through the asset protocol', () => {
    expect(resolveLocalAsset('/docs/guide.md', './img/a.png')).toBe('/docs/img/a.png');
    const html = sanitizeAndTransformMarkdown('<img src="img/a.png" alt="a">', options);
    expect(html).toContain('src="asset:///docs/img/a.png"');
  });

  it('resolves Windows, parent and percent-encoded image paths', () => {
    expect(resolveLocalAsset('C:\\root\\docs\\guide.md', '../assets/pic.png')).toBe(
      'C:\\root\\assets\\pic.png',
    );
    expect(resolveLocalAsset('C:/root/docs/guide.md', './%E5%9B%BE%201.png?v=2#preview')).toBe(
      'C:\\root\\docs\\图 1.png',
    );
    expect(resolveLocalAsset('\\\\?\\C:\\root\\guide.md', '.\\assets\\pic.png')).toBe(
      'C:\\root\\assets\\pic.png',
    );
    expect(resolveLocalAsset('\\\\server\\share\\docs\\guide.md', '../assets/pic.png')).toBe(
      '\\\\server\\share\\assets\\pic.png',
    );
  });

  it('allows Tauri asset URLs on Windows in the application CSP', () => {
    expect(tauriConfig.app.security.csp).toContain('http://asset.localhost');
  });

  it('keeps absolute local image paths blocked', () => {
    for (const source of [
      '/etc/passwd',
      '//server/share/pic.png',
      'C:\\Users\\private\\pic.png',
      '\\\\server\\share\\pic.png',
    ]) {
      const html = sanitizeAndTransformMarkdown(`<img src="${source}" alt="private">`, options);
      expect(html).not.toContain('<img');
      expect(html).not.toContain('asset:');
    }
  });

  it('rejects dangerous image protocols', () => {
    const stripped = sanitizeAndTransformMarkdown('<img src="javascript:alert(1)" alt="a">', options);
    expect(stripped).not.toContain('javascript:');
    expect(stripped).toContain('已阻止不安全图片地址');

    const html = sanitizeAndTransformMarkdown('<img src="ftp://example.com/a.png" alt="a">', options);
    expect(html).not.toContain('ftp:');
    expect(html).toContain('已阻止不安全图片协议');
  });

  it('injects worker-generated heading ids in document order', () => {
    const html = sanitizeAndTransformMarkdown(
      '<h1>标题</h1><blockquote><h2>引用</h2></blockquote><h2>标题</h2>',
      { ...options, headingIds: ['title', 'quote', 'title-2'] },
    );
    expect(html).toContain('id="title"');
    expect(html).toContain('id="quote"');
    expect(html).toContain('id="title-2"');
  });
});
