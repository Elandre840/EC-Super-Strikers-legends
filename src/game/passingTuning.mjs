/**
 * Shared, deterministic, zero-allocation passing, teammate support,
 * and defensive interception helpers (used by both live engine and tests).
 */

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function pointToSegment(px, pz, ax, az, bx, bz) {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  const t = lenSq > 1e-6 ? clamp(((px - ax) * abx + (pz - az) * abz) / lenSq, 0, 1) : 0;
  const cx = ax + abx * t;
  const cz = az + abz * t;
  return { dist: Math.hypot(px - cx, pz - cz), t };
}

/**
 * Continuous lane-obstruction penalty for a single opponent relative to the pass line.
 * Closer blockers in the active middle of the lane penalize more than peripheral grazes.
 */
export function computeLaneObstructionPenalty(oppX, oppZ, passerX, passerZ, recX, recZ) {
  const { dist, t } = pointToSegment(oppX, oppZ, passerX, passerZ, recX, recZ);
  if (t <= 0.12 || t >= 0.90 || dist >= 1.15) return 0;
  const proximity = 1 - dist / 1.15;
  // Slightly stronger penalty when a defender stands close to the passer/mid-lane
  const laneWeight = t < 0.55 ? 1.1 : 0.92;
  return Math.min(0.45, (0.14 + proximity * 0.31) * laneWeight);
}

/**
 * Scores a candidate pass receiver in the intended aim direction while:
 * - strongly favoring directional alignment (including intentional backward aim!)
 * - avoiding teammates behind the intended direction
 * - mildly discouraging bunched <2.2m options when an open teammate is available
 * - weighing lane obstruction smoothly
 */
export function computePassCandidateScore({
  dirX,
  dirZ,
  dx,
  dz,
  dist,
  moveVx,
  moveVz,
  lanePenalty,
}) {
  const safeDist = dist > 0.001 ? dist : 1;
  const dot = (dx * dirX + dz * dirZ) / safeDist;

  // Strongly penalize teammates opposite the intended passing vector
  const behindPenalty = dot < 0 ? 0.55 + Math.abs(dot) * 0.35 : 0;

  // Mild bonus if teammate is moving in rhythm with the aimed direction
  const mSpeed = Math.hypot(moveVx, moveVz);
  const moveBonus = mSpeed > 1.2 ? ((moveVx * dirX + moveVz * dirZ) / mSpeed) * 0.16 : 0;

  // Avoid dumping passes to a teammate glued right next to the passer (<2.2m)
  const crowdPenalty = safeDist < 2.2 ? (2.2 - safeDist) * 0.14 : 0;

  // Gentle distance falloff for very long balls (>12m)
  const longPenalty = Math.max(0, safeDist - 12) * 0.04;

  return dot * 1.45 + moveBonus - behindPenalty - crowdPenalty - longPenalty - Math.min(0.75, lanePenalty);
}

export const PASS_CHARGE_MIN = 0.05;
export const PASS_CHARGE_MAX = 1.0;
export const PASS_CHARGE_RATE = 1.08; // ~0.88s from tap to full charge
export const FIRST_TIME_PASS_BUFFER_TTL = 0.65;

/** Clamp pass charge safely inside [0.05, 1.0]. */
export function clampPassCharge(charge) {
  return clamp(Number.isFinite(charge) ? charge : 0.5, PASS_CHARGE_MIN, PASS_CHARGE_MAX);
}

/**
 * Creates a zero-allocation reusable pass-charge tracker per team.
 * @returns {{ activeType: 'ground' | 'through' | 'lob' | 'lob_through' | null, charge: number, isDriven: boolean, isPassAndGo: boolean, mx: number, mz: number }}
 */
export function createPassChargeState() {
  return {
    activeType: null, // 'ground' | 'through' | 'lob' | 'lob_through' | null
    charge: 0,
    isDriven: false,
    isPassAndGo: false,
    mx: 0,
    mz: 0,
  };
}

/** Resets a pass-charge tracker immediately (safe on pause, cancel, turnover, switch). */
export function resetPassChargeState(state) {
  state.activeType = null;
  state.charge = 0;
  state.isDriven = false;
  state.isPassAndGo = false;
  state.mx = 0;
  state.mz = 0;
  return state;
}

/**
 * Creates a zero-allocation reusable first-time-pass input buffer.
 * @returns {{ active: boolean, passType: 'ground' | 'through' | 'lob' | 'lob_through', charge: number, isDriven: boolean, isPassAndGo: boolean, mx: number, mz: number, ttl: number }}
 */
export function createPassBuffer() {
  return {
    active: false,
    passType: 'ground',
    charge: 0.32,
    isDriven: false,
    isPassAndGo: false,
    mx: 0,
    mz: 0,
    ttl: 0,
  };
}

/** Clears a buffered first-time pass immediately. */
export function clearPassBuffer(buf) {
  buf.active = false;
  buf.passType = 'ground';
  buf.charge = 0;
  buf.isDriven = false;
  buf.isPassAndGo = false;
  buf.mx = 0;
  buf.mz = 0;
  buf.ttl = 0;
  return buf;
}

