import * as THREE from 'three';
import { createSignTexture } from './StylizedMaterials';

export interface TreeTransform {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
  kind: 'pine' | 'hardwood';
  tint?: number;
}

export interface RockTransform {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotY: number;
  rotZ: number;
}

export function buildInstancedTrees(transforms: TreeTransform[], shadows: boolean): THREE.Group {
  const group = new THREE.Group();
  const pines = transforms.filter((t) => t.kind === 'pine');
  const hardwoods = transforms.filter((t) => t.kind === 'hardwood');

  const dummy = new THREE.Object3D();

  if (pines.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.28, 0.44, 3.2, 6);
    trunkGeo.translate(0, 1.6, 0);
    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0x6f4b32,
      roughness: 0.9,
      flatShading: true,
    });
    const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, pines.length);
    trunkMesh.castShadow = shadows;
    trunkMesh.receiveShadow = shadows;

    const cone1Geo = new THREE.ConeGeometry(2.6, 4.6, 7);
    cone1Geo.translate(0, 4.3, 0);
    const cone2Geo = new THREE.ConeGeometry(2.0, 4.0, 7);
    cone2Geo.translate(0, 6.7, 0);
    const cone3Geo = new THREE.ConeGeometry(1.3, 3.4, 7);
    cone3Geo.translate(0, 8.9, 0);

    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      flatShading: true,
    });
    const c1 = new THREE.InstancedMesh(cone1Geo, foliageMat, pines.length);
    const c2 = new THREE.InstancedMesh(cone2Geo, foliageMat, pines.length);
    const c3 = new THREE.InstancedMesh(cone3Geo, foliageMat, pines.length);
    c1.castShadow = shadows;
    c2.castShadow = shadows;
    c3.castShadow = shadows;

    const baseColor = new THREE.Color();
    pines.forEach((t, i) => {
      dummy.position.set(t.x, t.y - 0.15, t.z);
      dummy.rotation.set(0, t.rotY, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      trunkMesh.setMatrixAt(i, dummy.matrix);
      c1.setMatrixAt(i, dummy.matrix);
      c2.setMatrixAt(i, dummy.matrix);
      c3.setMatrixAt(i, dummy.matrix);

      baseColor.setHex(t.tint ?? (i % 3 === 0 ? 0x227846 : i % 3 === 1 ? 0x288a4e : 0x1d683d));
      c1.setColorAt(i, baseColor);
      c2.setColorAt(i, baseColor.clone().offsetHSL(0.01, 0.03, 0.04));
      c3.setColorAt(i, baseColor.clone().offsetHSL(0.02, 0.04, 0.08));
    });
    trunkMesh.instanceMatrix.needsUpdate = true;
    c1.instanceMatrix.needsUpdate = true;
    c2.instanceMatrix.needsUpdate = true;
    c3.instanceMatrix.needsUpdate = true;
    if (c1.instanceColor) c1.instanceColor.needsUpdate = true;
    if (c2.instanceColor) c2.instanceColor.needsUpdate = true;
    if (c3.instanceColor) c3.instanceColor.needsUpdate = true;

    group.add(trunkMesh, c1, c2, c3);
  }

  if (hardwoods.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.32, 0.52, 4.0, 6);
    trunkGeo.translate(0, 2.0, 0);
    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0x7a563b,
      roughness: 0.9,
      flatShading: true,
    });
    const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, hardwoods.length);
    trunkMesh.castShadow = shadows;

    const crownMainGeo = new THREE.IcosahedronGeometry(2.6, 1);
    crownMainGeo.translate(0, 6.0, 0);
    const crownSideGeo = new THREE.IcosahedronGeometry(1.9, 1);
    crownSideGeo.translate(1.3, 5.2, 0.6);

    const crownMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.74,
      flatShading: true,
    });
    const m1 = new THREE.InstancedMesh(crownMainGeo, crownMat, hardwoods.length);
    const m2 = new THREE.InstancedMesh(crownSideGeo, crownMat, hardwoods.length);
    m1.castShadow = shadows;
    m2.castShadow = shadows;

    const hwColor = new THREE.Color();
    hardwoods.forEach((t, i) => {
      dummy.position.set(t.x, t.y - 0.15, t.z);
      dummy.rotation.set(0, t.rotY, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      trunkMesh.setMatrixAt(i, dummy.matrix);
      m1.setMatrixAt(i, dummy.matrix);
      m2.setMatrixAt(i, dummy.matrix);

      hwColor.setHex(
        t.tint ?? (i % 4 === 0 ? 0x35a849 : i % 4 === 1 ? 0x45b849 : i % 4 === 2 ? 0x2c9142 : 0x62be45),
      );
      m1.setColorAt(i, hwColor);
      m2.setColorAt(i, hwColor.clone().offsetHSL(0.02, 0.03, 0.05));
    });
    trunkMesh.instanceMatrix.needsUpdate = true;
    m1.instanceMatrix.needsUpdate = true;
    m2.instanceMatrix.needsUpdate = true;
    if (m1.instanceColor) m1.instanceColor.needsUpdate = true;
    if (m2.instanceColor) m2.instanceColor.needsUpdate = true;

    group.add(trunkMesh, m1, m2);
  }

  return group;
}

