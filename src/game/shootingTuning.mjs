/**
 * Shared, deterministic, zero-allocation shooting, trajectory, curl,
 * and AI shot-selection helpers (used by both live engine and tests).
 */

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const lerp = (a, b, t) => a + (b - a) * t;

/** Clamp shot charge safely inside [0.02, 1.0]. */
export function clampShotCharge(charge) {
  return clamp(Number.isFinite(charge) ? charge : 0.02, 0.02, 1.0);
}

/** Analog directional aiming with small deadzone and subtle neutral bias away from keeper. */
export function computeShotTargetZ(mz, goalHalfWidth, oppKeeperZ = 0, hasKeeper = true, manualAim = false) {
  const aimDeadzone = 0.12;
  if (Math.abs(mz) > aimDeadzone) {
    const clampedMz = clamp(mz, -1, 1);
    const scaled = Math.sign(clampedMz) * ((Math.abs(clampedMz) - aimDeadzone) / (1 - aimDeadzone));
    return scaled * (goalHalfWidth * (manualAim ? 1.42 : 0.89));
  }
  if (manualAim) return 0;
  if (!hasKeeper) return 0;
  return oppKeeperZ > 0 ? -(goalHalfWidth * 0.68) : goalHalfWidth * 0.68;
}

/**
 * Computes progressive shot power & crossbar-safe elevation (mutates `out` for zero allocations).
 * - Low charge / quick taps stay low-driven and responsive
 * - Medium charge rises naturally into the middle band
 * - Full charge carries enough lift to clear the crossbar when the player overhits
 * - Clean forward running momentum grants up to +1.1 m/s natural strike power
 */
export function computeShotTrajectory(out, {
  charge,
  dist,
  teamSize,
  goalHeight,
  shooterVx = 0,
  shooterVz = 0,
  baseDirX = 1,
  baseDirZ = 0,
  shootingPowerMult = 1,
  isChip = false,
  isFinesse = false,
  isPower = false,
}) {
  const c = clampShotCharge(charge);
  const powerBase = teamSize === 5 ? 16.8 : 16.2;
  const powerRange = teamSize === 5 ? 17.2 : 16.5;

  // Modest forward-momentum transfer when running cleanly onto a finish
  const forwardSpeed = Math.max(0, shooterVx * baseDirX + shooterVz * baseDirZ);
  const momentumBonus = clamp((forwardSpeed - 2.0) / 8.0, 0, 1) * 1.1;
  const powerScale = clamp(Number.isFinite(shootingPowerMult) ? shootingPowerMult : 1, 0.94, 1.07);
  const maxPower = (powerBase + powerRange + 1.1) * (isPower ? 1.18 : 1.06);

  if (isChip) {
    // Chipped / lobbed shot: controlled pace with arc tuned to clear a rushing keeper, not sail out
    const chipPower = lerp(12.2, 19.6, c) * powerScale;
    out.power = Math.min(20.8, chipPower + momentumBonus * 0.35);
    const distScale = clamp(dist / 16.0, 0.65, 1.25);
    out.baseLoft = clamp((5.4 + c * 3.1) * distScale * (goalHeight / 2.3), 4.6, 9.6);
    return out;
  }

  const shotTypePowerScale = isPower ? 1.20 : isFinesse ? 0.90 : 1.0;
  out.power = Math.min(maxPower, (powerBase + c * powerRange + momentumBonus) * powerScale * shotTypePowerScale);

  // Smooth close-range dampening so point-blank box finishes don't sail over the bar
  const closeT = clamp((dist - 3.0) / 5.0, 0, 1);
  const closeScale = lerp(0.58, 1.0, closeT * closeT * (3 - 2 * closeT));

  // Low taps stay flat, medium shots rise cleanly, full power stays fierce & controlled beneath the crossbar
  const loftMult = isPower ? 0.94 : 1.0;
  const overhitLift = Math.pow(clamp((c - 0.86) / 0.14, 0, 1), 2) * 1.8;
  const chargeLift = 1.25 + Math.pow(c, 0.88) * 6.35 + overhitLift;
  out.baseLoft = chargeLift * (goalHeight / 2.3) * closeScale * loftMult;
  return out;
}

/** Modest balance-based angular spread (sharp when set & facing goal; mild error off-balance). */
export function computeShotSpread({
  charge,
  facingDot,
  latSpeed,
  playerSpeed,
  isCutBack,
  baseDirZ,
  isPower = false,
  defenderPressure = 0,
  isFirstTime = false,
  shootingSpreadScale = 1,
}) {
  const c = clampShotCharge(charge);
  const facingPenalty = Math.max(0, 1 - facingDot) * 0.024;
  const latPenalty = clamp((latSpeed - 2.0) / 8.5, 0, 1) * 0.026;
  const sprintPenalty = playerSpeed > 8.5 ? 0.008 : 0;
  const turnPenalty = isCutBack ? 0.022 : 0;
  const anglePenalty = Math.max(0, Math.abs(baseDirZ) - 0.35) * 0.020;
  const chargePenalty = c * 0.020 + (isPower ? 0.012 : 0);
  const pressurePenalty = clamp(Number.isFinite(defenderPressure) ? defenderPressure : 0, 0, 1) * 0.022;
  const firstTimePenalty = isFirstTime ? 0.012 : 0;
  const scale = clamp(Number.isFinite(shootingSpreadScale) ? shootingSpreadScale : 1, 0.70, 1.28);
  return Math.min(
    0.084,
    (0.008 + facingPenalty + latPenalty + sprintPenalty + turnPenalty + anglePenalty + chargePenalty + pressurePenalty + firstTimePenalty) * scale,
  );
}

