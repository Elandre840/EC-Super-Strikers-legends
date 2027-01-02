const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;

/** Base save probability for the defending goalkeeper. */
export function getGoalkeeperBaseSaveProbability(difficulty, keeperTeam, isLocalVersus = false) {
  if (isLocalVersus) return 0.48;
  if (keeperTeam === 'home') return 0.49;
  if (difficulty === 'rookie') return 0.36;
  if (difficulty === 'legend') return 0.60;
  return 0.48;
}

/** Keep the final save chance inside realistic bounds (hard corner rockets can truly beat keepers). */
export function clampGoalkeeperSaveProbability(probability) {
  return Math.max(0.06, Math.min(0.86, probability));
}

/** Shared save chance calculation used by the live engine and regression suite. */
export function calculateGoalkeeperSaveProbability({
  difficulty,
  keeperTeam,
  latRatio,
  heightRatio,
  ballSpeed,
  isPointBlank,
  isLocalVersus = false,
  isRecovering = false,
  shotDistance = 12,
}) {
  const baseProb = getGoalkeeperBaseSaveProbability(difficulty, keeperTeam, isLocalVersus);
  const speedAdjustment = ballSpeed > 15
    ? -Math.max(0, Math.min(1, (ballSpeed - 15) / 19)) * 0.20
    : Math.max(0, Math.min(1, (15 - ballSpeed) / 10)) * 0.08;
  const pointBlankAdjustment = isPointBlank ? -0.18 : 0;
  // Subtle reaction-time bonus on long-range efforts vs slight squeeze on close shots
  const distanceAdjustment = shotDistance > 17
    ? Math.min(0.05, ((shotDistance - 17) / 12) * 0.05)
    : shotDistance < 7
      ? -Math.min(0.05, ((7 - shotDistance) / 5) * 0.05)
      : 0;
  // Mid-recovery keepers can still attempt rebounds but with reduced readiness
  const recoveryAdjustment = isRecovering ? -0.14 : 0;

  return clampGoalkeeperSaveProbability(
    baseProb
      - latRatio * 0.44
      - heightRatio * 0.18
      + speedAdjustment
      + pointBlankAdjustment
      + distanceAdjustment
      + recoveryAdjustment,
  );
}

/** Claim a goalkeeper's single save decision for a shot ID. */
export function claimGoalkeeperSaveDecision(keeper, shotId) {
  if (keeper.lastEvalShotId === shotId) return false;
  keeper.lastEvalShotId = shotId;
  return true;
}

/**
 * Computes intelligent angle-bisector goalkeeper positioning with near-post security,
 * far-post awareness, and cautious 1v1 angle narrowing (zero allocations).
 */
