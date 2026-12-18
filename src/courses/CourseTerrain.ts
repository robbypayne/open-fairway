import * as THREE from 'three';
import {
  buildInstancedTrees,
  buildLimestoneOutcrops,
  type RockTransform,
  type TreeTransform,
} from '../engine/ProceduralProps';
import type { QualityConfig } from '../engine/quality';
import type { SurfaceType, TerrainQuery, Vec3 } from '../physics/types';
import { sampleElevationFromGrid } from './CourseParser';
import type { ParsedCourse, Point2D } from './types';

const CODE_ROUGH = 0;
const CODE_FAIRWAY = 1;
const CODE_TEE = 2;
const CODE_GREEN = 3;
const CODE_BUNKER = 4;
const CODE_WATER = 5;
const CODE_ROCK = 6;
const CODE_CARTPATH = 7;
const CODE_WOODS = 8;

const CODE_TO_SURFACE: Record<number, SurfaceType> = {
  [CODE_ROUGH]: 'rough',
  [CODE_FAIRWAY]: 'fairway',
  [CODE_TEE]: 'tee',
  [CODE_GREEN]: 'green',
  [CODE_BUNKER]: 'bunker',
  [CODE_WATER]: 'water',
  [CODE_ROCK]: 'rock',
  [CODE_CARTPATH]: 'cartpath',
  [CODE_WOODS]: 'rough',
};

export interface BuiltCourseTerrain {
  group: THREE.Group;
  terrainQuery: TerrainQuery;
  getHeight: (x: number, z: number) => number;
  getSurface: (x: number, z: number) => SurfaceType;
  textureCanvas: HTMLCanvasElement;
}