/** Restrained Sprint 2E.2 Magnus spin profiles: low-driven, medium placed, powerful curling. */
export function computeShotSpin({
  charge,
  mz,
  targetZ,
  shooterZ,
  shooterTeam,
  isFinesse = false,
  isChip = false,
  isPower = false,
}) {
  const c = clampShotCharge(charge);
  const aimDeadzone = 0.12;
  let spinMag;
  if (c < 0.30) {
    spinMag = lerp(0.35, 0.70, (c - 0.02) / 0.28);
  } else if (c < 0.68) {
    spinMag = lerp(0.75, 1.45, (c - 0.30) / 0.38);
  } else {
    spinMag = lerp(1.45, 2.25, (c - 0.68) / 0.32);
  }
  if (isChip) spinMag *= 0.25;
  else if (isFinesse) spinMag = Math.min(2.65, spinMag * 1.28);
  else if (isPower) spinMag *= 0.78;
  const cornerSign = Math.abs(targetZ) > 0.15 ? (targetZ > 0 ? -1 : 1) : (shooterZ >= 0 ? 1 : -1);
  const stickBias = Math.abs(mz) > aimDeadzone ? clamp(-mz * 0.20, -0.20, 0.20) : 0;
  return (cornerSign * spinMag + stickBias) * (shooterTeam === 'home' ? 1 : -1);
}

/**
 * Evaluates whether an AI attacker has a realistic, unblocked shooting opportunity
 * and returns balanced charge + aim direction (never unfair laser accuracy).
 */
export function evaluateAIShotOpportunity({
  distToGoal,
  shootRange,
  absDxToGoal,
  isBlocked,
  oppKeeperZ = 0,
  goalHalfWidth = 2.75,
  difficulty = 'regular',
  aimNoise = 0,
}) {
  if (distToGoal >= shootRange || distToGoal <= 0.1) return { allowed: false, charge: 0, aimMz: 0 };
  if (isBlocked) return { allowed: false, charge: 0, aimMz: 0 };

  // Avoid desperate byline shots with almost no visible goal mouth
  const angleCos = absDxToGoal / distToGoal;
  if (angleCos < 0.42 && distToGoal > 4.2) return { allowed: false, charge: 0, aimMz: 0 };

  const distRatio = clamp((distToGoal - 3.0) / Math.max(1, shootRange - 3.0), 0, 1);
  const charge = clamp(0.36 + distRatio * 0.44, 0.34, 0.84);

  // Pick open side opposite keeper with difficulty-scaled variance so Rookie is forgiving
  const openSign = oppKeeperZ >= 0 ? -1 : 1;
  const openBias = difficulty === 'legend' ? 0.68 : difficulty === 'rookie' ? 0.38 : 0.54;
  const spread = difficulty === 'legend' ? 0.28 : difficulty === 'rookie' ? 0.52 : 0.40;
  const aimMz = clamp(openSign * openBias * clamp(goalHalfWidth / 2.75, 0.85, 1.1) + aimNoise * spread, -0.92, 0.92);
  return { allowed: true, charge, aimMz };
}

export const FIRST_TIME_SHOT_BUFFER_TTL = 0.65;

/** Creates a zero-allocation reusable first-time-shot input buffer. */
export function createShotBuffer() {
  return {
    active: false,
    charge: 0,
    ttl: 0,
    isChip: false,
    isFinesse: false,
    isPower: false,
    mx: 0,
    mz: 0,
  };
}

/** Clears a buffered first-time shot immediately. */
export function clearShotBuffer(buf) {
  buf.active = false;
  buf.charge = 0;
  buf.ttl = 0;
  buf.isChip = false;
  buf.isFinesse = false;
  buf.isPower = false;
  buf.mx = 0;
  buf.mz = 0;
  return buf;
}

/** Arms or updates a bounded first-time-shot buffer while a friendly pass is arriving. */
export function armShotBuffer(buf, dt, { isChip = false, isFinesse = false, isPower = false, mx = 0, mz = 0 }) {
  if (!buf.active) {
    buf.active = true;
    buf.charge = 0.34; // crisp default volley/first-time tap
  } else {
    buf.charge = clamp(buf.charge + dt * 1.15, 0.34, 0.90);
  }
  buf.ttl = FIRST_TIME_SHOT_BUFFER_TTL;
  buf.isChip = Boolean(isChip);
  buf.isFinesse = Boolean(isFinesse);
  buf.isPower = Boolean(isPower);
  buf.mx = mx;
  buf.mz = mz;
  return buf;
}

/** Ticks down a buffered shot's timeout; clears cleanly when expired or invalid. */
export function stepShotBuffer(buf, dt, isValidIncomingPass) {
  if (!buf.active) return false;
  if (!isValidIncomingPass) {
    clearShotBuffer(buf);
    return false;
  }
  buf.ttl -= dt;
  if (buf.ttl <= 0) {
    clearShotBuffer(buf);
    return false;
  }
  return true;
}