export function buildLimestoneOutcrops(rocks: RockTransform[], shadows: boolean): THREE.Group {
  const group = new THREE.Group();
  if (rocks.length === 0) return group;

  // Faceted stratified limestone slab geometry
  const slabGeo = new THREE.DodecahedronGeometry(1.0, 0);
  slabGeo.scale(1.35, 0.62, 1.0);
  const slabMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.04,
    flatShading: true,
  });

  const mesh = new THREE.InstancedMesh(slabGeo, slabMat, rocks.length);
  mesh.castShadow = shadows;
  mesh.receiveShadow = shadows;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const palette = [0xd8d1bf, 0xc7bfb0, 0xe2dccb, 0xb2aa9a];

  rocks.forEach((r, i) => {
    dummy.position.set(r.x, r.y, r.z);
    dummy.rotation.set(0, r.rotY, r.rotZ);
    dummy.scale.set(r.sx, r.sy, r.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    color.setHex(palette[i % palette.length]);
    mesh.setColorAt(i, color);
  });

  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  group.add(mesh);
  return group;
}

export interface FlagstickRig {
  group: THREE.Group;
  flag: THREE.Mesh;
  update: (timeSec: number, windYawRad?: number) => void;
}

export function createFlagstick(flagColor = 0xff4b3e, heightM = 2.45): FlagstickRig {
  const group = new THREE.Group();

  // Cup liner ring
  const cupGeo = new THREE.RingGeometry(0.05, 0.09, 20);
  cupGeo.rotateX(-Math.PI / 2);
  const cupMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const cup = new THREE.Mesh(cupGeo, cupMat);
  cup.position.y = 0.025;
  group.add(cup);

  const cupCenterGeo = new THREE.CircleGeometry(0.054, 16);
  cupCenterGeo.rotateX(-Math.PI / 2);
  const cupCenterMat = new THREE.MeshBasicMaterial({ color: 0x0d1b15 });
  const cupCenter = new THREE.Mesh(cupCenterGeo, cupCenterMat);
  cupCenter.position.y = 0.022;
  group.add(cupCenter);

  // Pole
  const poleGeo = new THREE.CylinderGeometry(0.018, 0.022, heightM, 8);
  poleGeo.translate(0, heightM / 2, 0);
  const poleMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    roughness: 0.4,
  });
  const pole = new THREE.Mesh(poleGeo, poleMat);
  group.add(pole);

  // Pennant flag
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(0.62, -0.16);
  shape.lineTo(0, -0.34);
  shape.closePath();
  const flagGeo = new THREE.ShapeGeometry(shape);
  const flagMat = new THREE.MeshStandardMaterial({
    color: flagColor,
    emissive: flagColor,
    emissiveIntensity: 0.25,
    side: THREE.DoubleSide,
    roughness: 0.5,
  });
  const flag = new THREE.Mesh(flagGeo, flagMat);
  flag.position.set(0, heightM - 0.05, 0);
  group.add(flag);

  return {
    group,
    flag,
    update(timeSec, windYawRad = 0.4) {
      flag.rotation.y = windYawRad + Math.sin(timeSec * 4.5) * 0.14;
    },
  };
}

export function createTeeMatAndMarkers(emissiveAccent = 0x25c15a): THREE.Group {
  const group = new THREE.Group();

  // Stylized tee mat
  const matGeo = new THREE.BoxGeometry(2.6, 0.04, 1.8);
  const matMaterial = new THREE.MeshStandardMaterial({
    color: 0x259b49,
    roughness: 0.8,
  });
  const teeMat = new THREE.Mesh(matGeo, matMaterial);
  teeMat.position.y = 0.02;
  teeMat.receiveShadow = true;
  group.add(teeMat);

  // Crisp glowing front border strip (great for Twilight bay vibe)
  const trimGeo = new THREE.BoxGeometry(2.66, 0.045, 0.1);
  const trimMat = new THREE.MeshStandardMaterial({
    color: emissiveAccent,
    emissive: emissiveAccent,
    emissiveIntensity: 0.5,
    roughness: 0.4,
  });
  const trim = new THREE.Mesh(trimGeo, trimMat);
  trim.position.set(0, 0.022, -0.9);
  group.add(trim);

  // Stylized tee markers (left & right)
  const markerGeo = new THREE.SphereGeometry(0.11, 10, 8);
  const markerMat = new THREE.MeshStandardMaterial({
    color: 0xf5b82e,
    roughness: 0.35,
    flatShading: true,
  });
  const mL = new THREE.Mesh(markerGeo, markerMat);
  mL.position.set(-1.55, 0.09, -0.45);
  const mR = new THREE.Mesh(markerGeo, markerMat);
  mR.position.set(1.55, 0.09, -0.45);
  group.add(mL, mR);

  return group;
}

export function createYardageSign(yards: number): THREE.Group {
  const group = new THREE.Group();
  const postGeo = new THREE.CylinderGeometry(0.08, 0.09, 1.6, 6);
  postGeo.translate(0, 0.8, 0);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x3b4942, roughness: 0.7 });
  const post = new THREE.Mesh(postGeo, postMat);
  group.add(post);

  const boardGeo = new THREE.BoxGeometry(2.4, 1.15, 0.14);
  const tex = createSignTexture(`${yards}y`);
  const boardMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 });
  const board = new THREE.Mesh(boardGeo, boardMat);
  board.position.y = 1.75;
  group.add(board);

  return group;
}