export function computeGoalkeeperPositionTarget(out, {
  ownGoalX,
  attackDir,
  goalHalfWidth,
  ballX,
  ballZ,
  ballVx = 0,
  ballVz = 0,
  opponentHasBall = false,
  difficulty = 'regular',
  isLocalVersus = false,
  isBigPitch = false,
}) {
  const maxGkZ = goalHalfWidth - 0.42;
  const relX = Math.max(0.6, (ballX - ownGoalX) * attackDir);
  const ballDist = Math.hypot(relX, ballZ);

  // Angle bisector from ball to both goalposts naturally anchors near-post coverage
  // without leaving the far post wide open.
  const angLeft = Math.atan2(-goalHalfWidth - ballZ, relX);
  const angRight = Math.atan2(goalHalfWidth - ballZ, relX);
  const bisectorAngle = (angLeft + angRight) * 0.5;

  // Difficulty tunes positioning sharpness (strictly symmetric in Local Versus)
  const tightness = isLocalVersus
    ? 0.88
    : difficulty === 'legend'
      ? 0.96
      : difficulty === 'rookie'
        ? 0.78
        : 0.88;

  // Depth off the goal line: cautious 1v1 angle narrowing only when threat is inside the lane
  const threatRange = isBigPitch ? 13.0 : 10.5;
  const wideFactor = clamp(Math.abs(ballZ) / (goalHalfWidth * 2.2), 0, 1);
  const closingVel = -(ballVx * attackDir);
  const isClosingThreat =
    opponentHasBall &&
    relX > 1.2 &&
    ballDist < threatRange &&
    wideFactor < 0.88 &&
    (closingVel > -1.0 || ballDist < threatRange * 0.65);

  const baseDepth = isBigPitch ? 1.25 : 1.15;
  const maxOneOnOneDepth = isBigPitch ? 2.65 : 2.25;
  let depthOffset = baseDepth;
  if (isClosingThreat) {
    const closeness = clamp(1 - (ballDist - 3.8) / (threatRange - 3.8), 0, 1);
    const angleConfidence = 1 - wideFactor * 0.48;
    const diffDepthScale = isLocalVersus ? 0.92 : difficulty === 'legend' ? 1.0 : difficulty === 'rookie' ? 0.72 : 0.92;
    depthOffset = lerp(baseDepth, maxOneOnOneDepth, closeness * angleConfidence * diffDepthScale);
  } else if (ballDist > threatRange * 1.45) {
    // Drop slightly deeper when ball is far away so keeper covers chips & counters safely
    depthOffset = lerp(baseDepth, 0.95, clamp((ballDist - threatRange * 1.45) / 14, 0, 1));
  }

  depthOffset = clamp(depthOffset, 0.85, 2.85);

  // Lateral position along the bisector ray at `depthOffset`, plus small near-post favor on sharp angles
  const bisectorZ = ballZ + Math.tan(bisectorAngle) * Math.max(0.2, relX - depthOffset);
  const wideBias = Math.sign(ballZ) * wideFactor * 0.24;
  // Blend gently away from the goalposts for extreme corner angles while staying goal-side
  const rawTargetZ = (bisectorZ + wideBias) * tightness;

  out.targetX = ownGoalX + attackDir * depthOffset;
  out.targetZ = clamp(rawTargetZ, -maxGkZ, maxGkZ);
  out.isOneOnOne = isClosingThreat;
  out.depthOffset = depthOffset;
  return out;
}

/**
 * Classifies incoming save/lunge geometry into a context-sensitive goalkeeper dive type.
 */
export function classifyGoalkeeperDive(diveDir, diveHeight, isPointBlank, latRatio) {
  if (diveDir === 0 || latRatio < 0.22 || (isPointBlank && latRatio < 0.36)) {
    return 'block_stand';
  }
  const side = diveDir < 0 ? 'right' : 'left';
  if (diveHeight < 0.34) return `dive_low_${side}`;
  if (diveHeight >= 0.68) return `dive_high_${side}`;
  return `dive_mid_${side}`;
}

/**
 * Computes natural post-save parry deflection velocity directed forward & away from danger
 * (zero allocations, deterministic).
 */
export function computeSaveDeflection(out, {
  attackDir,
  hitZ,
  keeperZ,
  diveHeight,
  ballSpeed,
  latRatio,
  isPointBlank,
}) {
  const dz = hitZ - keeperZ;
  const outSign = Math.abs(dz) > 0.08 ? Math.sign(dz) : (hitZ >= 0 ? 1 : -1);
  const powerRatio = clamp((ballSpeed - 8) / 24, 0, 1);

  // Strong shots rebound harder; controlled stops push wider toward the touchline out of danger
  const forwardClear = lerp(3.4, 8.8, powerRatio) * (isPointBlank ? 0.85 : 1.0);
  const lateralParry = lerp(4.8, 7.8, clamp(latRatio * 0.7 + powerRatio * 0.3, 0, 1));
  const liftY = diveHeight < 0.28
    ? lerp(0.65, 1.25, powerRatio)
    : lerp(1.55, 2.95, clamp(diveHeight * 0.7 + powerRatio * 0.3, 0, 1));

  out.vx = attackDir * forwardClear;
  out.vz = outSign * lateralParry;
  out.vy = liftY;
  return out;
}

/**
 * Recovery duration (seconds) after completing a dive or block:
 * - Standing/reaction blocks recover briskly
 * - Full-extension corner dives require longer landing & push-up recovery
 */
export function getGoalkeeperRecoveryDuration(diveType, latRatio) {
  if (diveType === 'block_stand' || diveType === 'none') {
    return 0.16;
  }
  const ext = clamp(latRatio, 0, 1);
  if (diveType.startsWith('dive_high_')) {
    return lerp(0.32, 0.44, ext);
  }
  return lerp(0.24, 0.36, ext);
}
