/**
 * Shared, deterministic, zero-allocation procedural locomotion & animation
 * state solver for EC Super Strikers (used by live engine & regression tests).
 *
 * Strictly visual: reads authoritative simulation state and outputs target
 * rig transforms without ever modifying ball physics, movement, or input timing.
 */

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;

/** Frame-rate independent exponential smoothing identical to THREE.MathUtils.damp. */
export function dampAnimValue(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

/** Shortest signed angle delta from `a` to `b` in [-π, π]. */
export function wrapAngleDelta(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Resolves the active conceptual animation state from authoritative sim fields.
 * Never gates input or delays gameplay transitions.
 */
export function resolveLocomotionState({
  speed,
  prevSpeed = speed,
  dt = 1 / 60,
  turnRate = 0,
  cutBackTimer = 0,
  hasBall = false,
  kickAnim = 0,
  kickType = 'none',
  tackleTimer = 0,
  isSlideTackle = false,
  tackleRecoveryTimer = 0,
  diveTimer = 0,
  skillTimer = 0,
  shieldIntensity = 0,
  isKeeper = false,
  gkRecoveryTimer = 0,
}) {
  if (diveTimer > 0) return 'DIVE';
  if (isKeeper && gkRecoveryTimer > 0) return 'GK_RECOVER';
  if (skillTimer > 0) return 'SKILL';
  if (tackleTimer > 0) return isSlideTackle ? 'SLIDE' : 'TACKLE';
  if (kickAnim > 0) return kickType === 'shot' ? 'SHOOT' : 'PASS';
  if (tackleRecoveryTimer > 0) return 'RECOVER';

  const decel = dt > 1e-4 ? (speed - prevSpeed) / dt : 0;
  const sharpTurn = cutBackTimer > 0 || (speed > 2.2 && Math.abs(turnRate) > 3.6);
  if (sharpTurn) return 'TURN';
  if (hasBall && shieldIntensity > 0.35 && speed < 6.2) return 'SHIELD';
  if (hasBall && speed > 0.35) return 'DRIBBLE';
  if (speed > 3.5 && decel < -6.5) return 'TURN';
  if (speed >= 8.0) return 'SPRINT';
  if (speed >= 5.6) return 'RUN';
  if (speed >= 3.0) return 'JOG';
  if (speed >= 0.32) return 'WALK';
  if (isKeeper && !hasBall) return 'GK_READY';
  return 'IDLE';
}

/** Cadence tuned to minimize visible foot sliding on ~0.72m legs across all speed bands. */
export function getStrideCadence(speed) {
  if (speed < 0.32) return 0;
  if (speed < 3.0) return 2.8 + speed * 1.45;       // short measured walk steps
  if (speed < 5.6) return 7.15 + (speed - 3.0) * 1.15; // smooth jog
  if (speed < 8.0) return 10.14 + (speed - 5.6) * 1.05; // athletic run
  return Math.min(15.2, 12.66 + (speed - 8.0) * 0.92);  // explosive sprint
}

/** Leg swing amplitude smoothly rising from short walk strides to open sprint stride. */
export function getStrideAmplitude(speed, hasBall) {
  if (speed < 0.32) return 0;
  let amp;
  if (speed < 3.0) amp = lerp(0.16, 0.38, (speed - 0.32) / 2.68);
  else if (speed < 5.6) amp = lerp(0.38, 0.58, (speed - 3.0) / 2.6);
  else if (speed < 8.0) amp = lerp(0.58, 0.78, (speed - 5.6) / 2.4);
  else amp = lerp(0.78, 0.98, clamp((speed - 8.0) / 2.6, 0, 1));
  return hasBall ? amp * 0.88 : amp;
}

/**
 * Computes target procedural pose into `out` (zero allocations).
 * `out` fields:
 *   state, walkPhaseStep, strideBlendTarget, bodyX, bodyY, bodyPitch, bodyRoll, bodyYaw,
 *   leftLegX, rightLegX, leftArmX, rightArmX, leftArmZ, rightArmZ, blendLambda
 */
export function computeLocomotionPose(out, input) {
  const {
    speed = 0,
    prevSpeed = speed,
    dt = 1 / 60,
    walkPhase = 0,
    turnRate = 0,
    latVel = 0,
    cutBackTimer = 0,
    hasBall = false,
    ballDist = 99,
    ballLocalZ = 0,
    kickAnim = 0,
    kickDuration = 0.26,
    kickType = 'none',
    kickStrength = 0.5,
    kickSide = 1,
    shotCharge = 0,
    tackleTimer = 0,
    isSlideTackle = false,
    tackleRecoveryTimer = 0,
    diveTimer = 0,
    diveDuration = 0.36,
    diveDir = 0,
    diveHeight = 0.5,
    isPressing = false,
    isDefending = false,
    shieldIntensity = 0,
    contactTimer = 0,
    contactSide = 0,
    balance = 1,
    isKeeper = false,
    gkRecoveryTimer = 0,
    gkRecoveryDuration = 0.30,
    gkDiveType = 'none',
  } = input;

  const state = resolveLocomotionState(input);
  out.state = state;
  out.walkPhaseStep = 0;
  out.strideBlendTarget = 0;
  out.bodyX = 0;
  out.bodyY = 0;
  out.bodyPitch = 0;
  out.bodyRoll = 0;
  out.bodyYaw = 0;
  out.leftLegX = 0;
  out.rightLegX = 0;
  out.leftArmX = 0;
  out.rightArmX = 0;
  out.leftArmZ = 0;
  out.rightArmZ = 0;
  out.blendLambda = 13;

  // 1) Context-sensitive goalkeeper dives & reaction blocks (strictly visual)
  if (diveTimer > 0 && diveDuration > 0.01) {
    const prog = clamp(1 - diveTimer / diveDuration, 0, 1);
    const arc = Math.sin(prog * Math.PI);
    const launch = Math.sin(Math.min(1, prog * 2.2) * Math.PI * 0.5) * (prog < 0.72 ? 1 : lerp(1, 0.45, (prog - 0.72) / 0.28));

    if (gkDiveType === 'block_stand' || diveDir === 0) {
      // Compact close-range reaction block / starfish spread
      out.bodyY = -0.10 * launch;
      out.bodyPitch = 0.28 * launch;
      out.bodyRoll = 0;
      out.leftArmX = -1.25 * launch;
      out.rightArmX = -1.25 * launch;
      out.leftArmZ = -0.82 * launch;
      out.rightArmZ = 0.82 * launch;
      out.leftLegX = 0.34 * launch;
      out.rightLegX = -0.34 * launch;
      out.blendLambda = 24;
      return out;
    }

    const isLow = gkDiveType.startsWith('dive_low_') || diveHeight < 0.34;
    const isHigh = gkDiveType.startsWith('dive_high_') || diveHeight >= 0.68;

    if (isLow) {
      // Low diving smother/parry skimming along the grass
      out.bodyRoll = diveDir * 1.42 * launch;
      out.bodyPitch = 0.14 * launch;
      out.bodyX = -diveDir * 0.36 * launch;
      out.bodyY = -0.22 * launch;
      out.leftArmX = -2.35 * launch;
      out.rightArmX = -2.15 * launch;
      out.leftArmZ = diveDir * 0.28 * launch;
      out.rightArmZ = diveDir * 0.28 * launch;
      out.leftLegX = 0.28 * launch;
      out.rightLegX = -0.32 * launch;
    } else if (isHigh) {
      // Explosive upward corner fingertip dive
      out.bodyRoll = diveDir * 1.08 * arc;
      out.bodyPitch = -0.06 * arc;
      out.bodyX = -diveDir * 0.34 * arc;
      out.bodyY = Math.max(0, (0.32 + diveHeight * 0.32) * arc);
      out.leftArmX = -2.75 * arc;
      out.rightArmX = -2.65 * arc;
      out.leftArmZ = diveDir * 0.42 * arc;
      out.rightArmZ = diveDir * 0.42 * arc;
      out.leftLegX = 0.32 * arc;
      out.rightLegX = -0.22 * arc;
    } else {
      // Mid-height full horizontal extension dive
      out.bodyRoll = diveDir * 1.24 * launch;
      out.bodyPitch = 0.08 * launch;
      out.bodyX = -diveDir * 0.32 * launch;
      out.bodyY = Math.max(0, 0.14 * arc);
      out.leftArmX = -2.52 * launch;
      out.rightArmX = -2.42 * launch;
      out.leftArmZ = diveDir * 0.36 * launch;
      out.rightArmZ = diveDir * 0.36 * launch;
      out.leftLegX = 0.26 * launch;
      out.rightLegX = -0.26 * launch;
    }
    out.blendLambda = 22;
    return out;
  }

  // 1b) Smooth goalkeeper landing / push-up recovery back toward ready stance
  if (isKeeper && gkRecoveryTimer > 0 && gkRecoveryDuration > 0.01) {
    const rec = clamp(gkRecoveryTimer / gkRecoveryDuration, 0, 1);
    const prevDir = diveDir !== 0 ? diveDir : 0;
    out.bodyY = -0.18 * rec;
    out.bodyPitch = 0.26 * rec;
    out.bodyRoll = prevDir * 0.46 * rec;
    out.leftArmX = -0.85 * rec;
    out.rightArmX = -0.85 * rec;
    out.leftArmZ = -0.42 * rec;
    out.rightArmZ = 0.42 * rec;
    out.leftLegX = 0.24 * rec;
    out.rightLegX = -0.24 * rec;
    out.blendLambda = 16;
    return out;
  }

  // 2) Slide tackle with smooth drop-in & tail lift toward recovery
  if (tackleTimer > 0 && isSlideTackle) {
    const prog = clamp(1 - tackleTimer / 0.44, 0, 1);
    const drop = Math.sin(Math.min(1, prog * 4.5) * Math.PI * 0.5) * (prog < 0.76 ? 1 : lerp(1, 0.42, (prog - 0.76) / 0.24));
    out.bodyRoll = 0.28 * drop;
    out.bodyY = -0.34 * drop;
    out.bodyPitch = -1.28 * drop;
    out.leftArmZ = -0.68 * drop;
    out.rightArmZ = 0.68 * drop;
    out.leftArmX = -0.35 * drop;
    out.rightArmX = 0.48 * drop;
    out.leftLegX = 1.44 * drop;
    out.rightLegX = -0.66 * drop;
    out.blendLambda = 20;
    return out;
  }

  // 3) Standing tackle lunge with progressive follow-through & taper
  if (tackleTimer > 0) {
    const prog = clamp(1 - tackleTimer / 0.32, 0, 1);
    const lunge = prog < 0.45 ? Math.sin((prog / 0.45) * Math.PI * 0.5) : lerp(1, 0.28, (prog - 0.45) / 0.55);
    out.bodyY = -0.09 * lunge;
    out.bodyPitch = -0.66 * lunge;
    out.bodyYaw = 0.18 * lunge;
    out.leftArmZ = -0.36 * lunge;
    out.rightArmZ = 0.36 * lunge;
    out.leftArmX = -0.45 * lunge;
    out.rightArmX = 0.55 * lunge;
    out.leftLegX = 1.02 * lunge;
    out.rightLegX = -0.42 * lunge;
    out.blendLambda = 19;
    return out;
  }

  // Base locomotion stride (runs beneath recovery/kick blending for smooth transitions)
  const isMoving = speed >= 0.32;
  const amp = getStrideAmplitude(speed, hasBall);
  if (isMoving) {
    out.walkPhaseStep = dt * getStrideCadence(speed);
    out.strideBlendTarget = 1;
  }

  const phase = walkPhase + out.walkPhaseStep;
  const sinP = Math.sin(phase);
  const absSinP = Math.abs(sinP);

  // Athletic gait bounce (distinctly grounded when walking, springy when sprinting)
  let bounceAmp = 0;
  if (isMoving) {
    if (speed < 3.0) bounceAmp = 0.024;
    else if (speed < 5.6) bounceAmp = lerp(0.024, 0.044, (speed - 3.0) / 2.6);
    else if (speed < 8.0) bounceAmp = lerp(0.044, 0.068, (speed - 5.6) / 2.4);
    else bounceAmp = lerp(0.068, 0.092, clamp((speed - 8.0) / 2.6, 0, 1));
    if (hasBall) bounceAmp *= 0.78; // slightly lower center of gravity while dribbling
  }

  // Forward posture lean + deceleration braking lean
  const decel = dt > 1e-4 ? (speed - prevSpeed) / dt : 0;
  const braking = speed > 2.2 ? clamp((-decel - 2.0) / 14.0, 0, 1) : 0;
  const basePitch = isMoving
    ? speed < 3.0
      ? 0.035
      : speed < 5.6
        ? lerp(0.035, 0.10, (speed - 3.0) / 2.6)
        : speed < 8.0
          ? lerp(0.10, 0.175, (speed - 5.6) / 2.4)
          : lerp(0.175, 0.275, clamp((speed - 8.0) / 2.6, 0, 1))
    : 0;
  const dribbleCrouch = hasBall ? (speed > 6.5 ? 0.055 : 0.04) : 0;
  const defStance = isDefending && !hasBall && (isPressing || speed < 5.2) ? 0.05 : 0;

  out.bodyY = (isMoving ? absSinP * bounceAmp : 0) - (hasBall ? 0.022 : 0) - (defStance > 0 ? 0.032 : 0);
  out.bodyPitch = clamp(basePitch + dribbleCrouch + defStance - braking * 0.14, -0.14, 0.34);

  // Turning & momentum lateral bank (negative rotation.z leans toward local +X / into the turn)
  const turnFactor = clamp(speed / 7.5, 0.22, 1.35);
  const bankFromYaw = clamp(-turnRate * 0.032 * turnFactor, -0.20, 0.20);
  const bankFromLat = clamp(-latVel * 0.024, -0.16, 0.16);
  const cutBoost = cutBackTimer > 0 ? 1.25 : 1.0;
  out.bodyRoll = clamp((bankFromYaw + bankFromLat) * cutBoost, -0.26, 0.26);

  // Counter-rotating torso twist during running strides
  const twistAmp = isMoving ? clamp(amp * 0.14, 0.02, 0.14) : 0;
  out.bodyYaw = -sinP * twistAmp;

  // Base leg & arm swing (wider arms when sprinting, balancing, or dribbling)
  const armRatio = speed >= 8.0 ? 0.88 : hasBall ? 0.68 : 0.72;
  out.leftLegX = sinP * amp;
  out.rightLegX = -sinP * amp;
  out.leftArmX = -sinP * amp * armRatio;
  out.rightArmX = sinP * amp * armRatio;

  const armSpread = (hasBall ? 0.16 : 0) + (isDefending && defStance > 0 ? 0.14 : 0) + Math.abs(out.bodyRoll) * 0.75;
  out.leftArmZ = -armSpread;
  out.rightArmZ = armSpread;

  // Subtle ball-awareness touch bias when dribbling close (never penetrates or fakes a kick)
  if (hasBall && ballDist < 1.25 && ballLocalZ > 0.15) {
    const closeBias = clamp((ballLocalZ - 0.15) / 0.75, 0, 1) * 0.12;
    if (sinP >= 0) out.leftLegX -= closeBias * sinP;
    else out.rightLegX += closeBias * sinP;
  }

  // Athletic crouched goalkeeper ready stance when tracking play without possession
  if (isKeeper && !hasBall) {
    out.bodyY -= 0.068;
    out.bodyPitch = clamp(out.bodyPitch + 0.15, 0.10, 0.32);
    out.leftArmX = lerp(out.leftArmX, -0.78, 0.75);
    out.rightArmX = lerp(out.rightArmX, -0.78, 0.75);
    out.leftArmZ = -0.34;
    out.rightArmZ = 0.34;
  }

  // 4) Missed-tackle recovery posture (visible weight recovery, never locks controls)
  if (tackleRecoveryTimer > 0) {
    const rec = clamp(tackleRecoveryTimer / 0.38, 0, 1);
    out.bodyY -= 0.055 * rec;
    out.bodyPitch += 0.12 * rec;
    out.leftArmZ -= 0.22 * rec;
    out.rightArmZ += 0.22 * rec;
  }

  // 4b) Natural ball shielding posture (lowered base, protective wide arm, braced torso)
  if (hasBall && shieldIntensity > 0.04) {
    const s = clamp(shieldIntensity, 0, 1);
    out.bodyY -= 0.052 * s;
    out.bodyPitch = clamp(out.bodyPitch + 0.085 * s, -0.14, 0.36);
    const guardSide = contactSide !== 0 ? contactSide : 1;
    out.bodyYaw += guardSide * 0.18 * s;
    out.bodyRoll = clamp(out.bodyRoll - guardSide * 0.08 * s, -0.28, 0.28);
    // Widen rear/shielding arm gently to hold space without colliding
    out.leftArmZ -= 0.24 * s;
    out.rightArmZ += 0.24 * s;
    out.leftArmX -= 0.18 * s;
    out.rightArmX -= 0.12 * s;
  }

  // 4c) Shoulder contact bump & balance recovery feedback (strictly visual)
  if (contactTimer > 0) {
    const c = clamp(contactTimer / 0.30, 0, 1);
    const cSide = contactSide !== 0 ? contactSide : 1;
    out.bodyRoll = clamp(out.bodyRoll + cSide * 0.16 * c, -0.34, 0.34);
    out.bodyYaw += -cSide * 0.12 * c;
    out.bodyY -= 0.03 * c;
    out.leftArmZ -= 0.16 * c;
    out.rightArmZ += 0.16 * c;
  }
  const offBalance = clamp((0.96 - balance) / 0.61, 0, 1);
  if (offBalance > 0.04) {
    const wobble = Math.sin(phase * 1.35) * 0.09 * offBalance;
    out.bodyRoll = clamp(out.bodyRoll + wobble, -0.36, 0.36);
    out.bodyPitch = clamp(out.bodyPitch + 0.07 * offBalance, -0.18, 0.38);
    out.leftArmZ -= 0.20 * offBalance;
    out.rightArmZ += 0.20 * offBalance;
  }

  // 5) Shot charge anticipation (visual load only — zero delay on shot release)
  if (kickAnim <= 0 && shotCharge >= 0.02 && hasBall) {
    const c = clamp(shotCharge, 0.02, 1);
    out.bodyPitch = lerp(out.bodyPitch, -0.10 - c * 0.06, c * 0.85);
    out.bodyYaw = lerp(out.bodyYaw, kickSide * -0.22 * c, c * 0.85);
    const windLeg = 0.38 + c * 0.56; // draw kicking leg backward smoothly
    if (kickSide >= 0) {
      out.rightLegX = windLeg;
      out.leftLegX = -0.16 * c;
      out.leftArmX = -0.45 * c;
      out.leftArmZ = -0.28 * c;
    } else {
      out.leftLegX = windLeg;
      out.rightLegX = -0.16 * c;
      out.rightArmX = -0.45 * c;
      out.rightArmZ = 0.28 * c;
    }
    out.blendLambda = 18;
    return out;
  }

  // 6) Pass / Shot follow-through synchronized to simulation's strike moment
  if (kickAnim > 0 && kickDuration > 0.01) {
    const prog = clamp(1 - kickAnim / kickDuration, 0, 1);
    const isShot = kickType === 'shot';
    const powerScale = isShot ? lerp(0.82, 1.18, clamp(kickStrength, 0, 1)) : lerp(0.62, 0.88, clamp(kickStrength, 0, 1));
    // Rapid swing through contact (0..0.24), peak follow-through (0.24..0.55), smooth recovery (0.55..1)
    let swing;
    if (prog < 0.24) swing = lerp(-0.35, -1.0, prog / 0.24);
    else if (prog < 0.55) swing = lerp(-1.0, -1.16, Math.sin(((prog - 0.24) / 0.31) * Math.PI * 0.5));
    else swing = lerp(-1.16, 0, (prog - 0.55) / 0.45);

    const strikeLegAngle = swing * powerScale;
    const plantLegAngle = isShot ? 0.34 * (1 - prog) : 0.20 * (1 - prog);
    const torsoFollow = (isShot ? -0.18 : 0.10) * powerScale * Math.sin(prog * Math.PI);
    const torsoTwist = kickSide * (isShot ? 0.34 : 0.18) * powerScale * Math.sin(prog * Math.PI);

    if (kickSide >= 0) {
      out.rightLegX = lerp(out.rightLegX, strikeLegAngle, prog < 0.55 ? 1 : 1 - (prog - 0.55) / 0.45);
      out.leftLegX = lerp(out.leftLegX, plantLegAngle, 1 - prog);
      out.leftArmX = lerp(out.leftArmX, -0.78 * powerScale, 1 - prog);
      out.leftArmZ = -0.30 * (1 - prog);
      out.rightArmX = lerp(out.rightArmX, 0.48 * powerScale, 1 - prog);
      out.rightArmZ = 0.24 * (1 - prog);
    } else {
      out.leftLegX = lerp(out.leftLegX, strikeLegAngle, prog < 0.55 ? 1 : 1 - (prog - 0.55) / 0.45);
      out.rightLegX = lerp(out.rightLegX, plantLegAngle, 1 - prog);
      out.rightArmX = lerp(out.rightArmX, -0.78 * powerScale, 1 - prog);
      out.rightArmZ = 0.30 * (1 - prog);
      out.leftArmX = lerp(out.leftArmX, 0.48 * powerScale, 1 - prog);
      out.leftArmZ = -0.24 * (1 - prog);
    }
    out.bodyPitch += torsoFollow;
    out.bodyYaw += torsoTwist;
    out.blendLambda = 24;
    return out;
  }

  out.blendLambda = isMoving ? 15 : 11;
  return out;
}
