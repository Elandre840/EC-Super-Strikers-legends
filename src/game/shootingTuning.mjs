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
export function computeShotTargetZ(mz, goalHalfWidth, oppKeeperZ = 0, hasKeeper = true) {
  const aimDeadzone = 0.12;
  if (Math.abs(mz) > aimDeadzone) {
    const clampedMz = clamp(mz, -1, 1);
    const scaled = Math.sign(clampedMz) * ((Math.abs(clampedMz) - aimDeadzone) / (1 - aimDeadzone));
    return scaled * (goalHalfWidth * 0.80);
  }
  if (!hasKeeper) return 0;
  return oppKeeperZ > 0 ? -(goalHalfWidth * 0.58) : goalHalfWidth * 0.58;
}

/**
 * Computes progressive shot power & crossbar-safe elevation (mutates `out` for zero allocations).
 * - Low charge / quick taps stay low-driven and responsive
 * - Medium charge rises naturally into the middle band
 * - Full charge rockets stay fierce and on-frame without ballooning over the crossbar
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
}) {
  const c = clampShotCharge(charge);
  const powerBase = teamSize === 5 ? 16.8 : 16.2;
  const powerRange = teamSize === 5 ? 17.2 : 16.5;

  // Modest forward-momentum transfer when running cleanly onto a finish
  const forwardSpeed = Math.max(0, shooterVx * baseDirX + shooterVz * baseDirZ);
  const momentumBonus = clamp((forwardSpeed - 2.0) / 8.0, 0, 1) * 1.1;
  const maxPower = powerBase + powerRange + 1.1;
  out.power = Math.min(maxPower, powerBase + c * powerRange + momentumBonus);

  // Smooth close-range dampening so point-blank box finishes don't sail over the bar
  const closeT = clamp((dist - 3.0) / 5.0, 0, 1);
  const closeScale = lerp(0.58, 1.0, closeT * closeT * (3 - 2 * closeT));

  // Low taps stay flat, medium shots rise cleanly, full power stays fierce & controlled beneath the crossbar
  out.baseLoft = (1.25 + Math.pow(c, 0.88) * 6.00) * (goalHeight / 2.3) * closeScale;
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
}) {
  const c = clampShotCharge(charge);
  const facingPenalty = Math.max(0, 1 - facingDot) * 0.024;
  const latPenalty = clamp((latSpeed - 2.0) / 8.5, 0, 1) * 0.026;
  const sprintPenalty = playerSpeed > 8.5 ? 0.008 : 0;
  const turnPenalty = isCutBack ? 0.022 : 0;
  const anglePenalty = Math.max(0, Math.abs(baseDirZ) - 0.35) * 0.020;
  const chargePenalty = c * 0.010;
  return Math.min(
    0.084,
    0.008 + facingPenalty + latPenalty + sprintPenalty + turnPenalty + anglePenalty + chargePenalty,
  );
}

/** Restrained Sprint 2E.2 Magnus spin profiles: low-driven, medium placed, powerful curling. */
export function computeShotSpin({
  charge,
  mz,
  targetZ,
  shooterZ,
  shooterTeam,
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
