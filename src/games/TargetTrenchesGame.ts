import * as THREE from 'three';
import {
  buildInstancedTrees,
  createFlagstick,
  createTeeMatAndMarkers,
  createYardageSign,
  type FlagstickRig,
  type TreeTransform,
} from '../engine/ProceduralProps';
import type { SceneManager } from '../engine/SceneManager';
import type { SoundEngine } from '../engine/SoundEngine';
import { createRangeTurfTexture, createSignTexture } from '../engine/StylizedMaterials';
import { simulateShot, YARDS_TO_METERS } from '../physics/golfPhysics';
import type { ShotInput, TerrainQuery, WindConditions } from '../physics/types';
import type { ModeHUDStatus, PlayableMode, PlayerState } from './types';

interface TrenchTarget {
  id: string;
  label: string;
  xYards: number;
  distYards: number;
  radiusYards: number;
  basePoints: number;
  colorHex: number;
  group: THREE.Group;
  rings: THREE.Mesh[];
  pulseRing: THREE.Mesh;
  beacon: THREE.Mesh;
  flag: FlagstickRig;
  flashTimer: number;
}

const TRENCH_LAYOUT = [
  { id: 't60L', label: '60', xYards: -15, distYards: 60, radiusYards: 7.0, basePoints: 100, colorHex: 0xff5a36 },
  { id: 't74R', label: '74', xYards: 15, distYards: 74, radiusYards: 7.2, basePoints: 120, colorHex: 0xff5a36 },
  { id: 't102C', label: '102', xYards: 0, distYards: 102, radiusYards: 8.5, basePoints: 180, colorHex: 0xf5b82e },
  { id: 't120L', label: '120', xYards: -24, distYards: 120, radiusYards: 8.8, basePoints: 220, colorHex: 0xf5b82e },
  { id: 't136R', label: '136', xYards: 22, distYards: 136, radiusYards: 9.0, basePoints: 250, colorHex: 0x25c15a },
  { id: 't148C', label: '148', xYards: 0, distYards: 148, radiusYards: 9.5, basePoints: 280, colorHex: 0x25c15a },
  { id: 't172L', label: '172', xYards: -26, distYards: 172, radiusYards: 10.5, basePoints: 330, colorHex: 0x2eb8ff },
  { id: 't194R', label: '194', xYards: 26, distYards: 194, radiusYards: 11.0, basePoints: 370, colorHex: 0x2eb8ff },
  { id: 't215C', label: '215', xYards: 0, distYards: 215, radiusYards: 12.2, basePoints: 440, colorHex: 0xffffff },
  { id: 't245C', label: '245', xYards: 0, distYards: 245, radiusYards: 13.5, basePoints: 520, colorHex: 0xfacc15 },
];

export class TargetTrenchesGame implements PlayableMode {
  readonly id = 'trenches' as const;
  private sceneMgr: SceneManager;
  private sound: SoundEngine;
  private trenches: TrenchTarget[] = [];
  private hotIndex = 2; // 102 yds (matches SW Pure Hit!)
  private aimYawDeg = 0;
  private aimLine: THREE.Line | null = null;
  private lastCallout = 'Aim for the glowing 102y Hot Target (SW)!';
  private lastTone: 'gold' | 'green' | 'blue' | 'coral' = 'green';
  private wind: WindConditions = { speedMph: 4, directionDeg: 35 };

  constructor(sceneMgr: SceneManager, sound: SoundEngine) {
    this.sceneMgr = sceneMgr;
    this.sound = sound;
  }

