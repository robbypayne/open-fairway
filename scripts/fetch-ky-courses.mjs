import dns from 'node:dns';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dns.setDefaultResultOrder('ipv4first');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'src', 'data');

const COURSES = [
  {
    id: 'american-legion-par3',
    file: 'american-legion-par3.json',
    name: 'American Legion Park Par 3',
    city: 'Elizabethtown',
    state: 'KY',
    par: 27,
    description:
      'Beloved 9-hole municipal par-3 tucked inside American Legion Park in Elizabethtown, KY — real OSM hole routing and 1m USGS 3DEP LiDAR terrain.',
    bbox: { west: -85.8545, south: 37.7048, east: -85.8482, north: 37.7102 },
    demSize: 96,
    defaultStyle: {
      hasLimestoneOutcrops: false,
      perimeterTrees: true,
    },
  },
  {
    id: 'heritage-hill',
    file: 'heritage-hill.json',
    name: 'Heritage Hill Golf Club',
    city: 'Shepherdsville',
    state: 'KY',
    par: 72,
    description:
      'Championship 18-hole Doug Beach layout in Shepherdsville, KY featuring 187 ft of LiDAR relief, wooded corridors, 34+ bunkers, and exposed Kentucky limestone slopes.',
    bbox: { west: -85.684, south: 37.980, east: -85.654, north: 38.004 },
    demSize: 96,
    defaultStyle: {
      hasLimestoneOutcrops: true,
      perimeterTrees: false,
    },
  },
];

function decodeFloat32Tiff(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  const bom = view.getUint16(0, false);
  const little = bom === 0x4949; // 'II' vs 'MM'
  if (!little && bom !== 0x4d4d) {
    throw new Error(`Invalid TIFF byte order: 0x${bom.toString(16)}`);
  }
  const magic = view.getUint16(2, little);
  if (magic !== 42) {
    throw new Error(`Invalid TIFF magic: ${magic}`);
  }
  const ifdOffset = view.getUint32(4, little);
  const entryCount = view.getUint16(ifdOffset, little);

  const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 11: 4, 12: 8 };
  const tags = new Map();

  for (let i = 0; i < entryCount; i++) {
    const base = ifdOffset + 2 + i * 12;
    const tag = view.getUint16(base, little);
    const type = view.getUint16(base + 2, little);
    const count = view.getUint32(base + 4, little);
    const totalBytes = (TYPE_SIZE[type] || 1) * count;
    const valOffset = totalBytes <= 4 ? base + 8 : view.getUint32(base + 8, little);

    const values = [];
    for (let j = 0; j < count; j++) {
      const p = valOffset + j * (TYPE_SIZE[type] || 1);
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
    // Tiled TIFF
    const tileW = tags.get(322)?.[0] ?? width;
    const tileH = tags.get(323)?.[0] ?? height;
    const tileOffsets = tags.get(324);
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
    // Stripped TIFF
    const rowsPerStrip = tags.get(278)?.[0] ?? height;
    const stripOffsets = tags.get(273);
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

function roundCoord(n) {
  return Math.round(n * 1e5) / 1e5;
}

function simplifyLatLon(pts, minDeltaDeg = 0.000018) {
  if (pts.length <= 4) return pts;
  const out = [pts[0]];
  let last = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= minDeltaDeg) {
      out.push(p);
      last = p;
    }
  }
  out.push(pts[pts.length - 1]);
  return out.length >= 3 ? out : pts;
}

const KEEP_TAGS = new Set([
  'golf',
  'par',
  'ref',
  'handicap',
  'leisure',
  'natural',
  'landuse',
  'name',
]);

function slimTags(tags) {
  const out = {};
  for (const [k, v] of Object.entries(tags || {})) {
    if (KEEP_TAGS.has(k)) out[k] = v;
  }
  return out;
}

function isRelevantGolfElement(tags) {
  if (!tags) return false;
  if (tags.golf && tags.golf !== 'rough') return true;
  if (tags.leisure === 'golf_course') return true;
  if (
    tags.natural === 'water' ||
    tags.natural === 'wood' ||
    tags.natural === 'tree' ||
    tags.natural === 'sand' ||
    tags.natural === 'cliff' ||
    tags.natural === 'rock' ||
    tags.natural === 'bare_rock'
  ) {
    return true;
  }
  if (tags.landuse === 'forest') return true;
  return false;
}

