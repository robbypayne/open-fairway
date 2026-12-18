import * as THREE from 'three';
import { buildInstancedTrees, createTeeMatAndMarkers, type TreeTransform } from '../engine/ProceduralProps';
import type { SceneManager } from '../engine/SceneManager';
import type { SoundEngine } from '../engine/SoundEngine';
import { createRangeTurfTexture } from '../engine/StylizedMaterials';
import { METERS_TO_YARDS, simulateShot, YARDS_TO_METERS } from '../physics/golfPhysics';
import type { FlightSegmentHit, ShotInput, TerrainQuery, Vec3, WindConditions } from '../physics/types';
import type { ModeHUDStatus, PlayableMode, PlayerState } from './types';

// Clockwise dartboard wedge values starting at 12 o'clock
const DART_NUMBERS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

function createDartboardCanvasTexture(): THREE.CanvasTexture {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.48;

  ctx.fillStyle = '#0c1813';
  ctx.fillRect(0, 0, size, size);

  // Outer surround ring
  ctx.beginPath();
  ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
  ctx.fillStyle = '#0f201a';
  ctx.fill();

  const boardR = maxR * 0.84;

  for (let i = 0; i < 20; i++) {
    // 12 o'clock is -PI/2 in canvas
    const a0 = -Math.PI / 2 + ((i - 0.5) * Math.PI * 2) / 20;
    const a1 = -Math.PI / 2 + ((i + 0.5) * Math.PI * 2) / 20;
    const even = i % 2 === 0;

    const fillWedge = (rInner: number, rOuter: number, color: string) => {
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter, a0, a1);
      ctx.arc(cx, cy, rInner, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.stroke();
    };

    fillWedge(boardR * 0.91, boardR * 1.0, even ? '#ef4444' : '#22c55e'); // Double
    fillWedge(boardR * 0.62, boardR * 0.91, even ? '#131d19' : '#f8f5ea'); // Outer single
    fillWedge(boardR * 0.53, boardR * 0.62, even ? '#ef4444' : '#22c55e'); // Triple
    fillWedge(boardR * 0.14, boardR * 0.53, even ? '#131d19' : '#f8f5ea'); // Inner single

    // Number labels in outer ring
    const labelAngle = -Math.PI / 2 + (i * Math.PI * 2) / 20;
    const lr = maxR * 0.92;
    ctx.save();
    ctx.translate(cx + Math.cos(labelAngle) * lr, cy + Math.sin(labelAngle) * lr);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 34px Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(DART_NUMBERS[i]), 0, 0);
    ctx.restore();
  }

  // Outer bull (25) & Inner bull (50)
  ctx.beginPath();
  ctx.arc(cx, cy, boardR * 0.14, 0, Math.PI * 2);
  ctx.fillStyle = '#22c55e';
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, boardR * 0.065, 0, Math.PI * 2);
  ctx.fillStyle = '#ef4444';
  ctx.fill();
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function scoreDartHit(dxM: number, dyM: number, boardRadiusM: number): { points: number; label: string } {
  const playRadius = boardRadiusM * 0.84;
  const r = Math.hypot(dxM, dyM) / playRadius;
  if (r > 1.0) {
    return { points: 0, label: 'MISS (Outside Ring)' };
  }
  if (r <= 0.065) {
    return { points: 50, label: 'INNER BULL 50!' };
  }
  if (r <= 0.14) {
    return { points: 25, label: 'OUTER BULL 25!' };
  }

  // Angle from 12 o'clock (+Y), clockwise toward +X
  let angle = Math.atan2(dxM, dyM);
  if (angle < 0) angle += Math.PI * 2;
  const slice = Math.floor((angle + Math.PI / 20) / ((Math.PI * 2) / 20)) % 20;
  const base = DART_NUMBERS[slice];

  if (r >= 0.91 && r <= 1.0) {
    return { points: base * 2, label: `DOUBLE ${base} (${base * 2})` };
  }
  if (r >= 0.53 && r <= 0.62) {
    return { points: base * 3, label: `TRIPLE ${base} (${base * 3})` };
  }
  return { points: base, label: `SINGLE ${base}` };
}

