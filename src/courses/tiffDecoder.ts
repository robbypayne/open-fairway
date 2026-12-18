export interface DecodedTiff {
  width: number;
  height: number;
  data: Float32Array;
}

const TYPE_SIZE: Record<number, number> = {
  1: 1,
  2: 1,
  3: 2,
  4: 4,
  5: 8,
  6: 1,
  7: 1,
  8: 2,
  9: 4,
  11: 4,
  12: 8,
};

export function decodeFloat32Tiff(arrayBuffer: ArrayBuffer): DecodedTiff {
  const view = new DataView(arrayBuffer);
  if (arrayBuffer.byteLength < 16) {
    throw new Error('TIFF buffer too small');
  }

  const bom = view.getUint16(0, false);
  const little = bom === 0x4949;
  if (!little && bom !== 0x4d4d) {
    throw new Error(`Invalid TIFF byte order: 0x${bom.toString(16)}`);
  }

  const magic = view.getUint16(2, little);
  if (magic !== 42) {
    throw new Error(`Invalid TIFF magic: ${magic}`);
  }

  const ifdOffset = view.getUint32(4, little);
  const entryCount = view.getUint16(ifdOffset, little);
  const tags = new Map<number, number[]>();

  for (let i = 0; i < entryCount; i++) {
    const base = ifdOffset + 2 + i * 12;
    const tag = view.getUint16(base, little);
    const type = view.getUint16(base + 2, little);
    const count = view.getUint32(base + 4, little);
    const sz = TYPE_SIZE[type] || 1;
    const valOffset = sz * count <= 4 ? base + 8 : view.getUint32(base + 8, little);

    const values: number[] = [];
    for (let j = 0; j < count; j++) {
      const p = valOffset + j * sz;
      if (type === 3) values.push(view.getUint16(p, little));
      else if (type === 4) values.push(view.getUint32(p, little));
      else if (type === 11) values.push(view.getFloat32(p, little));
      else if (type === 1) values.push(view.getUint8(p));
    }
    tags.set(tag, values);
  }

  const width = tags.get(256)?.[0];
  const height = tags.get(257)?.[0];
  const bps = tags.get(258)?.[0];
  const compression = tags.get(259)?.[0] ?? 1;
  const sampleFormat = tags.get(339)?.[0] ?? 1;

  if (!width || !height) throw new Error('TIFF missing width/height');
  if (compression !== 1) throw new Error(`Unsupported TIFF compression=${compression}`);
  if (bps !== 32 || sampleFormat !== 3) {
    throw new Error(`Expected 32-bit float TIFF, got bps=${bps} sampleFormat=${sampleFormat}`);
  }

  const out = new Float32Array(width * height);

  if (tags.has(324)) {
    const tileW = tags.get(322)?.[0] ?? width;
    const tileH = tags.get(323)?.[0] ?? height;
    const tileOffsets = tags.get(324)!;
    const tilesAcross = Math.ceil(width / tileW);

    for (let idx = 0; idx < tileOffsets.length; idx++) {
      const tx = idx % tilesAcross;
      const ty = Math.floor(idx / tilesAcross);
      const off = tileOffsets[idx];
      for (let py = 0; py < tileH; py++) {
        const y = ty * tileH + py;
        if (y >= height) continue;
        for (let px = 0; px < tileW; px++) {
          const x = tx * tileW + px;
          if (x >= width) continue;
          const bytePos = off + (py * tileW + px) * 4;
          out[y * width + x] = view.getFloat32(bytePos, little);
        }
      }
    }
  } else if (tags.has(273)) {
    const rowsPerStrip = tags.get(278)?.[0] ?? height;
    const stripOffsets = tags.get(273)!;
    for (let s = 0; s < stripOffsets.length; s++) {
      const off = stripOffsets[s];
      const startRow = s * rowsPerStrip;
      const endRow = Math.min(height, startRow + rowsPerStrip);
      for (let y = startRow; y < endRow; y++) {
        const localRow = y - startRow;
        for (let x = 0; x < width; x++) {
          const bytePos = off + (localRow * width + x) * 4;
          out[y * width + x] = view.getFloat32(bytePos, little);
        }
      }
    }
  } else {
    throw new Error('TIFF has neither TileOffsets nor StripOffsets');
  }

  return { width, height, data: out };
}
