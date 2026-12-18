import americanLegionBundle from '../data/american-legion-par3.json';
import heritageHillBundle from '../data/heritage-hill.json';
import { decodeFloat32Tiff } from './tiffDecoder';
import type {
  CourseSearchResult,
  ElevationGridData,
  GeoBBox,
  RawCourseBundle,
  RawOsmFeature,
} from './types';

function roundCoord(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function isRelevantGolfElement(tags?: Record<string, string>): boolean {
  if (!tags) return false;
  if (tags.golf) return true;
  if (tags.leisure === 'golf_course' || tags.leisure === 'park') return true;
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
  if (tags.landuse === 'forest' || tags.landuse === 'meadow') return true;
  if (tags.waterway) return true;
  return false;
}

interface OsmRawElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  members?: Array<{ type: string; ref: number; role?: string }>;
  tags?: Record<string, string>;
}

export function extractOsmFeaturesFromResponse(elements: OsmRawElement[]): RawOsmFeature[] {
  const nodeMap = new Map<number, [number, number]>();
  const wayMap = new Map<number, OsmRawElement>();

  for (const el of elements) {
    if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      nodeMap.set(el.id, [roundCoord(el.lat), roundCoord(el.lon)]);
    } else if (el.type === 'way') {
      wayMap.set(el.id, el);
    }
  }

  const features: RawOsmFeature[] = [];
  const usedWayIds = new Set<number>();

  for (const el of elements) {
    if (el.type !== 'relation' || !isRelevantGolfElement(el.tags)) continue;
    const outerRings: Array<Array<[number, number]>> = [];
    const innerRings: Array<Array<[number, number]>> = [];
    for (const m of el.members || []) {
      if (m.type === 'way') {
        const w = wayMap.get(m.ref);
        if (!w) continue;
        usedWayIds.add(w.id);
        const pts = (w.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean) as Array<[number, number]>;
        if (pts.length >= 2) {
          if (m.role === 'inner') innerRings.push(pts);
          else outerRings.push(pts);
        }
      }
    }
    if (outerRings.length > 0 && el.tags) {
      features.push({
        id: `relation/${el.id}`,
        tags: el.tags,
        geometry: outerRings[0],
        rings: outerRings,
        inners: innerRings,
      });
    }
  }

  for (const el of elements) {
    if (el.type !== 'way' || !isRelevantGolfElement(el.tags)) continue;
    if (usedWayIds.has(el.id) && !el.tags?.golf) continue;
    const pts = (el.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean) as Array<[number, number]>;
    if (pts.length < 2 || !el.tags) continue;
    features.push({
      id: `way/${el.id}`,
      tags: el.tags,
      geometry: pts,
    });
  }

  for (const el of elements) {
    if (el.type !== 'node' || !isRelevantGolfElement(el.tags)) continue;
    if (typeof el.lat !== 'number' || typeof el.lon !== 'number' || !el.tags) continue;
    features.push({
      id: `node/${el.id}`,
      tags: el.tags,
      geometry: [[roundCoord(el.lat), roundCoord(el.lon)]],
    });
  }

  return features;
}

export async function loadBundledCourse(courseId: 'american-legion-par3' | 'heritage-hill'): Promise<RawCourseBundle> {
  if (courseId === 'american-legion-par3') {
    return americanLegionBundle as unknown as RawCourseBundle;
  }
  return heritageHillBundle as unknown as RawCourseBundle;
}

