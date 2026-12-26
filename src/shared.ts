export const maxCharacters = 2_000_000;
export const maxLines = 50_000;
// Keep individual canvas allocations small even for a very tall output PNG.
export const maxSide = 16_384;
export const maxPixels = 24_000_000;
export const maxPngHeight = 2_500_000;
export const maxPngPixels = 512_000_000;
export const maxPngBytes = 120_000_000;

export const backgrounds = ['aurora', 'iris', 'sunset', 'ocean', 'rose', 'slate', 'solid', 'clear'] as const;
export interface Style {
  background: (typeof backgrounds)[number];
  color: string;
  theme: 'dark' | 'light' | 'auto';
  padding: number;
  size: number;
  scale: 1 | 2 | 3;
  numbers: 'source' | 'relative' | 'off';
  filename: boolean;
  controls: boolean;
  shadow: boolean;
}

export const defaults: Style = {
  background: 'aurora', color: '#a4c8fa', theme: 'dark',
  padding: 48, size: 16, scale: 2, numbers: 'source',
  filename: true, controls: true, shadow: true,
};

export interface Snippet {
  text: string;
  file: string;
  language: string;
  tabSize: number;
  firstLine: number;
  wholeFile?: boolean;
}

export type Capture = { snippet: Snippet } | { error: string };
export type FromHost =
  | { type: 'init'; style: Style; capture: Capture }
  | { type: 'capture'; capture: Capture }
  | { type: 'saved'; result: 'success' | 'cancel' | 'failure' };
export type FromView =
  | { type: 'ready' }
  | { type: 'style'; style: Style }
  | { type: 'save'; png: ArrayBuffer };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function isStyle(value: unknown): value is Style {
  return isRecord(value) && Object.keys(value).length === Object.keys(defaults).length &&
    backgrounds.some(item => item === value.background) &&
    typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color) &&
    (value.theme === 'dark' || value.theme === 'light' || value.theme === 'auto') &&
    (value.numbers === 'source' || value.numbers === 'relative' || value.numbers === 'off') &&
    integer(value.size, 12, 28) && integer(value.padding, 0, 96) && integer(value.scale, 1, 3) &&
    typeof value.controls === 'boolean' && typeof value.shadow === 'boolean' &&
    typeof value.filename === 'boolean';
}

function isCapture(value: unknown): value is Capture {
  if (!isRecord(value)) return false;
  if (typeof value.error === 'string') return true;
  const s = value.snippet;
  return isRecord(s) && typeof s.text === 'string' && s.text.length <= maxCharacters &&
    typeof s.file === 'string' && typeof s.language === 'string' &&
    (s.wholeFile === undefined || typeof s.wholeFile === 'boolean') &&
    integer(s.firstLine, 1, Number.MAX_SAFE_INTEGER) && integer(s.tabSize, 1, 32);
}

export function isFromHost(value: unknown): value is FromHost {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case 'init': return isCapture(value.capture) && isStyle(value.style);
    case 'capture': return isCapture(value.capture);
    case 'saved': return ['success', 'cancel', 'failure'].some(result => result === value.result);
    default: return false;
  }
}

export function fits(width: number, height: number) {
  return width > 0 && height > 0 && width <= maxSide && height <= maxSide && width * height <= maxPixels;
}

// A bounded signature and IHDR check before showing a file dialog. Never decode in the host.
export function isPng(bytes: unknown): bytes is ArrayBuffer {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength < 45 || bytes.byteLength > maxPngBytes) return false;
  const header = new DataView(bytes);
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  return header.getUint32(0) === 0x89504e47 && header.getUint32(4) === 0x0d0a1a0a &&
    header.getUint32(8) === 13 && header.getUint32(12) === 0x49484452 &&
    width > 0 && width <= maxSide && height > 0 && height <= maxPngHeight && width * height <= maxPngPixels;
}
