const clamp01 = (value) => Math.max(0, Math.min(1, value));

export const SUPER_SHOT_KEEPER_CONTACT_RADIUS = 0.92;
export const SUPER_SHOT_IMPACT_SLOW_MOTION_SECONDS = 0.82;
export const SUPER_SHOT_IMPACT_TIME_SCALE = 0.24;

export function matchesPowerShotGoal(activeShot, scoringTeam, activeShotId) {
  return Boolean(
    activeShot?.active &&
    activeShot.team === scoringTeam &&
    activeShot.shotId > 0 &&
    activeShot.shotId === activeShotId,
  );
}

export function getPowerShotKeeperTargetX(halfW, goalDepth, scoringTeam) {
  const direction = scoringTeam === 'home' ? 1 : -1;
  return direction * (halfW + goalDepth + 0.72);
}

export function getPowerShotImpactProgress(remaining, duration) {
  if (!Number.isFinite(duration) || duration <= 0) return 1;
  const linear = clamp01(1 - remaining / duration);
  return 1 - (1 - linear) ** 3;
}

export function getPowerShotImpactFov(baseFov, zoomAmount) {
  return Math.max(25, baseFov - 17 * clamp01(zoomAmount));
}

export function getSweptKeeperContactT(
  ax, ay, az,
  bx, by, bz,
  keeperX, keeperY, keeperZ,
  radius = SUPER_SHOT_KEEPER_CONTACT_RADIUS,
) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const lenSq = dx * dx + dy * dy + dz * dz;
  const t = lenSq > 1e-8
    ? clamp01(((keeperX - ax) * dx + (keeperY - ay) * dy + (keeperZ - az) * dz) / lenSq)
    : 0;
  const hitX = ax + dx * t - keeperX;
  const hitY = ay + dy * t - keeperY;
  const hitZ = az + dz * t - keeperZ;
  return hitX * hitX + hitY * hitY + hitZ * hitZ <= radius * radius ? t : -1;
}
