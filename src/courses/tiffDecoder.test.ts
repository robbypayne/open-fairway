import { describe, expect, it } from 'vitest';
import { decodeFloat32Tiff } from './tiffDecoder';

function buildMinimalStrippedF32Tiff(width: number, height: number, values: number[], little = true): ArrayBuffer {
  // Header (8) + IFD count (2) + 6 entries (72) + next IFD (4) = 86, data starts at 96
  const dataOffset = 96;
  const buf = new ArrayBuffer(dataOffset + values.length * 4);
  const v = new DataView(buf);

  v.setUint16(0, little ? 0x4949 : 0x4d4d, false);
  v.setUint16(2, 42, little);
  v.setUint32(4, 8, little);

  const entries: Array<[number, number, number, number]> = [
    [256, 4, 1, width],       // ImageWidth
    [257, 4, 1, height],      // ImageLength
    [258, 3, 1, 32],          // BitsPerSample
    [259, 3, 1, 1],           // Compression = None
    [273, 4, 1, dataOffset],  // StripOffsets
    [339, 3, 1, 3],           // SampleFormat = IEEE Float
  ];

  v.setUint16(8, entries.length, little);
  entries.forEach(([tag, type, count, val], idx) => {
    const base = 10 + idx * 12;
    v.setUint16(base, tag, little);
    v.setUint16(base + 2, type, little);
    v.setUint32(base + 4, count, little);
    if (type === 3) {
      v.setUint16(base + 8, val, little);
    } else {
      v.setUint32(base + 8, val, little);
    }
  });
  v.setUint32(10 + entries.length * 12, 0, little);

  values.forEach((f, i) => {
    v.setFloat32(dataOffset + i * 4, f, little);
  });
  return buf;
}

describe('decodeFloat32Tiff', () => {
  it('decodes little-endian stripped IEEE-754 Float32 TIFF', () => {
    const vals = [245.5, 246.25, 241.0, 239.75];
    const buf = buildMinimalStrippedF32Tiff(2, 2, vals, true);
    const decoded = decodeFloat32Tiff(buf);
    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(2);
    expect(Array.from(decoded.data)).toEqual(vals);
  });

  it('decodes big-endian stripped IEEE-754 Float32 TIFF', () => {
    const vals = [124.5, 181.75, 150.25, 160.0];
    const buf = buildMinimalStrippedF32Tiff(2, 2, vals, false);
    const decoded = decodeFloat32Tiff(buf);
    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(2);
    expect(Array.from(decoded.data)).toEqual(vals);
  });
});
