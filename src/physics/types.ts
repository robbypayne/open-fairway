export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type SurfaceType =
  | 'tee'
  | 'fairway'
  | 'rough'
  | 'green'
  | 'bunker'
  | 'water'
  | 'rock'
  | 'cartpath'
  | 'target';

export interface TerrainSample {
  height: number;
  normal: Vec3;
  surface: SurfaceType;
}

export type TerrainQuery = (x: number, z: number) => TerrainSample;

export interface ShotInput {
  /** Ball speed in mph */
  ballSpeedMph: number;
  /** Vertical launch angle in degrees (0 = flat putt, 10-35 = full shots) */
  launchAngleDeg: number;
  /** Horizontal launch direction in degrees relative to aim line (- = left, + = right) */
  launchDirectionDeg: number;
  /** Total spin rate in RPM */
  spinRateRpm: number;
  /** Spin axis tilt in degrees (- = draw/hook left, + = fade/slice right) */
  spinAxisDeg: number;
  /** Optional reported carry from launch monitor (for comparison display) */
  reportedCarryYards?: number;
  /** Optional club speed in mph */
  clubSpeedMph?: number;
  /** Optional club name label */
  clubName?: string;
}

export interface WindConditions {
  speedMph: number;
  /** Direction wind blows TOWARDS in degrees (0 = tailwind away from tee, 90 = blowing right, 180 = headwind) */
  directionDeg: number;
}

export interface FlightSegmentHit {
  point: Vec3;
  stopSimulation: boolean;
  bounceVelocity?: Vec3;
  surfaceOverride?: SurfaceType;
}

export interface ShotSimulationOptions {
  startPos: Vec3;
  /** Aim angle in radians around Y axis (0 = along -Z, positive = clockwise / right towards +X) */
  aimYawRad: number;
  terrain: TerrainQuery;
  wind?: WindConditions;
  /** Course elevation above sea level in meters (affects air density) */
  altitudeM?: number;
  /** Optional mid-flight collision callback (e.g. Range Darts board or range posts) */
  onSegment?: (a: Vec3, b: Vec3, vel: Vec3) => FlightSegmentHit | null;
}

export interface TrajectoryPoint {
  t: number;
  x: number;
  y: number;
  z: number;
  airborne: boolean;
}

export interface ShotResult {
  input: ShotInput;
  carryYards: number;
  totalYards: number;
  apexYards: number;
  /** Signed lateral offset relative to the aim line in yards (- = left, + = right) */
  offlineYards: number;
  hangTimeSec: number;
  landingPoint: Vec3;
  finalPoint: Vec3;
  finalSurface: SurfaceType;
  inWater: boolean;
  bounces: number;
  points: TrajectoryPoint[];
}

export interface ClubPreset {
  id: string;
  name: string;
  shortName: string;
  ballSpeedMph: number;
  launchAngleDeg: number;
  spinRateRpm: number;
  nominalCarryYards: number;
}

export const CLUB_PRESETS: ClubPreset[] = [
  { id: 'driver', name: 'Driver', shortName: 'DR', ballSpeedMph: 167, launchAngleDeg: 10.9, spinRateRpm: 2686, nominalCarryYards: 275 },
  { id: '3w', name: '3-Wood', shortName: '3W', ballSpeedMph: 158, launchAngleDeg: 11.2, spinRateRpm: 3655, nominalCarryYards: 243 },
  { id: '5i', name: '5-Iron', shortName: '5i', ballSpeedMph: 132, launchAngleDeg: 12.1, spinRateRpm: 5361, nominalCarryYards: 194 },
  { id: '7i', name: '7-Iron', shortName: '7i', ballSpeedMph: 120, launchAngleDeg: 16.3, spinRateRpm: 7097, nominalCarryYards: 172 },
  { id: '9i', name: '9-Iron', shortName: '9i', ballSpeedMph: 109, launchAngleDeg: 20.4, spinRateRpm: 8647, nominalCarryYards: 148 },
  { id: 'pw', name: 'Pitching Wedge', shortName: 'PW', ballSpeedMph: 102, launchAngleDeg: 24.2, spinRateRpm: 9304, nominalCarryYards: 136 },
  { id: 'sw', name: '54° Sand Wedge', shortName: '54°', ballSpeedMph: 84, launchAngleDeg: 30.5, spinRateRpm: 10200, nominalCarryYards: 102 },
  { id: 'gw', name: '58° Lob Wedge', shortName: '58°', ballSpeedMph: 68, launchAngleDeg: 34.0, spinRateRpm: 9400, nominalCarryYards: 74 },
  { id: 'putter', name: 'Putter', shortName: 'PT', ballSpeedMph: 14, launchAngleDeg: 2.0, spinRateRpm: 250, nominalCarryYards: 12 },
];
