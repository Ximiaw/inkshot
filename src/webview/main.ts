import './style.css';
import { defaults, isFromHost, maxPixels, maxSide, type Capture, type FromView, type Snippet, type Style } from '../shared.ts';
import { draw, dimensions, encode, gradients, layout, previewBand, tokenize, type Layout } from './render.ts';
import { encodeTall, PngTooLarge } from './png.ts';

declare function acquireVsCodeApi(): { postMessage(message: FromView): void };
const host = acquireVsCodeApi();
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = el<HTMLCanvasElement>('preview');
const surface = el('surface');
const viewport = el('viewport');
const status = el('status');
const copy = el<HTMLButtonElement>('copy');
const save = el<HTMLButtonElement>('save');
const measure = document.createElement('canvas').getContext('2d')!;
const family = getComputedStyle(document.body).getPropertyValue('--vscode-editor-font-family').trim() ||
  '"JetBrains Mono", Consolas, "Liberation Mono", monospace';

let style = { ...defaults };
let snippet: Snippet | undefined;
let tokens: ReturnType<typeof tokenize> | undefined;
let plan: Layout | undefined;
let redraw = true;
let frame = 0;
let zoom = 1;
let zoomMode: 'auto' | 'fit' | 'manual' = 'auto';
let painted: ReturnType<typeof previewBand> | undefined;
let job: AbortController | undefined;
let scaleLimit = Infinity;
let busy = false;
let png: Promise<Blob> | undefined;
let statusTimeout: number | undefined;

function isDark() {
  return style.theme === 'dark' || (style.theme === 'auto' &&
    !document.body.matches('.vscode-light, .vscode-high-contrast-light'));
}

function notice(text: string, duration = 2200) {
  clearTimeout(statusTimeout);
  el('message').textContent = text;
  status.hidden = !text;
  if (text && duration) statusTimeout = window.setTimeout(() => { status.hidden = true; }, duration);
}

function updateActions() {
  copy.disabled = save.disabled = busy || !plan;
}

function invalidate() {
  scaleLimit = Infinity;
  redraw = true;
  png = undefined;
}

function fail(message: string) {
  surface.hidden = true;
  el('scope').hidden = true;
  el('error').hidden = false;
  el('error').textContent = message;
  el('dimensions').textContent = '—';
  el('percent').textContent = '—';
  plan = undefined;
  updateActions();
}

function paint() {
  frame = 0;
  if (!snippet) return;
  try {
    tokens ??= tokenize(snippet);
    plan ??= layout(measure, tokens, snippet, style, family);
    const { width, height, outputWidth, outputHeight, scale, tiled } = dimensions(plan, style, scaleLimit);
    const bounds = viewport.getBoundingClientRect();
    if (zoomMode !== 'manual') {
      // Scrollbars change the content box. Measure the outer box so the
      // preview cannot shrink and remove the very scrollbar that resized it.
      const byHeight = (bounds.height - 48) / height;
      const limit = zoomMode === 'fit' ? byHeight : Math.max(0.78, byHeight);
      zoom = Math.max(0.00001, Math.min(1.6, (bounds.width - 48) / width, limit));
    }
    viewport.classList.toggle('manual-zoom', zoomMode === 'manual');
    surface.style.width = `${width * zoom}px`;
    surface.style.height = `${height * zoom}px`;
    surface.classList.toggle('checker', style.background === 'clear');
    surface.hidden = false;
    el('error').hidden = true;
    paintVisible();
    el('percent').textContent = zoom < 0.01 ? '<1%' : Math.round(zoom * 100) + '%';
    el('fit').setAttribute('aria-pressed', String(zoomMode === 'fit'));
    el('dimensions').textContent = `${outputWidth} × ${outputHeight} px`;
    if (scale < style.scale) {
      const note = document.createElement('small');
      note.textContent = `长图自动 ${scale.toFixed(2)}×`;
      el('dimensions').append(note);
    }
    el('scope').hidden = !snippet.wholeFile && !tiled;
    el('scope').textContent = `${snippet.wholeFile ? '全文' : '选区'} · ${tokens.length} 行`;
    el('smallCopy').hidden = !tiled;
    el('fullCopy').hidden = tiled;
    copy.title = tiled ? '复制缩小版，完整长图请保存 PNG' : '复制图片 (Ctrl / ⌘ + C)';
    copy.setAttribute('aria-label', tiled ? '复制小图' : '复制图片');
    updateActions();
  } catch (error) {
    fail(error instanceof Error ? error.message : '预览失败，请重新选取代码。');
  }
}

