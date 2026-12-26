import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { launch, openView, sample } from './browser.mjs';

// At this aspect ratio a vertical scrollbar used to shrink the preview just
// enough to remove itself, alternating between two zoom levels every frame.
async function checkScrollbarBoundary(browser) {
  const page = await browser.newPage({ viewport: { width: 404, height: 900 }, deviceScaleFactor: 1.5 });
  await openView(page);
  const outside = await page.evaluate(snippet => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('#viewport::-webkit-scrollbar { width: 14px; height: 14px; }');
    document.adoptedStyleSheets = [sheet];
    window.postMessage({ type: 'capture', capture: { snippet } });
    return innerHeight - document.getElementById('viewport').offsetHeight;
  }, { ...sample, text: 'const n = 42\n'.repeat(15) });
  await page.waitForFunction(() => document.getElementById('dimensions').textContent === '1024 × 1126 px');

  async function checkStable(height, vertical) {
    await page.setViewportSize({ width: 404, height: outside + height });
    const frames = await page.evaluate(async () => {
      const view = document.getElementById('viewport');
      const canvas = document.getElementById('preview');
      const frames = [];
      for (let i = 0; i < 12; i++) {
        await new Promise(requestAnimationFrame);
        if (i < 4) continue;
        frames.push({
          size: [canvas.clientWidth, canvas.clientHeight, canvas.width, canvas.height],
          zoom: document.getElementById('percent').textContent,
          horizontal: view.scrollWidth > view.clientWidth,
          vertical: view.scrollHeight > view.clientHeight,
        });
      }
      return frames;
    });
    for (const frame of frames) assert.deepEqual(frame, frames[0], '预览尺寸应在窗口停止变化后保持稳定');
    assert.equal(frames[0].horizontal, false);
    assert.equal(frames[0].vertical, vertical);
  }
  await checkStable(432, true);
  await checkStable(460, false);
  await checkStable(432, true);
  await page.locator('#percent').click();
  await page.waitForFunction(() => document.getElementById('preview').clientWidth === 512);
  await page.locator('#fit').click();
  await checkStable(432, false);
  await page.close();
}

const browser = await launch({ showScrollbars: true });
try {
  await checkScrollbarBoundary(browser);
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await openView(page);
  await mkdir('.test-results', { recursive: true });
  const button = id => page.locator(id);
  const status = text => page.waitForFunction(s => document.querySelector('#status').textContent.includes(s), text);
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  for (const [width, height] of [[1140, 740], [620, 780], [360, 720], [320, 540]]) {
    await page.setViewportSize({ width, height });
    await settle();
    await page.screenshot({ path: `.test-results/view-${width}.png` });
    assert(await page.evaluate(() => ['body', 'aside', 'header', '.toolbar', '#viewport'].every(s => {
      const e = document.querySelector(s);
      return e.scrollWidth <= e.clientWidth + 1;
    })), `overflow at ${width}px`);
  }
  await page.setViewportSize({ width: 1030, height: 720 });
  await button('#copy').click();
  await status('已复制');
  await button('#save').click();
  await status('已保存');
  const info = await page.evaluate(async () => {
    const bytes = new Uint8Array(window.saved);
    const copied = new Uint8Array(await window.copied.arrayBuffer());
    const bitmap = await createImageBitmap(window.copied);
    return {
      match: bytes.length === copied.length && bytes.every((v, i) => v === copied[i]),
      dims: `${bitmap.width} × ${bitmap.height} px`,
    };
  });
  assert(info.match);
  assert.equal(await button('#dimensions').textContent(), info.dims);
  await button('#theme [data-value=light]').click();
  await button('#background [data-value=clear]').click();
  await button('#scale [data-value="3"]').click();
  await button('#numbers').selectOption('relative');
  await button('#controls').uncheck();
  await button('#filename').uncheck();
  await button('#size').fill('22');
  await settle();
  const pixel = () => page.evaluate(() => Array.from(document.querySelector('canvas').getContext('2d').getImageData(165, 85, 1, 1).data));
  assert.equal(await page.evaluate(() => document.querySelector('canvas').getContext('2d').getImageData(0, 0, 1, 1).data[3]), 0);
  assert.equal(await page.evaluate(() => window.current.size), 22);
  await button('#reset').click();
  await settle();
  const dark = await pixel();
  await button('#theme [data-value=auto]').click();
  await page.evaluate(() => document.body.classList.add('vscode-light'));
  await settle();
  assert.notDeepEqual(await pixel(), dark);
  await page.screenshot({ path: '.test-results/light.png' });
  await page.evaluate(() => { window.result = 'failure'; });
  await button('#save').click();
  await status('保存失败');
  await page.evaluate(() => { window.result = 'cancel'; });
  await button('#save').click();
  await page.waitForSelector('#status', { state: 'hidden' });
  const update = text => page.evaluate(snippet => window.postMessage({ type: 'capture', capture: { snippet } }), { ...sample, text });
  await update('a'.repeat(4200));
  await page.waitForFunction(() => parseInt(document.getElementById('dimensions').textContent.split('×')[1]) > 1000);
  assert(await button('#save').isEnabled());
  await update('a\n'.repeat(50_001));
  await page.waitForSelector('#error:visible');
  assert(await button('#save').isDisabled());
  await button('#reset').click();
  await update('const data = 123\n'.repeat(2000));
  await page.waitForSelector('#smallCopy:visible');
  assert(await button('#save').isEnabled());
  await page.setViewportSize({ width: 320, height: 680 });
  await settle();
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 1030, height: 720 });
  await settle();
  assert(await page.evaluate(() => document.getElementById('viewport').scrollHeight > 4000));
  await page.evaluate(() => { document.getElementById('viewport').scrollTop = 1e6; });
  await settle();
  assert(await page.evaluate(() => {
    const preview = document.getElementById('preview');
    const surface = document.getElementById('surface');
    return preview.offsetTop > 5000 && preview.height < 4096 &&
      Math.abs(preview.getBoundingClientRect().bottom - surface.getBoundingClientRect().bottom) < 1;
  }));
  await page.evaluate(() => { window.saved = undefined; });
  await button('#save').click();
  await status('正在生成长图');
  await button('#cancel').click();
  await status('已取消导出');
  assert(await page.evaluate(() => !window.saved));
  await button('#copy').click();
  await status('已复制缩小版');
  assert(await page.evaluate(async () => (await createImageBitmap(window.copied)).height <= 16384));
  await button('#fit').click();
  await settle();
  assert(await page.evaluate(() => {
    const viewport = document.getElementById('viewport');
    return viewport.scrollHeight <= viewport.clientHeight + 1;
  }));
  await update('const html = "<script>未知🌿</script>"');
  await page.waitForSelector('#save:enabled');
  assert.deepEqual(errors, []);
  console.log('UI checks passed', info);
} finally {
  await browser.close();
}
