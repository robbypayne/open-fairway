import { METERS_TO_YARDS } from '../physics/golfPhysics';
import type { HoleSpec, ParsedCourse, Point2D, RawCourseBundle } from './types';

function latLonToLocal(
  lat: number,
  lon: number,
  centerLat: number,
  centerLon: number,
  cosLat: number,
): Point2D {
  return {
    x: (lon - centerLon) * 111320 * cosLat,
    z: -(lat - centerLat) * 110540,
  };
}

function polygonCentroid(pts: Point2D[]): Point2D {
  if (pts.length === 0) return { x: 0, z: 0 };
  let sx = 0;
  let sz = 0;
  for (const p of pts) {
    sx += p.x;
    sz += p.z;
  }
  return { x: sx / pts.length, z: sz / pts.length };
}

function dist2D(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const zi = poly[i].z;
    const xj = poly[j].x;
    const zj = poly[j].z;
    const intersect = zi > pt.z !== zj > pt.z && pt.x < ((xj - xi) * (pt.z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function sampleElevationFromGrid(
  x: number,
  z: number,
  course: Pick<ParsedCourse, 'minX' | 'maxX' | 'minZ' | 'maxZ' | 'elevation'>,
): number {
  const { width, height, grid, minM } = course.elevation;
  const spanX = Math.max(1, course.maxX - course.minX);
  const spanZ = Math.max(1, course.maxZ - course.minZ);
  const u = Math.max(0, Math.min(1, (x - course.minX) / spanX));
  const vTop = Math.max(0, Math.min(1, (z - course.minZ) / spanZ));

  const colF = u * (width - 1);
  const rowF = vTop * (height - 1);
  const c0 = Math.floor(colF);
  const r0 = Math.floor(rowF);
  const c1 = Math.min(width - 1, c0 + 1);
  const r1 = Math.min(height - 1, r0 + 1);
  const tx = colF - c0;
  const tz = rowF - r0;

  const h00 = grid[r0 * width + c0] ?? minM;
  const h10 = grid[r0 * width + c1] ?? minM;
  const h01 = grid[r1 * width + c0] ?? minM;
  const h11 = grid[r1 * width + c1] ?? minM;

  const hx0 = h00 + (h10 - h00) * tx;
  const hx1 = h01 + (h11 - h01) * tx;
  return hx0 + (hx1 - hx0) * tz - minM;
}

function makeCapsulePolygon(a: Point2D, b: Point2D, halfWidthM: number, segments = 10): Point2D[] {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz) || 1;
  const nx = -dz / len;
  const nz = dx / len;
  const poly: Point2D[] = [];

  for (let i = 0; i <= segments; i++) {
    const ang = Math.PI * 0.5 + (i / segments) * Math.PI;
    const ux = (-dx / len) * Math.cos(ang) + nx * Math.sin(ang);
    const uz = (-dz / len) * Math.cos(ang) + nz * Math.sin(ang);
    poly.push({ x: a.x + ux * halfWidthM, z: a.z + uz * halfWidthM });
  }
  for (let i = 0; i <= segments; i++) {
    const ang = -Math.PI * 0.5 + (i / segments) * Math.PI;
    const ux = (dx / len) * Math.cos(ang) + nx * Math.sin(ang);
    const uz = (dz / len) * Math.cos(ang) + nz * Math.sin(ang);
    poly.push({ x: b.x + ux * halfWidthM, z: b.z + uz * halfWidthM });
  }
  return poly;
}

function makeEllipsePolygon(center: Point2D, rx: number, rz: number, segments = 20): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push({ x: center.x + Math.cos(a) * rx, z: center.z + Math.sin(a) * rz });
  }
  return pts;
}

