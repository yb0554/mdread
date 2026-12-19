/**
 * Pure Markdown chunk planning and text extraction. The worker keeps the
 * parsed tokens, so the main thread only receives small chunk descriptors.
 */

import type { Links, Token, Tokens, TokensList } from 'marked';

import { findRanges } from '../core/text';

export const TARGET_CHUNK_CHARS = 12_000;
export const TARGET_CHUNK_HEIGHT = 1_050;
const MAX_CODE_LINES = 40;
const MAX_TABLE_ROWS = 24;

/** Strip a complete leading YAML frontmatter block without touching body rules. */
export function stripFrontmatter(markdown: string): string {
  const match = /^(?:\uFEFF)?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(markdown);
  return match ? markdown.slice(match[0].length) : markdown;
}

export interface HeadingMeta {
  id: string;
  level: number;
  text: string;
  chunkIndex: number;
  indexInChunk: number;
}

export interface ChunkMeta {
  index: number;
  estimatedHeight: number;
  rawLength: number;
  tokenCount: number;
  headingIds: string[];
}

export interface PlannedChunk {
  tokens: Token[];
  rawLength: number;
  estimatedHeight: number;
  headingIds: string[];
}

export interface ChunkPlan {
  chunks: PlannedChunk[];
  meta: ChunkMeta[];
  headings: HeadingMeta[];
  totalChars: number;
  totalEstimatedHeight: number;
  links: Links;
}

export interface FindMatch {
  chunkIndex: number;
  localOrdinal: number;
  snippet: string;
}

interface HeadingPlacement {
  token: Tokens.Heading;
  indexInChunk: number;
}

function cloneArray<T>(value: T[]): T[] {
  return value.slice();
}

function rawLength(token: Token): number {
  const raw = 'raw' in token && typeof token.raw === 'string' ? token.raw : '';
  const text = 'text' in token && typeof token.text === 'string' ? token.text : '';
  return raw.length || text.length;
}

function tokenText(token: Token): string {
  return 'text' in token && typeof token.text === 'string' ? token.text : '';
}

function weightedWidth(text: string): number {
  let width = 0;
  for (const character of text) {
    width += character.charCodeAt(0) > 255 ? 1 : 0.56;
  }
  return width;
}

export function estimateTokenHeight(token: Token): number {
  switch (token.type) {
    case 'code': {
      const lines = (token as Tokens.Code).text.split('\n').length;
      return 38 + Math.min(lines, 10_000) * 22;
    }
    case 'table':
      return 56 + ((token as Tokens.Table).rows.length + 1) * 34;
    case 'list': {
      const lines = (token as Tokens.List).items.reduce(
        (sum, item) => sum + Math.max(1, Math.ceil(weightedWidth(item.text) / 68)),
        0,
      );
      return 22 + lines * 28;
    }
    case 'heading':
      return 58 - Math.min((token as Tokens.Heading).depth, 4) * 4;
    case 'paragraph': {
      const lines = Math.max(1, Math.ceil(weightedWidth((token as Tokens.Paragraph).text) / 68));
      return 24 + lines * 27;
    }
    case 'blockquote':
      return 30 + (token as Tokens.Blockquote).tokens.reduce(
        (sum, child) => sum + estimateTokenHeight(child),
        0,
      );
    case 'html':
      return 18 + Math.max(1, Math.ceil(weightedWidth(tokenText(token)) / 65)) * 25;
    case 'hr':
      return 38;
    case 'space':
    case 'def':
      return 0;
    default: {
      const fallback = (token as Tokens.Generic).text ?? (token as Tokens.Generic).raw ?? '';
      const lines = Math.max(1, Math.ceil(weightedWidth(fallback) / 68));
      return 18 + lines * 26;
    }
  }
}

function splitByLength(value: string, maximum: number): string[] {
  const pieces: string[] = [];
  let cursor = 0;
  while (cursor < value.length) {
    let end = Math.min(value.length, cursor + maximum);
    if (end < value.length) {
      const newline = value.lastIndexOf('\n', end);
      const space = value.lastIndexOf(' ', end);
      const boundary = Math.max(newline, space);
      if (boundary > cursor + maximum / 2) end = boundary + 1;
    }
    pieces.push(value.slice(cursor, end));
    cursor = end;
  }
  return pieces;
}

function splitCode(token: Tokens.Code): Token[] {
  const lines = token.text.split('\n');
  if (lines.length <= MAX_CODE_LINES && rawLength(token) <= TARGET_CHUNK_CHARS) return [token];
  const pieces: Token[] = [];
  let cursor = 0;
  while (cursor < lines.length) {
    let end = Math.min(lines.length, cursor + MAX_CODE_LINES);
    let size = lines.slice(cursor, end).join('\n').length;
    while (end > cursor + 1 && size > TARGET_CHUNK_CHARS) {
      end -= 1;
      size = lines.slice(cursor, end).join('\n').length;
    }
    const text = lines.slice(cursor, end).join('\n');
    pieces.push({
      ...token,
      raw: `\`\`\`${token.lang ?? ''}\n${text}\n\`\`\`\n`,
      text,
    });
    cursor = end;
  }
  return pieces;
}

