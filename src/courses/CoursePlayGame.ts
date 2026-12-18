import * as THREE from 'three';
import { createFlagstick, createTeeMatAndMarkers, type FlagstickRig } from '../engine/ProceduralProps';
import type { SceneManager } from '../engine/SceneManager';
import type { SoundEngine } from '../engine/SoundEngine';
import type { ModeHUDStatus, PlayableMode, PlayerState } from '../games/types';
import { METERS_TO_YARDS, simulateShot } from '../physics/golfPhysics';
import type { ShotInput, SurfaceType, Vec3, WindConditions } from '../physics/types';
import { parseCourseBundle } from './CourseParser';
import { buildCourseTerrain, type BuiltCourseTerrain } from './CourseTerrain';
import type { HoleSpec, ParsedCourse, RawCourseBundle } from './types';

export interface HoleScoreEntry {
  holeNumber: number;
  par: number;
  strokes: number;
}

export class CoursePlayGame implements PlayableMode {
  readonly id = 'course' as const;
  private sceneMgr: SceneManager;
  private sound: SoundEngine;

  private rawBundle: RawCourseBundle | null = null;
  private course: ParsedCourse | null = null;
  private builtTerrain: BuiltCourseTerrain | null = null;
  private holeObjects: THREE.Group | null = null;
  private flag: FlagstickRig | null = null;
  private aimLine: THREE.Line | null = null;

  private holeIdx = 0;
  private ballPos: Vec3 = { x: 0, y: 0, z: 0 };
  private currentLie: SurfaceType = 'tee';
  private strokesOnHole = 0;
  private holeCompleted = false;
  private gimmeFeet = 8;
  private aimOffsetDeg = 0;
  private baseAimYawRad = 0;
  private scorecard: HoleScoreEntry[] = [];
  private wind: WindConditions = { speedMph: 5, directionDeg: 40 };

  private lastCallout = 'Select a hole and tee off!';
  private lastTone: 'gold' | 'green' | 'blue' | 'coral' = 'green';
  private onCourseStateChanged?: () => void;
  private mounted = false;

  constructor(sceneMgr: SceneManager, sound: SoundEngine, onCourseStateChanged?: () => void) {
    this.sceneMgr = sceneMgr;
    this.sound = sound;
    this.onCourseStateChanged = onCourseStateChanged;
  }

  setCourseBundle(bundle: RawCourseBundle): void {
    this.rawBundle = bundle;
    this.course = parseCourseBundle(bundle);
    this.holeIdx = 0;
    this.scorecard = [];
    if (this.mounted) {
      this.rebuildTerrainAndHole();
      this.onCourseStateChanged?.();
    }
  }

  getCourse(): ParsedCourse | null {
    return this.course;
  }

  getRawBundle(): RawCourseBundle | null {
    return this.rawBundle;
  }

  getCurrentHole(): HoleSpec | null {
    return this.course?.holes[this.holeIdx] ?? null;
  }

  getHoleIndex(): number {
    return this.holeIdx;
  }

  getScorecard(): HoleScoreEntry[] {
    return this.scorecard;
  }

  getStrokesOnHole(): number {
    return this.strokesOnHole;
  }

  isHoleCompleted(): boolean {
    return this.holeCompleted;
  }

  getGimmeFeet(): number {
    return this.gimmeFeet;
  }

  setGimmeFeet(ft: number): void {
    this.gimmeFeet = ft;
  }

  getRemainingYards(): number {
    const hole = this.getCurrentHole();
    if (!hole) return 0;
    return Math.round(Math.hypot(hole.green.x - this.ballPos.x, hole.green.z - this.ballPos.z) * METERS_TO_YARDS);
  }

  selectHole(index: number): void {
    if (!this.course) return;
    this.holeIdx = Math.max(0, Math.min(this.course.holes.length - 1, index));
    if (!this.mounted) return;
    this.sceneMgr.visualizer.clearTrails();
    this.setupCurrentHole();
    this.onCourseStateChanged?.();
  }