function paintVisible() {
  if (!plan) return;
  const { width, height } = dimensions(plan, style);
  const band = previewBand(width, height, zoom, devicePixelRatio, viewport.clientHeight, viewport.scrollTop);
  if (redraw || band.ratio !== painted?.ratio || band.offset !== painted.offset || band.pixels !== painted.pixels) {
    draw(canvas, plan, style, isDark(), band.ratio, band.offset, band.pixels);
    redraw = false;
  }
  canvas.style.top = `${band.offset * band.cssRatio}px`;
  canvas.style.height = `${band.pixels * band.cssRatio}px`;
  painted = band;
}

viewport.addEventListener('scroll', () => {
  if (!frame && plan && !redraw) paintVisible();
});

function schedule() {
  if (!frame) frame = requestAnimationFrame(paint);
}

function receive(capture: Capture) {
  job?.abort();
  invalidate();
  notice('');
  plan = tokens = snippet = undefined;
  if ('error' in capture) {
    fail(capture.error);
    return;
  }
  snippet = capture.snippet;
  viewport.scrollTo(0, 0);
  canvas.setAttribute('aria-label', `${snippet.file} 的代码截图`);
  schedule();
}

const keys = ['size', 'padding'] as const;
const switches = ['filename', 'controls', 'shadow'] as const;
const groups = ['background', 'theme', 'scale'] as const;
const color = el<HTMLInputElement>('color');
const numbers = el<HTMLSelectElement>('numbers');

function sync() {
  for (const key of groups) {
    for (const item of el(key).querySelectorAll('button')) {
      const active = item.dataset.value === String(style[key]);
      item.setAttribute('aria-pressed', String(active));
      if (active && key === 'background') el('bgName').textContent = item.title;
    }
  }
  for (const key of keys) {
    const input = el<HTMLInputElement>(key);
    input.value = String(style[key]);
    input.style.setProperty('--value', (style[key] - +input.min) * 100 / (+input.max - +input.min) + '%');
    el(key + 'Value').textContent = style[key] + ' px';
  }
  numbers.value = style.numbers;
  for (const key of switches) el<HTMLInputElement>(key).checked = style[key];
  color.value = style.color;
  el('solid').style.backgroundColor = style.color;
}

function persist() {
  host.postMessage({ type: 'style', style });
}

function change(delta: Partial<Style>, commit = true) {
  job?.abort();
  scaleLimit = Infinity;
  if ('size' in delta || 'numbers' in delta || 'filename' in delta || 'controls' in delta) plan = undefined;
  if (Object.keys(delta).some(key => key !== 'scale')) invalidate();
  else png = undefined;
  style = { ...style, ...delta };
  notice('');
  sync();
  schedule();
  if (commit) persist();
}

for (const key of keys) {
  const input = el<HTMLInputElement>(key);
  input.oninput = () => change({ [key]: +input.value }, false);
  input.onchange = persist;
}
for (const key of switches) {
  const input = el<HTMLInputElement>(key);
  input.onchange = () => change({ [key]: input.checked });
}
numbers.onchange = () => change({ numbers: numbers.value as Style['numbers'] });
color.oninput = () => change({ color: color.value, background: 'solid' }, false);
color.onchange = persist;

for (const key of groups) {
  for (const item of el(key).querySelectorAll('button')) {
    const value = item.dataset.value!;
    if (key === 'background' && Object.hasOwn(gradients, value)) {
      const colors = gradients[value as keyof typeof gradients];
      item.style.backgroundImage = `linear-gradient(125deg, ${colors.join(',')})`;
    }
    item.onclick = () => {
      change({ [key]: key === 'scale' ? +value : value });
      if (value === 'solid') color.click();
    };
  }
}

