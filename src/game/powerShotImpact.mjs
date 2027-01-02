const clamp01 = (value) => Math.max(0, Math.min(1, value));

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
