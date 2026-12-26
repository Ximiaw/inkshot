import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { defaults } from '../src/shared.ts';

export const sample = {
  file: 'palette.ts', firstLine: 12, tabSize: 2, language: 'typescript',
  text: [
    'export function palette(colors: string[]) {',
    '  const shades = new Set(colors)',
    '',
    '  return Array.from(shades).map((hex, i) => ({',
    '    name: `shade-${i + 1}`,',
    '    value: hex.toUpperCase(),',
    '  }))',
    '}',
  ].join('\n'),
};

export async function launch({ showScrollbars = false } = {}) {
  const executablePath = process.env.CHROME_PATH ||
    ['/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/microsoft-edge'].find(existsSync);
  return chromium.launch({
    executablePath, headless: true,
    ignoreDefaultArgs: showScrollbars ? ['--hide-scrollbars'] : [],
  });
}

export async function openView(page) {
  const html = (await readFile('src/webview/index.html', 'utf8'))
    .replaceAll('%NONCE%', 'aW5rc2hvdA==').replaceAll('%SOURCE%', "'self'")
    .replace('%SCRIPT%', 'main.js').replace('%STYLE%', 'main.css');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://inkshot.test') return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (/^\/main\.(css|js)$/.test(url.pathname)) return route.fulfill({ path: 'dist/webview' + url.pathname });
    return route.abort();
  });
  await page.addInitScript(({ style, snippet }) => {
    window.acquireVsCodeApi = () => ({
      postMessage(message) {
        if (message.type === 'ready') window.postMessage({ type: 'init', style, capture: { snippet } });
        if (message.type === 'style') window.current = structuredClone(message.style);
        if (message.type === 'save') {
          window.saved = message.png;
          window.postMessage({ type: 'saved', result: window.result || 'success' });
        }
      },
    });
    // Never write to the developer's system clipboard during browser tests.
    Object.defineProperty(navigator, 'clipboard', {
      value: { async write([item]) { window.copied = await item.getType('image/png'); } },
    });
  }, { style: defaults, snippet: sample });
  await page.goto('https://inkshot.test');
  await page.waitForSelector('#preview:visible', { timeout: 5000 });
}
