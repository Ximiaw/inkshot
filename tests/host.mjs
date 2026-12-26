// Run on a disposable display. This test exercises the real OS image clipboard.
import { _electron as electron } from 'playwright-core';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { sample } from './browser.mjs';
import { isPng } from '../src/shared.ts';
import { checkLongPng } from './long-png.mjs';

if (process.env.INKSHOT_TEST_DISPLAY !== process.env.DISPLAY || !process.env.DISPLAY)
  throw new Error('请在独立的虚拟 X11 显示器中运行此测试。');

const root = await mkdtemp(join(tmpdir(), 'inkshot-'));
const profile = join(root, 'profile');
const config = join(profile, 'User');
const file = join(root, sample.file);
const output = join(root, 'export.png');
await mkdir(config, { recursive: true });
await mkdir('.test-results', { recursive: true });
await writeFile(file, sample.text);
await writeFile(join(config, 'settings.json'), JSON.stringify({
  'files.simpleDialog.enable': true, 'workbench.startupEditor': 'none', 'security.workspace.trust.enabled': false,
  'update.mode': 'none', 'telemetry.telemetryLevel': 'off', 'extensions.autoCheckUpdates': false,
  'workbench.tips.enabled': false, 'editor.minimap.enabled': false, 'window.restoreWindows': 'none',
}));
await writeFile(join(config, 'keybindings.json'), JSON.stringify([
  { key: 'ctrl+alt+i', command: 'inkshot.capture' },
  { key: 'ctrl+alt+u', command: 'inkshot.captureFile' },
]));
const app = await electron.launch({
  executablePath: process.env.VSCODE_PATH || '/usr/share/code/code',
  args: [`--user-data-dir=${profile}`, `--extensions-dir=${root}/extensions`,
    `--extensionDevelopmentPath=${process.env.INKSHOT_EXTENSION_PATH || process.cwd()}`,
    '--skip-welcome', '--skip-release-notes', '--disable-gpu', file],
  env: { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, '.config'), XDG_CACHE_HOME: join(root, '.cache') },
  timeout: 20000,
});
const page = await app.firstWindow();
page.setDefaultTimeout(10000);
try {
  await page.waitForSelector('.monaco-editor .view-line');
  await page.locator('.monaco-editor .view-line').first().click();
  // Start with no selection. A command invocation captures the current buffer.
  await page.keyboard.press('Control+Alt+i');
  const view = page.frameLocator('iframe.webview').frameLocator('iframe#active-frame');
  await view.locator('#preview').waitFor();
  await view.locator('#scope').filter({ hasText: '全文 · 8 行' }).waitFor();
  await page.screenshot({ path: '.test-results/host.png' });
  const initial = await view.locator('#dimensions').innerText();
  await view.locator('#copy').click();
  await view.locator('#status').filter({ hasText: '已复制图片' }).waitFor();
  const size = await app.evaluate(({ clipboard }) => clipboard.readImage().getSize());
  assert.equal(initial, `${size.width} × ${size.height} px`);
  await view.locator('#save').click();
  const input = page.locator('.quick-input-widget input:visible').first();
  await input.waitFor();
  await input.fill(output);
  await wait(300);
  await input.press('Enter');
  await view.locator('#status').filter({ hasText: '已保存 PNG' }).waitFor();
  const bytes = await readFile(output);
  assert(isPng(new Uint8Array(bytes).buffer));
  assert.equal(bytes.readUInt32BE(16), size.width);
  assert.equal(bytes.readUInt32BE(20), size.height);
  await writeFile('.test-results/export.png', bytes);
  await view.locator('#theme [data-value=light]').click();
  await page.keyboard.press('Control+c');
  await view.locator('#status').filter({ hasText: '已复制图片' }).waitFor();
  await page.keyboard.press('Control+s');
  await input.waitFor();
  await page.keyboard.press('Escape');
  await view.locator('#status').waitFor({ state: 'hidden' });
  await view.locator('#reset').click();
  await page.locator('.monaco-editor .view-line').first().click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+End');
  await view.locator('#dimensions').filter({ hasNotText: initial }).waitFor();
  await page.keyboard.press('Control+Alt+i');
  await wait(350);
  assert.equal(await page.locator('iframe.webview').count(), 1);
  console.log('VS Code smoke test passed', { size, saved: bytes.length });

  const lines = Number(process.env.INKSHOT_TEST_LINES || 1000);
  assert([1000, 10000].includes(lines));
  await writeFile(file, 'console.log(123);\n'.repeat(lines));
  await page.locator('.monaco-editor .view-line').filter({ hasText: 'console' }).first().waitFor({ timeout: 20000 });
  await page.locator('.monaco-editor .view-line').first().click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+End');
  await page.keyboard.press('Control+Alt+u');
  await view.locator('#scope').filter({ hasText: `全文 · ${lines} 行` }).waitFor();
  await view.locator('#viewport').evaluate(v => { v.scrollTop = v.scrollHeight; });
  await wait(200);
  await page.screenshot({ path: '.test-results/host-long.png' });
  const longPath = join(root, 'long.png');
  await view.locator('#save').click();
  await input.waitFor({ timeout: 60000 });
  await input.fill(longPath);
  await wait(300);
  await input.press('Enter');
  await view.locator('#status').filter({ hasText: '已保存 PNG' }).waitFor();
  const long = await readFile(longPath);
  await checkLongPng(long, lines);
  await writeFile(`.test-results/long-${lines}.png`, long);
  console.log(`VS Code saved a complete ${lines}-line PNG`, long.readUInt32BE(16), long.readUInt32BE(20), long.length);
} catch (err) {
  console.error('Frames:', page.frames().map(f => f.url().split('?')[0]));
  await page.screenshot({ path: '.test-results/host-error.png' });
  throw err;
} finally {
  await app.close();
}
