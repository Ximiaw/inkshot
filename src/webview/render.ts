import { fits, maxPngHeight, maxPngPixels, maxSide, type Snippet, type Style } from '../shared.ts';
import { prepareLines } from '../selection.ts';
import { highlight, type Role, type Token } from './highlight.ts';

const palettes = {
  dark: {
    surface: '#151922', edge: '#ffffff24', text: '#e4e9f5', title: '#afb8cf', gutter: '#707c94',
    keyword: '#c29aff', string: '#a3e6b2', number: '#ffb78a', call: '#83bcff', type: '#64dadd',
    operator: '#ff91b7', comment: '#8593ae', property: '#8bd8ff',
  },
  light: {
    surface: '#fcfcff', edge: '#ffffffb0', text: '#26304a', title: '#525a73', gutter: '#80879a',
    keyword: '#7e44c7', string: '#13794b', number: '#bb4a20', call: '#1664ce', type: '#047784',
    operator: '#c43963', comment: '#65728e', property: '#0d629a',
  },
};

export const gradients = {
  aurora: ['#93f5cd', '#75dff3', '#9d9bfa'],
  iris: ['#eab4ff', '#b29aff', '#7068ea'],
  sunset: ['#ffe59a', '#ffab91', '#f76486'],
  ocean: ['#90f1ed', '#58adfa', '#2654c6'],
  rose: ['#ffbadc', '#eb99e4', '#919ff3'],
  slate: ['#e0e6eb', '#b5c1d2', '#879bb6'],
};

type Run = { x: number; text: string; role: Role };
export interface Layout {
  width: number;
  height: number;
  font: string;
  title: string;
  lineHeight: number;
  top: number;
  gutter: number;
  first: number;
  numbers: number[];
  rows: Run[][];
}

export function tokenize(snippet: Snippet) {
  return highlight(prepareLines(snippet.text, snippet.tabSize), snippet.language);
}

export function layout(ctx: CanvasRenderingContext2D, tokens: Token[][], snippet: Snippet, style: Style, family: string): Layout {
  const { size, filename, controls, numbers } = style;
  const top = controls || filename ? 3.45 * size : 1.25 * size;
  const font = `400 ${size}px ${family}`;
  const lineHeight = Math.round(size * 1.6);
  const inset = Math.round(1.6 * size);
  const first = numbers === 'source' ? snippet.firstLine : 1;
  ctx.font = font;
  const gutter = numbers === 'off' ? 0 : Math.ceil(ctx.measureText(String(first + tokens.length - 1)).width);
  const start = inset + (gutter ? gutter + size * 1.4 : 0);
  let width = Math.round(size * 26);
  const measured = new Map<string, number>();
  const rows: Run[][] = [];
  const lineNumbers: number[] = [];
  const right = start + size * 116;
  let segmenter: Intl.Segmenter | undefined;
  function measure(text: string) {
    let advance = measured.get(text);
    if (advance === undefined) {
      advance = ctx.measureText(text).width;
      measured.set(text, advance);
    }
    return advance;
  }
  tokens.forEach((line, index) => {
    let x = start;
    let runs: Run[] = [];
    let label = first + index;
    function finishRow() {
      width = Math.max(width, Math.ceil(x + inset + 2));
      rows.push(runs);
      lineNumbers.push(label);
      label = 0;
      x = start;
      runs = [];
    }
    for (const part of line) {
      const advance = measure(part.text);
      if (x + advance <= right) {
        if (part.text.trim()) runs.push({ ...part, x });
        x += advance;
        continue;
      }
      // Wrap after tokenizing, keeping the source number only on the first row.
      segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      let piece = '';
      let left = x;
      for (const { segment } of segmenter.segment(part.text)) {
        const step = measure(segment);
        if (x > start && x + step > right) {
          if (piece.trim()) runs.push({ x: left, text: piece, role: part.role });
          finishRow();
          piece = '';
          left = start;
        }
        piece += segment;
        x += step;
      }
      if (piece.trim()) runs.push({ x: left, text: piece, role: part.role });
    }
    finishRow();
  });
  const height = Math.ceil(top + lineHeight * rows.length + size * 1.35);
  return { width, height, font, title: snippet.file, first, lineHeight, top, gutter, numbers: lineNumbers, rows };
}

export function dimensions(plan: Layout, style: Style, scaleLimit = Infinity) {
  const width = plan.width + style.padding * 2;
  const height = plan.height + style.padding * 2;
  const scale = Math.min(style.scale, scaleLimit, maxSide / width, maxPngHeight / height,
    Math.sqrt(maxPngPixels / (width * height)));
  const outputWidth = Math.max(1, Math.floor(width * scale));
  const outputHeight = Math.max(1, Math.floor(height * scale));
  return {
    width, height, scale, outputWidth, outputHeight,
    tiled: !fits(outputWidth, outputHeight),
  };
}

