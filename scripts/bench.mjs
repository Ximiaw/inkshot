// Compare the two renderers inside the same browser, using a local CodeSnap install.
// No user file, VS Code profile, real clipboard or external request is involved.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { homedir, cpus } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { launch } from '../tests/browser.mjs';
import { defaults } from '../src/shared.ts';

const base = process.env.CODESNAP_PATH || join(homedir(), '.vscode/extensions/adpyke.codesnap-1.3.4');
const reference = JSON.parse(await readFile(join(base, 'package.json'), 'utf8'));
assert.equal(reference.name, 'codesnap');
assert.equal(reference.version, '1.3.4');
const bundle = await build({
  entryPoints: ['src/webview/render.ts'], format: 'iife', globalName: 'ink',
  bundle: true, minify: true, target: 'es2022', write: false,
});
const resources = new Map([
  ['/ink.js', bundle.outputFiles[0].text],
  ...await Promise.all([
    'webview/index.html', 'webview/style.css', 'webview/src/index.js',
    'webview/src/code.js', 'webview/src/snap.js', 'webview/src/util.js',
    'node_modules/dom-to-image-even-more/dist/dom-to-image-more.min.js',
  ].map(async name => ['/' + name, (await readFile(join(base, name), 'utf8')).replaceAll('%CSP_SOURCE%', "'self'")])),
]);
const warmups = 2;
const iterations = 9;
const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 840 } });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://benchmark.test' || !resources.has(url.pathname)) return route.abort();
    const type = url.pathname.endsWith('js') ? 'text/javascript' : url.pathname.endsWith('css') ? 'text/css' : 'text/html';
    return route.fulfill({ contentType: type, body: resources.get(url.pathname) });
  });
  await page.addInitScript(() => {
    window.acquireVsCodeApi = () => ({ postMessage: ({ data }) => { window.encoded = data; } });
  });
  await page.goto('https://benchmark.test/webview/index.html');
  await page.addScriptTag({ url: '/ink.js' });
  console.log(`Chromium ${browser.version()}, ${cpus()[0].model}, warmup ${warmups}, n=${iterations}, median ms`);
  for (const count of [10, 100]) {
    const result = await page.evaluate(async ({ style, count, warmups, iterations }) => {
      const { pasteCode } = await import('./src/code.js');
      const { takeSnap } = await import('./src/snap.js');
      const family = '"JetBrains Mono", monospace';
      const config = { showLineNumbers: true, startLine: 0, shutterAction: 'save', target: 'container', backgroundColor: style.color };
      const lines = Array.from({ length: count }, (_, i) => `const item${i} = format(user.name, ${i});`);
      const snippet = { text: lines.join('\n'), language: 'typescript', file: 'format.ts', tabSize: 2, firstLine: 1 };
      // Precompute the highlighted clipboard fixture outside the timed region.
      const html = '<div style="font-size:16px;line-height:26px">' + ink.tokenize(snippet).map(line =>
        '<div>' + line.map(token => `<span style="color:${token.role === 'keyword' ? '#c29aff' : token.role === 'call' ? '#83bcff' : '#e4e9f5'}">${token.text}</span>`).join('') + '</div>'
      ).join('') + '</div>';
      const clipboard = { getData: () => html };
      document.body.style.cssText = `--vscode-editor-font-family:${family};--vscode-editor-font-size:16;--vscode-editor-background:#151922;--vscode-editor-foreground:#e4e9f5;--container-background-color:${style.color};--box-shadow:0 12px 32px #10183262`;
      document.querySelector('#window-title').textContent = snippet.file;
      const container = document.querySelector('#snippet-container');
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      let plan;
      function previewInk() {
        plan = ink.layout(ctx, ink.tokenize(snippet), snippet, style, family);
        ink.draw(canvas, plan, style, true, 1);
      }
      function previewCodeSnap() {
        pasteCode(config, clipboard);
        return container.offsetHeight; // flush pending DOM layout
      }
      previewInk();
      previewCodeSnap();
      const win = document.querySelector('#window');
      const w = canvas.width;
      const h = canvas.height;
      if (win.offsetWidth > w || win.offsetHeight > h) throw Error('Sample does not fit');
      container.style.padding = `${(h - win.offsetHeight) / 2}px ${(w - win.offsetWidth) / 2}px`;
      async function exportInk() {
        const image = document.createElement('canvas');
        ink.draw(image, plan, style, true, 2);
        const bytes = await (await ink.encode(image)).arrayBuffer();
        image.width = image.height = 0;
        return bytes;
      }
      const samples = { inkPreview: [], codePreview: [], inkExport: [], codeExport: [] };
      const now = () => performance.now();
      for (let round = -warmups; round < iterations; round++) {
        // Alternate order, bypass the PNG cache, and let the browser present each frame.
        for (const name of (round % 2 ? ['ink', 'code'] : ['code', 'ink'])) {
          await new Promise(requestAnimationFrame);
          const start = now();
          if (name === 'ink') previewInk();
          else previewCodeSnap();
          const preview = now() - start;
          await new Promise(requestAnimationFrame);
          const t = now();
          const bytes = name === 'ink' ? await exportInk() : await takeSnap(config);
          const elapsed = now() - t;
          if (round >= 0) {
            samples[name + 'Preview'].push(preview);
            samples[name + 'Export'].push(elapsed);
          }
          const header = new DataView(name === 'ink' ? bytes :
            Uint8Array.from(atob(window.encoded.slice(0, 40)), c => c.charCodeAt(0)).buffer);
          const width = header.getUint32(16), height = header.getUint32(20);
          if (width !== w * 2 || height !== h * 2) throw Error(`${name} PNG ${width} × ${height}, expected ${w * 2} × ${h * 2}`);
        }
      }
      return { size: `${w * 2} × ${h * 2}`, samples };
    }, { style: { ...defaults, background: 'solid' }, count, warmups, iterations });
    const median = xs => xs.sort((a,b) => a - b)[Math.floor(xs.length / 2)];
    const ms = Object.fromEntries(Object.entries(result.samples).map(([k, v]) => [k, +median(v).toFixed(2)]));
    console.log(`${count} lines, ${result.size}`, ms);
  }
} finally {
  await browser.close();
}