  nextHole(): void {
    if (!this.course) return;
    const next = (this.holeIdx + 1) % this.course.holes.length;
    this.selectHole(next);
  }

  rebuildForQuality(): void {
    if (this.mounted && this.course) {
      this.rebuildTerrainAndHole();
    }
  }

  private rebuildTerrainAndHole(): void {
    if (!this.course) return;
    const root = new THREE.Group();
    this.builtTerrain = buildCourseTerrain(this.course, this.sceneMgr.getQuality());
    root.add(this.builtTerrain.group);

    this.holeObjects = new THREE.Group();
    root.add(this.holeObjects);

    this.sceneMgr.setModeRoot(root);
    this.setupCurrentHole();
  }

  private setupCurrentHole(): void {
    if (!this.course || !this.builtTerrain || !this.holeObjects) return;
    while (this.holeObjects.children.length > 0) {
      const ch = this.holeObjects.children.pop()!;
      this.holeObjects.remove(ch);
      ch.traverse((obj) => {
        const m = obj as THREE.Mesh;
        m.geometry?.dispose();
        const mat = (m as { material?: THREE.Material | THREE.Material[] }).material;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
    }

    const hole = this.course.holes[this.holeIdx];
    const teeY = this.builtTerrain.getHeight(hole.tee.x, hole.tee.z);
    const greenY = this.builtTerrain.getHeight(hole.green.x, hole.green.z);

    this.ballPos = { x: hole.tee.x, y: teeY, z: hole.tee.z };
    this.currentLie = 'tee';
    this.strokesOnHole = 0;
    this.holeCompleted = false;
    this.aimOffsetDeg = 0;

    // Orient tee mat toward first dogleg waypoint or green
    const aimTarget = hole.waypoints.length > 2 ? hole.waypoints[1] : hole.green;
    this.baseAimYawRad = Math.atan2(aimTarget.x - hole.tee.x, -(aimTarget.z - hole.tee.z));

    const teeRig = createTeeMatAndMarkers(0x25c15a);
    teeRig.position.set(hole.tee.x, teeY + 0.02, hole.tee.z);
    teeRig.rotation.y = -this.baseAimYawRad;
    this.holeObjects.add(teeRig);

    this.flag = createFlagstick(0xff5a36, 2.55);
    this.flag.group.position.set(hole.green.x, greenY, hole.green.z);
    this.holeObjects.add(this.flag.group);

    // Subtle aim guide line
    const aimGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(this.ballPos.x, teeY + 0.15, this.ballPos.z),
      new THREE.Vector3(hole.green.x, greenY + 0.15, hole.green.z),
    ]);
    const aimMat = new THREE.LineDashedMaterial({
      color: 0xffffff,
      dashSize: 2.5,
      gapSize: 2.0,
      transparent: true,
      opacity: 0.45,
    });
    this.aimLine = new THREE.Line(aimGeo, aimMat);
    this.aimLine.computeLineDistances();
    this.holeObjects.add(this.aimLine);

    this.updateAimCamera();
    this.sceneMgr.visualizer.setBallPosition(this.ballPos.x, this.ballPos.y, this.ballPos.z);
    const mid = new THREE.Vector3(
      (hole.tee.x + hole.green.x) * 0.5,
      (teeY + greenY) * 0.5,
      (hole.tee.z + hole.green.z) * 0.5,
    );
    this.sceneMgr.centerSunAround(mid);

    this.lastCallout = `Hole ${hole.number} · Par ${hole.par} · ${hole.yardage} yds`;
    this.lastTone = 'green';
  }