// Keep at least 256 CSS pixels of overscan when possible. Scrolling inside
// the same 512px interval only moves the existing canvas.
export function previewBand(width: number, height: number, zoom: number, dpr: number, viewHeight: number, scroll: number) {
  const span = Math.min(height, (viewHeight + 1024) / zoom);
  const ratio = Math.min(2, Math.max(1, zoom * dpr), maxSide / Math.max(width, span),
    Math.sqrt(4_000_000 / (width * span)));
  const full = Math.max(1, Math.floor(height * ratio));
  const pixels = Math.min(full, Math.max(1, Math.floor(span * ratio)));
  const start = Math.max(0, Math.floor(scroll / 512) * 512 - 256);
  const offset = Math.min(full - pixels, Math.floor(start * full / (zoom * height)));
  return { ratio, offset, pixels, cssRatio: zoom * height / full };
}

function paintBackground(ctx: CanvasRenderingContext2D, style: Style, w: number, h: number) {
  const key = style.background;
  if (key === 'clear') return;
  if (key === 'solid') {
    ctx.fillStyle = style.color;
    ctx.fillRect(0, 0, w, h);
    return;
  }
  const colors = gradients[key];
  const gradient = ctx.createLinearGradient(0, 0, w, h * 0.85);
  colors.forEach((color, i) => gradient.addColorStop(i / 2, color));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.scale(w, h);
  const glow = ctx.createRadialGradient(0.35, 1.12, 0, 0.35, 1.12, 0.65);
  glow.addColorStop(0, '#ffffff88');
  glow.addColorStop(1, '#ffffff00');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1, 1);
  ctx.beginPath();
  ctx.moveTo(0, 0.76);
  ctx.bezierCurveTo(0.18, 0.08, 0.57, 0.36, 0.76, 0);
  ctx.lineTo(0, 0);
  ctx.fillStyle = '#ffffff2e';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0.36, 1);
  ctx.bezierCurveTo(0.83, 0.91, 0.86, 0.44, 1, 0.33);
  ctx.lineTo(1, 1);
  ctx.fillStyle = '#ffffff35';
  ctx.fill();
  ctx.restore();
}

export function draw(canvas: HTMLCanvasElement, plan: Layout, style: Style, dark: boolean, ratio: number,
  offset = 0, bandHeight = Infinity) {
  const { width, height } = dimensions(plan, style);
  const w = Math.max(1, Math.floor(width * ratio));
  const fullHeight = Math.max(1, Math.floor(height * ratio));
  const h = Math.min(fullHeight - offset, bandHeight);
  if (!fits(w, h)) throw new Error('图片过大，请降低倍率或缩小选区。');
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.reset();
  const scaleY = fullHeight / height;
  ctx.translate(0, -offset);
  ctx.scale(w / width, scaleY);
  paintBackground(ctx, style, width, height);

  const colors = dark ? palettes.dark : palettes.light;
  const { padding, size } = style;
  ctx.translate(padding, padding);
  ctx.beginPath();
  ctx.roundRect(0, 0, plan.width, plan.height, size * 0.85);
  ctx.fillStyle = colors.surface;
  if (style.shadow && padding) {
    ctx.shadowColor = dark ? '#10183262' : '#14235042';
    ctx.shadowBlur = Math.min(padding * 0.7, 2.1 * size) * ratio;
    ctx.shadowOffsetY = Math.min(padding * 0.28, size) * ratio;
  }
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = colors.edge;
  ctx.stroke();
  ctx.textBaseline = 'middle';
  if (style.controls) {
    for (const [index, color] of ['#ff605c', '#ffbd44', '#28ca53'].entries()) {
      ctx.beginPath();
      ctx.arc(size * (1.65 + index * 1.16), size * 1.55, size * 0.38, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }
  if (style.filename) {
    ctx.fillStyle = colors.title;
    ctx.textAlign = 'center';
    ctx.font = `500 ${size * 0.86}px system-ui, sans-serif`;
    const max = plan.width - size * (style.controls ? 10 : 3);
    let name = plan.title;
    if (ctx.measureText(name).width > max) {
      const chars = Array.from(name);
      const count = Math.max(8, Math.floor(chars.length * max / ctx.measureText(name).width) - 2);
      name = chars.slice(0, count - 6).join('') + '…' + chars.slice(-6).join('');
    }
    ctx.fillText(name, plan.width / 2, size * 1.55, max);
  }
  ctx.font = plan.font;
  const right = Math.round(1.6 * size) + plan.gutter;
  const top = offset / scaleY - padding - plan.top;
  const firstRow = Math.max(0, Math.floor(top / plan.lineHeight) - 1);
  const endRow = Math.min(plan.rows.length, Math.ceil((top + h / scaleY) / plan.lineHeight) + 1);
  for (let i = firstRow; i < endRow; i++) {
    const runs = plan.rows[i];
    const y = plan.top + plan.lineHeight * (i + 0.5);
    if (plan.gutter && plan.numbers[i]) {
      ctx.fillStyle = colors.gutter;
      ctx.textAlign = 'right';
      ctx.fillText(String(plan.numbers[i]), right, y);
    }
    ctx.textAlign = 'left';
    for (const run of runs) {
      ctx.fillStyle = colors[run.role];
      ctx.fillText(run.text, run.x, y);
    }
  }
}

export function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG 编码失败。')), 'image/png');
  });
}
