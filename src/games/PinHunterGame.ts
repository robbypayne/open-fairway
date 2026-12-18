import * as THREE from 'three';
import {
  buildInstancedTrees,
  createFlagstick,
  createTeeMatAndMarkers,
  type FlagstickRig,
  type TreeTransform,
} from '../engine/ProceduralProps';
import type { SceneManager } from '../engine/SceneManager';
import type { SoundEngine } from '../engine/SoundEngine';
import { createStylizedWaterMaterial } from '../engine/StylizedMaterials';
import { METERS_TO_YARDS, simulateShot, YARDS_TO_METERS } from '../physics/golfPhysics';
import type { ShotInput, TerrainQuery, WindConditions } from '../physics/types';
import type { ModeHUDStatus, PlayableMode, PlayerState } from './types';

interface PinChallenge {
  name: string;
  distYards: number;
  offsetX: number;
  greenElevM: number;
  greenRadiusM: number;
  wind: WindConditions;
}

const PIN_STAGES: PinChallenge[] = [
  { name: 'Warmup Peninsula', distYards: 82, offsetX: -4, greenElevM: 0.5, greenRadiusM: 13, wind: { speedMph: 3, directionDeg: 45 } },
  { name: 'Emerald Island', distYards: 112, offsetX: 5, greenElevM: 1.0, greenRadiusM: 12, wind: { speedMph: 6, directionDeg: 270 } },
  { name: 'Skyline Plateau', distYards: 138, offsetX: -6, greenElevM: 4.5, greenRadiusM: 11.5, wind: { speedMph: 8, directionDeg: 90 } },
  { name: 'Atoll Lagoon', distYards: 156, offsetX: 0, greenElevM: 0.8, greenRadiusM: 12, wind: { speedMph: 9, directionDeg: 195 } },
  { name: 'Canyon Overlook', distYards: 174, offsetX: 7, greenElevM: -3.2, greenRadiusM: 12.5, wind: { speedMph: 7, directionDeg: 320 } },
  { name: 'Hero Carry 195', distYards: 195, offsetX: -5, greenElevM: 2.0, greenRadiusM: 13, wind: { speedMph: 10, directionDeg: 15 } },
];

export class PinHunterGame implements PlayableMode {
  readonly id = 'pinhunter' as const;
  private sceneMgr: SceneManager;
  private sound: SoundEngine;
  private islandGroup: THREE.Group | null = null;
  private flag: FlagstickRig | null = null;
  private pinMarkers: THREE.Mesh[] = [];

  private stageIndex = 0;
  private aimYawDeg = 0;
  private pinPos = new THREE.Vector3(0, 0.8, -100);
  private lastCallout = 'Attack the island green — closest to the pin wins!';
  private lastTone: 'gold' | 'green' | 'blue' | 'coral' = 'green';

  constructor(sceneMgr: SceneManager, sound: SoundEngine) {
    this.sceneMgr = sceneMgr;
    this.sound = sound;
  }

