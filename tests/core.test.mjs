import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareLines, readSelection } from '../src/selection.ts';
import { defaults, fits, isFromHost, isPng, isStyle, maxSide, maxLines, maxPngPixels } from '../src/shared.ts';
import { highlight } from '../src/webview/highlight.ts';
import { dimensions, layout, previewBand, tokenize } from '../src/webview/render.ts';

const snippet = { firstLine: 98, language: 'typescript', text: 'const x = 3\n\nfoo(x)', file: 'sample.ts', tabSize: 4 };

test('统一 CRLF 与 CR，保留中间及末尾的选中空行', () => {
  assert.deepEqual(prepareLines('  a\r\n\r\n    b\r\n\r\n', 4), ['a', '', '  b', '']);
  assert.deepEqual(prepareLines('x\ry', 4), ['x', 'y']);
  assert.deepEqual(prepareLines('   \n   ', 4), ['', '']);
});
test('按制表位展开 Tab 并去除公共缩进', () => {
  assert.deepEqual(prepareLines('\tfunction x() {\n  \t\tfoo()\n    }', 4), ['function x() {', '    foo()', '}']);
  assert.deepEqual(prepareLines('x\t2\t3', 4), ['x   2   3']);
  assert.deepEqual(prepareLines('中\t文\né\t2\n🌊\t3', 4), ['中  文', 'é   2', '🌊  3']);
});
test('仅获取所选范围，文件名不带目录', () => {
  const range = { start: { line: 5, character: 1 }, end: { line: 6, character: 0 } };
  const editor = {
    selection: range, selections: [range], options: { tabSize: 2 },
    document: {
      uri: { path: '/project/demo.ts' }, languageId: 'typescript',
      offsetAt: pos => pos.line * 10 + pos.character,
      getText: value => { assert.equal(value, range); return 'return 1\n'; },
    },
  };
  assert.deepEqual(readSelection(editor).snippet,
    { text: 'return 1\n', file: 'demo.ts', firstLine: 6, language: 'typescript', tabSize: 2 });
  assert.match(readSelection(undefined).error, /选中/);
  assert.match(readSelection({ ...editor, selections: [range, range] }).error, /一段/);
});
test('超限选区在读取文本之前被拒绝，选中行末换行不多算一行', () => {
  const selection = { start: { line: 0, character: 0 }, end: { line: maxLines, character: 1 } };
  const editor = {
    document: { offsetAt: pos => pos.line * 2, getText: () => '  ' },
    options: {}, selections: [selection], selection,
  };
  assert.match(readSelection(editor).error, /太大/);
  selection.end.character = 0;
  assert.match(readSelection(editor).error, /空白/);
  editor.document.offsetAt = pos => pos.line * 500;
  assert.match(readSelection(editor).error, /太大/);
});
test('主动截取整份文件时从第 1 行读取缓冲区，空选区事件不会读取全文', () => {
  let reads = 0;
  const text = 'const variable = 1234567890;\r\n'.repeat(5000);
  const editor = {
    selection: { isEmpty: true }, selections: [{}], options: { tabSize: 4 },
    document: {
      lineCount: 5001, uri: { path: '/src/large.ts' }, languageId: 'typescript',
      lineAt: line => ({ range: { end: { line, character: 0 } } }),
      offsetAt: () => text.length,
      getText: range => { assert.equal(range, undefined); reads++; return text; },
    },
  };
  assert.match(readSelection(editor).error, /选中/);
  assert.equal(reads, 0);
  const { snippet: file } = readSelection(editor, true);
  assert.equal(file.firstLine, 1);
  assert.equal(file.wholeFile, true);
  assert.equal(file.text, text);
  assert(isFromHost({ type: 'capture', capture: { snippet: file } }));
  editor.document.lineCount = maxLines + 2;
  assert.match(readSelection(editor, true).error, /太大/);
  assert.equal(reads, 1);
});
test('分词能原样还原 Unicode、标点、字符串和看似 HTML 的文本', () => {
  const lines = ['const 变量 = "<b onclick=\'x\'>🙂</b>"', '/* a', ' b */ run(2)', '  👨‍👩‍👧‍👧 é', '', 'x + 1e-6', '  a = "\\'];
  for (const language of ['plaintext', 'typescript', 'python', 'html', 'haskell', 'cpp']) {
    const tokens = highlight(lines, language);
    assert.deepEqual(tokens.map(row => row.map(t => t.text).join('')), lines);
  }
  const rows = highlight(lines, 'typescript');
  assert.equal(rows[0][0].role, 'keyword');
  assert.equal(rows[2][0].role, 'comment');
  assert.equal(rows[2].find(t => t.text === 'run').role, 'call');
  assert.equal(rows[5].at(-1).role, 'number');
  assert.equal(highlight(['# 数据'], 'python')[0][0].role, 'comment');
  assert.equal(highlight(['SELECT'], 'sql')[0][0].role, 'keyword');
  assert.equal(highlight(['Array.from(data)'], 'typescript')[0].find(t => t.text === 'from').role, 'call');
});
test('排版包含原始行号，超长行按字素完整折行且续行不重复行号', () => {
  const ctx = { measureText: text => ({ width: 10 * text.length }) };
  const plan = layout(ctx, tokenize(snippet), snippet, defaults, 'monospace');
  assert.equal(plan.first, 98);
  assert.equal(plan.gutter, 30);
  const off = layout(ctx, tokenize(snippet), snippet, { ...defaults, numbers: 'off' }, 'monospace');
  assert.equal(off.gutter, 0);
  assert.equal(dimensions(plan, defaults).height, plan.height + defaults.padding * 2);
  const long = { ...snippet, text: 'x'.repeat(4097) + '🌿'.repeat(20) + '\nreturn' };
  const wrapped = layout(ctx, tokenize(long), long, defaults, 'monospace');
  assert(wrapped.rows.length > 2);
  assert.deepEqual(wrapped.numbers.filter(Boolean), [98, 99]);
  assert.equal(wrapped.rows.flat().map(run => run.text).join(''), long.text.replace('\n', ''));
});
test('长图分段导出并限制预览分配，极端尺寸自动缩放', () => {
  assert(!fits(0, 0));
  assert(!fits(maxSide + 1, 20));
  assert(!fits(8000, 4000));
  assert(fits(6000, 4000));
  const dims = dimensions({ width: 2300, height: 12000 }, defaults);
  assert(dims.tiled);
  assert.equal(dims.scale, 2);
  const large = dimensions({ width: 2050, height: 900000 }, defaults);
  assert(large.scale < 1);
  assert(large.outputWidth * large.outputHeight <= maxPngPixels);
  for (const scroll of [0, 480, 15362, 900000 * 0.8 - 720]) {
    const band = previewBand(2050, 900000, 0.8, 2, 720, scroll);
    assert(band.offset * band.cssRatio <= scroll);
    assert((band.offset + band.pixels) * band.cssRatio >= scroll + 720 - 1);
    assert(band.pixels * Math.floor(2050 * band.ratio) <= 4_004_000);
  }
});
test('拒绝无效或夹带额外字段的偏好和消息', () => {
  assert(isStyle(defaults));
  for (const invalid of [null, [], { scale: 4 }, { color: '#123' }, { padding: NaN }, { size: 17.5 },
    { filename: 1 }, { text: 'secret' }, { background: '__proto__' }]) {
    assert(!isStyle(invalid && !Array.isArray(invalid) ? { ...defaults, ...invalid } : invalid));
  }
  const msg = { type: 'init', capture: { snippet }, style: defaults };
  assert(isFromHost(msg));
  assert(!isFromHost({ ...msg, type: 'save' }));
  assert(!isFromHost({ ...msg, capture: { snippet: { ...snippet, tabSize: 0 } } }));
});
test('保存入口检查 PNG 文件签名和尺寸，拒绝非二进制数据', () => {
  assert(!isPng('data:image/png;base64,AA'));
  assert(!isPng(new ArrayBuffer(50)));
  const data = new ArrayBuffer(45);
  const header = new DataView(data);
  [0x89504e47, 0x0d0a1a0a, 13, 0x49484452, 400, 300].forEach((v, i) => header.setUint32(i*4,v));
  assert(isPng(data));
  header.setUint32(20, 150000);
  assert(isPng(data));
  header.setUint32(20, 2500001);
  assert(!isPng(data));
  header.setUint32(20, 300);
  header.setUint32(16, 50000);
  assert(!isPng(data));
});
