import assert from 'node:assert/strict';
import { crc32, createInflate } from 'node:zlib';
import { Readable } from 'node:stream';

// Validate all source lines without allocating the entire uncompressed image.
// The fixture uses default dark styling and a simple statement on every line.
export async function checkLongPng(bytes, lines) {
  assert.equal(bytes.readUInt32BE(0), 0x89504e47);
  assert.equal(bytes.readUInt32BE(4), 0x0d0a1a0a);
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const logicalHeight = 173 + 26 * lines;
  const scale = height / logicalHeight;
  assert(scale > 1.9 && scale <= 2);
  assert(Math.abs(width - 512 * scale) < 1);
  assert.equal(bytes[24], 8);
  assert.equal(bytes[25], 6);
  const blocks = [];
  let pos = 8;
  while (pos < bytes.length) {
    const size = bytes.readUInt32BE(pos);
    const tag = bytes.toString('ascii', pos + 4, pos + 8);
    assert.equal(crc32(bytes.subarray(pos + 4, pos + 8 + size)), bytes.readUInt32BE(pos + 8 + size));
    if (tag === 'IDAT') blocks.push(bytes.subarray(pos + 8, pos + 8 + size));
    pos += size + 12;
  }
  assert.equal(pos, bytes.length);
  assert.equal(bytes.toString('ascii', bytes.length - 8, bytes.length - 4), 'IEND');
  assert(blocks.length > 1);

  const stream = Readable.from(blocks).pipe(createInflate({ chunkSize: 256 * 1024 }));
  const stride = width * 4 + 1;
  let tail = Buffer.alloc(0);
  let y = 0;
  const visible = new Uint32Array(lines);
  for await (const chunk of stream) {
    const data = tail.length ? Buffer.concat([tail, chunk]) : chunk;
    let i = 0;
    while (i + stride <= data.length) {
      assert.equal(data[i], 0);
      const line = Math.floor((y / scale - 103) / 26);
      if (line >= 0 && line < lines) {
        // Skip the background, line number gutter and right margin.
        for (let x = 280; x < width - 110; x += 3) {
          if (data[i + 1 + x * 4 + 2] > 135) visible[line]++;
        }
      }
      i += stride;
      y++;
    }
    tail = data.subarray(i);
  }
  assert.equal(tail.length, 0);
  assert.equal(y, height);
  assert(visible.every(n => n > 50), `missing text on line ${visible.findIndex(n => n <= 50) + 1}`);
}
