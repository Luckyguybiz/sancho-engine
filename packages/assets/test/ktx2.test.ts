import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { test } from 'node:test';
import { decodeKtx2, ktx2Info } from '../src/ktx2.ts';

function ktx2(vk: number, w: number, h: number, level: Buffer, zstd: boolean): Buffer {
  const data = zstd ? zlib.zstdCompressSync(level) : level;
  const hdr = Buffer.alloc(104);
  Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]).copy(hdr, 0);
  hdr.writeUInt32LE(vk, 12); hdr.writeUInt32LE(1, 16); hdr.writeUInt32LE(w, 20); hdr.writeUInt32LE(h, 24);
  hdr.writeUInt32LE(1, 36); hdr.writeUInt32LE(1, 40); hdr.writeUInt32LE(zstd ? 2 : 0, 44);
  hdr.writeBigUInt64LE(104n, 80); hdr.writeBigUInt64LE(BigInt(data.length), 88); hdr.writeBigUInt64LE(BigInt(level.length), 96);
  return Buffer.concat([Buffer.from('RBXH-cache-prefix'), hdr, data]);
}

test('KTX2 BC1 (zstd) behind a cache header decodes to the block colours', () => {
  const block = Buffer.alloc(8);
  block.writeUInt16LE(0xf800, 0); // red 565
  block.writeUInt16LE(0x001f, 2); // blue 565
  block.writeUInt32LE(0b01, 4);   // pixel 0 -> colour 1 (blue), the rest colour 0 (red)
  const img = decodeKtx2(ktx2(131, 4, 4, block, true));
  assert.equal(ktx2Info(ktx2(131, 4, 4, block, true))?.supercompression, 2);
  assert.deepEqual([...img.data.slice(0, 4)], [0, 0, 255, 255]);
  assert.deepEqual([...img.data.slice(4, 8)], [255, 0, 0, 255]);
});

test('KTX2 BC3 alpha block', () => {
  const block = Buffer.alloc(16);
  block[0] = 255; block[1] = 0; // alpha endpoints, indices 0 -> 255
  block.writeUInt16LE(0xffff, 8); block.writeUInt16LE(0xffff, 10);
  const img = decodeKtx2(ktx2(137, 4, 4, block, false));
  assert.equal(img.data[3], 255);
  assert.deepEqual([...img.data.slice(0, 3)], [255, 255, 255]);
});

test('KTX2: unknown formats are refused, not guessed', () => {
  assert.throws(() => decodeKtx2(ktx2(145, 4, 4, Buffer.alloc(16), false)), /не поддерживается/);
});
