const KIB = 1024;
const MIB = 1024 * 1024;

export const FIXTURES = {
  small: { targetBytes: 64 * KIB, label: '64 KiB' },
  medium: { targetBytes: 10 * MIB, label: '10 MiB' },
  large: { targetBytes: 100 * MIB, label: '100 MiB' },
  'million-lines': { targetLines: 1_000_000, label: '1,000,000 行' },
};

const cache = new Map();

function codeSample(index) {
  return [
    '```typescript',
    `export interface Metric${index} {`,
    '  chunk: number;',
    '  mounted: number;',
    '  token: string;',
    '}',
    '',
    `export function measure${index}(value: Metric${index}): number {`,
    '  const started = performance.now();',
    '  return Math.round(performance.now() - started + value.chunk);',
    '}',
    '```',
  ].join('\n');
}

function section(index, compact = false) {
  if (compact) {
    return [
      `## 第 ${index} 节 · mdreadquickneedle`,
      '',
      `这是第 ${index} 节，用于验证 **分块虚拟化**、\`inline code\` 与 [链接](https://example.com/${index})。mdreadquickneedle`,
      '',
      `- 列表项 ${index}.1`,
      `- 列表项 ${index}.2`,
      '- [x] 已完成任务',
      '- [ ] 待处理任务',
      '',
      '| 指标 | 数值 |',
      '| --- | ---: |',
      `| 分块 | ${index} |`,
      '| 挂载 | 有界 |',
      '',
      `> 这是一段引用，用来覆盖块级容器与内联 **强调**。`,
      '',
      '```ts',
      `const chunk${index} = ${index};`,
      `console.log("chunk ${index}");`,
      '```',
      '',
    ].join('\n');
  }
  return [
    `## 第 ${index} 节 · 分块阅读与 Markdown 压力样本`,
    '',
    `这是第 ${index} 节。mdreadquickneedle 用真实段落、**粗体**、*斜体*、\`inline code\`、自动链接 https://example.com/${index} 与 [普通链接](https://example.com/read/${index}) 覆盖常见行内语法。为了让排版估算接近真实中文文档，这一段会重复几个句子：先读清楚结构，再快速滚动，最后执行全文查找与章节跳转。`,
    '',
    '### 要点',
    '',
    `- 第一阶段：分块解析，不让整篇文档阻塞主线程。`,
    `- 第二阶段：只净化并挂载视口附近的分块。`,
    `- 第三阶段：测量真实高度，修正占位与滚动位置。`,
    '- [x] 支持任务列表',
    '- [ ] 保留未完成语义',
    '',
    '| 项目 | 说明 | 状态 |',
    '| --- | --- | --- |',
    `| 样本 ${index} | 确定性内容 | 通过 |`,
    '| 渲染 | 按需分块 | 正常 |',
    '| 查找 | Worker 扫描 | 正常 |',
    '',
    '> 安静阅读不是减少功能，而是让每个功能都在正确的时刻出现。文件修改后自动刷新，不改变用户的阅读位置。',
    '',
    codeSample(index),
    '',
    '---',
    '',
  ].join('\n');
}

function appendMarker(content, marker) {
  return `${content}\n## 文档末尾\n\n${marker}\n`;
}

function generateByBytes(targetBytes) {
  const parts = [
    '# mdread 基准文档\n\n',
    '这是一份确定性生成的 Markdown 长文档，用于测量分块虚拟化渲染。\n\n',
  ];
  let size = Buffer.byteLength(parts.join(''), 'utf8');
  let index = 1;
  while (size < targetBytes - 1_500) {
    const next = section(index);
    parts.push(next);
    size += Buffer.byteLength(next, 'utf8');
    index += 1;
  }
  const marker = `terminalneedle · 已扫描全部 ${index - 1} 个章节。`;
  parts.push(`\n## 文档末尾\n\n${marker}\n`);
  return parts.join('');
}

function generateMillionLines() {
  const targetLines = 1_000_000;
  const lines = [
    '# mdread 基准文档 · 一百万行',
    '',
    '这份文档严格包含 1,000,000 行。',
    '',
  ];
  let index = 1;
  while (lines.length < targetLines - 100) {
    const blockLines = section(index, true).replace(/\n$/, '').split('\n');
    if (lines.length + blockLines.length > targetLines - 4) break;
    lines.push(...blockLines);
    index += 1;
  }
  while (lines.length < targetLines - 4) {
    const remaining = targetLines - 4 - lines.length;
    if (remaining === 1) {
      lines.push('补充段落，用于对齐精确行数。');
    } else {
      lines.push('补充段落，用于对齐精确行数。', '');
    }
  }
  lines.push('## 文档末尾', '', 'terminalneedle', '');
  const content = lines.join('\n');
  const actualLines = content.split('\n').length;
  if (actualLines !== targetLines) {
    throw new Error(`million-lines fixture generated ${actualLines} lines`);
  }
  return content;
}

export function generateFixture(name) {
  if (cache.has(name)) return cache.get(name);
  let content;
  if (name === 'million-lines') content = generateMillionLines();
  else {
    const definition = FIXTURES[name];
    if (!definition) throw new Error(`Unknown fixture: ${name}`);
    content = generateByBytes(definition.targetBytes);
  }
  const entry = {
    name,
    content,
    bytes: Buffer.byteLength(content, 'utf8'),
    characters: content.length,
    lines: content.split('\n').length,
  };
  cache.set(name, entry);
  return entry;
}

export function clearFixtureCache() {
  cache.clear();
}
