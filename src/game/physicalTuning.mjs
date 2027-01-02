/**
 * Sprint 3N: Lightweight, deterministic, zero-allocation physical player
 * interaction helpers for EC Super Strikers.
 *
 * Covers:
 * - Symmetric pair-based player collisions (broad-phase filtered, inelastic momentum transfer)
 * - Natural body-position ball shielding (no new button, no permanent immunity)
 * - Shoulder-to-shoulder physical challenges (fair for Home & Away, zero randomness)
 * - Balance & momentum recovery (frame-rate independent, bounded, responsive)
 * - Physical modifiers integrated cleanly with existing standing/slide tackling
 */

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;

export const PLAYER_CONTACT_RADIUS = 0.44;
export const PLAYER_MIN_SEPARATION = PLAYER_CONTACT_RADIUS * 2; // 0.88 m
export const PLAYER_BROADPHASE_LIMIT = PLAYER_MIN_SEPARATION + 0.04; // 0.92 m
export const MAX_SEPARATION_PER_STEP = 0.18; // prevents teleportation snaps
export const SHOULDER_CHALLENGE_DIST = 1.06;
export const SHOULDER_BALL_PROXIMITY = 2.40;
export const SHIELD_DETECT_DIST = 2.15;
export const BALANCE_MIN = 0.35;
export const CONTACT_COOLDOWN_SEC = 0.68;

/**
 * Neutral, symmetric role-based physical strength multiplier.
 * Strictly identical for Home and Away teams and all input devices.
 */
export function getPlayerStrength(role, strengthMultOverride) {
  if (Number.isFinite(strengthMultOverride) && strengthMultOverride > 0) {
    return clamp(strengthMultOverride, 0.88, 1.18);
  }
  if (role === 'keeper') return 1.12;
  if (role === 'defender') return 1.06;
  if (role === 'striker') return 0.98;
  return 1.00; // midfielder / default
}

/**
 * Frame-rate independent balance recovery and contact timer stepping.
 * Mutates `player` in place (zero allocations).
 */
export function stepBalanceAndContactTimers(player, dt, isSharpTurn = false, inContact = false) {
  player.contactCooldown = Math.max(0, player.contactCooldown - dt);
  player.contactTimer = Math.max(0, player.contactTimer - dt);
  player.shieldTimer = Math.max(0, player.shieldTimer - dt);
  if (player.contactTimer <= 0) {
    player.contactSide = 0;
  }

  const agilityMult = Number.isFinite(player.attrAgilityMult) ? clamp(player.attrAgilityMult, 0.85, 1.18) : 1;
  const balanceRecMult = Number.isFinite(player.attrBalanceRecMult) ? clamp(player.attrBalanceRecMult, 0.84, 1.22) : 1;

  // Sharp turns while absorbing contact gently challenge stability (agile players hold poise better)
  if (inContact && isSharpTurn) {
    const turnDip = (0.24 / agilityMult) * dt;
    player.balance = Math.max(BALANCE_MIN, player.balance - turnDip);
  }

  // Smooth exponential recovery toward full balance (never permanently stuck)
  const spdSq = player.vx * player.vx + player.vz * player.vz;
  const baseLambda = player.contactTimer > 0 ? 1.8 : spdSq < 2.25 ? 4.4 : 3.2;
  const recoveryLambda = baseLambda * balanceRecMult;
  player.balance = clamp(
    lerp(player.balance, 1.0, 1 - Math.exp(-recoveryLambda * dt)),
    BALANCE_MIN,
    1.0,
  );
  // Smooth shield pose intensity decay (driven up by active defender check each frame)
  player.shieldIntensity = lerp(player.shieldIntensity, 0, 1 - Math.exp(-7.5 * dt));
  if (player.shieldIntensity < 0.01) player.shieldIntensity = 0;
}