export function parseCourseBundle(raw: RawCourseBundle): ParsedCourse {
  const { west, south, east, north } = raw.bbox;
  const centerLat = (south + north) * 0.5;
  const centerLon = (west + east) * 0.5;
  const cosLat = Math.cos((centerLat * Math.PI) / 180);

  const nw = latLonToLocal(north, west, centerLat, centerLon, cosLat);
  const se = latLonToLocal(south, east, centerLat, centerLon, cosLat);
  const minX = nw.x;
  const maxX = se.x;
  const minZ = nw.z; // North is most negative Z
  const maxZ = se.z; // South is most positive Z

  const toLocal = (pts: Array<[number, number]>) =>
    pts.map(([lat, lon]) => latLonToLocal(lat, lon, centerLat, centerLon, cosLat));

  const fairways: Point2D[][] = [];
  const greens: Point2D[][] = [];
  const tees: Point2D[][] = [];
  const bunkers: Point2D[][] = [];
  const roughs: Point2D[][] = [];
  const waters: Point2D[][] = [];
  const woods: Array<{ outer: Point2D[]; inners: Point2D[][] }> = [];
  const cartpaths: Point2D[][] = [];
  const treeNodes: Point2D[] = [];
  const rawHoles: Array<{ ref: number; par: number; handicap?: number; pts: Point2D[] }> = [];

  for (const f of raw.features) {
    const t = f.tags || {};
    const pts = toLocal(f.geometry);

    if (t.golf === 'hole') {
      const refNum = parseInt(t.ref || '0', 10);
      const parNum = parseInt(t.par || '4', 10);
      const hcpNum = t.handicap ? parseInt(t.handicap, 10) : undefined;
      if (pts.length >= 2) {
        rawHoles.push({
          ref: Number.isFinite(refNum) && refNum > 0 ? refNum : rawHoles.length + 1,
          par: Number.isFinite(parNum) && parNum >= 3 && parNum <= 6 ? parNum : 4,
          handicap: Number.isFinite(hcpNum) ? hcpNum : undefined,
          pts,
        });
      }
    } else if (t.golf === 'green') {
      if (pts.length >= 3) greens.push(pts);
    } else if (t.golf === 'fairway') {
      if (pts.length >= 3) fairways.push(pts);
    } else if (t.golf === 'tee') {
      if (pts.length >= 3) tees.push(pts);
    } else if (t.golf === 'bunker' || t.natural === 'sand') {
      if (pts.length >= 3) bunkers.push(pts);
    } else if (t.golf === 'rough') {
      if (pts.length >= 3) roughs.push(pts);
    } else if (t.golf === 'cartpath') {
      if (pts.length >= 2) cartpaths.push(pts);
    } else if (t.golf === 'water_hazard' || t.golf === 'lateral_water_hazard' || t.natural === 'water') {
      if (pts.length >= 3) waters.push(pts);
    } else if (t.natural === 'wood' || t.landuse === 'forest') {
      if (f.rings && f.rings.length > 0) {
        const inners = (f.inners || []).map((r) => toLocal(r));
        for (const r of f.rings) {
          woods.push({ outer: toLocal(r), inners });
        }
      } else if (pts.length >= 3) {
        woods.push({ outer: pts, inners: [] });
      }
    } else if (t.natural === 'tree' && pts.length === 1) {
      treeNodes.push(pts[0]);
    }
  }

  const greenCenters = greens.map((g) => polygonCentroid(g));
  const elevQuery = { minX, maxX, minZ, maxZ, elevation: raw.elevation };

  rawHoles.sort((a, b) => a.ref - b.ref);

  const holes: HoleSpec[] = rawHoles.map((h, idx) => {
    let waypoints = [...h.pts];
    const first = waypoints[0];
    const last = waypoints[waypoints.length - 1];

    // Verify orientation: green should be near the last waypoint, not the first
    if (greenCenters.length > 0) {
      const nearestToFirst = Math.min(...greenCenters.map((gc) => dist2D(first, gc)));
      const nearestToLast = Math.min(...greenCenters.map((gc) => dist2D(last, gc)));
      if (nearestToFirst + 4 < nearestToLast) {
        waypoints = waypoints.reverse();
      }
    }

    const tee = waypoints[0];
    let green = waypoints[waypoints.length - 1];

    // Snap pin subtly into nearest mapped green polygon center if close
    if (greenCenters.length > 0) {
      let bestGc = greenCenters[0];
      let bestD = Infinity;
      for (const gc of greenCenters) {
        const d = dist2D(green, gc);
        if (d < bestD) {
          bestD = d;
          bestGc = gc;
        }
      }
      if (bestD < 28) {
        green = bestGc;
        waypoints[waypoints.length - 1] = bestGc;
      }
    }

    let lenM = 0;
    for (let i = 0; i < waypoints.length - 1; i++) {
      lenM += dist2D(waypoints[i], waypoints[i + 1]);
    }

    const teeElev = sampleElevationFromGrid(tee.x, tee.z, elevQuery);
    const greenElev = sampleElevationFromGrid(green.x, green.z, elevQuery);
    const elevDeltaFt = Math.round((greenElev - teeElev) * 3.28084);

    return {
      number: h.ref || idx + 1,
      par: h.par,
      handicap: h.handicap,
      yardage: Math.round(lenM * METERS_TO_YARDS),
      tee,
      green,
      waypoints,
      elevDeltaFt,
    };
  });

  // Fallback synthesis if a live-searched course has no holes or missing fairways/greens
  if (holes.length === 0) {
    holes.push({
      number: 1,
      par: 4,
      yardage: 375,
      tee: { x: 0, z: 165 },
      green: { x: 0, z: -178 },
      waypoints: [{ x: 0, z: 165 }, { x: 0, z: -178 }],
      elevDeltaFt: Math.round(
        (sampleElevationFromGrid(0, -178, elevQuery) - sampleElevationFromGrid(0, 165, elevQuery)) * 3.28084,
      ),
    });
  }

  if (fairways.length === 0) {
    for (const hl of holes) {
      for (let i = 0; i < hl.waypoints.length - 1; i++) {
        const a = hl.waypoints[i];
        const b = hl.waypoints[i + 1];
        const d = dist2D(a, b);
        if (d > 25) {
          const tStart = i === 0 ? 0.28 : 0;
          const startPt = { x: a.x + (b.x - a.x) * tStart, z: a.z + (b.z - a.z) * tStart };
          fairways.push(makeCapsulePolygon(startPt, b, hl.par === 3 ? 11 : 17));
        }
      }
    }
  }

  if (greens.length === 0) {
    for (const hl of holes) {
      greens.push(makeEllipsePolygon(hl.green, 12.5, 11.5));
    }
  }

  const totalPar = holes.reduce((acc, h) => acc + h.par, 0);

  return {
    id: raw.id,
    name: raw.name,
    city: raw.city,
    state: raw.state,
    par: raw.par || totalPar,
    description: raw.description,
    source: raw.source,
    centerLat,
    centerLon,
    minX,
    maxX,
    minZ,
    maxZ,
    hasLimestoneOutcrops: raw.defaultStyle?.hasLimestoneOutcrops ?? false,
    perimeterTrees: raw.defaultStyle?.perimeterTrees ?? false,
    elevation: raw.elevation,
    holes,
    fairways,
    greens,
    tees,
    bunkers,
    roughs,
    waters,
    woods,
    cartpaths,
    treeNodes,
  };
}