export class RangeDartsGame implements PlayableMode {
  readonly id = 'darts' as const;
  private sceneMgr: SceneManager;
  private sound: SoundEngine;
  private boardGroup: THREE.Group | null = null;
  private dartPins: THREE.Mesh[] = [];
  private aimYawDeg = 0;

  private distanceYards: 85 | 135 | 175 = 135;
  private scoringVariant: 'highscore' | '301' = 'highscore';
  private boardCenter = new THREE.Vector3(0, 11.8, -135 * YARDS_TO_METERS);
  private boardRadiusM = 11.2; // full surround radius
  private wind: WindConditions = { speedMph: 2, directionDeg: 90 };
  private lastCallout = 'Hit the giant 3D dartboard in flight!';
  private lastTone: 'gold' | 'green' | 'blue' | 'coral' = 'blue';
  private winnerName: string | null = null;

  constructor(sceneMgr: SceneManager, sound: SoundEngine) {
    this.sceneMgr = sceneMgr;
    this.sound = sound;
  }

  setVariant(dist: 85 | 135 | 175, mode: 'highscore' | '301', players: PlayerState[]): void {
    this.distanceYards = dist;
    this.scoringVariant = mode;
    this.updateBoardPosition();
    this.resetRound(players);
  }

  getDistanceYards(): 85 | 135 | 175 {
    return this.distanceYards;
  }

  getScoringVariant(): 'highscore' | '301' {
    return this.scoringVariant;
  }