function splitTable(token: Tokens.Table): Token[] {
  if (token.rows.length <= MAX_TABLE_ROWS && rawLength(token) <= TARGET_CHUNK_CHARS) return [token];
  const pieces: Token[] = [];
  let cursor = 0;
  while (cursor < token.rows.length) {
    let end = Math.min(token.rows.length, cursor + MAX_TABLE_ROWS);
    let size = token.rows
      .slice(cursor, end)
      .reduce(
        (sum, row) => sum + row.reduce((cellSum, cell) => cellSum + cell.text.length + 3, 0),
        0,
      );
    while (end > cursor + 1 && size > TARGET_CHUNK_CHARS) {
      end -= 1;
      size = token.rows
        .slice(cursor, end)
        .reduce(
          (sum, row) => sum + row.reduce((cellSum, cell) => cellSum + cell.text.length + 3, 0),
          0,
        );
    }
    pieces.push({
      ...token,
      raw: cursor === 0 ? token.raw : '',
      rows: token.rows.slice(cursor, end),
    });
    cursor = end;
  }
  return pieces;
}

function splitList(token: Tokens.List): Token[] {
  if (rawLength(token) <= TARGET_CHUNK_CHARS && estimateTokenHeight(token) <= TARGET_CHUNK_HEIGHT) {
    return [token];
  }
  if (token.items.length <= 1) {
    return [token];
  }
  const pieces: Token[] = [];
  let cursor = 0;
  let consumed = 0;
  while (cursor < token.items.length) {
    let size = 0;
    let height = 22;
    let end = cursor;
    while (end < token.items.length) {
      const item = token.items[end];
      const itemSize = Math.max(item.raw.length, 1);
      const itemHeight = Math.max(1, Math.ceil(weightedWidth(item.text) / 68)) * 28;
      if (
        end > cursor
        && (size + itemSize > TARGET_CHUNK_CHARS || height + itemHeight > TARGET_CHUNK_HEIGHT)
      ) {
        break;
      }
      size += itemSize;
      height += itemHeight;
      end += 1;
    }
    const items = token.items.slice(cursor, end);
    const start = token.ordered
      ? (typeof token.start === 'number' ? token.start : 1) + consumed
      : '';
    pieces.push({
      ...token,
      raw: items.map((item) => item.raw).join(''),
      start,
      items: cloneArray(items),
    });
    consumed += items.length;
    cursor = end;
  }
  return pieces;
}

function splitInlineParagraph(token: Tokens.Paragraph): Token[] {
  if (rawLength(token) <= TARGET_CHUNK_CHARS * 2) return [token];
  const inline = token.tokens ?? [];
  if (inline.length === 0) {
    return splitByLength(token.raw, TARGET_CHUNK_CHARS).map((piece) => ({
      ...token,
      raw: piece,
      text: piece,
      tokens: [{ type: 'text', raw: piece, text: piece, escaped: false }],
    }));
  }
  if (inline.length === 1 && (inline[0].type === 'text' || inline[0].type === 'escape')) {
    return splitByLength(inline[0].raw, TARGET_CHUNK_CHARS).map((piece) => ({
      ...token,
      raw: piece,
      text: piece,
      tokens: [{ type: inline[0].type, raw: piece, text: piece, escaped: false }],
    }));
  }
  const pieces: Token[] = [];
  let group: Token[] = [];
  let size = 0;
  const flush = (): void => {
    if (group.length === 0) return;
    const pieceRaw = group.map((item) => item.raw).join('');
    pieces.push({
      ...token,
      raw: pieceRaw,
      text: pieceRaw,
      tokens: group,
    });
    group = [];
    size = 0;
  };
  for (const child of inline) {
    const childSize = rawLength(child);
    if (group.length > 0 && size + childSize > TARGET_CHUNK_CHARS) flush();
    group.push(child);
    size += childSize;
  }
  flush();
  return pieces.length > 0 ? pieces : [token];
}

function splitOversizedToken(token: Token): Token[] {
  if (rawLength(token) <= TARGET_CHUNK_CHARS * 2 && estimateTokenHeight(token) <= TARGET_CHUNK_HEIGHT * 1.5) {
    return [token];
  }
  if (token.type === 'code') return splitCode(token as Tokens.Code);
  if (token.type === 'table') return splitTable(token as Tokens.Table);
  if (token.type === 'list') return splitList(token as Tokens.List);
  if (token.type === 'paragraph') return splitInlineParagraph(token as Tokens.Paragraph);
  if (token.type === 'html') {
    return splitByLength(token.raw, TARGET_CHUNK_CHARS).map((piece) => ({
      ...token,
      raw: piece,
      text: piece,
    }));
  }
  return [token];
}