export function buildCourseTerrain(course: ParsedCourse, quality: QualityConfig): BuiltCourseTerrain {
  const group = new THREE.Group();
  const spanX = Math.max(10, course.maxX - course.minX);
  const spanZ = Math.max(10, course.maxZ - course.minZ);
  const centerX = (course.minX + course.maxX) * 0.5;
  const centerZ = (course.minZ + course.maxZ) * 0.5;

  const mapX = (x: number, w: number) => ((x - course.minX) / spanX) * w;
  const mapY = (z: number, h: number) => ((z - course.minZ) / spanZ) * h;

  // 1. Rasterize exact O(1) surface lookup mask (512x512)
  const maskSize = 512;
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = maskSize;
  maskCanvas.height = maskSize;
  const mctx = maskCanvas.getContext('2d')!;
  mctx.fillStyle = `rgb(${CODE_ROUGH},0,0)`;
  mctx.fillRect(0, 0, maskSize, maskSize);

  const drawPolyMask = (poly: Point2D[], code: number, inners?: Point2D[][]) => {
    if (poly.length < 3) return;
    mctx.beginPath();
    mctx.moveTo(mapX(poly[0].x, maskSize), mapY(poly[0].z, maskSize));
    for (let i = 1; i < poly.length; i++) {
      mctx.lineTo(mapX(poly[i].x, maskSize), mapY(poly[i].z, maskSize));
    }
    mctx.closePath();
    if (inners && inners.length > 0) {
      for (const inner of inners) {
        if (inner.length < 3) continue;
        mctx.moveTo(mapX(inner[0].x, maskSize), mapY(inner[0].z, maskSize));
        for (let i = 1; i < inner.length; i++) {
          mctx.lineTo(mapX(inner[i].x, maskSize), mapY(inner[i].z, maskSize));
        }
        mctx.closePath();
      }
      mctx.fillStyle = `rgb(${code},0,0)`;
      mctx.fill('evenodd');
    } else {
      mctx.fillStyle = `rgb(${code},0,0)`;
      mctx.fill();
    }
  };

  for (const w of course.woods) drawPolyMask(w.outer, CODE_WOODS, w.inners);
  for (const cp of course.cartpaths) {
    if (cp.length < 2) continue;
    mctx.beginPath();
    mctx.moveTo(mapX(cp[0].x, maskSize), mapY(cp[0].z, maskSize));
    for (let i = 1; i < cp.length; i++) mctx.lineTo(mapX(cp[i].x, maskSize), mapY(cp[i].z, maskSize));
    mctx.strokeStyle = `rgb(${CODE_CARTPATH},0,0)`;
    mctx.lineWidth = Math.max(1.5, (2.8 / spanX) * maskSize);
    mctx.lineCap = 'round';
    mctx.lineJoin = 'round';
    mctx.stroke();
  }
  for (const f of course.fairways) drawPolyMask(f, CODE_FAIRWAY);
  for (const t of course.tees) drawPolyMask(t, CODE_TEE);
  for (const g of course.greens) drawPolyMask(g, CODE_GREEN);
  for (const b of course.bunkers) drawPolyMask(b, CODE_BUNKER);
  for (const w of course.waters) drawPolyMask(w, CODE_WATER);

  const maskData = mctx.getImageData(0, 0, maskSize, maskSize).data;
  const surfaceGrid = new Uint8Array(maskSize * maskSize);
  const slopeDegGrid = new Float32Array(maskSize * maskSize);

  const rockSlopeThresh = course.hasLimestoneOutcrops ? 14.5 : 19.0;
  const stepXm = spanX / maskSize;
  const stepZm = spanZ / maskSize;

  for (let iy = 0; iy < maskSize; iy++) {
    const z = course.minZ + ((iy + 0.5) / maskSize) * spanZ;
    for (let ix = 0; ix < maskSize; ix++) {
      const x = course.minX + ((ix + 0.5) / maskSize) * spanX;
      const idx = iy * maskSize + ix;
      let code = maskData[idx * 4];

      const hL = sampleElevationFromGrid(x - stepXm, z, course);
      const hR = sampleElevationFromGrid(x + stepXm, z, course);
      const hU = sampleElevationFromGrid(x, z - stepZm, course);
      const hD = sampleElevationFromGrid(x, z + stepZm, course);
      const grad = Math.hypot((hR - hL) / (2 * stepXm), (hD - hU) / (2 * stepZm));
      const slopeDeg = (Math.atan(grad) * 180) / Math.PI;
      slopeDegGrid[idx] = slopeDeg;

      if ((code === CODE_ROUGH || code === CODE_WOODS) && slopeDeg >= rockSlopeThresh) {
        code = CODE_ROCK;
      }
      surfaceGrid[idx] = code;
    }
  }

  const getMaskCode = (x: number, z: number): number => {
    const ix = Math.max(0, Math.min(maskSize - 1, Math.floor(((x - course.minX) / spanX) * maskSize)));
    const iy = Math.max(0, Math.min(maskSize - 1, Math.floor(((z - course.minZ) / spanZ) * maskSize)));
    return surfaceGrid[iy * maskSize + ix];
  };

  const getSurface = (x: number, z: number): SurfaceType => CODE_TO_SURFACE[getMaskCode(x, z)] ?? 'rough';

  const getHeight = (x: number, z: number): number => {
    const base = sampleElevationFromGrid(x, z, course);
    const code = getMaskCode(x, z);
    if (code === CODE_BUNKER) return base - 0.55;
    if (code === CODE_WATER) return base - 0.4;
    return base;
  };

  // 2. Render stylized high-resolution Fortnite-inspired terrain texture
  const texSize = quality.canvasRes;
  const texCanvas = document.createElement('canvas');
  texCanvas.width = texSize;
  texCanvas.height = texSize;
  const ctx = texCanvas.getContext('2d')!;

  // Base Kentucky bluegrass rough
  ctx.fillStyle = '#2d9347';
  ctx.fillRect(0, 0, texSize, texSize);

  // Subtle stylized turf patch modulation
  for (let i = 0; i < 420; i++) {
    const rx = ((i * 7919) % texSize);
    const ry = ((i * 6271) % texSize);
    const rr = 14 + (i % 24);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(65, 190, 88, 0.14)' : 'rgba(22, 108, 48, 0.14)';
    ctx.beginPath();
    ctx.arc(rx, ry, rr, 0, Math.PI * 2);
    ctx.fill();
  }

  const tracePoly = (poly: Point2D[], inners?: Point2D[][]) => {
    ctx.beginPath();
    ctx.moveTo(mapX(poly[0].x, texSize), mapY(poly[0].z, texSize));
    for (let i = 1; i < poly.length; i++) {
      ctx.lineTo(mapX(poly[i].x, texSize), mapY(poly[i].z, texSize));
    }
    ctx.closePath();
    if (inners) {
      for (const inn of inners) {
        if (inn.length < 3) continue;
        ctx.moveTo(mapX(inn[0].x, texSize), mapY(inn[0].z, texSize));
        for (let i = 1; i < inn.length; i++) ctx.lineTo(mapX(inn[i].x, texSize), mapY(inn[i].z, texSize));
        ctx.closePath();
      }
    }
  };

  // Shaded woods floor
  for (const w of course.woods) {
    if (w.outer.length < 3) continue;
    tracePoly(w.outer, w.inners);
    ctx.fillStyle = '#1e6535';
    ctx.fill('evenodd');
  }

  // Stylized striped mowing pattern pattern for fairways
  const stripePatCanvas = document.createElement('canvas');
  stripePatCanvas.width = 32;
  stripePatCanvas.height = 32;
  const spCtx = stripePatCanvas.getContext('2d')!;
  spCtx.fillStyle = '#38c35c';
  spCtx.fillRect(0, 0, 16, 32);
  spCtx.fillStyle = '#31b353';
  spCtx.fillRect(16, 0, 16, 32);
  const fairwayPattern = ctx.createPattern(stripePatCanvas, 'repeat');

  // Cart paths
  for (const cp of course.cartpaths) {
    if (cp.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(mapX(cp[0].x, texSize), mapY(cp[0].z, texSize));
    for (let i = 1; i < cp.length; i++) ctx.lineTo(mapX(cp[i].x, texSize), mapY(cp[i].z, texSize));
    ctx.strokeStyle = '#d3d9d4';
    ctx.lineWidth = Math.max(2, (2.6 / spanX) * texSize);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  // Fairways
  for (const f of course.fairways) {
    if (f.length < 3) continue;
    tracePoly(f);
    ctx.fillStyle = fairwayPattern || '#36be58';
    ctx.fill();
    ctx.strokeStyle = '#279144';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Tees
  for (const t of course.tees) {
    if (t.length < 3) continue;
    tracePoly(t);
    ctx.fillStyle = '#32c75a';
    ctx.fill();
    ctx.strokeStyle = '#21873d';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Greens with crisp fringe collar
  for (const g of course.greens) {
    if (g.length < 3) continue;
    tracePoly(g);
    ctx.strokeStyle = '#2cb452';
    ctx.lineWidth = Math.max(4, (2.5 / spanX) * texSize);
    ctx.stroke();
    ctx.fillStyle = '#4ee075';
    ctx.fill();
  }

  // Sand bunkers with sculpted rim
  for (const b of course.bunkers) {
    if (b.length < 3) continue;
    tracePoly(b);
    ctx.strokeStyle = '#d1b574';
    ctx.lineWidth = Math.max(3, (1.8 / spanX) * texSize);
    ctx.stroke();
    ctx.fillStyle = '#fae4a4';
    ctx.fill();
  }

  // Water hazards with stylized turquoise shimmer & bright rim
  for (const w of course.waters) {
    if (w.length < 3) continue;
    tracePoly(w);
    ctx.strokeStyle = '#92ecff';
    ctx.lineWidth = Math.max(3, (2.4 / spanX) * texSize);
    ctx.stroke();
    ctx.fillStyle = '#18aee0';
    ctx.fill();
  }

  // Paint exposed Kentucky limestone strata across steep slopes!
  const rockImg = ctx.getImageData(0, 0, texSize, texSize);
  const pxData = rockImg.data;
  const rockBlendStart = course.hasLimestoneOutcrops ? 12.8 : 17.5;
  const rockBlendFull = course.hasLimestoneOutcrops ? 19.0 : 24.5;

  for (let py = 0; py < texSize; py++) {
    const my = Math.min(maskSize - 1, Math.floor((py / texSize) * maskSize));
    for (let px = 0; px < texSize; px++) {
      const mx = Math.min(maskSize - 1, Math.floor((px / texSize) * maskSize));
      const mIdx = my * maskSize + mx;
      const slope = slopeDegGrid[mIdx];
      if (slope < rockBlendStart) continue;

      const code = maskData[mIdx * 4];
      if (
        code === CODE_FAIRWAY ||
        code === CODE_GREEN ||
        code === CODE_TEE ||
        code === CODE_BUNKER ||
        code === CODE_WATER
      ) {
        continue;
      }

      const blend = Math.min(1, (slope - rockBlendStart) / (rockBlendFull - rockBlendStart));
      // Stratified horizontal limestone bands
      const strata = Math.sin(py * 0.45 + Math.sin(px * 0.08) * 2.5) * 14;
      const rRock = Math.min(255, Math.max(0, 214 + strata));
      const gRock = Math.min(255, Math.max(0, 207 + strata));
      const bRock = Math.min(255, Math.max(0, 188 + strata));

      const o = (py * texSize + px) * 4;
      pxData[o] = Math.round(pxData[o] * (1 - blend) + rRock * blend);
      pxData[o + 1] = Math.round(pxData[o + 1] * (1 - blend) + gRock * blend);
      pxData[o + 2] = Math.round(pxData[o + 2] * (1 - blend) + bRock * blend);
    }
  }
  ctx.putImageData(rockImg, 0, 0);

  // 3. Build 3D displaced terrain mesh
  const segs = quality.terrainSegs;
  const geo = new THREE.PlaneGeometry(spanX, spanZ, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    const lx = posAttr.getX(i) + centerX;
    const lz = posAttr.getZ(i) + centerZ;
    posAttr.setY(i, getHeight(lx, lz));
  }
  posAttr.needsUpdate = true;
  geo.computeVertexNormals();

  const texture = new THREE.CanvasTexture(texCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = quality.id === 'mobile' ? 2 : 8;

  const terrainMat = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.86,
    metalness: 0.02,
  });
  const terrainMesh = new THREE.Mesh(geo, terrainMat);
  terrainMesh.position.set(centerX, 0, centerZ);
  terrainMesh.receiveShadow = quality.shadowsEnabled;
  group.add(terrainMesh);

  // 4. Populate stylized trees in woods, explicit tree nodes, and park borders
  const trees: TreeTransform[] = [];
  const treeBudget = quality.treeBudget;

  const isNearHoleCorridor = (x: number, z: number): boolean => {
    for (const h of course.holes) {
      if (Math.hypot(x - h.tee.x, z - h.tee.z) < 16) return true;
      if (Math.hypot(x - h.green.x, z - h.green.z) < 16) return true;
    }
    return false;
  };

  for (let i = 0; i < course.treeNodes.length && trees.length < treeBudget; i++) {
    const pt = course.treeNodes[i];
    const code = getMaskCode(pt.x, pt.z);
    if (code === CODE_ROUGH || code === CODE_WOODS) {
      trees.push({
        x: pt.x,
        y: getHeight(pt.x, pt.z),
        z: pt.z,
        scale: 0.9 + (i % 5) * 0.14,
        rotY: i * 1.1,
        kind: i % 3 === 0 ? 'pine' : 'hardwood',
      });
    }
  }

  // Sample woods mask cells deterministically
  const sampleCount = Math.min(2600, treeBudget * 6);
  for (let i = 0; i < sampleCount && trees.length < treeBudget; i++) {
    // Halton-like deterministic spread
    const u = ((i * 0.61803398875) % 1);
    const v = ((i * 0.38196601125 + Math.floor(i / 37) * 0.13) % 1);
    const wx = course.minX + u * spanX;
    const wz = course.minZ + v * spanZ;
    const code = getMaskCode(wx, wz);
    const wantTree =
      code === CODE_WOODS ||
      (course.perimeterTrees &&
        code === CODE_ROUGH &&
        (u < 0.12 || u > 0.88 || v < 0.12 || v > 0.88 || i % 7 === 0));

    if (wantTree && !isNearHoleCorridor(wx, wz)) {
      trees.push({
        x: wx,
        y: getHeight(wx, wz),
        z: wz,
        scale: 0.85 + (i % 6) * 0.16,
        rotY: (i * 2.13) % (Math.PI * 2),
        kind: i % 4 === 0 ? 'pine' : 'hardwood',
      });
    }
  }
  group.add(buildInstancedTrees(trees, quality.shadowsEnabled));

  // 5. Place instanced faceted Kentucky limestone outcrops on steep slopes!
  const rocks: RockTransform[] = [];
  const maxRocks = quality.id === 'mobile' ? 45 : quality.id === 'chromebook' ? 110 : 180;
  for (let iy = 4; iy < maskSize - 4 && rocks.length < maxRocks; iy += 6) {
    for (let ix = 4; ix < maskSize - 4 && rocks.length < maxRocks; ix += 6) {
      const idx = iy * maskSize + ix;
      if (surfaceGrid[idx] !== CODE_ROCK) continue;
      if ((ix + iy) % 12 !== 0 && !course.hasLimestoneOutcrops) continue;
      const rx = course.minX + ((ix + 0.5) / maskSize) * spanX;
      const rz = course.minZ + ((iy + 0.5) / maskSize) * spanZ;
      if (isNearHoleCorridor(rx, rz)) continue;
      rocks.push({
        x: rx,
        y: getHeight(rx, rz) + 0.25,
        z: rz,
        sx: 1.8 + ((ix * 7 + iy) % 5) * 0.75,
        sy: 1.1 + ((ix + iy * 3) % 4) * 0.45,
        sz: 1.6 + ((ix * 3 + iy * 5) % 5) * 0.65,
        rotY: ((ix + iy) * 0.85) % (Math.PI * 2),
        rotZ: (((ix % 5) - 2) * 0.08),
      });
    }
  }
  group.add(buildLimestoneOutcrops(rocks, quality.shadowsEnabled));

  const terrainQuery: TerrainQuery = (x, z) => {
    const h = getHeight(x, z);
    const eps = 0.65;
    const hL = getHeight(x - eps, z);
    const hR = getHeight(x + eps, z);
    const hU = getHeight(x, z - eps);
    const hD = getHeight(x, z + eps);
    const nx = hL - hR;
    const ny = 2 * eps;
    const nz = hU - hD;
    const inv = 1 / Math.hypot(nx, ny, nz);
    const normal: Vec3 = { x: nx * inv, y: ny * inv, z: nz * inv };
    return {
      height: h,
      normal,
      surface: getSurface(x, z),
    };
  };

  return {
    group,
    terrainQuery,
    getHeight,
    getSurface,
    textureCanvas: texCanvas,
  };
}
