import { maxPngBytes, type Style } from '../shared.ts';
import { dimensions, draw, type Layout } from './render.ts';

// PNG chunks use big-endian lengths and CRC-32 over the tag and payload.
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function chunk(tag: string, data: Uint8Array) {
  const bytes = new Uint8Array(data.byteLength + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.byteLength);
  for (let i = 0; i < 4; i++) bytes[i + 4] = tag.charCodeAt(i);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < bytes.length - 4; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
  view.setUint32(bytes.length - 4, crc ^ 0xffffffff);
  return bytes;
}

export class PngTooLarge extends Error {}

// All strips feed one continuous zlib stream. Only the compressed output is
// retained, with backpressure from the compressor limiting pending raw rows.
export async function encodeTall(plan: Layout, style: Style, dark: boolean, scaleLimit: number, signal: AbortSignal,
  progress: (percent: number) => void): Promise<Blob> {
  const { outputWidth: width, outputHeight: height, scale } = dimensions(plan, style, scaleLimit);
  const header = new Uint8Array(13);
  const fields = new DataView(header.buffer);
  fields.setUint32(0, width);
  fields.setUint32(4, height);
  header[8] = 8;
  header[9] = 6; // RGBA
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header)];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rows = Math.min(2048, Math.floor(1_048_576 / width));
  let offset = 0;
  let bytes = 45;
  const raw = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      // Yield to input and progress updates between strips.
      await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
      draw(canvas, plan, style, dark, scale, offset, rows);
      const pixels = ctx.getImageData(0, 0, width, canvas.height).data;
      const stride = width * 4;
      const filtered = new Uint8Array((stride + 1) * canvas.height);
      for (let y = 0; y < canvas.height; y++) {
        // Each row starts with a zero byte for the PNG None filter.
        filtered.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
      }
      controller.enqueue(filtered);
      offset += canvas.height;
      progress(Math.floor(100 * offset / height));
      if (offset === height) controller.close();
    },
  });
  const reader = raw.pipeThrough(new CompressionStream('deflate'), { signal }).getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length + 12;
      if (bytes > maxPngBytes) throw new PngTooLarge();
      parts.push(chunk('IDAT', value));
    }
    signal.throwIfAborted();
    parts.push(chunk('IEND', new Uint8Array()));
    return new Blob(parts, { type: 'image/png' });
  } finally {
    await reader.cancel().catch(() => {});
    canvas.width = canvas.height = 0;
  }
}