  private updateAimCamera(): void {
    const hole = this.getCurrentHole();
    if (!hole || !this.builtTerrain) return;
    const dx = hole.green.x - this.ballPos.x;
    const dz = hole.green.z - this.ballPos.z;
    const targetPt =
      this.strokesOnHole === 0 && hole.waypoints.length > 2 ? hole.waypoints[1] : hole.green;
    this.baseAimYawRad = Math.atan2(targetPt.x - this.ballPos.x, -(targetPt.z - this.ballPos.z));

    const totalYaw = this.baseAimYawRad + (this.aimOffsetDeg * Math.PI) / 180;
    const dist = Math.max(25, Math.hypot(dx, dz));
    const lookTarget = new THREE.Vector3(
      this.ballPos.x + Math.sin(totalYaw) * dist,
      this.builtTerrain.getHeight(hole.green.x, hole.green.z),
      this.ballPos.z - Math.cos(totalYaw) * dist,
    );

    this.sceneMgr.cameraController.setTeeSetup(
      new THREE.Vector3(this.ballPos.x, this.ballPos.y, this.ballPos.z),
      totalYaw,
      lookTarget,
    );

    if (this.aimLine) {
      const attr = this.aimLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      attr.setXYZ(0, this.ballPos.x, this.ballPos.y + 0.14, this.ballPos.z);
      attr.setXYZ(1, lookTarget.x, lookTarget.y + 0.2, lookTarget.z);
      attr.needsUpdate = true;
      this.aimLine.computeLineDistances();
    }
  }

  aimTowardWorldPoint(wx: number, wz: number): void {
    const hole = this.getCurrentHole();
    if (!hole) return;
    const desiredYaw = Math.atan2(wx - this.ballPos.x, -(wz - this.ballPos.z));
    let diff = ((desiredYaw - this.baseAimYawRad) * 180) / Math.PI;
    while (diff > 180) diff -= 360;
    while (diff < -180) diff += 360;
    this.setAimYawOffset(diff);
  }

