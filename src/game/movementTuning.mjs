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
) {
  const sprintMult = isSprinting ? 1.36 : 1;
  const sprintTurnMult = isSprinting ? 1 - Math.max(0, Math.min(1, turnSeverity)) * 0.08 : 1;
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
) {
  if (!isAI && (isJockeying || isPassReceiver)) {
    return (isReversing ? 21 : 17) * (isRecovering ? 0.58 : 1);
  }
  if (isAI) {
    const base = isRecovering ? 7 : 12;
    return isPassReceiver ? base : base * (1 - Math.max(0, Math.min(1, turnSeverity)) * 0.12);
  }

  let lambda = isSprinting ? 10.5 : hasBall ? 12.5 : 13.2;
  if (isRecovering) lambda *= 0.58;
  lambda *= 1 - Math.max(0, Math.min(1, turnSeverity)) * 0.25;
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

export function getDribbleTetherLambda(speed) {
  const t = Math.max(0, Math.min(1, (speed - 7.35) / (10.0 - 7.35)));
  return speed <= 7.35 ? 20 + (16 - 20) * Math.max(0, Math.min(1, speed / 7.35)) : 16 + (11.5 - 16) * t;
}

/** Blend a first-touch target back toward the normal player-relative dribble target. */
export function blendFirstTouchTarget(currentTarget, playerPosition, touchOffset, remaining) {
  return currentTarget + (playerPosition + touchOffset - currentTarget) * remaining;
}

