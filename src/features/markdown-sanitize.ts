/** Sanitize rendered HTML and apply mdread's link and image policy. */

import DOMPurify from 'dompurify';

import { formatDisplayPath } from '../core/paths';

export interface SanitizeOptions {
  documentPath: string;
  allowRemoteImages: boolean;
  assetUrl: (path: string) => string;
  headingIds?: readonly string[];
}

export function isSafeExternalUrl(href: string): boolean {
  return /^(https?:|mailto:)/i.test(href);
}

function decodeLocalPath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function isAbsoluteLocalPath(href: string): boolean {
  return /^[\\/]/.test(href) || /^[a-z]:[\\/]/i.test(href);
}

export function resolveLocalAsset(documentPath: string, href: string): string {
  const windowsPath = documentPath.includes('\\') || /^[a-z]:[\\/]/i.test(documentPath);
  const normalizedDocument = formatDisplayPath(documentPath).replace(/\\/g, '/');
  let root = '';
  let rest = normalizedDocument;

  const drive = /^([a-z]:)\/(.*)$/i.exec(normalizedDocument);
  if (drive) {
    root = `${drive[1]}/`;
    rest = drive[2];
  } else if (normalizedDocument.startsWith('//')) {
    const share = normalizedDocument.slice(2).split('/');
    if (share.length >= 2) {
      root = `//${share[0]}/${share[1]}/`;
      rest = share.slice(2).join('/');
    }
  } else if (normalizedDocument.startsWith('/')) {
    root = '/';
    rest = normalizedDocument.slice(1);
  }

  const lastSeparator = rest.lastIndexOf('/');
  const directory = lastSeparator >= 0 ? rest.slice(0, lastSeparator + 1) : '';
  const localHref = decodeLocalPath(href.split(/[?#]/, 1)[0]).replace(/\\/g, '/');
  const stack: string[] = [];
  for (const part of `${directory}${localHref}`.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
      else if (!root) stack.push('..');
      continue;
    }
    stack.push(part);
  }

  const resolved = `${root}${stack.join('/')}`;
  return windowsPath ? resolved.replace(/\//g, '\\') : resolved;
}

function isTrustedImageSource(href: string): boolean {
  return /^(data:|asset:|blob:)/i.test(href);
}

function replaceWithNotice(element: Element, message: string): void {
  const notice = document.createElement('span');
  notice.className = 'blocked-media';
  notice.setAttribute('role', 'note');
  notice.textContent = message;
  element.replaceWith(notice);
}

function transformImage(image: HTMLImageElement, options: SanitizeOptions): void {
  const href = image.getAttribute('src') || '';
  if (!href) {
    // The sanitizer already removed an unsafe source; do not leave a broken image.
    replaceWithNotice(image, '已阻止不安全图片地址');
    return;
  }
  if (/^https?:/i.test(href)) {
    if (!options.allowRemoteImages) {
      replaceWithNotice(image, `已阻止远程图片：${href}`);
    }
    return;
  }

  if (isTrustedImageSource(href)) return;
  if (isAbsoluteLocalPath(href)) {
    replaceWithNotice(image, '已阻止绝对路径图片');
    return;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
    replaceWithNotice(image, '已阻止不安全图片协议');
    return;
  }

  image.setAttribute('src', options.assetUrl(resolveLocalAsset(options.documentPath, href)));
}

function transformLink(anchor: HTMLAnchorElement): void {
  const href = anchor.getAttribute('href') || '';
  if (href.startsWith('#')) return;
  if (isSafeExternalUrl(href)) {
    anchor.setAttribute('target', '_blank');
    anchor.setAttribute('rel', 'noopener noreferrer');
    return;
  }

  const blocked = document.createElement('span');
  blocked.className = 'blocked-link';
  blocked.title = '已阻止不安全或本地链接';
  while (anchor.firstChild) blocked.appendChild(anchor.firstChild);
  anchor.replaceWith(blocked);
}

export function sanitizeAndTransformMarkdown(rawHtml: string, options: SanitizeOptions): string {
  const sanitized = DOMPurify.sanitize(rawHtml, {
    FORBID_TAGS: ['style', 'script', 'iframe', 'form', 'object', 'embed'],
    ALLOWED_ATTR: [
      'href', 'src', 'alt', 'title', 'class', 'id', 'colspan', 'rowspan',
      'target', 'rel', 'type', 'checked', 'disabled', 'start', 'reversed',
      'value', 'align', 'width', 'height', 'aria-label', 'role',
    ],
    ALLOW_DATA_ATTR: false,
  });
  const template = document.createElement('template');
  template.innerHTML = sanitized;
  template.content.querySelectorAll<HTMLImageElement>('img').forEach((image) => transformImage(image, options));
  template.content.querySelectorAll<HTMLAnchorElement>('a[href], a:not([href])').forEach(transformLink);
  if (options.headingIds?.length) {
    const headings = template.content.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6');
    options.headingIds.forEach((id, index) => {
      headings[index]?.setAttribute('id', id);
    });
  }
  return template.innerHTML;
}