/** Arms or updates a bounded first-time-pass buffer preserving intended charge & type. */
export function armPassBuffer(buf, {
  passType = 'ground',
  charge = 0.32,
  isDriven = false,
  isPassAndGo = false,
  mx = 0,
  mz = 0,
}) {
  buf.active = true;
  buf.passType = passType;
  buf.charge = clampPassCharge(charge);
  buf.isDriven = Boolean(isDriven);
  buf.isPassAndGo = Boolean(isPassAndGo);
  buf.mx = mx;
  buf.mz = mz;
  buf.ttl = FIRST_TIME_PASS_BUFFER_TTL;
  return buf;
}

/** Ticks down a buffered first-time pass timeout; clears cleanly when expired or invalid. */
export function stepPassBuffer(buf, dt, isValidIncomingPass) {
  if (!buf.active) return false;
  if (!isValidIncomingPass) {
    clearPassBuffer(buf);
    return false;
  }
  buf.ttl -= dt;
  if (buf.ttl <= 0) {
    clearPassBuffer(buf);
    return false;
  }
  return true;
}

/**
 * Smooth progressive pass velocity & loft (mutates `out` to avoid per-frame allocations).
 * Supports:
 * - 'ground': crisp controllable ground pass (~8–25 m/s), scaled by charge & optional driven (RB+A)
 * - 'through': flatter, slightly quicker lead ball into open running space
 * - 'lob': aerial cross / lob pass using gravity=17.5 m/s^2 for realistic cleared flight
 * - 'lob_through': lofted aerial through ball into space ahead of runner
 */
export function computePassTrajectory(
  out,
  dist,
  teamSize,
  passSpeedFactor = 1,
  passType = 'ground',
  charge = 0.5,
  isDriven = false,
) {
  const safeDist = Math.max(0.5, dist);
  const factor = clamp(Number.isFinite(passSpeedFactor) ? passSpeedFactor : 1, 0.94, 1.07);
  const c = clampPassCharge(charge);
  // Charge scales pace gently around neutral 0.50: tap (0.05) = softer, full (1.0) = crisper/longer
  const chargeSpeedScale = 0.80 + c * 0.42;

  if (passType === 'lob' || passType === 'lob_through') {
    const isLoftThrough = passType === 'lob_through';
    const flightScale = 0.88 + c * 0.16;
    const flightTime = clamp((0.46 + safeDist * (isLoftThrough ? 0.036 : 0.042)) * flightScale, 0.46, 1.62);
    const maxAerialSpeed = teamSize === 5 ? 25.5 : 22.5;
    const rawSpeed = safeDist / flightTime;
    out.speed = clamp(rawSpeed * (isLoftThrough ? 1.04 : 1.0) * factor * (0.86 + c * 0.32), 7.2, maxAerialSpeed);
    const gravity = 17.5;
    const rawVy = (0.5 * gravity * flightTime) * (0.72 + c * 0.10);
    out.bvy = clamp(rawVy, 3.6, 9.5);
    out.flightTime = flightTime;
    return out;
  }

  const maxPassSpeed = teamSize === 5 ? (safeDist > 16 || isDriven ? 26.5 : 22.2) : (isDriven ? 23.0 : 20.4);
  let speed;
  if (safeDist <= 6) {
    speed = 8.4 + safeDist * 0.62;
  } else if (safeDist <= 12) {
    speed = 12.12 + (safeDist - 6) * 0.88;
  } else {
    speed = 17.4 + (safeDist - 12) * 0.64;
  }
  if (passType === 'through') {
    speed *= 1.06;
  }
  if (isDriven) {
    speed *= 1.18;
  }
  out.speed = clamp(speed * factor * chargeSpeedScale, 7.6, maxPassSpeed + 0.6);
  const drivenFlat = isDriven ? 0.55 : 1.0;
  out.bvy = (
    safeDist < 10
      ? 0.20 + safeDist * 0.025
      : Math.min(1.42, 0.45 + (safeDist - 10) * 0.062)
  ) * drivenFlat;
  out.flightTime = safeDist / Math.max(1, out.speed);
  return out;
}

/**
 * Computes an intelligent space-leading through-ball target ahead of a teammate's
 * running path while subtly steering clear of nearby defenders (zero allocations).
 * Mutates `out` with { x, z, leadDist, isThroughBall }.
 *
 * @param {{ x: number, z: number, leadDist: number, isThroughBall: boolean }} out
 * @param {{
 *   passerX: number,
 *   passerZ: number,
 *   attackDir?: number,
 *   aimX?: number,
 *   aimZ?: number,
 *   hasAim?: boolean,
 *   receiver: { x: number, z: number, vx?: number, vz?: number },
 *   defenders?: ReadonlyArray<{ x: number, z: number, vx?: number, vz?: number }>,
 *   halfW?: number,
 *   halfH?: number,
 *   isLobbed?: boolean,
 *   charge?: number,
 * }} opts
 */