export async function searchCoursesLive(query: string): Promise<CourseSearchResult[]> {
  const q = query.trim();
  if (!q) return [];

  const results: CourseSearchResult[] = [];
  const seen = new Set<string>();

  const addResult = (item: CourseSearchResult) => {
    const key = `${item.name.toLowerCase().slice(0, 18)}_${item.lat.toFixed(2)}_${item.lon.toFixed(2)}`;
    if (!seen.has(key)) {
      seen.add(key);
      results.push(item);
    }
  };

  // Query OpenGolfAPI + Nominatim in parallel
  const [ogRes, nomRes] = await Promise.allSettled([
    fetch(`https://api.opengolfapi.org/v1/courses/search?q=${encodeURIComponent(q)}`),
    fetch(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q + ' golf')}&format=json&limit=6`,
    ),
  ]);

  if (ogRes.status === 'fulfilled' && ogRes.value.ok) {
    const data = (await ogRes.value.json()) as {
      courses?: Array<{
        id: string;
        name: string;
        city?: string;
        state?: string;
        latitude: number;
        longitude: number;
      }>;
    };
    for (const c of data.courses || []) {
      if (typeof c.latitude === 'number' && typeof c.longitude === 'number') {
        addResult({
          id: c.id,
          name: c.name,
          city: c.city,
          state: c.state,
          lat: c.latitude,
          lon: c.longitude,
          source: 'opengolfapi',
        });
      }
    }
  }

  if (nomRes.status === 'fulfilled' && nomRes.value.ok) {
    const items = (await nomRes.value.json()) as Array<{
      place_id: number;
      display_name: string;
      lat: string;
      lon: string;
    }>;
    for (const item of items) {
      const lat = parseFloat(item.lat);
      const lon = parseFloat(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const parts = item.display_name.split(',').map((s) => s.trim());
      addResult({
        id: `nom-${item.place_id}`,
        name: parts[0] || item.display_name,
        city: parts[1],
        state: parts[2],
        lat,
        lon,
        source: 'nominatim',
      });
    }
  }

  return results.slice(0, 10);
}

function clampBBox(bbox: GeoBBox, maxSpanDeg = 0.032): GeoBBox {
  const cLat = (bbox.south + bbox.north) * 0.5;
  const cLon = (bbox.west + bbox.east) * 0.5;
  const halfLat = Math.min(maxSpanDeg * 0.5, (bbox.north - bbox.south) * 0.5);
  const halfLon = Math.min(maxSpanDeg * 0.5, (bbox.east - bbox.west) * 0.5);
  return {
    west: cLon - halfLon,
    south: cLat - halfLat,
    east: cLon + halfLon,
    north: cLat + halfLat,
  };
}

async function fetchUsgs3DepElevation(bbox: GeoBBox, size = 112): Promise<ElevationGridData> {
  const params = new URLSearchParams({
    bbox: `${bbox.west},${bbox.south},${bbox.east},${bbox.north}`,
    bboxSR: '4326',
    imageSR: '4326',
    size: `${size},${size}`,
    format: 'tiff',
    pixelType: 'F32',
    interpolation: 'RSP_BilinearInterpolation',
    f: 'image',
  });
  const res = await fetch(
    `https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?${params}`,
  );
  if (!res.ok) throw new Error(`USGS 3DEP returned ${res.status}`);
  const buf = await res.arrayBuffer();
  const decoded = decodeFloat32Tiff(buf);

  let fallback = NaN;
  for (let i = 0; i < decoded.data.length; i++) {
    const v = decoded.data[i];
    if (Number.isFinite(v) && v > -200 && v < 6000) {
      fallback = v;
      break;
    }
  }
  if (!Number.isFinite(fallback)) {
    throw new Error('USGS 3DEP returned no valid elevation values for this area');
  }

  let minM = Infinity;
  let maxM = -Infinity;
  const grid = new Array<number>(decoded.width * decoded.height);
  for (let i = 0; i < decoded.data.length; i++) {
    let v = decoded.data[i];
    if (!Number.isFinite(v) || v <= -200 || v >= 6000) v = fallback;
    const r = Math.round(v * 20) / 20;
    grid[i] = r;
    if (r < minM) minM = r;
    if (r > maxM) maxM = r;
  }
  return { width: decoded.width, height: decoded.height, minM, maxM, grid };
}

function latLonToTile(lat: number, lon: number, zoom: number): { x: number; y: number; fx: number; fy: number } {
  const n = 1 << zoom;
  const fx = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x: Math.floor(fx), y: Math.floor(fy), fx, fy };
}

async function fetchTerrariumFallback(bbox: GeoBBox, size = 96): Promise<ElevationGridData> {
  const zoom = 14;
  const nw = latLonToTile(bbox.north, bbox.west, zoom);
  const se = latLonToTile(bbox.south, bbox.east, zoom);
  const tileImages = new Map<string, ImageData>();

  for (let ty = nw.y; ty <= se.y; ty++) {
    for (let tx = nw.x; tx <= se.x; tx++) {
      const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${tx}/${ty}.png`;
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error(`Terrarium tile ${tx},${ty} failed`));
        el.src = url;
      });
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 256;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      tileImages.set(`${tx},${ty}`, ctx.getImageData(0, 0, 256, 256));
    }
  }

  let minM = Infinity;
  let maxM = -Infinity;
  const grid = new Array<number>(size * size);

  for (let r = 0; r < size; r++) {
    const lat = bbox.north - (r / (size - 1)) * (bbox.north - bbox.south);
    for (let c = 0; c < size; c++) {
      const lon = bbox.west + (c / (size - 1)) * (bbox.east - bbox.west);
      const t = latLonToTile(lat, lon, zoom);
      const imgData = tileImages.get(`${t.x},${t.y}`);
      let elev = 150;
      if (imgData) {
        const px = Math.max(0, Math.min(255, Math.floor((t.fx - t.x) * 256)));
        const py = Math.max(0, Math.min(255, Math.floor((t.fy - t.y) * 256)));
        const off = (py * 256 + px) * 4;
        const R = imgData.data[off];
        const G = imgData.data[off + 1];
        const B = imgData.data[off + 2];
        elev = R * 256 + G + B / 256 - 32768;
      }
      const rounded = Math.round(elev * 20) / 20;
      grid[r * size + c] = rounded;
      if (rounded < minM) minM = rounded;
      if (rounded > maxM) maxM = rounded;
    }
  }

  return { width: size, height: size, minM, maxM, grid };
}

