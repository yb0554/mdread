#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

const root = __dirname;
const candidates = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const executablePath = candidates.find((candidate) => fs.existsSync(candidate));

if (!executablePath) {
  throw new Error('Chrome/Chromium not found. Set CHROME_PATH to an installed browser.');
}

const jobs = [
  ['svg/app-icon-paper.svg', 'png/app-icon-paper-1024.png', 1024, 1024],
  ['svg/app-icon-ink.svg', 'png/app-icon-ink-1024.png', 1024, 1024],
  ['svg/app-icon-pine.svg', 'png/app-icon-pine-1024.png', 1024, 1024],
  ['svg/mark-color.svg', 'png/mark-color-1344.png', 1344, 1076],
  ['svg/mark-reverse.svg', 'png/mark-reverse-1344.png', 1344, 1076],
  ['svg/mark-pine.svg', 'png/mark-pine-1344.png', 1344, 1076],
  ['svg/mark-mono-black.svg', 'png/mark-mono-black-1344.png', 1344, 1076],
  ['svg/mark-mono-white.svg', 'png/mark-mono-white-1344.png', 1344, 1076],
  ['svg/lockup-horizontal-light.svg', 'png/lockup-horizontal-light-3000.png', 3000, 1040],
  ['svg/lockup-horizontal-dark.svg', 'png/lockup-horizontal-dark-3000.png', 3000, 1040],
  ['svg/lockup-horizontal-pine.svg', 'png/lockup-horizontal-pine-3000.png', 3000, 1040],
  ['svg/lockup-horizontal-mono-black.svg', 'png/lockup-horizontal-mono-black-3000.png', 3000, 1040],
  ['svg/lockup-horizontal-mono-white.svg', 'png/lockup-horizontal-mono-white-3000.png', 3000, 1040],
  ['svg/lockup-stacked-light.svg', 'png/lockup-stacked-light-1800.png', 1800, 1840],
  ['svg/lockup-stacked-dark.svg', 'png/lockup-stacked-dark-1800.png', 1800, 1840],
  ['svg/lockup-stacked-pine.svg', 'png/lockup-stacked-pine-1800.png', 1800, 1840],
  ['svg/lockup-stacked-mono-black.svg', 'png/lockup-stacked-mono-black-1800.png', 1800, 1840],
  ['svg/lockup-stacked-mono-white.svg', 'png/lockup-stacked-mono-white-1800.png', 1800, 1840],
  ['svg/favicon.svg', 'png/favicon-512.png', 512, 512],
  ['svg/favicon.svg', 'png/favicon-128.png', 128, 128],
  ['svg/favicon.svg', 'png/favicon-32.png', 32, 32],
  ['svg/favicon.svg', 'png/favicon-16.png', 16, 16],
];

const outputDir = path.join(root, 'png');
fs.mkdirSync(outputDir, { recursive: true });

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath });

  for (const [source, output, width, height] of jobs) {
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });
    await page.goto(pathToFileURL(path.join(root, source)).href, { waitUntil: 'load' });
    await page.screenshot({
      path: path.join(root, output),
      omitBackground: true,
    });
    await page.close();
    console.log(output);
  }

  const sheet = await browser.newPage({
    viewport: { width: 1700, height: 1000 },
    deviceScaleFactor: 1.5,
  });
  await sheet.goto(pathToFileURL(path.join(root, 'preview/sheet.html')).href, {
    waitUntil: 'networkidle',
  });
  await sheet.screenshot({
    path: path.join(root, 'preview/brand-sheet.png'),
    fullPage: true,
  });
  await sheet.close();
  console.log('preview/brand-sheet.png');

  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