  renderMinimap(canvas: HTMLCanvasElement): void {
    if (!this.course || !this.builtTerrain) return;
    const hole = this.getCurrentHole();
    if (!hole) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Crop around active hole corridor
    const xs = [this.ballPos.x, hole.tee.x, hole.green.x, ...hole.waypoints.map((p) => p.x)];
    const zs = [this.ballPos.z, hole.tee.z, hole.green.z, ...hole.waypoints.map((p) => p.z)];
    const minX = Math.min(...xs) - 55;
    const maxX = Math.max(...xs) + 55;
    const minZ = Math.min(...zs) - 55;
    const maxZ = Math.max(...zs) + 55;

    const cSpanX = this.course.maxX - this.course.minX;
    const cSpanZ = this.course.maxZ - this.course.minZ;
    const tc = this.builtTerrain.textureCanvas;

    const sx = ((minX - this.course.minX) / cSpanX) * tc.width;
    const sy = ((minZ - this.course.minZ) / cSpanZ) * tc.height;
    const sw = ((maxX - minX) / cSpanX) * tc.width;
    const sh = ((maxZ - minZ) / cSpanZ) * tc.height;

    ctx.fillStyle = '#1b5e30';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(tc, sx, sy, sw, sh, 0, 0, w, h);

    const toCanvas = (px: number, pz: number) => ({
      cx: ((px - minX) / (maxX - minX)) * w,
      cy: ((pz - minZ) / (maxZ - minZ)) * h,
    });

    // Aim line
    const totalYaw = this.baseAimYawRad + (this.aimOffsetDeg * Math.PI) / 180;
    const aimDist = Math.hypot(hole.green.x - this.ballPos.x, hole.green.z - this.ballPos.z);
    const bPt = toCanvas(this.ballPos.x, this.ballPos.z);
    const aPt = toCanvas(
      this.ballPos.x + Math.sin(totalYaw) * aimDist,
      this.ballPos.z - Math.cos(totalYaw) * aimDist,
    );
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(bPt.cx, bPt.cy);
    ctx.lineTo(aPt.cx, aPt.cy);
    ctx.stroke();
    ctx.setLineDash([]);

    // Pin flag dot
    const gPt = toCanvas(hole.green.x, hole.green.z);
    ctx.fillStyle = '#ff5a36';
    ctx.beginPath();
    ctx.arc(gPt.cx, gPt.cy, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Ball dot
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(bPt.cx, bPt.cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0f201a';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Store transform bounds for click-to-aim
    canvas.dataset.bounds = JSON.stringify({ minX, maxX, minZ, maxZ });
  }

  mount(): void {
    this.mounted = true;
    if (this.course) {
      this.rebuildTerrainAndHole();
    }
  }

  unmount(): void {
    this.mounted = false;
    this.builtTerrain = null;
    this.holeObjects = null;
    this.flag = null;
    this.aimLine = null;
  }

  update(_dt: number, elapsedSec: number): void {
    this.flag?.update(elapsedSec, (this.wind.directionDeg * Math.PI) / 180);
  }

  setAimYawOffset(deg: number): void {
    this.aimOffsetDeg = Math.max(-45, Math.min(45, deg));
    this.updateAimCamera();
  }

  getAimYawOffset(): number {
    return this.aimOffsetDeg;
  }

  fireShot(input: ShotInput, players: PlayerState[], activePlayerIdx: number) {
    if (!this.course || !this.builtTerrain) {
      throw new Error('No course loaded');
    }
    const hole = this.course.holes[this.holeIdx];
    if (this.holeCompleted) {
      this.nextHole();
    }

    const totalYaw = this.baseAimYawRad + (this.aimOffsetDeg * Math.PI) / 180;
    const prevLiePos = { ...this.ballPos };

    // Apply lie-based launch penalty slightly in rough/bunker for realistic feel
    const lieAdjustedInput: ShotInput = { ...input };
    if (this.currentLie === 'rough' && input.launchAngleDeg > 5) {
      lieAdjustedInput.ballSpeedMph *= 0.92;
      lieAdjustedInput.spinRateRpm *= 0.78;
    } else if (this.currentLie === 'bunker' && input.launchAngleDeg > 5) {
      lieAdjustedInput.ballSpeedMph *= 0.85;
    }

    const result = simulateShot(lieAdjustedInput, {
      startPos: { ...this.ballPos },
      aimYawRad: totalYaw,
      terrain: this.builtTerrain.terrainQuery,
      wind: this.wind,
      altitudeM: this.course.elevation.minM,
    });

    const player = players[activePlayerIdx];

    return {
      result,
      tracerColorHex: player.colorHex,
      onLanding: () => {
        if (result.inWater) this.sound.playWaterSplash();
      },
      onComplete: () => {
        this.strokesOnHole += 1;
        player.shots += 1;

        if (result.inWater) {
          // +1 penalty stroke and drop at last dry lie
          this.strokesOnHole += 1;
          this.ballPos = { ...prevLiePos };
          this.currentLie = this.builtTerrain!.getSurface(this.ballPos.x, this.ballPos.z);
          this.lastCallout = `Water Hazard! +1 penalty stroke · Replay from ${Math.round(
            Math.hypot(hole.green.x - this.ballPos.x, hole.green.z - this.ballPos.z) * METERS_TO_YARDS,
          )} yds`;
          this.lastTone = 'coral';
        } else {
          this.ballPos = { ...result.finalPoint };
          this.currentLie = result.finalSurface;

          const distToPinM = Math.hypot(
            this.ballPos.x - hole.green.x,
            this.ballPos.z - hole.green.z,
          );
          const distFeet = distToPinM * METERS_TO_YARDS * 3;
          const distYards = Math.round(distToPinM * METERS_TO_YARDS);

          if (distFeet <= this.gimmeFeet) {
            // Hole completed (cup or gimme circle)
            this.holeCompleted = true;
            this.sound.playCupRattle();
            const rel = this.strokesOnHole - hole.par;
            const term =
              this.strokesOnHole === 1
                ? 'HOLE IN ONE!'
                : rel <= -2
                  ? 'EAGLE!'
                  : rel === -1
                    ? 'BIRDIE!'
                    : rel === 0
                      ? 'PAR'
                      : rel === 1
                        ? 'BOGEY'
                        : `+${rel}`;

            // Record scorecard
            const existing = this.scorecard.find((s) => s.holeNumber === hole.number);
            if (existing) existing.strokes = this.strokesOnHole;
            else this.scorecard.push({ holeNumber: hole.number, par: hole.par, strokes: this.strokesOnHole });

            this.lastCallout = `${term} Hole ${hole.number} finished in ${this.strokesOnHole} (${distFeet.toFixed(1)} ft)`;
            this.lastTone = rel <= 0 ? 'gold' : 'blue';
            this.sceneMgr.visualizer.setBallPosition(hole.green.x, this.builtTerrain!.getHeight(hole.green.x, hole.green.z), hole.green.z);
            this.onCourseStateChanged?.();
            return { advancePlayer: false, calloutText: this.lastCallout, calloutTone: this.lastTone };
          }

          this.lastCallout =
            distYards < 25
              ? `${distFeet.toFixed(0)} ft to pin (${this.currentLie.toUpperCase()})`
              : `${distYards} yds left (${this.currentLie.toUpperCase()})`;
          this.lastTone = this.currentLie === 'green' ? 'green' : this.currentLie === 'bunker' ? 'coral' : 'blue';
        }

        this.aimOffsetDeg = 0;
        this.updateAimCamera();
        this.sceneMgr.visualizer.setBallPosition(this.ballPos.x, this.ballPos.y, this.ballPos.z);
        this.onCourseStateChanged?.();
        return { advancePlayer: false, calloutText: this.lastCallout, calloutTone: this.lastTone };
      },
    };
  }

  getStatus(): ModeHUDStatus {
    const hole = this.getCurrentHole();
    if (!this.course || !hole) {
      return {
        title: 'Course Play',
        subtitle: 'Loading course terrain...',
      };
    }
    const remYds = this.getRemainingYards();
    const totalStrokes = this.scorecard.reduce((a, b) => a + b.strokes, 0);
    const totalPar = this.scorecard.reduce((a, b) => a + b.par, 0);
    const rel = totalStrokes - totalPar;
    const relStr = this.scorecard.length === 0 ? 'E' : rel === 0 ? 'E' : rel > 0 ? `+${rel}` : `${rel}`;

    return {
      title: `${this.course.name} · Hole ${hole.number}/${this.course.holes.length}`,
      subtitle: `Par ${hole.par} · ${hole.yardage} yds · Stroke ${this.strokesOnHole + (this.holeCompleted ? 0 : 1)} · Total ${relStr}`,
      distanceYards: remYds,
      par: hole.par,
      elevationText:
        hole.elevDeltaFt === 0
          ? 'Level'
          : `${hole.elevDeltaFt > 0 ? '+' : ''}${hole.elevDeltaFt} ft`,
      lieSurface: this.currentLie.toUpperCase(),
      windText: `${this.wind.speedMph} mph`,
      calloutText: this.lastCallout,
      calloutTone: this.lastTone,
      roundComplete: this.holeCompleted,
    };
  }

  getSuggestedClubId(): string {
    if (this.currentLie === 'green') return 'putter';
    const rem = this.getRemainingYards();
    if (rem <= 78) return 'gw';
    if (rem <= 108) return 'sw';
    if (rem <= 140) return 'pw';
    if (rem <= 156) return '9i';
    if (rem <= 180) return '7i';
    if (rem <= 205) return '5i';
    if (rem <= 248) return '3w';
    return 'driver';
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
    this.scorecard = [];
    this.selectHole(0);
  }
}