/**
 * Natural body-position ball shielding strength [0..1] against a specific defender.
 * - 1.0 = planted/slow carrier with body squarely between ball & chasing defender
 * - ~0.4 = side-by-side shield or jogging shield
 * - 0.0 = defender attacking straight from the front (ball side)
 */
export function computeBallShieldFactor(
  carrierX,
  carrierZ,
  carrierVx,
  carrierVz,
  carrierFacing,
  carrierBalance,
  carrierStamina,
  ballX,
  ballZ,
  defenderX,
  defenderZ,
) {
  const toDefX = defenderX - carrierX;
  const toDefZ = defenderZ - carrierZ;
  const defDistSq = toDefX * toDefX + toDefZ * toDefZ;
  if (defDistSq > SHIELD_DETECT_DIST * SHIELD_DETECT_DIST || defDistSq < 1e-6) {
    return 0;
  }
  const defDist = Math.sqrt(defDistSq);
  const ndx = toDefX / defDist;
  const ndz = toDefZ / defDist;

  const fwdX = Math.sin(carrierFacing);
  const fwdZ = Math.cos(carrierFacing);
  const frontAlign = ndx * fwdX + ndz * fwdZ; // +1 = defender in front, -1 = directly behind

  // Body-between-defender score: highest when defender is behind carrier
  const behindScore = clamp((-frontAlign - 0.05) / 0.85, 0, 1);

  // Bonus when the ball itself is tucked away from the defender relative to carrier body
  const cbX = ballX - carrierX;
  const cbZ = ballZ - carrierZ;
  const cbLen = Math.hypot(cbX, cbZ);
  let tuckBonus = 0.5;
  if (cbLen > 0.06) {
    const ballVsDef = (cbX / cbLen) * ndx + (cbZ / cbLen) * ndz; // -1 = ball opposite defender
    tuckBonus = clamp((1 - ballVsDef) * 0.5, 0, 1);
  }

  // Stationary/slow shielding is distinctly firmer than sprint shielding
  const speed = Math.hypot(carrierVx, carrierVz);
  let speedFactor;
  if (speed <= 2.2) speedFactor = 1.0;
  else if (speed <= 6.2) speedFactor = lerp(1.0, 0.72, (speed - 2.2) / 4.0);
  else speedFactor = lerp(0.72, 0.36, clamp((speed - 6.2) / 3.2, 0, 1));

  // Balance & stamina modestly influence hold firmness without granting permanent immunity
  const balanceFactor = lerp(0.52, 1.0, clamp((carrierBalance - BALANCE_MIN) / (1 - BALANCE_MIN), 0, 1));
  const staminaFactor = lerp(0.76, 1.0, clamp(carrierStamina / 100, 0, 1));

  // Proximity ramp so shield engages naturally as opponent closes within ~2.15 m
  const proxFactor = clamp((SHIELD_DETECT_DIST - defDist) / 1.05, 0, 1);

  const raw = (behindScore * 0.70 + tuckBonus * 0.30) * speedFactor * balanceFactor * staminaFactor * proxFactor;
  // Front-on exposed defenders receive almost no shielding bonus
  const exposureScale = frontAlign > 0.35 ? lerp(1.0, 0.12, clamp((frontAlign - 0.35) / 0.55, 0, 1)) : 1.0;
  return clamp(raw * exposureScale, 0, 1);
}

/**
 * Classifies contact geometry along the unit normal pointing from A → B.
 * Mutates `out` (zero allocations).
 */
export function classifyContact(out, nx, nz, avx, avz, bvx, bvz) {
  const aSpd = Math.hypot(avx, avz);
  const bSpd = Math.hypot(bvx, bvz);
  const aDotN = aSpd > 0.25 ? (avx * nx + avz * nz) / aSpd : 0;
  const bDotN = bSpd > 0.25 ? (bvx * nx + bvz * nz) / bSpd : 0;

  if (aDotN > 0.42 && bDotN < -0.42) {
    out.type = 'head_on';
  } else if (Math.abs(aDotN) < 0.62 && Math.abs(bDotN) < 0.62) {
    out.type = 'side';
  } else {
    out.type = 'rear';
  }
  out.closingSpeed = (avx - bvx) * nx + (avz - bvz) * nz;
  return out;
}

