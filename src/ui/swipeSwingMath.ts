import type { ClubPreset, ShotInput } from '../physics/types';

export interface SwipeSample {
  /** Normalized horizontal coordinate centered at 0 (-1 left edge .. +1 right edge) */
  x: number;
  /** Normalized vertical coordinate (0 top target gate .. 1 bottom edge) */
  y: number;
  /** Timestamp in ms */
  t: number;
}

export interface SwipeSwingAnalysis {
  shot: ShotInput;
  gestureStyle: 'flick' | 'slingshot';
  powerPct: number;
  tempoLabel: string;
  shapeLabel: string;
  qualityTier: 'pure' | 'good' | 'wild';
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function formatShapeLabel(hla: number, spinAxis: number): string {
  if (Math.abs(hla) <= 1.2 && Math.abs(spinAxis) <= 3.0) return 'STRAIGHT';
  if (spinAxis <= -4) return Math.abs(hla) > 3 ? 'HOOK' : 'DRAW';
  if (spinAxis >= 4) return Math.abs(hla) > 3 ? 'SLICE' : 'FADE';
  return hla < 0 ? 'PULL' : 'PUSH';
}

export function analyzeSwipeSwing(
  samples: SwipeSample[],
  club: ClubPreset,
  _restY = 0.36,
): SwipeSwingAnalysis | null {
  if (samples.length < 2) return null;

  const start = samples[0];
  let peakIdx = 0;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].y > samples[peakIdx].y) {
      peakIdx = i;
    }
  }
  const peak = samples[peakIdx];
  const last = samples[samples.length - 1];

  const pullDepth = Math.max(0, peak.y - start.y);
  if (pullDepth < 0.08) {
    return null;
  }

  const forwardDist = peak.y - last.y;
  let gestureStyle: 'flick' | 'slingshot';
  let power: number;
  let hla = 0;
  let spinAxis = 0;
  let tempoLabel = 'PURE!';

  if (forwardDist >= 0.14) {
    gestureStyle = 'flick';
    const basePower = clamp(0.42 + (pullDepth / 0.46) * 0.58, 0.38, 1.04);
    const dtSec = Math.max(0.035, (last.t - peak.t) / 1000);
    const upSpeed = forwardDist / dtSec;

    let tempoMult = 1.0;
    if (upSpeed < 1.2) {
      tempoMult = clamp(0.92 + (upSpeed / 1.2) * 0.08, 0.92, 1.0);
    } else if (upSpeed > 5.5) {
      tempoMult = clamp(1.0 + (upSpeed - 5.5) * 0.015, 1.0, 1.05);
    }
    power = clamp(basePower * tempoMult, 0.35, 1.06);

    const rawDeg = (Math.atan2(last.x - peak.x, forwardDist) * 180) / Math.PI;
    if (Math.abs(rawDeg) <= 3.5) {
      hla = rawDeg * 0.15;
    } else {
      const excess = rawDeg - Math.sign(rawDeg) * 3.5;
      hla = clamp(excess * 0.42, -10, 10);
    }

    // Curvature of upward swipe path controls draw/fade spin axis
    const midIdx = Math.floor((peakIdx + samples.length - 1) / 2);
    const mid = samples[midIdx];
    const spanY = Math.max(0.01, peak.y - last.y);
    const tFrac = clamp((peak.y - mid.y) / spanY, 0, 1);
    const lineX = peak.x + (last.x - peak.x) * tFrac;
    const curve = mid.x - lineX;
    if (Math.abs(curve) <= 0.025) {
      spinAxis = 0;
    } else {
      const adjCurve = curve - Math.sign(curve) * 0.025;
      spinAxis = clamp(-adjCurve * 65, -16, 16);
    }

    if (upSpeed > 6.2) tempoLabel = 'FAST';
    else if (upSpeed < 1.1) tempoLabel = 'SMOOTH';
    else if (Math.abs(hla) <= 1.8 && Math.abs(spinAxis) <= 3.5) tempoLabel = 'PURE!';
    else tempoLabel = 'SOLID';
  } else {
    gestureStyle = 'slingshot';
    power = clamp(0.36 + (pullDepth / 0.48) * 0.64, 0.32, 1.05);
    const pullX = peak.x;
    if (Math.abs(pullX) <= 0.08) {
      hla = 0;
      spinAxis = 0;
      tempoLabel = 'PURE!';
    } else {
      const adj = pullX - Math.sign(pullX) * 0.08;
      hla = clamp(-adj * 10, -9, 9);
      spinAxis = clamp(-adj * 16, -14, 14);
      tempoLabel = 'SLINGSHOT';
    }
  }

  const roundedHla = Math.round(hla * 10) / 10;
  const roundedSpinAxis = Math.round(spinAxis * 10) / 10;
  const powerPct = Math.round(power * 100);
  const shapeLabel = formatShapeLabel(roundedHla, roundedSpinAxis);

  const qualityTier: 'pure' | 'good' | 'wild' =
    Math.abs(roundedHla) <= 1.8 && Math.abs(roundedSpinAxis) <= 4
      ? 'pure'
      : Math.abs(roundedHla) <= 5 && Math.abs(roundedSpinAxis) <= 9
        ? 'good'
        : 'wild';

  const shot: ShotInput = {
    ballSpeedMph: Math.round(club.ballSpeedMph * power * 10) / 10,
    launchAngleDeg: club.launchAngleDeg,
    launchDirectionDeg: roundedHla,
    spinRateRpm: Math.round(club.spinRateRpm * (0.88 + 0.12 * power)),
    spinAxisDeg: roundedSpinAxis,
    clubName: club.name,
  };

  return {
    shot,
    gestureStyle,
    powerPct,
    tempoLabel,
    shapeLabel,
    qualityTier,
  };
}
