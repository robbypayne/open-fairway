import type {
  ShotInput,
  ShotResult,
  ShotSimulationOptions,
  SurfaceType,
  TrajectoryPoint,
  Vec3,
} from './types';

export const METERS_TO_YARDS = 1.0936133;
export const YARDS_TO_METERS = 1 / METERS_TO_YARDS;
export const MPH_TO_MPS = 0.44704;
export const MPS_TO_MPH = 1 / MPH_TO_MPS;

const BALL_MASS_KG = 0.04593;
const BALL_RADIUS_M = 0.021335;
const BALL_AREA_M2 = Math.PI * BALL_RADIUS_M * BALL_RADIUS_M;
const GRAVITY_MPS2 = 9.80665;

interface SurfacePhysics {
  restitution: number;
  tangentialRetention: number;
  rollingFriction: number;
  spinCheckFactor: number;
}

const SURFACE_PHYSICS: Record<SurfaceType, SurfacePhysics> = {
  tee: { restitution: 0.4, tangentialRetention: 0.68, rollingFriction: 0.28, spinCheckFactor: 0.45 },
  fairway: { restitution: 0.4, tangentialRetention: 0.68, rollingFriction: 0.28, spinCheckFactor: 0.45 },
  rough: { restitution: 0.24, tangentialRetention: 0.56, rollingFriction: 0.52, spinCheckFactor: 0.15 },
  green: { restitution: 0.3, tangentialRetention: 0.55, rollingFriction: 0.095, spinCheckFactor: 0.85 },
  bunker: { restitution: 0.08, tangentialRetention: 0.25, rollingFriction: 1.85, spinCheckFactor: 0.05 },
  water: { restitution: 0.0, tangentialRetention: 0.0, rollingFriction: 10.0, spinCheckFactor: 0.0 },
  rock: { restitution: 0.64, tangentialRetention: 0.86, rollingFriction: 0.14, spinCheckFactor: 0.08 },
  cartpath: { restitution: 0.66, tangentialRetention: 0.88, rollingFriction: 0.12, spinCheckFactor: 0.08 },
  target: { restitution: 0.46, tangentialRetention: 0.72, rollingFriction: 0.28, spinCheckFactor: 0.2 },
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function len(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

function normalize(v: Vec3): Vec3 {
  const l = len(v);
  if (l < 1e-9) return { x: 0, y: 1, z: 0 };
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function computeAeroAcceleration(
  vel: Vec3,
  windVec: Vec3,
  spinRpm: number,
  spinAxisRad: number,
  airDensity: number,
): Vec3 {
  const vRel: Vec3 = {
    x: vel.x - windVec.x,
    y: vel.y - windVec.y,
    z: vel.z - windVec.z,
  };
  const speed = len(vRel);
  if (speed < 0.05) {
    return { x: 0, y: -GRAVITY_MPS2, z: 0 };
  }

  const omega = (Math.max(0, spinRpm) * 2 * Math.PI) / 60;
  const spinRatio = (omega * BALL_RADIUS_M) / speed;

  // Dimpled golf ball drag curve (high-Re drag crisis + spin-induced drag)
  const crisisBlend = 1 / (1 + Math.exp(-(speed - 22) * 0.25));
  const cd0 = 0.36 * (1 - crisisBlend) + 0.215 * crisisBlend;
  const cd = cd0 + 0.195 * spinRatio;

  // Saturating Magnus lift coefficient calibrated to TrackMan tour trajectories
  const cl = 0.52 * (1 - Math.exp(-4.0 * spinRatio));

  const q = 0.5 * airDensity * speed * speed * BALL_AREA_M2;
  const dragAccelMag = (q * cd) / BALL_MASS_KG;
  const liftAccelMag = (q * cl) / BALL_MASS_KG;

  const vHat = { x: vRel.x / speed, y: vRel.y / speed, z: vRel.z / speed };

  // Sideways axis pointing to the golfer's right relative to relative velocity
  let sideAxis = cross(vHat, { x: 0, y: 1, z: 0 });
  if (len(sideAxis) < 1e-4) {
    sideAxis = { x: 1, y: 0, z: 0 };
  } else {
    sideAxis = normalize(sideAxis);
  }
  const upPerp = normalize(cross(sideAxis, vHat));

  // spinAxisRad > 0 => fade/slice (+sideAxis); spinAxisRad < 0 => draw/hook (-sideAxis)
  const cosA = Math.cos(spinAxisRad);
  const sinA = Math.sin(spinAxisRad);
  const magnusDir: Vec3 = {
    x: upPerp.x * cosA + sideAxis.x * sinA,
    y: upPerp.y * cosA + sideAxis.y * sinA,
    z: upPerp.z * cosA + sideAxis.z * sinA,
  };

  return {
    x: -dragAccelMag * vHat.x + liftAccelMag * magnusDir.x,
    y: -GRAVITY_MPS2 - dragAccelMag * vHat.y + liftAccelMag * magnusDir.y,
    z: -dragAccelMag * vHat.z + liftAccelMag * magnusDir.z,
  };
}

export function simulateShot(input: ShotInput, options: ShotSimulationOptions): ShotResult {
  const { startPos, aimYawRad, terrain, wind, altitudeM = 0, onSegment } = options;

  const ballSpeedMps = clamp(input.ballSpeedMph, 1, 230) * MPH_TO_MPS;
  const vlaRad = clamp(input.launchAngleDeg, -2, 75) * (Math.PI / 180);
  const hlaRad = clamp(input.launchDirectionDeg, -45, 45) * (Math.PI / 180);
  let spinRpm = clamp(input.spinRateRpm, 0, 16000);
  const spinAxisRad = clamp(input.spinAxisDeg, -65, 65) * (Math.PI / 180);

  const totalYaw = aimYawRad + hlaRad;
  const horizSpeed = ballSpeedMps * Math.cos(vlaRad);

  let pos: Vec3 = { x: startPos.x, y: startPos.y + BALL_RADIUS_M, z: startPos.z };
  let vel: Vec3 = {
    x: Math.sin(totalYaw) * horizSpeed,
    y: Math.sin(vlaRad) * ballSpeedMps,
    z: -Math.cos(totalYaw) * horizSpeed,
  };

  const windSpeedMps = (wind?.speedMph ?? 0) * MPH_TO_MPS;
  const windRad = aimYawRad + (wind?.directionDeg ?? 0) * (Math.PI / 180);
  const windVec: Vec3 = {
    x: Math.sin(windRad) * windSpeedMps,
    y: 0,
    z: -Math.cos(windRad) * windSpeedMps,
  };

  const airDensity = 1.225 * Math.exp(-altitudeM / 8500);
  const dt = 0.005;
  const maxTime = 20.0;

  let t = 0;
  let airborne = input.launchAngleDeg > 3.5 && ballSpeedMps > 8;
  let hasLanded = !airborne;
  let landingPoint: Vec3 = { ...startPos };
  let hangTimeSec = 0;
  let maxY = pos.y;
  let bounces = 0;
  let inWater = false;
  let finalSurface: SurfaceType = terrain(startPos.x, startPos.z).surface;

  const points: TrajectoryPoint[] = [
    { t: 0, x: startPos.x, y: startPos.y, z: startPos.z, airborne },
  ];
  let lastRecordedT = 0;

  const steps = Math.floor(maxTime / dt);
  for (let step = 0; step < steps; step++) {
    const prevPos = { ...pos };

    if (airborne) {
      // RK4 integration in flight
      const a1 = computeAeroAcceleration(vel, windVec, spinRpm, spinAxisRad, airDensity);
      const v2 = { x: vel.x + a1.x * 0.5 * dt, y: vel.y + a1.y * 0.5 * dt, z: vel.z + a1.z * 0.5 * dt };
      const a2 = computeAeroAcceleration(v2, windVec, spinRpm, spinAxisRad, airDensity);
      const v3 = { x: vel.x + a2.x * 0.5 * dt, y: vel.y + a2.y * 0.5 * dt, z: vel.z + a2.z * 0.5 * dt };
      const a3 = computeAeroAcceleration(v3, windVec, spinRpm, spinAxisRad, airDensity);
      const v4 = { x: vel.x + a3.x * dt, y: vel.y + a3.y * dt, z: vel.z + a3.z * dt };
      const a4 = computeAeroAcceleration(v4, windVec, spinRpm, spinAxisRad, airDensity);

      pos = {
        x: pos.x + ((vel.x + 2 * v2.x + 2 * v3.x + v4.x) / 6) * dt,
        y: pos.y + ((vel.y + 2 * v2.y + 2 * v3.y + v4.y) / 6) * dt,
        z: pos.z + ((vel.z + 2 * v2.z + 2 * v3.z + v4.z) / 6) * dt,
      };
      vel = {
        x: vel.x + ((a1.x + 2 * a2.x + 2 * a3.x + a4.x) / 6) * dt,
        y: vel.y + ((a1.y + 2 * a2.y + 2 * a3.y + a4.y) / 6) * dt,
        z: vel.z + ((a1.z + 2 * a2.z + 2 * a3.z + a4.z) / 6) * dt,
      };
      spinRpm *= 1 - 0.045 * dt;
    } else {
      // Slope-aware rolling phase
      const sample = terrain(pos.x, pos.z);
      finalSurface = sample.surface;
      const n = normalize(sample.normal);
      const phys = SURFACE_PHYSICS[sample.surface];

      // Gravity projected onto terrain tangent plane
      const gVec: Vec3 = { x: 0, y: -GRAVITY_MPS2, z: 0 };
      const gDotN = dot(gVec, n);
      const gTangent: Vec3 = {
        x: gVec.x - gDotN * n.x,
        y: gVec.y - gDotN * n.y,
        z: gVec.z - gDotN * n.z,
      };

      const speed = len(vel);
      if (speed < 0.12 && len(gTangent) < phys.rollingFriction * GRAVITY_MPS2 * 0.85) {
        pos.y = sample.height + BALL_RADIUS_M;
        break;
      }

      const vDir = speed > 1e-4 ? { x: vel.x / speed, y: vel.y / speed, z: vel.z / speed } : { x: 0, y: 0, z: 0 };
      const frictionDecel = phys.rollingFriction * GRAVITY_MPS2;

      vel = {
        x: vel.x + (gTangent.x - frictionDecel * vDir.x) * dt,
        y: vel.y + (gTangent.y - frictionDecel * vDir.y) * dt,
        z: vel.z + (gTangent.z - frictionDecel * vDir.z) * dt,
      };

      // Keep velocity tangent to surface
      const vDotN = dot(vel, n);
      vel.x -= vDotN * n.x;
      vel.y -= vDotN * n.y;
      vel.z -= vDotN * n.z;

      pos.x += vel.x * dt;
      pos.y += vel.y * dt;
      pos.z += vel.z * dt;

      const newSample = terrain(pos.x, pos.z);
      pos.y = newSample.height + BALL_RADIUS_M;
      finalSurface = newSample.surface;
      if (newSample.surface === 'water') {
        inWater = true;
        break;
      }
    }

    t += dt;
    if (pos.y > maxY) maxY = pos.y;

    // Optional mid-flight collider (e.g. Range Darts board)
    if (onSegment) {
      const hit = onSegment(prevPos, pos, vel);
      if (hit) {
        pos = { ...hit.point };
        if (!hasLanded) {
          hasLanded = true;
          landingPoint = { ...hit.point };
          hangTimeSec = t;
        }
        if (hit.surfaceOverride) finalSurface = hit.surfaceOverride;
        points.push({ t, x: pos.x, y: pos.y - BALL_RADIUS_M, z: pos.z, airborne: false });
        if (hit.stopSimulation) {
          break;
        }
        if (hit.bounceVelocity) {
          vel = { ...hit.bounceVelocity };
        }
      }
    }

    // Terrain impact detection
    if (airborne) {
      const sample = terrain(pos.x, pos.z);
      if (pos.y - BALL_RADIUS_M <= sample.height && vel.y < 0) {
        // Refine impact point linearly between prevPos and pos
        const prevH = terrain(prevPos.x, prevPos.z).height;
        const dPrev = prevPos.y - BALL_RADIUS_M - prevH;
        const dCurr = pos.y - BALL_RADIUS_M - sample.height;
        const frac = dPrev !== dCurr ? clamp(dPrev / (dPrev - dCurr), 0, 1) : 1;
        pos = {
          x: prevPos.x + (pos.x - prevPos.x) * frac,
          y: sample.height + BALL_RADIUS_M,
          z: prevPos.z + (pos.z - prevPos.z) * frac,
        };

        const impactSample = terrain(pos.x, pos.z);
        pos.y = impactSample.height + BALL_RADIUS_M;
        finalSurface = impactSample.surface;

        if (!hasLanded) {
          hasLanded = true;
          landingPoint = { x: pos.x, y: impactSample.height, z: pos.z };
          hangTimeSec = t;
        }

        if (impactSample.surface === 'water') {
          inWater = true;
          points.push({ t, x: pos.x, y: impactSample.height, z: pos.z, airborne: false });
          break;
        }

        bounces += 1;
        const phys = SURFACE_PHYSICS[impactSample.surface];
        const n = normalize(impactSample.normal);
        const vn = dot(vel, n);
        const vNormal = { x: vn * n.x, y: vn * n.y, z: vn * n.z };
        const vTan = { x: vel.x - vNormal.x, y: vel.y - vNormal.y, z: vel.z - vNormal.z };

        // High backspin scrubs forward tangential velocity on greens & fairways
        const tanSpeed = len(vTan);
        const afterRetention = tanSpeed * phys.tangentialRetention;
        const spinScrub = (spinRpm / 1000) * phys.spinCheckFactor * 0.85;
        const newTanSpeed =
          impactSample.surface === 'green'
            ? Math.max(spinRpm > 8500 ? -0.9 : 0, afterRetention - spinScrub)
            : Math.max(0, afterRetention - spinScrub);
        const tanScale = tanSpeed > 1e-4 ? newTanSpeed / tanSpeed : 0;
        const bounceVn = -vn * phys.restitution;

        vel = {
          x: vTan.x * tanScale + bounceVn * n.x,
          y: vTan.y * tanScale + bounceVn * n.y,
          z: vTan.z * tanScale + bounceVn * n.z,
        };
        spinRpm *= 0.35;

        points.push({ t, x: pos.x, y: impactSample.height, z: pos.z, airborne: false });
        lastRecordedT = t;

        if (Math.abs(bounceVn) < 1.35 || (impactSample.surface === 'bunker' && bounces >= 1)) {
          airborne = false;
          // Project onto tangent plane to begin roll
          const vn2 = dot(vel, n);
          vel.x -= vn2 * n.x;
          vel.y -= vn2 * n.y;
          vel.z -= vn2 * n.z;
          if (impactSample.surface === 'bunker') {
            vel.x *= 0.25;
            vel.y *= 0.25;
            vel.z *= 0.25;
          }
        }
      }
    }

    if (t - lastRecordedT >= 0.02) {
      points.push({
        t,
        x: pos.x,
        y: Math.max(pos.y - BALL_RADIUS_M, terrain(pos.x, pos.z).height),
        z: pos.z,
        airborne,
      });
      lastRecordedT = t;
    }
  }

  const finalGround = terrain(pos.x, pos.z);
  const finalPoint: Vec3 = {
    x: pos.x,
    y: finalGround.height,
    z: pos.z,
  };
  if (points.length === 0 || points[points.length - 1].t < t - 0.001) {
    points.push({ t, x: finalPoint.x, y: finalPoint.y, z: finalPoint.z, airborne: false });
  }

  const aimFwd = { x: Math.sin(aimYawRad), z: -Math.cos(aimYawRad) };
  const aimRight = { x: Math.cos(aimYawRad), z: Math.sin(aimYawRad) };

  const carryDx = landingPoint.x - startPos.x;
  const carryDz = landingPoint.z - startPos.z;
  const carryDistM = Math.hypot(carryDx, carryDz);

  const totalDx = finalPoint.x - startPos.x;
  const totalDz = finalPoint.z - startPos.z;
  const totalDistM = Math.hypot(totalDx, totalDz);
  const offlineM = totalDx * aimRight.x + totalDz * aimRight.z;
  const forwardM = totalDx * aimFwd.x + totalDz * aimFwd.z;

  // Use Euclidean distance for positive downrange shots; preserve negative if somehow behind tee
  const signedTotalM = forwardM >= -1 ? totalDistM : -totalDistM;

  return {
    input,
    carryYards: Math.round(carryDistM * METERS_TO_YARDS * 10) / 10,
    totalYards: Math.round(signedTotalM * METERS_TO_YARDS * 10) / 10,
    apexYards: Math.round(Math.max(0, maxY - startPos.y) * METERS_TO_YARDS * 10) / 10,
    offlineYards: Math.round(offlineM * METERS_TO_YARDS * 10) / 10,
    hangTimeSec: Math.round(hangTimeSec * 100) / 100,
    landingPoint,
    finalPoint,
    finalSurface,
    inWater,
    bounces,
    points,
  };
}
