/**
 * Markdown parsing, chunking and syntax highlighting, off the main thread.
 * Tokens stay here; only chunk metadata and requested HTML cross to the UI.
 */

import { Marked } from 'marked';
import type { TokensList } from 'marked';
import type { LanguageFn } from 'highlight.js';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import shell from 'highlight.js/lib/languages/shell';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

import {
  createChunkPlan,
  findInChunk,
  type ChunkMeta,
  type ChunkPlan,
  type FindMatch,
  type HeadingMeta,
  stripFrontmatter,
} from './markdown-chunk';

const LANGUAGES: Record<string, LanguageFn> = {
  bash, c, cpp, csharp, css, diff, dockerfile, go, ini, java, javascript,
  json, markdown, php, python, rust, shell, sql, typescript, xml, yaml,
};
for (const [name, language] of Object.entries(LANGUAGES)) {
  hljs.registerLanguage(name, language);
}
hljs.registerAliases(['js', 'jsx', 'mjs', 'cjs'], { languageName: 'javascript' });
hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' });
hljs.registerAliases(['py'], { languageName: 'python' });
hljs.registerAliases(['sh', 'zsh'], { languageName: 'bash' });
hljs.registerAliases(['console'], { languageName: 'shell' });
hljs.registerAliases(['html', 'svg'], { languageName: 'xml' });
hljs.registerAliases(['yml'], { languageName: 'yaml' });
hljs.registerAliases(['toml'], { languageName: 'ini' });
hljs.registerAliases(['rs'], { languageName: 'rust' });
hljs.registerAliases(['cs'], { languageName: 'csharp' });

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const parser = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }) {
      const language = (lang ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? '';
      const known = language && hljs.getLanguage(language);
      const body = known && text.length <= 200_000
        ? hljs.highlight(text, { language, ignoreIllegals: true }).value
        : escapeHtml(text);
      const className = known ? `hljs language-${language}` : 'hljs';
      return `<pre><code class="${className}">${body}</code></pre>`;
    },
  },
});

export type WorkerRequest =
  | { kind: 'prepare'; requestId: number; content: string }
  | {
    kind: 'render-chunks';
    requestId: number;
    documentId: number;
    indices: number[];
  }
  | { kind: 'find'; requestId: number; documentId: number; query: string };

export interface PreparedResponse {
  kind: 'prepared';
  requestId: number;
  documentId: number;
  chunks: ChunkMeta[];
  headings: HeadingMeta[];
  totalChars: number;
  totalEstimatedHeight: number;
  elapsedMs: number;
}

export interface ChunkResponse {
  kind: 'chunks';
  requestId: number;
  chunks: Array<{ index: number; html: string }>;
  elapsedMs: number;
}

export interface FindResponse {
  kind: 'find-result';
  requestId: number;
  matches: FindMatch[];
  total: number;
  truncated: boolean;
  elapsedMs: number;
}

export interface ErrorResponse {
  kind: 'error';
  requestId: number;
  message: string;
}

export type WorkerResponse = PreparedResponse | ChunkResponse | FindResponse | ErrorResponse;

interface PreparedState {
  documentId: number;
  plan: ChunkPlan;
}

let state: PreparedState | null = null;

function renderChunk(documentId: number, index: number): string {
  if (!state || state.documentId !== documentId) throw new Error('分块文档已失效');
  const chunk = state.plan.chunks[index];
  if (!chunk) throw new Error(`分块 ${index} 不存在`);
  const tokens = chunk.tokens.slice() as TokensList;
  tokens.links = state.plan.links;
  return parser.parser(tokens) as string;
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  try {
    if (request.kind === 'prepare') {
      const startedAt = performance.now();
      const lexed = parser.lexer(stripFrontmatter(request.content));
      const plan = createChunkPlan(lexed);
      state = { documentId: request.requestId, plan };
      const response: PreparedResponse = {
        kind: 'prepared',
        requestId: request.requestId,
        documentId: request.requestId,
        chunks: plan.meta,
        headings: plan.headings,
        totalChars: plan.totalChars,
        totalEstimatedHeight: plan.totalEstimatedHeight,
        elapsedMs: performance.now() - startedAt,
      };
      self.postMessage(response);
      return;
    }

    if (request.kind === 'render-chunks') {
      const startedAt = performance.now();
      if (!state || state.documentId !== request.documentId) {
        throw new Error('分块文档已失效或尚未准备完成');
      }
      const chunks = request.indices.map((index) => ({
        index,
        html: renderChunk(request.documentId, index),
      }));
      const response: ChunkResponse = {
        kind: 'chunks',
        requestId: request.requestId,
        chunks,
        elapsedMs: performance.now() - startedAt,
      };
      self.postMessage(response);
      return;
    }

    if (request.kind === 'find') {
      const startedAt = performance.now();
      if (!state || state.documentId !== request.documentId) {
        throw new Error('分块文档已失效或尚未准备完成');
      }
      const matches: FindMatch[] = [];
      const maximum = 3000;
      let truncated = false;
      if (request.query) {
        for (let index = 0; index < state.plan.chunks.length; index += 1) {
          const remaining = maximum - matches.length;
          if (remaining <= 0) {
            truncated = true;
            break;
          }
          const result = findInChunk(state.plan.chunks[index].tokens, request.query, remaining);
          for (const match of result.matches) {
            matches.push({
              chunkIndex: index,
              localOrdinal: match.localOrdinal,
              snippet: match.snippet,
            });
          }
          if (result.truncated) {
            truncated = true;
            break;
          }
        }
      }
      const response: FindResponse = {
        kind: 'find-result',
        requestId: request.requestId,
        matches,
        total: matches.length,
        truncated,
        elapsedMs: performance.now() - startedAt,
      };
      self.postMessage(response);
      return;
    }
  } catch (error) {
    const response: ErrorResponse = {
      kind: 'error',
      requestId: request.requestId,
      message: error instanceof Error ? error.message : String(error),
    };
    self.postMessage(response);
  }
};