  mount(): void {
    const group = new THREE.Group();
    const quality = this.sceneMgr.getQuality();

    const turfTex = createRangeTurfTexture();
    const turfGeo = new THREE.PlaneGeometry(320, 380, 16, 24);
    turfGeo.rotateX(-Math.PI / 2);
    const turf = new THREE.Mesh(
      turfGeo,
      new THREE.MeshStandardMaterial({ map: turfTex, roughness: 0.85 }),
    );
    turf.position.set(0, 0, -150);
    turf.receiveShadow = quality.shadowsEnabled;
    group.add(turf);

    group.add(createTeeMatAndMarkers(0x2eb8ff));

    // Giant stylized 3D dartboard rig
    this.boardGroup = new THREE.Group();

    const boardFaceGeo = new THREE.CircleGeometry(this.boardRadiusM, 48);
    const boardTex = createDartboardCanvasTexture();
    const boardFaceMat = new THREE.MeshStandardMaterial({
      map: boardTex,
      roughness: 0.55,
      emissive: 0x111827,
      emissiveIntensity: 0.25,
    });
    const face = new THREE.Mesh(boardFaceGeo, boardFaceMat);
    face.castShadow = quality.shadowsEnabled;
    this.boardGroup.add(face);

    const frameGeo = new THREE.TorusGeometry(this.boardRadiusM + 0.35, 0.55, 10, 48);
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0xf5b82e,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.35,
      roughness: 0.35,
    });
    const frame = new THREE.Mesh(frameGeo, frameMat);
    this.boardGroup.add(frame);

    // Support legs
    const legGeo = new THREE.CylinderGeometry(0.45, 0.65, 16, 8);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x1f2e28, roughness: 0.7 });
    const legL = new THREE.Mesh(legGeo, legMat);
    legL.position.set(-7.5, -8, -0.8);
    const legR = new THREE.Mesh(legGeo, legMat);
    legR.position.set(7.5, -8, -0.8);
    this.boardGroup.add(legL, legR);

    group.add(this.boardGroup);
    this.updateBoardPosition();

    // Border trees
    const trees: TreeTransform[] = [];
    const maxTrees = Math.min(quality.treeBudget, 120);
    for (let i = 0; i < maxTrees; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      trees.push({
        x: side * (58 + ((i * 17) % 40)),
        y: 0,
        z: -20 - (i / maxTrees) * 260,
        scale: 1.0 + (i % 4) * 0.15,
        rotY: i * 0.9,
        kind: i % 2 === 0 ? 'pine' : 'hardwood',
      });
    }
    group.add(buildInstancedTrees(trees, quality.shadowsEnabled));

    this.sceneMgr.setModeRoot(group);
    this.sceneMgr.centerSunAround(this.boardCenter);
    this.sceneMgr.visualizer.setBallPosition(0, 0, 0);
  }

  private updateBoardPosition(): void {
    const z = -this.distanceYards * YARDS_TO_METERS;
    const centerY = this.distanceYards === 85 ? 11.4 : this.distanceYards === 135 ? 11.8 : 12.6;
    this.boardCenter.set(0, centerY, z);
    if (this.boardGroup) {
      this.boardGroup.position.copy(this.boardCenter);
    }
    const yawRad = (this.aimYawDeg * Math.PI) / 180;
    this.sceneMgr.cameraController.setTeeSetup(
      new THREE.Vector3(0, 0, 0),
      yawRad,
      this.boardCenter,
    );
  }

  unmount(): void {
    this.dartPins = [];
    this.boardGroup = null;
  }

  update(_dt: number, _elapsedSec: number): void {
    // static board with stuck pin markers
  }

  setAimYawOffset(deg: number): void {
    this.aimYawDeg = Math.max(-20, Math.min(20, deg));
    const yawRad = (this.aimYawDeg * Math.PI) / 180;
    this.sceneMgr.cameraController.setTeeSetup(
      new THREE.Vector3(0, 0, 0),
      yawRad,
      this.boardCenter,
    );
  }

  getAimYawOffset(): number {
    return this.aimYawDeg;
  }

  fireShot(input: ShotInput, players: PlayerState[], activePlayerIdx: number) {
    const yawRad = (this.aimYawDeg * Math.PI) / 180;
    const planeZ = this.boardCenter.z;
    let boardHit: { x: number; y: number; points: number; label: string } | null = null;

    const terrain: TerrainQuery = () => ({
      height: 0,
      normal: { x: 0, y: 1, z: 0 },
      surface: 'fairway',
    });

    const onSegment = (a: Vec3, b: Vec3, vel: Vec3): FlightSegmentHit | null => {
      if (boardHit) return null;
      if ((a.z >= planeZ && b.z <= planeZ) || (a.z <= planeZ && b.z >= planeZ)) {
        const dz = b.z - a.z;
        const t = Math.abs(dz) > 1e-6 ? (planeZ - a.z) / dz : 0.5;
        const hx = a.x + (b.x - a.x) * t;
        const hy = a.y + (b.y - a.y) * t;
        const dx = hx - this.boardCenter.x;
        const dy = hy - this.boardCenter.y;
        const distFromCenter = Math.hypot(dx, dy);
        if (distFromCenter <= this.boardRadiusM + 0.5) {
          const scored = scoreDartHit(dx, dy, this.boardRadiusM);
          boardHit = { x: hx, y: hy, ...scored };
          return {
            point: { x: hx, y: hy, z: planeZ + 0.15 },
            stopSimulation: false,
            bounceVelocity: {
              x: vel.x * 0.18,
              y: Math.max(-2, vel.y * 0.12),
              z: Math.abs(vel.z) * 0.22,
            },
            surfaceOverride: 'target',
          };
        }
      }
      return null;
    };

    const result = simulateShot(input, {
      startPos: { x: 0, y: 0, z: 0 },
      aimYawRad: yawRad,
      terrain,
      wind: this.wind,
      onSegment,
    });

    const player = players[activePlayerIdx];

    return {
      result,
      tracerColorHex: player.colorHex,
      onLanding: () => {
        if (boardHit && this.boardGroup) {
          const pinGeo = new THREE.SphereGeometry(0.36, 12, 10);
          const pinMat = new THREE.MeshStandardMaterial({
            color: player.colorHex,
            emissive: player.colorHex,
            emissiveIntensity: 0.7,
          });
          const pin = new THREE.Mesh(pinGeo, pinMat);
          pin.position.set(
            boardHit.x - this.boardCenter.x,
            boardHit.y - this.boardCenter.y,
            0.25,
          );
          this.boardGroup.add(pin);
          this.dartPins.push(pin);

          this.sceneMgr.visualizer.spawnImpactBurst(
            { x: boardHit.x, y: boardHit.y, z: planeZ + 0.3 },
            boardHit.points >= 40 ? 'bullseye' : 'target',
          );
        }
      },
      onComplete: () => {
        player.shots += 1;
        let callout = `Missed board (${Math.round(result.landingPoint.z * -METERS_TO_YARDS)} yds carry)`;
        let tone: 'gold' | 'green' | 'blue' | 'coral' = 'coral';

        if (boardHit) {
          if (this.scoringVariant === '301') {
            const next = player.score - boardHit.points;
            if (next < 0) {
              callout = `BUST! ${boardHit.label} (stay at ${player.score})`;
              tone = 'coral';
            } else if (next === 0) {
              player.score = 0;
              this.winnerName = player.name;
              callout = `CHECKOUT! ${player.name} wins 301 with ${boardHit.label}!`;
              tone = 'gold';
              this.sound.playTargetHit('bullseye');
            } else {
              player.score = next;
              callout = `${boardHit.label} · ${next} left`;
              tone = boardHit.points >= 40 ? 'gold' : 'green';
              this.sound.playTargetHit(boardHit.points >= 40 ? 'bullseye' : 'hit');
            }
          } else {
            player.score += boardHit.points;
            callout = `+${boardHit.points}! ${boardHit.label}`;
            tone = boardHit.points >= 40 ? 'gold' : 'green';
            this.sound.playTargetHit(boardHit.points >= 40 ? 'bullseye' : 'hit');
          }
        }

        this.lastCallout = callout;
        this.lastTone = tone;
        this.sceneMgr.visualizer.setBallPosition(0, 0, 0);
        return { advancePlayer: !this.winnerName, calloutText: callout, calloutTone: tone };
      },
    };
  }

  getStatus(): ModeHUDStatus {
    return {
      title: 'Range Darts',
      subtitle:
        this.scoringVariant === '301'
          ? `301 Countdown · Board at ${this.distanceYards} yds`
          : `High Score · Board at ${this.distanceYards} yds`,
      distanceYards: this.distanceYards,
      windText: `${this.wind.speedMph} mph`,
      calloutText: this.lastCallout,
      calloutTone: this.lastTone,
      roundComplete: Boolean(this.winnerName),
    };
  }

  getSuggestedClubId(): string {
    if (this.distanceYards === 85) return 'sw';
    if (this.distanceYards === 135) return '9i';
    return '5i';
  }

  getWind(): WindConditions {
    return this.wind;
  }

  resetRound(players: PlayerState[]): void {
    this.winnerName = null;
    players.forEach((p) => {
      p.score = this.scoringVariant === '301' ? 301 : 0;
      p.shots = 0;
      p.streak = 0;
    });
    for (const pin of this.dartPins) {
      this.boardGroup?.remove(pin);
      pin.geometry.dispose();
      (pin.material as THREE.Material).dispose();
    }
    this.dartPins = [];
    this.lastCallout =
      this.scoringVariant === '301'
        ? `301 Countdown started! Board at ${this.distanceYards} yds.`
        : `High Score started! Board at ${this.distanceYards} yds.`;
    this.lastTone = 'blue';
    this.sceneMgr.visualizer.clearTrails();
    this.sceneMgr.visualizer.setBallPosition(0, 0, 0);
  }
}
