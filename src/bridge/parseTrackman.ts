import type { ShotInput } from '../physics/types';

export type TrackmanMetricKey =
  | 'ballSpeed'
  | 'launchAngle'
  | 'launchDirection'
  | 'spinRate'
  | 'spinAxis'
  | 'clubSpeed'
  | 'carry';

export const METRIC_LABELS: Record<TrackmanMetricKey, string> = {
  ballSpeed: 'Ball Speed (mph)',
  launchAngle: 'Launch Angle (°)',
  launchDirection: 'Launch Dir (L/R)',
  spinRate: 'Spin Rate (rpm)',
  spinAxis: 'Spin Axis (L/R)',
  clubSpeed: 'Club Speed (mph)',
  carry: 'Carry (yds, opt)',
};

export const CORE_METRIC_KEYS: TrackmanMetricKey[] = [
  'ballSpeed',
  'launchAngle',
  'launchDirection',
  'spinRate',
  'spinAxis',
];

export const ALL_METRIC_KEYS: TrackmanMetricKey[] = [
  'ballSpeed',
  'launchAngle',
  'launchDirection',
  'spinRate',
  'spinAxis',
  'clubSpeed',
  'carry',
];

const BOUNDS: Record<TrackmanMetricKey, [number, number]> = {
  ballSpeed: [5, 225],
  launchAngle: [-5, 65],
  launchDirection: [-45, 45],
  spinRate: [50, 16000],
  spinAxis: [-60, 60],
  clubSpeed: [5, 165],
  carry: [1, 420],
};

function fixNumericConfusions(s: string): string {
  return s
    .replace(/[OoQD]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/[Ss]/g, '5')
    .replace(/[Zz]/g, '2')
    .replace(/[Bb]/g, '8');
}

export function parseTrackmanMetricValue(key: TrackmanMetricKey, rawText: string): number | null {
  if (!rawText) return null;
  let cleaned = rawText.trim().toUpperCase();
  if (!cleaned) return null;

  const isDirectional = key === 'launchDirection' || key === 'spinAxis';
  let dirSign = 0;

  if (isDirectional) {
    // Detect explicit L / R direction markers before stripping non-digits
    if (/(^|[\d\s.])L($|\s)/.test(cleaned) || cleaned.startsWith('L')) {
      dirSign = -1;
    } else if (/(^|[\d\s.])R($|\s)/.test(cleaned) || cleaned.startsWith('R')) {
      dirSign = 1;
    }
  }

  // Strip units and whitespace
  cleaned = cleaned
    .replace(/MPH|RPM|DEG|YDS|YD|FT|°|,/g, '')
    .replace(/\s+/g, '');

  if (isDirectional) {
    cleaned = cleaned.replace(/^[LR]/, '').replace(/[LR]$/, '');
  }

  cleaned = fixNumericConfusions(cleaned);

  // Extract first signed decimal number
  const match = cleaned.match(/[+-]?\d+(?:\.\d+)?/);
  if (!match) return null;

  let val = parseFloat(match[0]);
  if (!Number.isFinite(val)) return null;

  if (isDirectional && dirSign !== 0) {
    val = Math.abs(val) * dirSign;
  }

  // For spinRate, if OCR misread decimal or extra dot like "2.680", catch common comma-as-dot OCR read
  if (key === 'spinRate' && val > 0 && val < 20 && /\d\.\d{3}/.test(cleaned)) {
    val = Math.round(val * 1000);
  }

  const [min, max] = BOUNDS[key];
  if (val < min || val > max) return null;
  return Math.round(val * 100) / 100;
}

export function parseTrackmanReadingMap(
  readings: Partial<Record<TrackmanMetricKey, string>>,
): ShotInput | null {
  const ballSpeed = parseTrackmanMetricValue('ballSpeed', readings.ballSpeed || '');
  const launchAngle = parseTrackmanMetricValue('launchAngle', readings.launchAngle || '');
  const launchDirection = readings.launchDirection
    ? parseTrackmanMetricValue('launchDirection', readings.launchDirection)
    : 0;
  const spinRate = parseTrackmanMetricValue('spinRate', readings.spinRate || '');
  const spinAxis = readings.spinAxis
    ? parseTrackmanMetricValue('spinAxis', readings.spinAxis)
    : 0;

  if (ballSpeed === null || launchAngle === null || spinRate === null) {
    return null;
  }
  if (launchDirection === null || spinAxis === null) {
    return null;
  }

  const clubSpeed = readings.clubSpeed
    ? parseTrackmanMetricValue('clubSpeed', readings.clubSpeed) ?? undefined
    : undefined;
  const carry = readings.carry
    ? parseTrackmanMetricValue('carry', readings.carry) ?? undefined
    : undefined;

  return {
    ballSpeedMph: ballSpeed,
    launchAngleDeg: launchAngle,
    launchDirectionDeg: launchDirection,
    spinRateRpm: Math.round(spinRate),
    spinAxisDeg: spinAxis,
    clubSpeedMph: clubSpeed,
    reportedCarryYards: carry,
  };
}

export function isNewTrackmanShot(prev: ShotInput | null, next: ShotInput): boolean {
  if (!prev) return true;
  if (Math.abs(prev.ballSpeedMph - next.ballSpeedMph) >= 0.3) return true;
  if (Math.abs(prev.launchAngleDeg - next.launchAngleDeg) >= 0.2) return true;
  if (Math.abs(prev.launchDirectionDeg - next.launchDirectionDeg) >= 0.2) return true;
  if (Math.abs(prev.spinRateRpm - next.spinRateRpm) >= 15) return true;
  if (Math.abs(prev.spinAxisDeg - next.spinAxisDeg) >= 0.3) return true;
  return false;
}

export function parseGsproOpenConnectJson(rawJson: string): ShotInput | null {
  try {
    const data = JSON.parse(rawJson) as {
      BallData?: {
        Speed?: number;
        VLA?: number;
        HLA?: number;
        TotalSpin?: number;
        SpinAxis?: number;
        CarryDistance?: number;
      };
      ClubData?: {
        Speed?: number;
      };
    };
    const b = data.BallData;
    if (!b || typeof b.Speed !== 'number' || typeof b.VLA !== 'number' || typeof b.TotalSpin !== 'number') {
      return null;
    }
    return {
      ballSpeedMph: b.Speed,
      launchAngleDeg: b.VLA,
      launchDirectionDeg: typeof b.HLA === 'number' ? b.HLA : 0,
      spinRateRpm: Math.round(b.TotalSpin),
      spinAxisDeg: typeof b.SpinAxis === 'number' ? b.SpinAxis : 0,
      clubSpeedMph: typeof data.ClubData?.Speed === 'number' ? data.ClubData.Speed : undefined,
      reportedCarryYards: typeof b.CarryDistance === 'number' ? b.CarryDistance : undefined,
    };
  } catch {
    return null;
  }
}
