import { describe, expect, it } from 'vitest';
import {
  isNewTrackmanShot,
  parseGsproOpenConnectJson,
  parseTrackmanMetricValue,
  parseTrackmanReadingMap,
} from './parseTrackman';

describe('parseTrackman', () => {
  it('parses TrackMan L/R directional formats and numeric OCR text', () => {
    expect(parseTrackmanMetricValue('ballSpeed', '164.2 mph')).toBe(164.2);
    expect(parseTrackmanMetricValue('launchAngle', '10.9°')).toBe(10.9);
    expect(parseTrackmanMetricValue('launchDirection', '2.4L')).toBe(-2.4);
    expect(parseTrackmanMetricValue('launchDirection', 'R 3.1')).toBe(3.1);
    expect(parseTrackmanMetricValue('spinRate', '2,680 rpm')).toBe(2680);
    expect(parseTrackmanMetricValue('spinRate', '2.680')).toBe(2680);
    expect(parseTrackmanMetricValue('spinAxis', 'L 8.5')).toBe(-8.5);
    expect(parseTrackmanMetricValue('spinAxis', '11.2R')).toBe(11.2);
  });

  it('rejects out-of-bounds noise and handles OCR character confusions', () => {
    expect(parseTrackmanMetricValue('ballSpeed', '1O4.S')).toBe(104.5);
    expect(parseTrackmanMetricValue('ballSpeed', '999')).toBeNull();
    expect(parseTrackmanMetricValue('launchAngle', '---')).toBeNull();
  });

  it('builds a full ShotInput and deduplicates identical readings', () => {
    const shot1 = parseTrackmanReadingMap({
      ballSpeed: '158.4',
      launchAngle: '12.1',
      launchDirection: '1.5L',
      spinRate: '2,890',
      spinAxis: '4.2R',
      clubSpeed: '108.1',
      carry: '258',
    });
    expect(shot1).not.toBeNull();
    expect(shot1!.ballSpeedMph).toBe(158.4);
    expect(shot1!.launchDirectionDeg).toBe(-1.5);
    expect(shot1!.spinRateRpm).toBe(2890);
    expect(shot1!.spinAxisDeg).toBe(4.2);
    expect(shot1!.reportedCarryYards).toBe(258);

    expect(isNewTrackmanShot(null, shot1!)).toBe(true);
    expect(isNewTrackmanShot(shot1!, { ...shot1! })).toBe(false);
    expect(isNewTrackmanShot(shot1!, { ...shot1!, spinRateRpm: 2940 })).toBe(true);
  });

  it('parses GSPro Open Connect JSON payload', () => {
    const shot = parseGsproOpenConnectJson(
      JSON.stringify({
        BallData: { Speed: 121.5, VLA: 16.2, HLA: -1.4, TotalSpin: 6950, SpinAxis: 3.2 },
        ClubData: { Speed: 88.2 },
      }),
    );
    expect(shot).toEqual({
      ballSpeedMph: 121.5,
      launchAngleDeg: 16.2,
      launchDirectionDeg: -1.4,
      spinRateRpm: 6950,
      spinAxisDeg: 3.2,
      clubSpeedMph: 88.2,
      reportedCarryYards: undefined,
    });
  });
});
