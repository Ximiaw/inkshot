// Exercise the production Webview, including dispatch, layout and encoding.
// No VS Code installation, system clipboard or filesystem dialog is involved.
import assert from 'node:assert/strict';
import { cpus } from 'node:os';
import { launch, openView, sample } from '../tests/browser.mjs';

const browser = await launch({ showScrollbars: true });
try {
  const page = await browser.newPage({ viewport: { width: 620, height: 780 } });
  page.on('pageerror', error => console.error(error));
  await openView(page);
  const counts = process.argv.slice(2).map(Number);
  const warmups = 1, iterations = 3;
  console.log(`Chromium ${browser.version()}, ${cpus()[0].model}, warmup ${warmups}, n=${iterations}, median ms`);
  for (const count of counts.length ? counts : [100, 1000]) {
    assert(Number.isInteger(count) && count > 0 && count <= 50000);
    const data = await page.evaluate(async ({ count, sample, warmups, iterations }) => {
      const text = Array.from({length: count}, (_, i) => `const value${i} = lookup(${i});`).join('\n');
      const snippet = { ...sample, text, firstLine: 1, wholeFile: true };
      const frame = () => new Promise(requestAnimationFrame);
      const samples = [];
      for (let i = -warmups; i < iterations; i++) {
        window.saved = null;
        const start = performance.now();
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'capture', capture: { snippet } } }));
        await frame();
        if (!document.querySelector('#error').hidden) throw Error(document.querySelector('#error').textContent);
        const ready = performance.now();
        document.querySelector('#save').click();
        do {
          await frame();
          if (!window.saved && !document.querySelector('#save').disabled) throw Error(document.querySelector('#message').textContent);
        } while (!window.saved || document.querySelector('#save').disabled);
        const saved = performance.now();
        const header = new DataView(window.saved);
        if (i >= 0) samples.push({ preview: ready - start, encode: saved - ready, width: header.getUint32(16),
          height: header.getUint32(20), bytes: window.saved.byteLength });
      }
      return samples;
    }, { count, sample, warmups, iterations });
    const median = key => data.map(s => s[key]).sort((a,b) => a-b)[Math.floor(iterations/2)].toFixed(1);
    const { width, height, bytes } = data[0];
    console.log(`${count} lines, ${width} × ${height}, ${bytes} bytes, preview ${median('preview')} ms, export ${median('encode')} ms`);
  }
} finally {
  await browser.close();
}
