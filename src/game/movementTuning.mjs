/** Direction disagreement between current velocity and requested movement, from 0 to 1. */
export function getTurnSeverity(vx, vz, targetX, targetZ) {
  const velocityMag = Math.hypot(vx, vz);
  const targetMag = Math.hypot(targetX, targetZ);
  if (velocityMag < 1.2 || targetMag < 0.05) return 0;
  const directionDot = (vx * targetX + vz * targetZ) / (velocityMag * targetMag);
  return Math.max(0, Math.min(1, (1 - Math.max(-1, Math.min(1, directionDot))) * 0.5));
}

/** Radial stick response used by the current Xbox mapping. */
export function getAnalogInputComponent(axis, magnitude, deadzone = 0.14) {
  if (magnitude <= deadzone) return 0;
  const scaled = Math.min(1, (magnitude - deadzone) / (1 - deadzone));
  return (axis / magnitude) * scaled;
}

/** Preserve analog magnitude while normalizing keyboard/touch diagonals above unit length. */
export function getNormalizedMovementComponent(axis, magnitude) {
  return magnitude > 1 ? axis / magnitude : axis;
}

/** Convert an analog component to its target velocity without removing low-stick precision. */
export function getMovementVelocityComponent(axis, magnitude, speed) {
  return getNormalizedMovementComponent(axis, magnitude) * speed;
}

/** Existing movement modifiers with the refined sprint pace and turn cost. */
export function getControlledMoveSpeed(
  baseSpeed,
  isSprinting,
  hasBall,
  recoveryMult,
  jockeyMult,
  receptionSpeedCap,
  turnSeverity,
  agilityMult = 1,
) {
  const sprintMult = isSprinting ? 1.36 : 1;
  // Higher agility trims sprint turn penalty modestly; lower agility keeps slightly heavier turns
  const clampedTurn = Math.max(0, Math.min(1, turnSeverity));
  const turnPenalty = 0.08 * Math.max(0.65, Math.min(1.25, 2 - agilityMult));
  const sprintTurnMult = isSprinting ? 1 - clampedTurn * turnPenalty : 1;
  return baseSpeed * sprintMult * recoveryMult * jockeyMult * receptionSpeedCap * sprintTurnMult * (hasBall ? 0.92 : 1);
}

/** Acceleration constants; receiving and jockeying retain their previous responsive values. */
export function getMovementAccelerationLambda(
  isAI,
  isJockeying,
  isPassReceiver,
  isSprinting,
  hasBall,
  isRecovering,
  isReversing,
  turnSeverity,
  accelMult = 1,
  agilityMult = 1,
) {
  const turnScale = Math.max(0.70, Math.min(1.25, 2 - agilityMult));
  if (!isAI && (isJockeying || isPassReceiver)) {
    return (isReversing ? 21 : 17) * (isRecovering ? 0.58 : 1) * accelMult;
  }
  if (isAI) {
    const base = (isRecovering ? 7 : 12) * accelMult;
    return isPassReceiver ? base : base * (1 - Math.max(0, Math.min(1, turnSeverity)) * 0.12 * turnScale);
  }

  let lambda = (isSprinting ? 10.5 : hasBall ? 12.5 : 13.2) * accelMult;
  if (isRecovering) lambda *= 0.58;
  lambda *= 1 - Math.max(0, Math.min(1, turnSeverity)) * 0.25 * turnScale;
  return lambda;
}

/** Natural but controlled neutral-stick slowdown; preserve defensive and reception response. */
export function getMovementDecelerationLambda(isAI, isJockeying, isPassReceiver, hasBall) {
  if (isAI) return 12;
  if (isJockeying || isPassReceiver) return 15;
  return hasBall ? 11.5 : 12;
}

/** Frame-rate independent velocity approach, equivalent to Three.js MathUtils.damp. */
export function dampMovementVelocity(current, target, lambda, dt) {
  return target + (current - target) * Math.exp(-lambda * dt);
}

/** Existing dribble rhythm, with a small sprint lead increase and close cut-back touch. */
export function getDribbleLead(speed, isStreet, isCutBack) {
  const runRef = 7.35;
  const sprintRef = 10.0;
  const maxSprintLead = isStreet ? 0.76 : 0.86;
  let lead;
  if (speed <= runRef) {
    const t = Math.max(0, Math.min(1, speed / runRef));
    lead = 0.48 + (0.58 - 0.48) * t;
  } else {
    const t = Math.max(0, Math.min(1, (speed - runRef) / (sprintRef - runRef)));
    lead = 0.58 + (maxSprintLead - 0.58) * t;
  }
  return isCutBack ? Math.max(0.38, lead - 0.08) : lead;
}

export function getDribbleTetherLambda(speed, dribbleMult = 1) {
  if (speed <= 7.35) {
    const t = Math.max(0, Math.min(1, speed / 7.35));
    return (17.5 + (14.0 - 17.5) * t) * dribbleMult;
  }
  const t = Math.max(0, Math.min(1, (speed - 7.35) / (10.0 - 7.35)));
  return (14.0 + (10.5 - 14.0) * t) * dribbleMult;
}

