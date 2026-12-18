import * as THREE from 'three';
import type { ShotResult, SurfaceType } from '../physics/types';

interface ActiveBurst {
  points: THREE.Points;
  velocities: Float32Array;
  age: number;
  maxAge: number;
}

interface StoredTracer {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  marker: THREE.Mesh;
  markerMat: THREE.MeshBasicMaterial;
}

export class ShotVisualizer {
  private group = new THREE.Group();
  private ballMesh: THREE.Mesh;
  private ballHalo: THREE.Mesh;
  private tracers: StoredTracer[] = [];
  private bursts: ActiveBurst[] = [];

  private activeShot: ShotResult | null = null;
  private elapsed = 0;
  private landedTriggered = false;
  private finished = true;
  private onComplete?: (result: ShotResult) => void;
  private onLanding?: (result: ShotResult) => void;

  private maxTrails = 5;

  constructor(scene: THREE.Scene) {
    const ballGeo = new THREE.SphereGeometry(0.085, 16, 12); // slightly scaled up so visible downrange on Chromebooks/phones
    const ballMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff8dc,
      emissiveIntensity: 0.35,
      roughness: 0.28,
    });
    this.ballMesh = new THREE.Mesh(ballGeo, ballMat);
    this.ballMesh.castShadow = true;

    const haloGeo = new THREE.SphereGeometry(0.22, 12, 10);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffe45e,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    this.ballHalo = new THREE.Mesh(haloGeo, haloMat);
    this.ballMesh.add(this.ballHalo);

    this.group.add(this.ballMesh);
    scene.add(this.group);
  }

  setBallPosition(x: number, y: number, z: number): void {
    this.ballMesh.position.set(x, y + 0.085, z);
    this.ballMesh.visible = true;
  }

  getBallPosition(): THREE.Vector3 {
    return this.ballMesh.position;
  }

  isAnimating(): boolean {
    return !this.finished;
  }

  playShot(
    result: ShotResult,
    tracerColorHex = 0x38bdf8,
    callbacks?: {
      onLanding?: (result: ShotResult) => void;
      onComplete?: (result: ShotResult) => void;
    },
  ): void {
    if (!this.finished && this.activeShot && this.onComplete) {
      const prev = this.activeShot;
      const cb = this.onComplete;
      this.finished = true;
      this.onComplete = undefined;
      cb(prev);
    }

    this.activeShot = result;
    this.elapsed = 0;
    this.landedTriggered = false;
    this.finished = false;
    this.onLanding = callbacks?.onLanding;
    this.onComplete = callbacks?.onComplete;

    this.createTracerRibbon(result, tracerColorHex);
    if (result.points.length > 0) {
      const p0 = result.points[0];
      this.setBallPosition(p0.x, p0.y, p0.z);
    }
  }

  skipToEnd(): void {
    if (!this.activeShot || this.finished) return;
    const res = this.activeShot;
    this.finished = true;
    this.setBallPosition(res.finalPoint.x, res.finalPoint.y, res.finalPoint.z);
    if (!this.landedTriggered) {
      this.landedTriggered = true;
      this.onLanding?.(res);
    }
    const cb = this.onComplete;
    this.onComplete = undefined;
    cb?.(res);
  }

  clearTrails(): void {
    for (const tr of this.tracers) {
      this.group.remove(tr.mesh);
      this.group.remove(tr.marker);
      tr.mesh.geometry.dispose();
      tr.material.dispose();
      tr.marker.geometry.dispose();
      tr.markerMat.dispose();
    }
    this.tracers = [];
  }

  spawnImpactBurst(pos: { x: number; y: number; z: number }, surface: SurfaceType | 'bullseye'): void {
    const count = surface === 'bullseye' ? 48 : 24;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = pos.x;
      positions[i * 3 + 1] = pos.y + 0.15;
      positions[i * 3 + 2] = pos.z;

      const angle = Math.random() * Math.PI * 2;
      const spd = (surface === 'bullseye' ? 8 : 4.5) * (0.4 + Math.random() * 0.8);
      velocities[i * 3] = Math.cos(angle) * spd;
      velocities[i * 3 + 1] = (surface === 'bullseye' ? 9 : 5) * (0.4 + Math.random() * 0.8);
      velocities[i * 3 + 2] = Math.sin(angle) * spd;
    }

    const color =
      surface === 'bullseye'
        ? 0xfacc15
        : surface === 'water'
          ? 0x38bdf8
          : surface === 'bunker'
            ? 0xfde68a
            : surface === 'rock'
              ? 0xd6d3d1
              : 0x4ade80;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color,
      size: surface === 'bullseye' ? 0.55 : 0.35,
      transparent: true,
      opacity: 1,
    });
    const points = new THREE.Points(geo, mat);
    this.group.add(points);
    this.bursts.push({ points, velocities, age: 0, maxAge: surface === 'bullseye' ? 1.3 : 0.8 });
  }

  update(dt: number): void {
    // Animate active shot playback
    if (this.activeShot && !this.finished) {
      const pts = this.activeShot.points;
      const totalT = pts[pts.length - 1]?.t ?? 0;
      const speedScale = totalT > 6 ? 1.25 : 1.05;
      this.elapsed += dt * speedScale;

      if (!this.landedTriggered && this.elapsed >= this.activeShot.hangTimeSec && this.activeShot.hangTimeSec > 0) {
        this.landedTriggered = true;
        this.spawnImpactBurst(this.activeShot.landingPoint, this.activeShot.finalSurface);
        this.onLanding?.(this.activeShot);
      }

      if (this.elapsed >= totalT) {
        this.setBallPosition(
          this.activeShot.finalPoint.x,
          this.activeShot.finalPoint.y,
          this.activeShot.finalPoint.z,
        );
        this.finished = true;
        if (!this.landedTriggered) {
          this.landedTriggered = true;
          this.spawnImpactBurst(this.activeShot.landingPoint, this.activeShot.finalSurface);
          this.onLanding?.(this.activeShot);
        }
        const cb = this.onComplete;
        this.onComplete = undefined;
        cb?.(this.activeShot);
      } else {
        // Interpolate along trajectory points
        let idx = 0;
        while (idx < pts.length - 2 && pts[idx + 1].t < this.elapsed) {
          idx++;
        }
        const pA = pts[idx];
        const pB = pts[Math.min(idx + 1, pts.length - 1)];
        const span = Math.max(0.0001, pB.t - pA.t);
        const alpha = Math.max(0, Math.min(1, (this.elapsed - pA.t) / span));
        const x = pA.x + (pB.x - pA.x) * alpha;
        const y = pA.y + (pB.y - pA.y) * alpha;
        const z = pA.z + (pB.z - pA.z) * alpha;
        this.setBallPosition(x, y, z);
      }
    }

    // Update impact bursts
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.age += dt;
      if (b.age >= b.maxAge) {
        this.group.remove(b.points);
        b.points.geometry.dispose();
        (b.points.material as THREE.PointsMaterial).dispose();
        this.bursts.splice(i, 1);
        continue;
      }
      const attr = b.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let p = 0; p < arr.length; p += 3) {
        b.velocities[p + 1] -= 14 * dt;
        arr[p] += b.velocities[p] * dt;
        arr[p + 1] += b.velocities[p + 1] * dt;
        arr[p + 2] += b.velocities[p + 2] * dt;
      }
      attr.needsUpdate = true;
      (b.points.material as THREE.PointsMaterial).opacity = 1 - b.age / b.maxAge;
    }
  }

  private createTracerRibbon(result: ShotResult, colorHex: number): void {
    const pts = result.points.filter((_, i) => i === 0 || i === result.points.length - 1 || i % 2 === 0);
    if (pts.length < 2) return;

    const vecs = pts.map((p) => new THREE.Vector3(p.x, p.y + 0.14, p.z));
    const curve = new THREE.CatmullRomCurve3(vecs);
    const segments = Math.min(120, Math.max(16, vecs.length * 2));
    const tubeGeo = new THREE.TubeGeometry(curve, segments, 0.14, 6, false);
    const tubeMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.92,
    });
    const mesh = new THREE.Mesh(tubeGeo, tubeMat);

    const markerGeo = new THREE.RingGeometry(0.45, 0.85, 20);
    markerGeo.rotateX(-Math.PI / 2);
    const markerMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const marker = new THREE.Mesh(markerGeo, markerMat);
    marker.position.set(result.finalPoint.x, result.finalPoint.y + 0.08, result.finalPoint.z);

    this.group.add(mesh, marker);
    this.tracers.unshift({ mesh, material: tubeMat, marker, markerMat });

    while (this.tracers.length > this.maxTrails) {
      const old = this.tracers.pop()!;
      this.group.remove(old.mesh, old.marker);
      old.mesh.geometry.dispose();
      old.material.dispose();
      old.marker.geometry.dispose();
      old.markerMat.dispose();
    }

    // Fade older tracer trails smoothly
    this.tracers.forEach((tr, idx) => {
      const op = Math.max(0.2, 0.94 - idx * 0.16);
      tr.material.opacity = op;
      tr.markerMat.opacity = op;
    });
  }

  dispose(): void {
    this.clearTrails();
    for (const b of this.bursts) {
      this.group.remove(b.points);
      b.points.geometry.dispose();
      (b.points.material as THREE.PointsMaterial).dispose();
    }
    this.bursts = [];
    this.ballMesh.geometry.dispose();
    (this.ballMesh.material as THREE.Material).dispose();
    this.ballHalo.geometry.dispose();
    (this.ballHalo.material as THREE.Material).dispose();
  }
}