  mount(): void {
    const group = new THREE.Group();
    const quality = this.sceneMgr.getQuality();
    const theme = this.sceneMgr.getTheme();

    // Outfield turf
    const turfTex = createRangeTurfTexture();
    const turfGeo = new THREE.PlaneGeometry(340, 420, 24, 32);
    turfGeo.rotateX(-Math.PI / 2);
    const turfMat = new THREE.MeshStandardMaterial({
      map: turfTex,
      roughness: 0.85,
      metalness: 0.02,
    });
    const turf = new THREE.Mesh(turfGeo, turfMat);
    turf.position.set(0, 0, -165);
    turf.receiveShadow = quality.shadowsEnabled;
    group.add(turf);

    // Stylized perimeter ridge hills framing the range
    const hillGeo = new THREE.CylinderGeometry(235, 255, 24, 32, 1, true, Math.PI * 0.72, Math.PI * 1.56);
    const hillMat = new THREE.MeshStandardMaterial({
      color: 0x227844,
      roughness: 0.9,
      side: THREE.DoubleSide,
      flatShading: true,
    });
    const hills = new THREE.Mesh(hillGeo, hillMat);
    hills.position.set(0, 10, -145);
    group.add(hills);

    // Side range net posts & glowing bay perimeter rails
    const railGeo = new THREE.BoxGeometry(0.45, 0.55, 320);
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x16382b,
      emissive: 0x1c7ed6,
      emissiveIntensity: 0.3 * theme.emissiveBoost,
    });
    const leftRail = new THREE.Mesh(railGeo, railMat);
    leftRail.position.set(-72, 0.25, -160);
    const rightRail = new THREE.Mesh(railGeo, railMat);
    rightRail.position.set(72, 0.25, -160);
    group.add(leftRail, rightRail);

    // Tee bay platform
    const teeRig = createTeeMatAndMarkers(0x25c15a);
    group.add(teeRig);

    // Yardage signs along left/right edges
    for (const yd of [50, 100, 150, 200, 250]) {
      const sign = createYardageSign(yd);
      sign.position.set(-50, 0, -yd * YARDS_TO_METERS);
      sign.rotation.y = 0.35;
      group.add(sign);
    }

    // Build 10 sculpted glowing target trenches clearly visible from tee camera
    this.trenches = TRENCH_LAYOUT.map((cfg, idx) => {
      const tg = new THREE.Group();
      const x = cfg.xYards * YARDS_TO_METERS;
      const z = -cfg.distYards * YARDS_TO_METERS;
      const r = cfg.radiusYards * YARDS_TO_METERS;
      tg.position.set(x, 0.05, z);

      // Dark basin floor
      const baseGeo = new THREE.CircleGeometry(r, 32);
      baseGeo.rotateX(-Math.PI / 2);
      const baseMat = new THREE.MeshStandardMaterial({
        color: 0x0c1b15,
        roughness: 0.9,
      });
      const base = new THREE.Mesh(baseGeo, baseMat);
      base.position.y = 0.04;
      base.receiveShadow = quality.shadowsEnabled;
      tg.add(base);

      // Sculpted outer curb wall so trench reads vividly from low tee angle
      const wallGeo = new THREE.CylinderGeometry(r + 0.35, r + 0.75, 0.52, 32, 1, true);
      const wallMat = new THREE.MeshStandardMaterial({
        color: cfg.colorHex,
        emissive: cfg.colorHex,
        emissiveIntensity: 0.48 * theme.emissiveBoost,
        side: THREE.DoubleSide,
        roughness: 0.45,
      });
      const wall = new THREE.Mesh(wallGeo, wallMat);
      wall.position.y = 0.25;
      tg.add(wall);

      // 3 concentric glowing target rings
      const rings: THREE.Mesh[] = [];
      const fracs = [
        [0.95, 0.80, 0.75, 0.08],
        [0.64, 0.48, 0.92, 0.11],
        [0.30, 0.0, 1.15, 0.14],
      ];
      fracs.forEach(([outerF, innerF, glow, yOff]) => {
        const rg =
          innerF > 0
            ? new THREE.RingGeometry(r * innerF, r * outerF, 32)
            : new THREE.CircleGeometry(r * outerF, 28);
        rg.rotateX(-Math.PI / 2);
        const rm = new THREE.MeshStandardMaterial({
          color: cfg.colorHex,
          emissive: cfg.colorHex,
          emissiveIntensity: glow * 0.72 * theme.emissiveBoost,
          roughness: 0.3,
        });
        const mesh = new THREE.Mesh(rg, rm);
        mesh.position.y = yOff;
        tg.add(mesh);
        rings.push(mesh);
      });

      // Top glowing neon rim torus
      const rimGeo = new THREE.TorusGeometry(r + 0.35, 0.28, 8, 36);
      rimGeo.rotateX(Math.PI / 2);
      const rimMat = new THREE.MeshStandardMaterial({
        color: cfg.colorHex,
        emissive: cfg.colorHex,
        emissiveIntensity: 0.65 * theme.emissiveBoost,
        roughness: 0.3,
      });
      const rim = new THREE.Mesh(rimGeo, rimMat);
      rim.position.y = 0.52;
      tg.add(rim);

      // Animated pulse ring for Hot Target
      const pulseGeo = new THREE.RingGeometry(r * 1.08, r * 1.24, 32);
      pulseGeo.rotateX(-Math.PI / 2);
      const pulseMat = new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
      });
      const pulseRing = new THREE.Mesh(pulseGeo, pulseMat);
      pulseRing.position.y = 0.22;
      pulseRing.visible = idx === this.hotIndex;
      tg.add(pulseRing);

      // Floating 2x beacon above Hot Target
      const beaconGeo = new THREE.OctahedronGeometry(1.15, 0);
      const beaconMat = new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.0,
        flatShading: true,
      });
      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.y = 5.2;
      beacon.visible = idx === this.hotIndex;
      tg.add(beacon);

      // Flagstick + large readable yardage badge behind trench
      const flag = createFlagstick(cfg.colorHex, 2.8);
      tg.add(flag.group);

      const badgeGeo = new THREE.PlaneGeometry(3.4, 1.7);
      const badgeTex = createSignTexture(`${cfg.label}y`, '#0e211a', `#${cfg.colorHex.toString(16).padStart(6, '0')}`);
      const badgeMat = new THREE.MeshBasicMaterial({ map: badgeTex, side: THREE.DoubleSide });
      const badge = new THREE.Mesh(badgeGeo, badgeMat);
      badge.position.set(0, 1.65, -r - 0.8);
      tg.add(badge);

      group.add(tg);
      return {
        ...cfg,
        group: tg,
        rings,
        pulseRing,
        beacon,
        flag,
        flashTimer: 0,
      };
    });

    // Instanced stylized pines & hardwoods bordering the range
    const treeTransforms: TreeTransform[] = [];
    const maxTrees = Math.min(quality.treeBudget, 180);
    for (let i = 0; i < maxTrees; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const dist = 25 + (i / maxTrees) * 285;
      const x = side * (78 + ((i * 19) % 45));
      treeTransforms.push({
        x,
        y: 0,
        z: -dist,
        scale: 0.95 + ((i * 13) % 7) * 0.14,
        rotY: (i * 1.37) % (Math.PI * 2),
        kind: i % 3 === 0 ? 'hardwood' : 'pine',
      });
    }
    group.add(buildInstancedTrees(treeTransforms, quality.shadowsEnabled));

    // Aim guide line on turf
    const aimGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.08, 0),
      new THREE.Vector3(0, 0.08, -140),
    ]);
    const aimMat = new THREE.LineDashedMaterial({
      color: 0xffffff,
      dashSize: 2,
      gapSize: 1.5,
      transparent: true,
      opacity: 0.45,
    });
    this.aimLine = new THREE.Line(aimGeo, aimMat);
    this.aimLine.computeLineDistances();
    group.add(this.aimLine);

    this.sceneMgr.setModeRoot(group);
    this.sceneMgr.centerSunAround(new THREE.Vector3(0, 0, -90));
    this.sceneMgr.visualizer.setBallPosition(0, 0, 0);
    this.updateAimVisual();
  }

  unmount(): void {
    this.trenches = [];
    this.aimLine = null;
  }

  update(dt: number, elapsedSec: number): void {
    for (let i = 0; i < this.trenches.length; i++) {
      const t = this.trenches[i];
      t.flag.update(elapsedSec);
      const isHot = i === this.hotIndex;
      t.pulseRing.visible = isHot;
      t.beacon.visible = isHot;
      if (isHot) {
        const s = 1 + Math.sin(elapsedSec * 4.5) * 0.06;
        t.pulseRing.scale.set(s, s, 1);
        t.beacon.rotation.y = elapsedSec * 1.8;
        t.beacon.position.y = 4.4 + Math.sin(elapsedSec * 3.2) * 0.35;
      }
      if (t.flashTimer > 0) {
        t.flashTimer = Math.max(0, t.flashTimer - dt);
        const boost = 1 + t.flashTimer * 2.5;
        t.rings.forEach((m) => {
          (m.material as THREE.MeshStandardMaterial).emissiveIntensity = boost;
        });
      }
    }
  }

  setAimYawOffset(deg: number): void {
    this.aimYawDeg = Math.max(-35, Math.min(35, deg));
    this.updateAimVisual();
  }

  getAimYawOffset(): number {
    return this.aimYawDeg;
  }

  private updateAimVisual(): void {
    const yawRad = (this.aimYawDeg * Math.PI) / 180;
    const targetPt = new THREE.Vector3(Math.sin(yawRad) * 140, 0, -Math.cos(yawRad) * 140);
    this.sceneMgr.cameraController.setTeeSetup(new THREE.Vector3(0, 0, 0), yawRad, targetPt);

    if (this.aimLine) {
      const attr = this.aimLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      attr.setXYZ(1, Math.sin(yawRad) * 170, 0.08, -Math.cos(yawRad) * 170);
      attr.needsUpdate = true;
      this.aimLine.computeLineDistances();
    }
  }

  private getTerrainQuery(): TerrainQuery {
    return (x, z) => {
      for (const t of this.trenches) {
        const tx = t.xYards * YARDS_TO_METERS;
        const tz = -t.distYards * YARDS_TO_METERS;
        const r = t.radiusYards * YARDS_TO_METERS;
        if (Math.hypot(x - tx, z - tz) <= r) {
          return { height: 0.02, normal: { x: 0, y: 1, z: 0 }, surface: 'target' };
        }
      }
      return { height: 0, normal: { x: 0, y: 1, z: 0 }, surface: 'fairway' };
    };
  }

  fireShot(input: ShotInput, players: PlayerState[], activePlayerIdx: number) {
    const yawRad = (this.aimYawDeg * Math.PI) / 180;
    const result = simulateShot(input, {
      startPos: { x: 0, y: 0, z: 0 },
      aimYawRad: yawRad,
      terrain: this.getTerrainQuery(),
      wind: this.wind,
    });

    const player = players[activePlayerIdx];
    let hitTrench: TrenchTarget | null = null;
    let ringTier: 'outer' | 'mid' | 'bullseye' = 'outer';

    // Score on landing position OR final resting position inside a trench
    for (const checkPt of [result.landingPoint, result.finalPoint]) {
      for (const t of this.trenches) {
        const tx = t.xYards * YARDS_TO_METERS;
        const tz = -t.distYards * YARDS_TO_METERS;
        const r = t.radiusYards * YARDS_TO_METERS;
        const d = Math.hypot(checkPt.x - tx, checkPt.z - tz);
        if (d <= r) {
          hitTrench = t;
          if (d <= r * 0.34) ringTier = 'bullseye';
          else if (d <= r * 0.68) ringTier = 'mid';
          else ringTier = 'outer';
          break;
        }
      }
      if (hitTrench) break;
    }

    return {
      result,
      tracerColorHex: player.colorHex,
      onLanding: () => {
        if (hitTrench) {
          hitTrench.flashTimer = 1.1;
          this.sceneMgr.visualizer.spawnImpactBurst(
            result.landingPoint,
            ringTier === 'bullseye' ? 'bullseye' : 'target',
          );
        }
      },
      onComplete: () => {
        player.shots += 1;
        let callout = `Carry ${result.carryYards} yds — Missed target`;
        let tone: 'gold' | 'green' | 'blue' | 'coral' = 'blue';

        if (hitTrench) {
          player.streak += 1;
          const isHot = this.trenches[this.hotIndex]?.id === hitTrench.id;
          const ringMult = ringTier === 'bullseye' ? 2.5 : ringTier === 'mid' ? 1.5 : 1.0;
          const hotMult = isHot ? 2 : 1;
          const streakMult = player.streak >= 3 ? 2 : player.streak === 2 ? 1.5 : 1;
          const pts = Math.round(hitTrench.basePoints * ringMult * hotMult * streakMult);
          player.score += pts;

          const badges: string[] = [];
          if (ringTier === 'bullseye') badges.push('BULLSEYE');
          else if (ringTier === 'mid') badges.push('INNER RING');
          if (isHot) badges.push('2x HOT');
          if (player.streak >= 2) badges.push(`${player.streak}x STREAK`);

          callout = `+${pts} PTS! ${hitTrench.label}y Trench${badges.length ? ' · ' + badges.join(' · ') : ''}`;
          tone = ringTier === 'bullseye' || isHot ? 'gold' : 'green';
          this.sound.playTargetHit(ringTier === 'bullseye' ? 'bullseye' : player.streak >= 2 ? 'streak' : 'hit');

          // Rotate Hot Target to a new trench on hit
          this.hotIndex = (this.hotIndex + 3) % this.trenches.length;
        } else {
          player.streak = 0;
        }

        this.lastCallout = callout;
        this.lastTone = tone;
        this.sceneMgr.visualizer.setBallPosition(0, 0, 0);
        return { advancePlayer: true, calloutText: callout, calloutTone: tone };
      },
    };
  }

  getStatus(): ModeHUDStatus {
    const hot = this.trenches[this.hotIndex];
    return {
      title: 'Target Trenches',
      subtitle: hot
        ? `10 Glowing Targets · 2x Hot Target at ${hot.label} yds`
        : '10 Glowing Targets · Hit rings to build streak multipliers',
      distanceYards: hot?.distYards ?? 150,
      windText: `${this.wind.speedMph} mph`,
      calloutText: this.lastCallout,
      calloutTone: this.lastTone,
    };
  }

  getSuggestedClubId(): string {
    const hot = this.trenches[this.hotIndex];
    if (!hot) return 'sw';
    if (hot.distYards <= 85) return 'gw';
    if (hot.distYards <= 115) return 'sw';
    if (hot.distYards <= 140) return 'pw';
    if (hot.distYards <= 160) return '9i';
    if (hot.distYards <= 185) return '7i';
    if (hot.distYards <= 205) return '5i';
    return '3w';
  }

  getWind(): WindConditions {
    return this.wind;
  }

  resetRound(players: PlayerState[]): void {
    players.forEach((p) => {
      p.score = 0;
      p.shots = 0;
      p.streak = 0;
    });
    this.hotIndex = 2;
    this.lastCallout = 'New round! Aim for the 2x Hot Target.';
    this.lastTone = 'green';
    this.sceneMgr.visualizer.clearTrails();
    this.sceneMgr.visualizer.setBallPosition(0, 0, 0);
  }
}