/**
 * Symmetric single-pass pair collision solver for two players A and B.
 * Uses broad-phase axis rejection, mass-weighted non-teleporting separation,
 * inelastic velocity damping (no bouncy pinball), and GK hold protection.
 * Returns true if players are in physical contact.
 * Mutates `out` (zero allocations).
 */
export function resolvePairCollision(out, a, b, dt, ownerId) {
  out.collided = false;
  out.type = 'side';
  out.nx = 0;
  out.nz = 0;
  out.closingSpeed = 0;
  out.overlap = 0;
  out.relSpeed = 0;
  out.impactSeverity = 0;

  const dx = b.x - a.x;
  if (dx > PLAYER_BROADPHASE_LIMIT || dx < -PLAYER_BROADPHASE_LIMIT) return false;
  const dz = b.z - a.z;
  if (dz > PLAYER_BROADPHASE_LIMIT || dz < -PLAYER_BROADPHASE_LIMIT) return false;

  const distSq = dx * dx + dz * dz;
  if (distSq >= PLAYER_MIN_SEPARATION * PLAYER_MIN_SEPARATION) return false;

  let nx;
  let nz;
  let dist;
  if (distSq < 1e-6) {
    // Deterministic tie-breaker when overlapping exactly
    nx = a.x <= b.x ? 1 : -1;
    nz = 0;
    dist = 0;
  } else {
    dist = Math.sqrt(distSq);
    nx = dx / dist;
    nz = dz / dist;
  }

  const overlap = PLAYER_MIN_SEPARATION - dist;
  classifyContact(out, nx, nz, a.vx, a.vz, b.vx, b.vz);
  const relSpeed = Math.hypot(a.vx - b.vx, a.vz - b.vz);

  // Effective mass (strictly symmetric rules — zero team/controller advantage)
  const aGkAnchor = a.role === 'keeper' && (a.keeperHoldTimer > 0 || a.diveTimer > 0);
  const bGkAnchor = b.role === 'keeper' && (b.keeperHoldTimer > 0 || b.diveTimer > 0);
  const aCarryBonus = a.id === ownerId ? 1.0 + a.shieldIntensity * 0.24 : 1.0;
  const bCarryBonus = b.id === ownerId ? 1.0 + b.shieldIntensity * 0.24 : 1.0;

  const massA = aGkAnchor ? 10.0 : getPlayerStrength(a.role, a.attrStrengthMult) * aCarryBonus;
  const massB = bGkAnchor ? 10.0 : getPlayerStrength(b.role, b.attrStrengthMult) * bCarryBonus;
  const invA = 1 / massA;
  const invB = 1 / massB;
  const invSum = invA + invB;

  const shareA = invA / invSum;
  const shareB = invB / invSum;
  const totalPush = Math.min(MAX_SEPARATION_PER_STEP, overlap * 0.82);

  // Position correction (opposite signs = symmetric push apart, never teleporting)
  a.x -= nx * totalPush * shareA;
  a.z -= nz * totalPush * shareA;
  b.x += nx * totalPush * shareB;
  b.z += nz * totalPush * shareB;

  // Inelastic normal velocity exchange when closing together (zero bouncy pinball!)
  let impactSeverity = 0;
  if (out.closingSpeed > 0.15) {
    const isHeadOn = out.type === 'head_on';
    const isRear = out.type === 'rear';
    // Head-on dampens forward momentum noticeably; side contact glides cleanly along shoulder
    const dampingGain = isHeadOn ? 0.56 : isRear ? 0.42 : 0.30;
    const impulse = out.closingSpeed * dampingGain;

    if (!aGkAnchor) {
      a.vx -= nx * impulse * shareA;
      a.vz -= nz * impulse * shareA;
    }
    if (!bGkAnchor) {
      b.vx += nx * impulse * shareB;
      b.vz += nz * impulse * shareB;
    }

    // Impact severity drives gentle balance dips & shoulder-bump visual feedback
    const baseSeverity = clamp((out.closingSpeed - 1.2) / 9.5, 0, 1);
    const typeMult = isHeadOn ? 1.0 : isRear ? 0.65 : 0.48;
    impactSeverity = baseSeverity * typeMult;

    // Opposing team contact causes recoverable balance loss proportional to momentum & frame-rate safe clamp
    if (a.team !== b.team && impactSeverity > 0.14) {
      const aDipScale = Number.isFinite(a.attrBalanceDipScale) ? clamp(a.attrBalanceDipScale, 0.80, 1.20) : 1;
      const bDipScale = Number.isFinite(b.attrBalanceDipScale) ? clamp(b.attrBalanceDipScale, 0.80, 1.20) : 1;
      const aDip = Math.min(0.28, impactSeverity * shareA * 0.46 * (isHeadOn ? 1.15 : 0.85) * aDipScale);
      const bDip = Math.min(0.28, impactSeverity * shareB * 0.46 * (isHeadOn ? 1.15 : 0.85) * bDipScale);
      if (!aGkAnchor) a.balance = Math.max(BALANCE_MIN, a.balance - aDip);
      if (!bGkAnchor) b.balance = Math.max(BALANCE_MIN, b.balance - bDip);
    }
  }

  // Trigger brief lateral contact feedback without interrupting active skills/tackles/dives
  if (a.team !== b.team && impactSeverity > 0.18 && dt > 0) {
    const sideA = nx * Math.cos(a.facing) - nz * Math.sin(a.facing) >= 0 ? 1 : -1;
    const sideB = -nx * Math.cos(b.facing) + nz * Math.sin(b.facing) >= 0 ? 1 : -1;
    if (!aGkAnchor && a.contactTimer < 0.08) {
      a.contactTimer = Math.max(a.contactTimer, 0.16 + impactSeverity * 0.14);
      a.contactSide = sideA;
    }
    if (!bGkAnchor && b.contactTimer < 0.08) {
      b.contactTimer = Math.max(b.contactTimer, 0.16 + impactSeverity * 0.14);
      b.contactSide = sideB;
    }
  }

  out.collided = true;
  out.nx = nx;
  out.nz = nz;
  out.overlap = overlap;
  out.relSpeed = relSpeed;
  out.impactSeverity = impactSeverity;
  return true;
}