function setZoom(next?: number) {
  zoomMode = next === undefined ? 'fit' : 'manual';
  if (next !== undefined) zoom = Math.min(4, Math.max(0.00001, next));
  schedule();
}
el('minus').onclick = () => setZoom(zoom / 1.25);
el('plus').onclick = () => setZoom(zoom * 1.25);
el('percent').onclick = () => setZoom(1);
el('fit').onclick = () => setZoom();
el('reset').onclick = () => {
  zoomMode = 'auto';
  change(defaults);
};

function image(ratio: number): Promise<Blob> {
  if (png) return png;
  const { height } = dimensions(plan!, style);
  if (painted?.ratio === ratio && canvas.height === Math.floor(height * ratio)) return png = encode(canvas);
  const target = document.createElement('canvas');
  draw(target, plan!, style, isDark(), ratio);
  png = encode(target).finally(() => { target.width = target.height = 0; });
  return png;
}

function finish(message: string) {
  busy = false;
  notice(message);
  updateActions();
}

el('cancel').onclick = () => job?.abort();

async function longImage(snapshot: Layout, settings: Style, signal: AbortSignal) {
  const dark = isDark();
  let retry = false;
  while (true) {
    signal.throwIfAborted();
    const { scale, tiled } = dimensions(snapshot, settings, scaleLimit);
    if (!tiled) return image(scale);
    try {
      return await encodeTall(snapshot, settings, dark, scale, signal, percent =>
        notice(`${retry ? '正在缩小长图' : '正在生成长图'} · ${percent}%`, 0));
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof PngTooLarge)) throw error;
      // Dense files may hit the message byte limit before the pixel budget.
      // Preserve every line and reflect the reduced output size in the toolbar.
      scaleLimit = scale * 0.75;
      png = undefined;
      retry = true;
      schedule();
    }
  }
}

async function exportImage(action: 'copy' | 'save') {
  if (frame) {
    cancelAnimationFrame(frame);
    paint();
  }
  if (!plan || busy) return;
  const { width, height, scale, tiled } = dimensions(plan, style, scaleLimit);
  busy = true;
  updateActions();
  notice(action === 'save' ? '正在保存…' : '正在复制…', 0);
  try {
    if (action === 'copy') {
      const ratio = Math.min(scale, maxSide / Math.max(width, height), Math.sqrt(maxPixels / (width * height)));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': image(ratio) })]);
      finish(tiled ? '已复制缩小版，保存 PNG 可获得完整长图。' : '已复制图片');
    } else {
      const controller = job = new AbortController();
      el('cancel').hidden = !tiled;
      const blob = tiled ? await longImage(plan, style, controller.signal) : await image(scale);
      const bytes = await blob.arrayBuffer();
      controller.signal.throwIfAborted();
      host.postMessage({ type: 'save', png: bytes });
      notice('请选择保存位置…', 0);
    }
  } catch (error) {
    png = undefined;
    if (job?.signal.aborted) finish('已取消导出');
    else if (action === 'copy') finish('无法写入剪贴板，请尝试保存 PNG。');
    else finish(error instanceof Error && error.message.startsWith('PNG') ? error.message : '生成图片失败，请降低倍率后重试。');
  } finally {
    job = undefined;
    el('cancel').hidden = true;
  }
}

copy.onclick = () => void exportImage('copy');
save.onclick = () => void exportImage('save');
window.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === 's' || key === 'c') {
    event.preventDefault();
    void exportImage(key === 's' ? 'save' : 'copy');
  }
});

new ResizeObserver(schedule).observe(viewport, { box: 'border-box' });
new MutationObserver(() => {
  if (style.theme === 'auto') {
    invalidate();
    schedule();
  }
}).observe(document.body, { attributes: true, attributeFilter: ['class'] });

window.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
  if (!isFromHost(data)) return;
  if (data.type === 'saved') {
    finish({ success: '已保存 PNG', cancel: '', failure: '保存失败，请确认 PNG 后缀与写入权限。' }[data.result]);
  } else {
    if (data.type === 'init') {
      style = data.style;
      sync();
    }
    receive(data.capture);
  }
});
host.postMessage({ type: 'ready' });