export function computeThroughBallTarget(out, {
  passerX,
  passerZ,
  attackDir = 1,
  aimX = 0,
  aimZ = 0,
  hasAim = false,
  receiver,
  defenders = [],
  halfW = 25,
  halfH = 15.6,
  isLobbed = false,
  charge = 0.5,
}) {
  const rx = receiver.x;
  const rz = receiver.z;
  const rvx = receiver.vx || 0;
  const rvz = receiver.vz || 0;
  const rSpeed = Math.hypot(rvx, rvz);
  const rawDist = Math.hypot(rx - passerX, rz - passerZ);
  const c = clampPassCharge(charge);

  // Determine natural run vector: receiver's live velocity blended with attacking forward direction
  let runX;
  let runZ;
  if (rSpeed > 1.35) {
    runX = rvx / rSpeed;
    runZ = rvz / rSpeed;
    // Slight forward bias only if receiver isn't explicitly running backward
    if (runX * attackDir > -0.25) {
      runX = runX * 0.80 + attackDir * 0.20;
      const len = Math.hypot(runX, runZ) || 1;
      runX /= len;
      runZ /= len;
    }
  } else if (hasAim) {
    const aLen = Math.hypot(aimX, aimZ) || 1;
    runX = (aimX / aLen) * 0.55 + attackDir * 0.45;
    runZ = (aimZ / aLen) * 0.55;
    const len = Math.hypot(runX, runZ) || 1;
    runX /= len;
    runZ /= len;
  } else {
    runX = attackDir;
    runZ = 0;
  }

  // Lead scales with receiver speed, pass distance, AND pass charge (short/medium/long lead)
  const speedBoost = clamp(rSpeed / 8.5, 0.25, 1.0);
  const distScale = clamp(rawDist / 16.0, 0.35, 1.15);
  const chargeLeadScale = 0.58 + c * 0.84;
  const minLead = isLobbed ? 2.4 : 1.8;
  const maxLead = isLobbed ? 14.5 : 11.2;
  const leadDist = clamp(
    ((isLobbed ? 5.2 : 3.8) + speedBoost * distScale * (isLobbed ? 5.4 : 4.2)) * chargeLeadScale,
    minLead,
    maxLead,
  );

  let tx = rx + runX * leadDist;
  let tz = rz + runZ * leadDist;

  // Gently nudge lateral target away from any defender directly blocking the projected running lane
  for (let i = 0; i < defenders.length; i++) {
    const d = defenders[i];
    if (!d || d.role === 'keeper') continue;
    const seg = pointToSegment(d.x, d.z, passerX, passerZ, tx, tz);
    if (seg.t > 0.2 && seg.t < 0.96 && seg.dist < 2.2) {
      const sideSign = (tz - d.z) >= 0 ? 1 : -1;
      const avoidAmt = (2.2 - seg.dist) * (isLobbed ? 0.35 : 0.72);
      tz += sideSign * avoidAmt;
    }
  }

  // Respect pitch boundaries with safe reception margin
  out.x = clamp(tx, -halfW + 1.25, halfW - 1.25);
  out.z = clamp(tz, -halfH + 1.15, halfH - 1.15);
  out.leadDist = Math.hypot(out.x - rx, out.z - rz);
  out.isThroughBall = true;
  return out;
}

/**
 * Keeps supporting off-ball teammates from clustering too tightly on the ball carrier
 * and shifts them smoothly off an occupied passing lane (mutates `out`).
 */
export function nudgeSupportTarget(
  out,
  targetX,
  targetZ,
  carrierX,
  carrierZ,
  halfW,
  halfH,
) {
  let tx = targetX;
  let tz = targetZ;

  // Keep a healthy minimum triangle spacing from the ball carrier
  const dx = tx - carrierX;
  const dz = tz - carrierZ;
  const d = Math.hypot(dx, dz);
  if (d < 3.1 && d > 0.001) {
    const push = 3.1 - d;
    tx += (dx / d) * push;
    tz += (dz / d) * push;
  }

  out.x = clamp(tx, -halfW + 1.5, halfW - 1.5);
  out.z = clamp(tz, -halfH + 1.25, halfH - 1.25);
  return out;
}

/**
 * Computes realistic defensive interception radius:
 * - Preserves base reach (0.68m 3v3 Street Cage, 0.76m all others)
 * - Shrinks reach when recovering from a missed tackle/slide so timing matters
 * - Slightly trims reach on fast passes passing behind a defender's back
 */
export function getInterceptionEligibilityRadius(
  baseRadius,
  tackleRecoveryTimer,
  ballSpeed,
  bvx,
  bvz,
  defenderFacing,
  defenderVx,
  defenderVz,
) {
  let radius = baseRadius;
  if (tackleRecoveryTimer > 0.15) {
    radius *= 0.78;
  }
  if (ballSpeed > 12) {
    const fx = Math.sin(defenderFacing);
    const fz = Math.cos(defenderFacing);
    const bDirX = bvx / ballSpeed;
    const bDirZ = bvz / ballSpeed;
    // bDir · facing > 0.55 means ball is traveling the same way the defender faces (from behind)
    const fromBehind = bDirX * fx + bDirZ * fz > 0.55;
    const movingAway = (defenderVx * bDirX + defenderVz * bDirZ) > 3.5;
    if (fromBehind && movingAway) {
      radius *= 0.85;
    }
  }
  return radius;
}
