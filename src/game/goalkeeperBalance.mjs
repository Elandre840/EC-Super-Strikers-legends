/** Base save probability for the defending goalkeeper. */
export function getGoalkeeperBaseSaveProbability(difficulty, keeperTeam) {
  if (keeperTeam === 'home') return 0.54;
  if (difficulty === 'rookie') return 0.38;
  if (difficulty === 'legend') return 0.66;
  return 0.50;
}

/** Keep the final save chance inside the engine's established bounds. */
export function clampGoalkeeperSaveProbability(probability) {
  return Math.max(0.12, Math.min(0.90, probability));
}

/** Shared save chance calculation used by the live engine and regression suite. */
export function calculateGoalkeeperSaveProbability({
  difficulty,
  keeperTeam,
  latRatio,
  heightRatio,
  ballSpeed,
  isPointBlank,
}) {
  const baseProb = getGoalkeeperBaseSaveProbability(difficulty, keeperTeam);
  const speedAdjustment = ballSpeed > 15
    ? -Math.max(0, Math.min(1, (ballSpeed - 15) / 19)) * 0.16
    : Math.max(0, Math.min(1, (15 - ballSpeed) / 10)) * 0.08;
  const pointBlankAdjustment = isPointBlank ? -0.18 : 0;

  return clampGoalkeeperSaveProbability(
    baseProb - latRatio * 0.24 - heightRatio * 0.10 + speedAdjustment + pointBlankAdjustment + 0.04,
  );
}

/** Claim a goalkeeper's single save decision for a shot ID. */
export function claimGoalkeeperSaveDecision(keeper, shotId) {
  if (keeper.lastEvalShotId === shotId) return false;
  keeper.lastEvalShotId = shotId;
  return true;
}