/**
 * Velocity feed-forward keeps the ball riding ahead of the player's stride during sprints
 * while dropping during cut-backs and first-touch cushions so inertia reads naturally.
 */
export function getDribbleFeedForward(isCutBack, isFirstTouch) {
  if (isFirstTouch) return 0;
  if (isCutBack) return 0.35;
  return 0.90;
}

/**
 * Deterministic, zero-allocation first-touch calculation (mutates `out`).
 * Fixes the inverted facing-angle check so players squared up to an incoming pass
 * cushion it cleanly instead of knocking it back away from themselves.
 */
export function computeFirstTouch(
  out,
  bvx,
  bvz,
  by,
  playerVx,
  playerVz,
  playerFacing,
  ballControlScale = 1,
) {
  const inSpeed = Math.hypot(bvx, bvz);
  if (inSpeed <= 4.2) {
    out.offX = 0;
    out.offZ = 0;
    out.duration = 0;
    out.cushionDist = 0;
    out.isDifficult = false;
    return out;
  }

  const fx = Math.sin(playerFacing);
  const fz = Math.cos(playerFacing);
  const ballDirX = bvx / inSpeed;
  const ballDirZ = bvz / inSpeed;
  const pSpeed = Math.hypot(playerVx, playerVz);
  const moveDirX = pSpeed > 1.2 ? playerVx / pSpeed : fx;
  const moveDirZ = pSpeed > 1.2 ? playerVz / pSpeed : fz;

  // Facingdot < -0.35 means chest faces the incoming ball (clean open trap).
  const facingDot = ballDirX * fx + ballDirZ * fz;
  // Stride dot > 0.35 means moving in stride with the ball (clean through-ball reception).
  const strideDot = ballDirX * moveDirX + ballDirZ * moveDirZ;
  const isCleanFaceOn = facingDot < -0.35;
  const isCleanInStride = pSpeed > 1.2 && strideDot > 0.35;
  const isAwkwardAngle =
    !isCleanFaceOn && !isCleanInStride && (pSpeed > 2.2 ? strideDot < -0.25 : Math.abs(facingDot) < 0.35);

  const isDifficult = by > 0.65 || inSpeed > 15.5 || isAwkwardAngle;

  let cushionDist;
  if (isDifficult) {
    cushionDist = Math.max(
      0.62,
      Math.min(0.96, 0.62 + Math.max(0, inSpeed - 12) * 0.022 + (by > 0.65 ? 0.08 : 0)),
    );
  } else if (inSpeed <= 12) {
    // Ordinary passes stay tight and responsive
    cushionDist = Math.max(0.36, Math.min(0.50, 0.36 + ((inSpeed - 4.2) / 7.8) * 0.14));
  } else {
    // Faster clean passes push slightly farther ahead without feeling out of control
    cushionDist = Math.max(0.50, Math.min(0.72, 0.50 + ((inSpeed - 12) / 11) * 0.22));
  }

  const duration = Math.max(
    0.11,
    Math.min(0.28, 0.11 + (inSpeed - 4.2) * 0.0075 + (isDifficult ? 0.025 : 0)),
  );

  let dirX = moveDirX;
  let dirZ = moveDirZ;
  if (isDifficult) {
    // Keep agency on mobile: blend player direction slightly above incoming momentum
    dirX = ballDirX * 0.45 + moveDirX * 0.55;
    dirZ = ballDirZ * 0.45 + moveDirZ * 0.55;
  } else if (inSpeed > 10 && !isCleanFaceOn) {
    // Subtle momentum carry on faster moving traps
    dirX = ballDirX * 0.14 + moveDirX * 0.86;
    dirZ = ballDirZ * 0.14 + moveDirZ * 0.86;
  }
  // Higher ball control cushions difficult traps slightly closer & recovers marginally faster (never magnetic)
  const ctrl = Math.max(0.84, Math.min(1.16, Number.isFinite(ballControlScale) ? ballControlScale : 1));
  const cushionScale = isDifficult ? Math.max(0.76, Math.min(1.24, 1 / ctrl)) : Math.max(0.88, Math.min(1.12, 1 + (1 - ctrl) * 0.65));
  const finalCushion = Math.max(0.28, Math.min(1.12, cushionDist * cushionScale));
  const finalDuration = Math.max(0.09, Math.min(0.32, duration * Math.max(0.85, Math.min(1.16, 1 + (1 - ctrl) * 0.72))));

  const dLen = Math.hypot(dirX, dirZ) || 1;
  out.offX = (dirX / dLen) * finalCushion;
  out.offZ = (dirZ / dLen) * finalCushion;
  out.duration = finalDuration;
  out.cushionDist = finalCushion;
  out.isDifficult = isDifficult;
  return out;
}

/** Blend a first-touch target back toward the normal player-relative dribble target. */
export function blendFirstTouchTarget(currentTarget, playerPosition, touchOffset, remaining) {
  return currentTarget + (playerPosition + touchOffset - currentTarget) * remaining;
}