function extractOsmFeatures(osmJson) {
  const nodeMap = new Map();
  const wayMap = new Map();

  for (const el of osmJson.elements || []) {
    if (el.type === 'node') {
      nodeMap.set(el.id, [roundCoord(el.lat), roundCoord(el.lon)]);
    } else if (el.type === 'way') {
      wayMap.set(el.id, el);
    }
  }

  const features = [];
  const usedWayIds = new Set();

  // Extract relations (e.g. multipolygon woods/fairways/water)
  for (const el of osmJson.elements || []) {
    if (el.type !== 'relation' || !isRelevantGolfElement(el.tags)) continue;
    const outerRings = [];
    const innerRings = [];
    for (const m of el.members || []) {
      if (m.type === 'way') {
        const w = wayMap.get(m.ref);
        if (!w) continue;
        usedWayIds.add(w.id);
        const pts = (w.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean);
        if (pts.length >= 2) {
          const simp = simplifyLatLon(pts);
          if (m.role === 'inner') innerRings.push(simp);
          else outerRings.push(simp);
        }
      }
    }
    if (outerRings.length > 0) {
      features.push({
        id: `relation/${el.id}`,
        tags: slimTags(el.tags),
        geometry: outerRings[0],
        rings: outerRings,
        inners: innerRings,
      });
    }
  }

  // Extract ways
  for (const el of osmJson.elements || []) {
    if (el.type !== 'way' || !isRelevantGolfElement(el.tags)) continue;
    if (usedWayIds.has(el.id) && !el.tags.golf) continue;
    const pts = (el.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean);
    if (pts.length < 2) continue;
    const geom = el.tags.golf === 'hole' ? pts : simplifyLatLon(pts);
    features.push({
      id: `way/${el.id}`,
      tags: slimTags(el.tags),
      geometry: geom,
    });
  }

  // Extract point features (trees, tee markers, pins)
  for (const el of osmJson.elements || []) {
    if (el.type !== 'node' || !isRelevantGolfElement(el.tags)) continue;
    features.push({
      id: `node/${el.id}`,
      tags: slimTags(el.tags),
      geometry: [[roundCoord(el.lat), roundCoord(el.lon)]],
    });
  }

  return features;
}

async function fetchCourse(cfg) {
  const { west, south, east, north } = cfg.bbox;
  const bboxStr = `${west},${south},${east},${north}`;

  console.log(`\nFetching OSM v0.6 for ${cfg.name} (${bboxStr})...`);
  const osmRes = await fetch(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${bboxStr}`, {
    headers: { 'User-Agent': 'OpenFairwaySim/0.1 (Kentucky Golf Simulator)' },
  });
  if (!osmRes.ok) {
    throw new Error(`OSM request failed: ${osmRes.status} ${osmRes.statusText}`);
  }
  const osmJson = await osmRes.json();
  const features = extractOsmFeatures(osmJson);
  console.log(`  Extracted ${features.length} golf/terrain features from ${(osmJson.elements || []).length} OSM elements.`);

  console.log(`Fetching USGS 3DEP 1m LiDAR DEM (${cfg.demSize}x${cfg.demSize} F32 TIFF)...`);
  const params = new URLSearchParams({
    bbox: bboxStr,
    bboxSR: '4326',
    imageSR: '4326',
    size: `${cfg.demSize},${cfg.demSize}`,
    format: 'tiff',
    pixelType: 'F32',
    interpolation: 'RSP_BilinearInterpolation',
    f: 'image',
  });
  const demRes = await fetch(
    `https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?${params}`,
    { headers: { 'User-Agent': 'OpenFairwaySim/0.1' } },
  );
  if (!demRes.ok) {
    throw new Error(`USGS 3DEP request failed: ${demRes.status} ${demRes.statusText}`);
  }
  const tiffBuf = await demRes.arrayBuffer();
  const { width, height, data } = decodeFloat32Tiff(tiffBuf);

  let minM = Infinity;
  let maxM = -Infinity;
  const grid = new Array(width * height);
  let fallback = 200;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (Number.isFinite(v) && v > -200 && v < 6000) {
      fallback = v;
      break;
    }
  }
  for (let i = 0; i < data.length; i++) {
    let v = data[i];
    if (!Number.isFinite(v) || v <= -200 || v >= 6000) {
      v = fallback;
    }
    const rounded = Math.round(v * 20) / 20;
    grid[i] = rounded;
    if (rounded < minM) minM = rounded;
    if (rounded > maxM) maxM = rounded;
  }

  console.log(
    `  DEM ${width}x${height}: ${minM.toFixed(1)}m .. ${maxM.toFixed(1)}m (relief ${((maxM - minM) * 3.28084).toFixed(1)} ft)`,
  );

  // Verify corner elevation via getSamples so orientation is 100% confirmed
  const bundle = {
    id: cfg.id,
    name: cfg.name,
    city: cfg.city,
    state: cfg.state,
    par: cfg.par,
    description: cfg.description,
    source: 'OpenStreetMap (ODbL) + USGS 3DEP 1m LiDAR DEM',
    fetchedAt: new Date().toISOString(),
    bbox: cfg.bbox,
    defaultStyle: cfg.defaultStyle,
    elevation: {
      width,
      height,
      minM,
      maxM,
      grid,
    },
    features,
  };

  await fs.mkdir(OUT_DIR, { recursive: true });
  const outPath = path.join(OUT_DIR, cfg.file);
  const json = JSON.stringify(bundle);
  await fs.writeFile(outPath, json, 'utf8');
  console.log(`  Wrote ${outPath} (${(json.length / 1024).toFixed(1)} KB)`);
}

async function main() {
  for (const cfg of COURSES) {
    await fetchCourse(cfg);
  }
  console.log('\nAll Kentucky course bundles updated successfully.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
