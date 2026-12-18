import { describe, expect, it } from 'vitest';
import { simulateShot, YARDS_TO_METERS } from './golfPhysics';
import type { SurfaceType, TerrainQuery } from './types';

function makeFlatTerrain(surface: SurfaceType = 'fairway', height = 0): TerrainQuery {
  return () => ({
    height,
    normal: { x: 0, y: 1, z: 0 },
    surface,
  });
}

describe('golfPhysics', () => {
  it('simulates realistic Tour Driver carry and roll on flat fairway', () => {
    const res = simulateShot(
      {
        ballSpeedMph: 167,
        launchAngleDeg: 10.9,
        launchDirectionDeg: 0,
        spinRateRpm: 2686,
        spinAxisDeg: 0,
      },
      {
        startPos: { x: 0, y: 0, z: 0 },
        aimYawRad: 0,
        terrain: makeFlatTerrain('fairway'),
      },
    );
    expect(res.carryYards).toBeGreaterThanOrEqual(260);
    expect(res.carryYards).toBeLessThanOrEqual(290);
    expect(res.totalYards).toBeGreaterThan(res.carryYards + 12);
    expect(res.totalYards).toBeLessThanOrEqual(325);
    expect(res.apexYards).toBeGreaterThanOrEqual(26);
    expect(res.apexYards).toBeLessThanOrEqual(42);
    expect(Math.abs(res.offlineYards)).toBeLessThan(1.0);
  });

  it('simulates realistic 7-Iron and Pitching Wedge trajectories', () => {
    const sevenIron = simulateShot(
      {
        ballSpeedMph: 120,
        launchAngleDeg: 16.3,
        launchDirectionDeg: 0,
        spinRateRpm: 7097,
        spinAxisDeg: 0,
      },
      {
        startPos: { x: 0, y: 0, z: 0 },
        aimYawRad: 0,
        terrain: makeFlatTerrain('green'),
      },
    );
    expect(sevenIron.carryYards).toBeGreaterThanOrEqual(160);
    expect(sevenIron.carryYards).toBeLessThanOrEqual(185);

    const pw = simulateShot(
      {
        ballSpeedMph: 102,
        launchAngleDeg: 24.2,
        launchDirectionDeg: 0,
        spinRateRpm: 9304,
        spinAxisDeg: 0,
      },
      {
        startPos: { x: 0, y: 0, z: 0 },
        aimYawRad: 0,
        terrain: makeFlatTerrain('green'),
      },
    );
    expect(pw.carryYards).toBeGreaterThanOrEqual(125);
    expect(pw.carryYards).toBeLessThanOrEqual(148);
    expect(pw.totalYards - pw.carryYards).toBeLessThan(14);
  });

  it('curves draw shots left (-) and fade shots right (+)', () => {
    const draw = simulateShot(
      {
        ballSpeedMph: 155,
        launchAngleDeg: 12,
        launchDirectionDeg: 0,
        spinRateRpm: 2900,
        spinAxisDeg: -14,
      },
      {
        startPos: { x: 0, y: 0, z: 0 },
        aimYawRad: 0,
        terrain: makeFlatTerrain('fairway'),
      },
    );
    const fade = simulateShot(
      {
        ballSpeedMph: 155,
        launchAngleDeg: 12,
        launchDirectionDeg: 0,
        spinRateRpm: 2900,
        spinAxisDeg: 14,
      },
      {
        startPos: { x: 0, y: 0, z: 0 },
        aimYawRad: 0,
        terrain: makeFlatTerrain('fairway'),
      },
    );

    expect(draw.offlineYards).toBeLessThan(-8);
    expect(fade.offlineYards).toBeGreaterThan(8);
  });

  it('stops dead in water and dampens heavily in bunkers', () => {
    const waterTerrain: TerrainQuery = (_x, z) => ({
      height: 0,
      normal: { x: 0, y: 1, z: 0 },
      surface: -z > 100 * YARDS_TO_METERS ? 'water' : 'fairway',
    });

    const splash = simulateShot(
      {
        ballSpeedMph: 115,
        launchAngleDeg: 18,
        launchDirectionDeg: 0,
        spinRateRpm: 6500,
        spinAxisDeg: 0,
      },
      {
        startPos: { x: 0, y: 0, z: 0 },
        aimYawRad: 0,
        terrain: waterTerrain,
      },
    );
    expect(splash.inWater).toBe(true);
    expect(splash.finalSurface).toBe('water');
    expect(splash.totalYards).toBeCloseTo(splash.carryYards, 0);

    const bunker = simulateShot(
      {
        ballSpeedMph: 115,
        launchAngleDeg: 18,
        launchDirectionDeg: 0,
        spinRateRpm: 6500,
        spinAxisDeg: 0,
      },
      {
        startPos: { x: 0, y: 0, z: 0 },
        aimYawRad: 0,
        terrain: makeFlatTerrain('bunker'),
      },
    );
    expect(bunker.inWater).toBe(false);
    expect(bunker.totalYards - bunker.carryYards).toBeLessThan(3);
  });

  it('carries farther downhill than uphill', () => {
    const downhill = simulateShot(
      { ballSpeedMph: 120, launchAngleDeg: 16, launchDirectionDeg: 0, spinRateRpm: 7000, spinAxisDeg: 0 },
      {
        startPos: { x: 0, y: 0, z: 0 },
        aimYawRad: 0,
        terrain: (_x, z) => ({
          height: z * 0.12, // -z goes down (-0.12 per meter)
          normal: { x: 0, y: 0.992, z: -0.12 },
          surface: 'fairway',
        }),
      },
    );
    const uphill = simulateShot(
      { ballSpeedMph: 120, launchAngleDeg: 16, launchDirectionDeg: 0, spinRateRpm: 7000, spinAxisDeg: 0 },
      {
        startPos: { x: 0, y: 0, z: 0 },
        aimYawRad: 0,
        terrain: (_x, z) => ({
          height: -z * 0.12, // -z goes up (+0.12 per meter)
          normal: { x: 0, y: 0.992, z: 0.12 },
          surface: 'fairway',
        }),
      },
    );
    expect(downhill.carryYards).toBeGreaterThan(uphill.carryYards + 20);
  });
});