export function extractTokenText(tokens: readonly Token[]): string {
  let output = '';
  for (const token of tokens) {
    switch (token.type) {
      case 'space':
      case 'br':
      case 'hr':
        output += '\n';
        break;
      case 'code':
        output += `${(token as Tokens.Code).text}\n`;
        break;
      case 'codespan':
      case 'escape':
        output += tokenText(token);
        break;
      case 'html': {
        const text = tokenText(token).replace(/<[^>]*>/g, ' ')
          .replace(/&nbsp;/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"');
        output += ` ${text} `;
        break;
      }
      case 'table': {
        const table = token as Tokens.Table;
        output += table.header.map((cell) => extractTokenText(cell.tokens)).join(' ');
        output += '\n';
        for (const row of table.rows) {
          output += `${row.map((cell) => extractTokenText(cell.tokens)).join(' ')}\n`;
        }
        break;
      }
      case 'list': {
        for (const item of (token as Tokens.List).items) {
          output += `${extractTokenText(item.tokens)}\n`;
        }
        break;
      }
      default: {
        if ('tokens' in token && Array.isArray(token.tokens)) {
          output += extractTokenText(token.tokens);
        } else if ('text' in token && typeof token.text === 'string') {
          output += token.text;
        }
        if (token.type === 'paragraph' || token.type === 'heading' || token.type === 'blockquote') {
          output += '\n';
        }
      }
    }
  }
  return output;
}

function collectHeadings(tokens: readonly Token[], result: HeadingPlacement[]): void {
  for (const token of tokens) {
    if (token.type === 'heading') {
      result.push({
        token: token as Tokens.Heading,
        indexInChunk: result.length,
      });
    }
    if (token.type === 'blockquote') collectHeadings((token as Tokens.Blockquote).tokens, result);
    if (token.type === 'list') {
      for (const item of (token as Tokens.List).items) collectHeadings(item.tokens, result);
    }
  }
}

function headingIds(tokens: readonly Token[], used: Map<string, number>): string[] {
  const placements: HeadingPlacement[] = [];
  collectHeadings(tokens, placements);
  return placements.map(({ token }, index) => {
    const rawTitle = extractTokenText(token.tokens).trim() || `section-${index + 1}`;
    const base = rawTitle
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\w\u4e00-\u9fff-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section';
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base}-${count + 1}`;
  });
}

export function createChunkPlan(lexed: TokensList): ChunkPlan {
  const links = lexed.links ?? {};
  const units = lexed.flatMap((token) => splitOversizedToken(token));
  const rawChunks: Token[][] = [];
  let current: Token[] = [];
  let currentChars = 0;
  let currentHeight = 0;

  for (const unit of units) {
    const chars = rawLength(unit);
    const height = estimateTokenHeight(unit);
    if (
      current.length > 0
      && (currentChars + chars > TARGET_CHUNK_CHARS || currentHeight + height > TARGET_CHUNK_HEIGHT)
    ) {
      rawChunks.push(current);
      current = [];
      currentChars = 0;
      currentHeight = 0;
    }
    current.push(unit);
    currentChars += chars;
    currentHeight += height;
  }
  if (current.length > 0 || rawChunks.length === 0) rawChunks.push(current);

  const used = new Map<string, number>();
  const chunks: PlannedChunk[] = [];
  const meta: ChunkMeta[] = [];
  const headings: HeadingMeta[] = [];
  let totalEstimatedHeight = 0;

  rawChunks.forEach((tokens, chunkIndex) => {
    const ids = headingIds(tokens, used);
    const chunkHeight = Math.max(
      1,
      tokens.reduce((sum, token) => sum + estimateTokenHeight(token), 0),
    );
    const placements: HeadingPlacement[] = [];
    collectHeadings(tokens, placements);
    placements.forEach(({ token }, indexInChunk) => {
      headings.push({
        id: ids[indexInChunk] ?? `section-${headings.length + 1}`,
        level: token.depth,
        text: extractTokenText(token.tokens).trim() || `标题 ${headings.length + 1}`,
        chunkIndex,
        indexInChunk,
      });
    });
    const chunk: PlannedChunk = {
      tokens,
      rawLength: tokens.reduce((sum, token) => sum + rawLength(token), 0),
      estimatedHeight: chunkHeight,
      headingIds: ids,
    };
    chunks.push(chunk);
    meta.push({
      index: chunkIndex,
      estimatedHeight: chunkHeight,
      rawLength: chunk.rawLength,
      tokenCount: tokens.length,
      headingIds: ids,
    });
    totalEstimatedHeight += chunkHeight;
  });

  return {
    chunks,
    meta,
    headings,
    totalChars: lexed.reduce((sum, token) => sum + rawLength(token), 0),
    totalEstimatedHeight,
    links,
  };
}

export function findInChunk(
  tokens: readonly Token[],
  query: string,
  limit: number,
): { matches: Array<{ localOrdinal: number; snippet: string }>; truncated: boolean } {
  const text = extractTokenText(tokens);
  const ranges = findRanges(text, query, limit + 1);
  const truncated = ranges.length > limit;
  return {
    truncated,
    matches: ranges.slice(0, limit).map(([start, end], localOrdinal) => {
      const from = Math.max(0, start - 36);
      const to = Math.min(text.length, end + 54);
      const snippet = `${from > 0 ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`;
      return { localOrdinal, snippet };
    }),
  };
}