export async function fetchCourseLive(params: {
  id: string;
  name: string;
  city?: string;
  state?: string;
  lat: number;
  lon: number;
  bbox?: GeoBBox;
  hasLimestoneOutcrops?: boolean;
  perimeterTrees?: boolean;
}): Promise<RawCourseBundle> {
  let bbox: GeoBBox = params.bbox
    ? clampBBox(params.bbox)
    : {
        west: params.lon - 0.013,
        south: params.lat - 0.011,
        east: params.lon + 0.013,
        north: params.lat + 0.011,
      };

  const fetchOsm = async (b: GeoBBox) => {
    const url = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${b.west.toFixed(5)},${b.south.toFixed(5)},${b.east.toFixed(5)},${b.north.toFixed(5)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`OSM API error ${res.status}`);
    const json = (await res.json()) as { elements?: OsmRawElement[] };
    return extractOsmFeaturesFromResponse(json.elements || []);
  };

  let features = await fetchOsm(bbox);

  // If no explicit bbox was given and we found golf holes/course boundary, expand slightly if needed
  if (!params.bbox) {
    let minLa = Infinity,
      maxLa = -Infinity,
      minLo = Infinity,
      maxLo = -Infinity;
    for (const f of features) {
      if (!f.tags.golf && f.tags.leisure !== 'golf_course') continue;
      for (const [la, lo] of f.geometry) {
        if (la < minLa) minLa = la;
        if (la > maxLa) maxLa = la;
        if (lo < minLo) minLo = lo;
        if (lo > maxLo) maxLo = lo;
      }
    }
    if (Number.isFinite(minLa) && (maxLa - minLa > 0.002 || maxLo - minLo > 0.002)) {
      const expanded = clampBBox({
        west: Math.min(bbox.west, minLo - 0.002),
        south: Math.min(bbox.south, minLa - 0.002),
        east: Math.max(bbox.east, maxLo + 0.002),
        north: Math.max(bbox.north, maxLa + 0.002),
      });
      if (
        expanded.west < bbox.west - 0.001 ||
        expanded.east > bbox.east + 0.001 ||
        expanded.south < bbox.south - 0.001 ||
        expanded.north > bbox.north + 0.001
      ) {
        bbox = expanded;
        features = await fetchOsm(bbox);
      }
    }
  }

  let elevation: ElevationGridData;
  let elevSource = 'USGS 3DEP 1m LiDAR DEM';
  try {
    elevation = await fetchUsgs3DepElevation(bbox, 112);
  } catch {
    elevation = await fetchTerrariumFallback(bbox, 96);
    elevSource = 'AWS Open Terrain DEM';
  }

  const holesCount = features.filter((f) => f.tags.golf === 'hole').length;

  return {
    id: params.id,
    name: params.name,
    city: params.city || '',
    state: params.state || '',
    par: holesCount > 0 ? holesCount * 4 : 72,
    description: `Live course loaded on the fly from OpenStreetMap + ${elevSource}.`,
    source: `OpenStreetMap (ODbL) + ${elevSource}`,
    fetchedAt: new Date().toISOString(),
    bbox,
    defaultStyle: {
      hasLimestoneOutcrops: params.hasLimestoneOutcrops ?? false,
      perimeterTrees: params.perimeterTrees ?? false,
    },
    elevation,
    features,
  };
}