/**
 * Deterministic shoulder-to-shoulder physical challenge evaluation between a ball carrier
 * and an opposing challenger already in close contact.
 * Returns outcome: 'none' | 'hold' | 'jostle' | 'dislodge'
 * Mutates `out` (zero allocations).
 */
export function evaluateShoulderChallenge(
  out,
  carrier,
  challenger,
  shieldFactor,
  contactType,
  closingSpeed,
  ballDist,
) {
  out.outcome = 'none';
  out.pushX = 0;
  out.pushZ = 0;
  out.carrierBalanceLoss = 0;
  out.challengerBalanceLoss = 0;
  out.knockBallSpeed = 0;

  // Never allow duplicate triggers while on cooldown or mid-tackle/skill/dive/stun
  if (carrier.contactCooldown > 0 || challenger.contactCooldown > 0) return out;
  if (carrier.role === 'keeper' || challenger.role === 'keeper') return out;
  if (carrier.tackleTimer > 0 || challenger.tackleTimer > 0) return out;
  if (carrier.skillTimer > 0.08 || challenger.skillTimer > 0.08) return out;
  if (carrier.stunTimer > 0 || challenger.stunTimer > 0) return out;
  if (ballDist > SHOULDER_BALL_PROXIMITY) return out;

  const dx = challenger.x - carrier.x;
  const dz = challenger.z - carrier.z;
  const dist = Math.hypot(dx, dz);
  if (dist > SHOULDER_CHALLENGE_DIST || dist < 1e-4) return out;

  const nx = dx / dist;
  const nz = dz / dist;

  // Require meaningful engagement (side-by-side contact or active closing momentum)
  if (closingSpeed < 0.75 && contactType !== 'side') return out;

  const cStr = getPlayerStrength(carrier.role, carrier.attrStrengthMult);
  const dStr = getPlayerStrength(challenger.role, challenger.attrStrengthMult);
  const cSpeed = Math.hypot(carrier.vx, carrier.vz);
  const dSpeed = Math.hypot(challenger.vx, challenger.vz);

  // Carrier protection score: strength + balance + natural body shield + lower-speed brace
  const carrierSpeedStability = cSpeed > 8.4 ? -0.10 : cSpeed <= 2.4 ? 0.08 : 0.0;
  const carrierScore =
    cStr * 0.42 +
    carrier.balance * 0.34 +
    shieldFactor * 0.52 +
    carrierSpeedStability;

  // Challenger leverage score: strength + balance + closing momentum + ball-side angle
  const angleBonus = contactType === 'side' ? 0.14 : contactType === 'head_on' ? 0.22 : -0.16;
  const momentumBonus = clamp(closingSpeed / 8.5, 0, 1) * 0.24;
  const proximityBonus = clamp((SHOULDER_BALL_PROXIMITY - ballDist) / SHOULDER_BALL_PROXIMITY, 0, 1) * 0.12;
  const challengerScore =
    dStr * 0.42 +
    challenger.balance * 0.30 +
    angleBonus +
    momentumBonus +
    proximityBonus +
    (dSpeed > 2.5 ? 0.05 : 0);

  const margin = challengerScore - carrierScore;

  // Push vector points from carrier -> challenger
  out.pushX = nx;
  out.pushZ = nz;

  if (shieldFactor >= 0.72 && contactType === 'rear') {
    // Firm shielding from behind holds off passive bumping — requires a real well-timed tackle
    out.outcome = 'hold';
    out.carrierBalanceLoss = 0.04;
    out.challengerBalanceLoss = 0.12;
  } else if (margin >= 0.26) {
    // Decisive front/side shoulder challenge dislodges ball cleanly for a fair contest (no teleport!)
    out.outcome = 'dislodge';
    out.carrierBalanceLoss = clamp(0.18 + margin * 0.22, 0.18, 0.34);
    out.challengerBalanceLoss = 0.08;
    out.knockBallSpeed = clamp(4.0 + closingSpeed * 0.35, 4.0, 6.4);
  } else if (margin >= -0.12) {
    // Balanced shoulder-to-shoulder jostle: visible physical battle, carrier keeps control!
    out.outcome = 'jostle';
    out.carrierBalanceLoss = 0.10;
    out.challengerBalanceLoss = 0.10;
  } else {
    // Carrier wins the brush cleanly and rides off the challenge
    out.outcome = 'hold';
    out.carrierBalanceLoss = 0.04;
    out.challengerBalanceLoss = 0.14;
  }
  return out;
}

/**
 * Physical modifier applied to existing standing/slide tackle reach calculations.
 * Preserves full effectiveness of well-timed front/side tackles while making
 * firmly shielded rear carriers harder to magically strip from behind.
 */
export function getPhysicalTackleReachMultiplier(shieldFactor, fromBehind, isSlide) {
  if (!fromBehind) {
    // Side/front tackles remain crisp and rewarding; slight brace resistance only if actively shielding
    return lerp(1.0, isSlide ? 0.96 : 0.93, shieldFactor);
  }
  // Behind tackles cannot unfairly bypass planted body shielding
  return lerp(1.0, isSlide ? 0.80 : 0.74, shieldFactor);
}
