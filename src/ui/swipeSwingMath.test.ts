import { describe, expect, it } from 'vitest';
import { CLUB_PRESETS } from '../physics/types';
import { analyzeSwipeSwing } from './swipeSwingMath';

const SEVEN_IRON = CLUB_PRESETS.find((c) => c.id === '7i')!;

describe('analyzeSwipeSwing', () => {
  it('detects a straight pull-down and crisp flick-up as a pure full shot', () => {
    const res = analyzeSwipeSwing(
      [
        { x: 0, y: 0.36, t: 0 },
        { x: 0, y: 0.62, t: 140 },
        { x: 0, y: 0.82, t: 260 },
        { x: 0, y: 0.50, t: 360 },
        { x: 0, y: 0.12, t: 460 },
      ],
      SEVEN_IRON,
    );
    expect(res).not.toBeNull();
    expect(res!.gestureStyle).toBe('flick');
    expect(res!.qualityTier).toBe('pure');
    expect(res!.powerPct).toBeGreaterThanOrEqual(95);
    expect(res!.powerPct).toBeLessThanOrEqual(106);
    expect(Math.abs(res!.shot.launchDirectionDeg)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(res!.shot.spinAxisDeg)).toBeLessThanOrEqual(3);
  });

  it('scales power down smoothly for a half-backswing touch shot', () => {
    const res = analyzeSwipeSwing(
      [
        { x: 0, y: 0.36, t: 0 },
        { x: 0, y: 0.56, t: 150 },
        { x: 0, y: 0.25, t: 320 },
      ],
      SEVEN_IRON,
    );
    expect(res).not.toBeNull();
    expect(res!.gestureStyle).toBe('flick');
    expect(res!.powerPct).toBeGreaterThanOrEqual(55);
    expect(res!.powerPct).toBeLessThanOrEqual(78);
    expect(res!.shot.ballSpeedMph).toBeLessThan(SEVEN_IRON.ballSpeedMph * 0.85);
  });

  it('maps angled upward flicks to left/right launch directions', () => {
    const rightFlick = analyzeSwipeSwing(
      [
        { x: 0, y: 0.36, t: 0 },
        { x: 0, y: 0.80, t: 200 },
        { x: 0.28, y: 0.16, t: 380 },
      ],
      SEVEN_IRON,
    );
    const leftFlick = analyzeSwipeSwing(
      [
        { x: 0, y: 0.36, t: 0 },
        { x: 0, y: 0.80, t: 200 },
        { x: -0.28, y: 0.16, t: 380 },
      ],
      SEVEN_IRON,
    );
    expect(rightFlick!.shot.launchDirectionDeg).toBeGreaterThan(2);
    expect(leftFlick!.shot.launchDirectionDeg).toBeLessThan(-2);
  });

  it('supports pull-back and release slingshot swings cleanly', () => {
    const res = analyzeSwipeSwing(
      [
        { x: 0, y: 0.36, t: 0 },
        { x: 0.01, y: 0.62, t: 150 },
        { x: 0.02, y: 0.84, t: 320 },
      ],
      SEVEN_IRON,
    );
    expect(res).not.toBeNull();
    expect(res!.gestureStyle).toBe('slingshot');
    expect(res!.powerPct).toBeGreaterThanOrEqual(90);
    expect(res!.qualityTier).toBe('pure');
  });

  it('ignores accidental tiny taps', () => {
    const res = analyzeSwipeSwing(
      [
        { x: 0, y: 0.36, t: 0 },
        { x: 0.01, y: 0.39, t: 60 },
      ],
      SEVEN_IRON,
    );
    expect(res).toBeNull();
  });
});
