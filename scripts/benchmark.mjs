#!/usr/bin/env node
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

import { FIXTURES, generateFixture } from './bench-fixtures.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const outputDirectory = path.join(root, 'bench');
const budgets = JSON.parse(readFileSync(path.join(outputDirectory, 'budgets.json'), 'utf8'));

const PROFILE_FIXTURES = {
  small: ['small'],
  ci: ['small', 'medium'],
  local: ['small', 'medium', 'large', 'million-lines'],
  full: ['small', 'medium', 'large', 'million-lines'],
};

function parseArgs(argv) {
  let profile = 'local';
  for (const argument of argv) {
    if (argument.startsWith('--profile=')) profile = argument.slice('--profile='.length);
  }
  if (!PROFILE_FIXTURES[profile]) {
    throw new Error(`Unknown profile: ${profile}. Use small, ci, local or full.`);
  }
  return { profile };
}

function findChrome() {
  const candidates = [
    process.env.MDREAD_CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error('Chrome/Chromium not found. Set MDREAD_CHROME_PATH.');
  }
  return found;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function startServer() {
  return new Promise((resolve) => {
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/favicon.ico') {
        response.writeHead(204);
        response.end();
        return;
      }
      if (url.pathname.startsWith('/fixtures/')) {
        const name = decodeURIComponent(url.pathname.slice('/fixtures/'.length));
        try {
          const fixture = generateFixture(name);
          response.writeHead(200, {
            'content-type': 'text/markdown; charset=utf-8',
            'cache-control': 'no-store',
          });
          response.end(fixture.content);
        } catch (error) {
          response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
          response.end(String(error));
        }
        return;
      }

      let relative = decodeURIComponent(url.pathname);
      if (relative === '/') relative = '/index.html';
      const file = path.resolve(dist, `.${relative}`);
      if (!file.startsWith(dist) || !existsSync(file)) {
        response.writeHead(404);
        response.end('not found');
        return;
      }
      response.writeHead(200, {
        'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      });
      response.end(readFileSync(file));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function chromeVersion(chrome) {
  try {
    return execFileSync(chrome, ['--version'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function budgetFailures(fixtureName, metrics, profile) {
  const limits = budgets.fixtures[fixtureName];
  const multiplier = budgets.profileMultipliers[profile] ?? 1;
  const failures = [];
  const checks = [
    ['firstPaintMs', metrics.load.firstPaintMs, limits.firstPaintMs, multiplier],
    ['loadWallMs', metrics.load.wallMs, limits.loadWallMs, multiplier],
    ['jumpMs', metrics.jumpMs, limits.jumpMs, multiplier],
    ['findWallMs', metrics.find.wallMs, limits.findWallMs, multiplier],
    ['scrollP95Ms', metrics.scroll.p95Ms, limits.scrollP95Ms, multiplier],
    ['mainHeapMb', metrics.memory.mainHeapMb, limits.mainHeapMb, 1],
  ];
  for (const [label, actual, baseline, scale] of checks) {
    const allowed = baseline * scale;
    if (actual > allowed) failures.push(`${label}: ${actual.toFixed(1)} > ${allowed.toFixed(1)}`);
  }
  const maximumMounted = Math.max(
    metrics.scroll.mountedChunks,
    metrics.scroll.maxMountedChunks ?? 0,
  );
  if (maximumMounted > budgets.maxMountedChunks) {
    failures.push(`mountedChunks: ${maximumMounted} > ${budgets.maxMountedChunks}`);
  }
  const visibleRatio = (metrics.statsAfterJump.visibleStart + metrics.statsAfterJump.visibleEnd)
    / 2
    / metrics.load.totalChunks;
  if (Math.abs(visibleRatio - 0.65) > 0.08) {
    failures.push(`jumpRatio: ${visibleRatio.toFixed(2)} is outside 0.65 ± 0.08`);
  }
  if (metrics.statsAfterTail.visibleEnd < metrics.load.totalChunks) {
    failures.push(
      `jumpTail: reached chunk ${metrics.statsAfterTail.visibleEnd} of ${metrics.load.totalChunks}`,
    );
  }
  if (!metrics.correctness.loaded || metrics.load.totalChunks < 1) {
    failures.push('document did not load into chunks');
  }
  if (metrics.find.total < 1) failures.push('full-document search found no terminal marker');
  return failures;
}

async function measureFixture(page, cdp, name, profile) {
  const load = await page.evaluate(async (fixtureName) => {
    const response = await fetch(`/fixtures/${encodeURIComponent(fixtureName)}`);
    const content = await response.text();
    const startedAt = performance.now();
    const result = await window.__mdreadBench.load(content, `${fixtureName}.md`);
    return {
      ...result,
      wallMs: performance.now() - startedAt,
      browserBytes: new Blob([content]).size,
    };
  }, name);

  const jump65Ms = await page.evaluate(() => window.__mdreadBench.jump(0.65));
  const statsAfterJump = await page.evaluate(() => window.__mdreadBench.stats());
  const visibleRatio = (statsAfterJump.visibleStart + statsAfterJump.visibleEnd)
    / 2
    / Math.max(1, statsAfterJump.totalChunks);
  const jumpTailMs = await page.evaluate(() => window.__mdreadBench.jump(1));
  const statsAfterTail = await page.evaluate(() => window.__mdreadBench.stats());
  const jumpMs = Math.max(jump65Ms, jumpTailMs);
  const find = await page.evaluate(() => window.__mdreadBench.find('terminalneedle'));
  const scroll = await page.evaluate(() => window.__mdreadBench.scrollFrames(45));
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('Performance.enable');
  const performanceMetrics = await cdp.send('Performance.getMetrics');
  const metricMap = Object.fromEntries(performanceMetrics.metrics.map((entry) => [entry.name, entry.value]));
  const mainHeapMb = (metricMap.JSHeapUsedSize ?? 0) / 1024 / 1024;

  const result = {
    name,
    load,
    jumpMs,
    jump65Ms,
    jumpTailMs,
    jumpVisibleRatio: visibleRatio,
    statsAfterJump,
    statsAfterTail,
    find,
    scroll,
    memory: {
      mainHeapMb,
      nodes: metricMap.Nodes ?? 0,
      documents: metricMap.Documents ?? 0,
    },
    correctness: {
      loaded: Boolean(load.totalChunks),
      lines: generateFixture(name).lines,
      bytes: generateFixture(name).bytes,
    },
  };
  result.failures = budgetFailures(name, result, profile);
  return result;
}

async function main() {
  const { profile } = parseArgs(process.argv.slice(2));
  if (!existsSync(path.join(dist, 'index.html'))) {
    throw new Error('dist/ not found. Run `npm run build` before benchmarking.');
  }
  const server = await startServer();
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const chrome = findChrome();
  const launchArgs = ['--enable-precise-memory-info', '--disable-dev-shm-usage'];
  if (process.env.CI) launchArgs.push('--no-sandbox');
  const browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
    args: launchArgs,
  });
  const startedAt = new Date().toISOString();
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    const cdp = await context.newCDPSession(page);
    await page.goto(`${baseUrl}/?bench=1`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__mdreadBench), { timeout: 10_000 });

    const results = [];
    for (const name of PROFILE_FIXTURES[profile]) {
      process.stdout.write(`benchmark: ${FIXTURES[name].label} … `);
      const measured = await measureFixture(page, cdp, name, profile);
      results.push(measured);
      console.log(
        `${measured.load.firstPaintMs.toFixed(0)} ms first paint, `
        + `${measured.load.totalChunks} chunks, `
        + `${measured.scroll.p95Ms.toFixed(1)} ms scroll p95`,
      );
    }

    const report = {
      schemaVersion: 1,
      generatedAt: startedAt,
      profile,
      environment: {
        platform: process.platform,
        release: os.release(),
        architecture: os.arch(),
        cpu: os.cpus()[0]?.model ?? 'unknown',
        logicalCores: os.cpus().length,
        totalMemoryGb: Math.round(os.totalmem() / 1024 / 1024 / 1024 * 10) / 10,
        node: process.version,
        chrome: chromeVersion(chrome),
      },
      consoleErrors,
      results,
    };

    mkdirSync(outputDirectory, { recursive: true });
    writeFileSync(path.join(outputDirectory, `report-${profile}.json`), `${JSON.stringify(report, null, 2)}\n`);
    writeFileSync(path.join(outputDirectory, 'latest.json'), `${JSON.stringify(report, null, 2)}\n`);

    const failures = results.flatMap((result) => result.failures.map((failure) => `${result.name}: ${failure}`));
    if (consoleErrors.length > 0) failures.push(`console errors: ${consoleErrors.join(' | ')}`);
    if (failures.length > 0) {
      console.error(`benchmark gate failed:\n- ${failures.join('\n- ')}`);
      process.exitCode = 1;
    } else {
      console.log(`benchmark gate passed (${profile})`);
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