  mount(): void {
    const group = new THREE.Group();
    const quality = this.sceneMgr.getQuality();

    // Stylized turquoise ocean/lagoon plane
    const waterGeo = new THREE.PlaneGeometry(540, 540, 24, 24);
    waterGeo.rotateX(-Math.PI / 2);
    const water = new THREE.Mesh(waterGeo, createStylizedWaterMaterial());
    water.position.set(0, -0.45, -140);
    water.receiveShadow = quality.shadowsEnabled;
    group.add(water);

    // Tee pier deck
    const deckGeo = new THREE.BoxGeometry(10, 0.9, 8);
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x8b623f, roughness: 0.85, flatShading: true });
    const deck = new THREE.Mesh(deckGeo, deckMat);
    deck.position.set(0, -0.45, 0);
    group.add(deck);
    group.add(createTeeMatAndMarkers(0xf5b82e));

    // Island green container (rebuilt cleanly per stage)
    this.islandGroup = new THREE.Group();
    group.add(this.islandGroup);

    // Distant framing archipelago pines
    const trees: TreeTransform[] = [];
    const count = Math.min(quality.treeBudget, 90);
    for (let i = 0; i < count; i++) {
      const a = -Math.PI * 0.88 + (i / count) * Math.PI * 0.76;
      const dist = 230 + (i % 4) * 28;
      trees.push({
        x: Math.cos(a) * dist,
        y: 0,
        z: Math.sin(a) * dist,
        scale: 1.4 + (i % 3) * 0.3,
        rotY: i,
        kind: i % 2 === 0 ? 'pine' : 'hardwood',
      });
    }
    group.add(buildInstancedTrees(trees, false));

    this.sceneMgr.setModeRoot(group);
    this.buildStageIsland();
  }

  private buildStageIsland(): void {
    if (!this.islandGroup) return;
    while (this.islandGroup.children.length > 0) {
      const ch = this.islandGroup.children.pop()!;
      this.islandGroup.remove(ch);
      ch.traverse((obj) => {
        const m = obj as THREE.Mesh;
        m.geometry?.dispose();
        const mat = (m as { material?: THREE.Material | THREE.Material[] }).material;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
    }
    this.pinMarkers = [];

    const stage = PIN_STAGES[this.stageIndex];
    const x = stage.offsetX * YARDS_TO_METERS;
    const z = -stage.distYards * YARDS_TO_METERS;
    const y = stage.greenElevM;
    const r = stage.greenRadiusM;
    this.pinPos.set(x, y, z);

    // Outer rocky/sand island base
    const baseGeo = new THREE.CylinderGeometry(r + 4.2, r + 6.5, Math.max(2.0, y + 1.6), 24);
    const baseMat = new THREE.MeshStandardMaterial({ color: 0xf4dc9c, roughness: 0.9, flatShading: true });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.set(x, y - Math.max(2.0, y + 1.6) / 2 - 0.05, z);
    base.receiveShadow = this.sceneMgr.getQuality().shadowsEnabled;
    this.islandGroup.add(base);

    // Fringe grass collar
    const fringeGeo = new THREE.CylinderGeometry(r + 2.2, r + 2.5, 0.28, 28);
    const fringeMat = new THREE.MeshStandardMaterial({ color: 0x269b49, roughness: 0.8 });
    const fringe = new THREE.Mesh(fringeGeo, fringeMat);
    fringe.position.set(x, y - 0.14, z);
    fringe.receiveShadow = true;
    this.islandGroup.add(fringe);

    // Putting green surface
    const greenGeo = new THREE.CylinderGeometry(r, r + 0.3, 0.32, 32);
    const greenMat = new THREE.MeshStandardMaterial({ color: 0x3ed468, roughness: 0.68 });
    const green = new THREE.Mesh(greenGeo, greenMat);
    green.position.set(x, y - 0.12, z);
    green.receiveShadow = true;
    this.islandGroup.add(green);

    // Stylized front-right bunker on the island
    const bunkGeo = new THREE.CylinderGeometry(3.2, 2.4, 0.18, 16);
    const bunkMat = new THREE.MeshStandardMaterial({ color: 0xfce7a2, roughness: 0.95 });
    const bunker = new THREE.Mesh(bunkGeo, bunkMat);
    bunker.position.set(x + r * 0.68, y - 0.05, z + r * 0.58);
    this.islandGroup.add(bunker);

    this.flag = createFlagstick(0xff5a36, 2.5);
    this.flag.group.position.set(x, y + 0.04, z);
    this.islandGroup.add(this.flag.group);

    // Point tee aim straight toward pin initially
    const directYaw = Math.atan2(x, -z);
    this.aimYawDeg = (directYaw * 180) / Math.PI;
    this.sceneMgr.cameraController.setTeeSetup(
      new THREE.Vector3(0, 0, 0),
      directYaw,
      this.pinPos,
    );
    this.sceneMgr.centerSunAround(this.pinPos);
    this.sceneMgr.visualizer.setBallPosition(0, 0, 0);
  }

  nextPin(): void {
    this.stageIndex = (this.stageIndex + 1) % PIN_STAGES.length;
    this.sceneMgr.visualizer.clearTrails();
    this.buildStageIsland();
    const stage = PIN_STAGES[this.stageIndex];
    this.lastCallout = `Hole ${this.stageIndex + 1}: ${stage.name} (${stage.distYards} yds)`;
    this.lastTone = 'blue';
  }

  unmount(): void {
    this.pinMarkers = [];
    this.islandGroup = null;
    this.flag = null;
  }

  update(_dt: number, elapsedSec: number): void {
    const stage = PIN_STAGES[this.stageIndex];
    this.flag?.update(elapsedSec, (stage.wind.directionDeg * Math.PI) / 180);
  }

  setAimYawOffset(deg: number): void {
    this.aimYawDeg = Math.max(-35, Math.min(35, deg));
    const yawRad = (this.aimYawDeg * Math.PI) / 180;
    this.sceneMgr.cameraController.setTeeSetup(new THREE.Vector3(0, 0, 0), yawRad, this.pinPos);
  }

  getAimYawOffset(): number {
    return this.aimYawDeg;
  }

  private getTerrainQuery(): TerrainQuery {
    const stage = PIN_STAGES[this.stageIndex];
    const px = stage.offsetX * YARDS_TO_METERS;
    const pz = -stage.distYards * YARDS_TO_METERS;
    const r = stage.greenRadiusM;
    const bx = px + r * 0.68;
    const bz = pz + r * 0.58;

    return (x, z) => {
      if (Math.hypot(x, z) < 5.5) {
        return { height: 0, normal: { x: 0, y: 1, z: 0 }, surface: 'tee' };
      }
      if (Math.hypot(x - bx, z - bz) <= 3.1) {
        return { height: stage.greenElevM - 0.1, normal: { x: 0, y: 1, z: 0 }, surface: 'bunker' };
      }
      const d = Math.hypot(x - px, z - pz);
      if (d <= r) {
        return { height: stage.greenElevM + 0.04, normal: { x: 0, y: 1, z: 0 }, surface: 'green' };
      }
      if (d <= r + 2.4) {
        return { height: stage.greenElevM, normal: { x: 0, y: 1, z: 0 }, surface: 'fairway' };
      }
      if (d <= r + 5.2) {
        return { height: stage.greenElevM - 0.15, normal: { x: 0, y: 1, z: 0 }, surface: 'bunker' };
      }
      return { height: -0.45, normal: { x: 0, y: 1, z: 0 }, surface: 'water' };
    };
  }

  fireShot(input: ShotInput, players: PlayerState[], activePlayerIdx: number) {
    const stage = PIN_STAGES[this.stageIndex];
    const yawRad = (this.aimYawDeg * Math.PI) / 180;
    const result = simulateShot(input, {
      startPos: { x: 0, y: 0, z: 0 },
      aimYawRad: yawRad,
      terrain: this.getTerrainQuery(),
      wind: stage.wind,
    });

    const player = players[activePlayerIdx];
    const distFromPinM = Math.hypot(
      result.finalPoint.x - this.pinPos.x,
      result.finalPoint.z - this.pinPos.z,
    );
    const distFeet = distFromPinM * METERS_TO_YARDS * 3;

    return {
      result,
      tracerColorHex: player.colorHex,
      onLanding: () => {
        if (result.inWater) {
          this.sound.playWaterSplash();
        }
      },
      onComplete: () => {
        player.shots += 1;
        let callout = 'SPLASH! Water hazard (0 pts)';
        let tone: 'gold' | 'green' | 'blue' | 'coral' = 'coral';

        if (!result.inWater && result.finalSurface !== 'water') {
          if (this.islandGroup) {
            const dotGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.08, 12);
            const dotMat = new THREE.MeshBasicMaterial({ color: player.colorHex });
            const dot = new THREE.Mesh(dotGeo, dotMat);
            dot.position.set(result.finalPoint.x, result.finalPoint.y + 0.08, result.finalPoint.z);
            this.islandGroup.add(dot);
            this.pinMarkers.push(dot);
          }

          if (distFeet <= 1.2) {
            player.score += 1500;
            callout = 'HOLE-IN-ONE!! +1,500 PTS!';
            tone = 'gold';
            this.sound.playCupRattle();
            this.sound.playTargetHit('bullseye');
          } else {
            const pts = Math.max(50, Math.round(1000 * Math.exp(-distFeet / 32)));
            player.score += pts;
            callout = `${distFeet.toFixed(1)} ft from pin · +${pts} PTS!`;
            tone = distFeet < 10 ? 'gold' : 'green';
            this.sound.playTargetHit(distFeet < 10 ? 'bullseye' : 'hit');
          }
        }

        this.lastCallout = callout;
        this.lastTone = tone;
        this.sceneMgr.visualizer.setBallPosition(0, 0, 0);
        return { advancePlayer: true, calloutText: callout, calloutTone: tone };
      },
    };
  }

  getStatus(): ModeHUDStatus {
    const stage = PIN_STAGES[this.stageIndex];
    const elevFt = Math.round(stage.greenElevM * 3.28084);
    return {
      title: `Pin Hunter · ${stage.name}`,
      subtitle: `Stage ${this.stageIndex + 1}/${PIN_STAGES.length} · Island Green Par 3`,
      distanceYards: stage.distYards,
      elevationText: elevFt === 0 ? 'Level' : `${elevFt > 0 ? '+' : ''}${elevFt} ft`,
      windText: `${stage.wind.speedMph} mph`,
      calloutText: this.lastCallout,
      calloutTone: this.lastTone,
    };
  }

  getSuggestedClubId(): string {
    const d = PIN_STAGES[this.stageIndex].distYards;
    if (d <= 85) return 'gw';
    if (d <= 115) return 'sw';
    if (d <= 145) return 'pw';
    if (d <= 165) return '9i';
    if (d <= 185) return '7i';
    return '5i';
  }

  getWind(): WindConditions {
    return PIN_STAGES[this.stageIndex].wind;
  }

  resetRound(players: PlayerState[]): void {
    players.forEach((p) => {
      p.score = 0;
      p.shots = 0;
      p.streak = 0;
    });
    this.stageIndex = 0;
    this.sceneMgr.visualizer.clearTrails();
    this.buildStageIsland();
    this.lastCallout = 'Pin Hunter reset! Attack Warmup Peninsula (82 yds).';
    this.lastTone = 'green';
  }
}
