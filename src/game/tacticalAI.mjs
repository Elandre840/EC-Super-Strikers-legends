/**
 * Sprint 3P: Lightweight, deterministic, zero-allocation tactical AI and
 * intelligent off-ball football movement helpers for EC Super Strikers.
 *
 * Strictly advisory: outputs target (x, z) coordinates fed into the existing
 * updateAI() steering & movement damping pipeline. Never modifies ball physics,
 * speeds, tackle rules, goalkeeper balancing, or human-controlled inputs.
 */

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Tactical awareness weight [0.62..0.96].
 * Strictly symmetric for Home and Away in Local Versus.
 * Influences positioning sharpness & lane awareness — never speed or strength.
 */
export function getTacticalAwareness(difficulty, isLocalVersus, team, playerAwarenessFactor = 1) {
  let base;
  if (isLocalVersus) base = 0.88;
  else if (team === 'home') base = 0.88;
  else if (difficulty === 'rookie') base = 0.62;
  else if (difficulty === 'legend') base = 0.96;
  else base = 0.84;

  const factor = clamp(Number.isFinite(playerAwarenessFactor) ? playerAwarenessFactor : 1, 0.84, 1.14);
  return clamp(base * factor, 0.55, 0.98);
}

/**
 * Selects the designated presser for a team (anti-swarm).
 * Gently prefers a fresh, recovered teammate over one stuck in missed-tackle recovery.
 * Never picks goalkeepers or stunned players.
 */
export function selectEffectivePresser(players, team, bx, bz, ownGoalX, attackDir) {
  let best = null;
  let bestScore = Infinity;
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (p.team !== team || p.role === 'keeper' || p.stunTimer > 0) continue;
    const dist = Math.hypot(p.x - bx, p.z - bz);
    const recoveryPenalty = p.tackleRecoveryTimer > 0.14 ? 1.85 : 0;
    // Slight preference for goal-side defenders over players caught far ahead of the ball
    const ballRelX = (p.x - bx) * attackDir;
    const wrongSidePenalty = ballRelX > 1.8 ? 0.85 : 0;
    const score = dist + recoveryPenalty + wrongSidePenalty;
    if (score < bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

/**
 * Computes intelligent off-ball attacking support targets (mutates `out`, zero allocations):
 * - Striker: reads opponent back line to dart into space behind defenders or open channel
 * - Midfielder: ball-side wing stretches wide as triangle outlet; weak-side wing tucks inside/higher
 * - Defender: holds smart outlet anchor & defensive counter cover behind ball
 */
export function computeAttackingSupportTarget(out, {
  role,
  laneBias,
  attackDir,
  ownGoalX,
  halfW,
  halfH,
  ballX,
  ballZ,
  carrierX,
  carrierZ,
  oppBackLineX,
  nearestDefenderZ = 0,
  nearestDefenderDist = 99,
  counterTimer = 0,
  awareness = 0.88,
}) {
  const isBigPitch = halfW > 20;
  const counterBoost = clamp(counterTimer / 2.2, 0, 1);
  let tx;
  let tz;

  if (role === 'striker') {
    // Base forward depth plus smart reading of opponent's deepest defender line
    const baseLead = isBigPitch ? 6.8 : 5.0;
    const desiredLead = baseLead + counterBoost * (isBigPitch ? 3.0 : 1.9);
    const rawX = ballX + attackDir * desiredLead;
    // Look to run slightly past the back line when space opens in front (without camping in the net)
    const behindLineX = oppBackLineX + attackDir * (isBigPitch ? 2.4 : 1.6);
    const useBehindRun =
      (behindLineX - ballX) * attackDir > 2.2 &&
      (behindLineX - ballX) * attackDir < (isBigPitch ? 14.0 : 9.5);
    const blendedX = useBehindRun ? lerp(rawX, behindLineX, 0.55 * awareness) : rawX;
    tx = clamp(blendedX, -halfW + 3.8, halfW - 2.6);

    // Drift into open channel opposite ball & clear of the closest marking defender
    const oppBallZ = -ballZ * 0.34;
    const avoidDefZ = nearestDefenderDist < 3.6
      ? (oppBallZ >= nearestDefenderZ ? 1.65 : -1.65) * awareness
      : 0;
    const maxLat = isBigPitch ? 5.6 : 3.6;
    tz = clamp(oppBallZ + avoidDefZ, -maxLat, maxLat);
  } else if (role === 'midfielder') {
    const ballSide = ballZ >= 0 ? 1 : -1;
    const isBallSideWing = laneBias !== 0 && Math.sign(laneBias) === ballSide;
    // Ball-side wing offers a crisp wide triangle outlet; weak-side wing tucks inside/higher for switches
    const forwardPush = isBallSideWing
      ? (isBigPitch ? 3.6 : 2.5) + counterBoost * 1.4
      : (isBigPitch ? 5.4 : 3.6) + counterBoost * 2.2;
    tx = clamp(ballX + attackDir * forwardPush, -halfW + 4.4, halfW - 3.4);

    if (laneBias === 0) {
      // Central midfielder forms a crisp triangle link opposite the carrier's lane
      const sideShift = ballZ >= 0 ? -1 : 1;
      tz = clamp(ballZ * 0.25 + sideShift * (isBigPitch ? 3.2 : 2.4), -halfH + 1.5, halfH - 1.5);
    } else if (isBallSideWing) {
      // Use full pitch width on ball side
      tz = laneBias * (halfH * (isBigPitch ? 0.68 : 0.60));
    } else {
      // Weak-side runner slides slightly inside toward dangerous diagonal space
      tz = laneBias * (halfH * (isBigPitch ? 0.44 : 0.42));
    }
  } else {
    // Defender maintains safe outlet anchor & counter-attack cover behind the ball
    const ballAdvance = clamp((ballX - ownGoalX) * attackDir, 0, halfW * 2);
    const maxSupportX = ownGoalX + attackDir * Math.min(halfW * 1.18, ballAdvance * 0.56 + (isBigPitch ? 6.0 : 4.2));
    tx = clamp(lerp((ballX + ownGoalX) * 0.44, maxSupportX, 0.45), -halfW + 3.6, halfW - 3.6);
    tz = clamp(ballZ * 0.26 + laneBias * (isBigPitch ? 3.0 : 2.1), -halfH * 0.60, halfH * 0.60);
  }

  // Ensure a clean minimum passing angle relative to carrier
  const dx = tx - carrierX;
  const dz = tz - carrierZ;
  const dist = Math.hypot(dx, dz);
  const minTriangleDist = isBigPitch ? 4.2 : 3.2;
  if (dist < minTriangleDist && dist > 1e-4) {
    const push = minTriangleDist - dist;
    tx += (dx / dist) * push;
    tz += (dz / dist) * push;
  }

  out.x = clamp(tx, -halfW + 1.6, halfW - 1.6);
  out.z = clamp(tz, -halfH + 1.35, halfH - 1.35);
  return out;
}

/**
 * Prevents multiple off-ball teammates from converging into the exact same spot
 * (mutates `out`, zero allocations).
 */
export function applyTeammateSpacing(out, targetX, targetZ, self, teammates, halfW, halfH) {
  const minSpace = halfW > 20 ? 4.4 : 3.4;
  let tx = targetX;
  let tz = targetZ;

  for (let i = 0; i < teammates.length; i++) {
    const mate = teammates[i];
    if (mate === self || mate.team !== self.team || mate.role === 'keeper') continue;
    const dx = tx - mate.x;
    const dz = tz - mate.z;
    const dSq = dx * dx + dz * dz;
    if (dSq < minSpace * minSpace) {
      if (dSq > 1e-4) {
        const d = Math.sqrt(dSq);
        const push = (minSpace - d) * 0.48;
        tx += (dx / d) * push;
        tz += (dz / d) * push;
      } else {
        // Exact overlap: separate along self's side relative to teammate (or deterministic lateral axis)
        const sdx = self.x - mate.x;
        const sdz = self.z - mate.z;
        const sDist = Math.hypot(sdx, sdz);
        const dirX = sDist > 1e-4 ? sdx / sDist : 0;
        const dirZ = sDist > 1e-4 ? sdz / sDist : (mate.z >= 0 ? -1 : 1);
        const push = minSpace * 0.48;
        tx += dirX * push;
        tz += dirZ * push;
      }
    }
  }

  out.x = clamp(tx, -halfW + 1.5, halfW - 1.5);
  out.z = clamp(tz, -halfH + 1.3, halfH - 1.3);
  return out;
}

/**
 * Computes intelligent defensive positioning for non-pressing teammates:
 * - Defenders: hold goal-side cover behind presser & track dangerous opposing runners
 * - Midfielders: screen central passing lanes between carrier & deepest threat
 * - Strikers: hold counter-attack outlet pocket while respecting recovery shape
 * Mutates `out` (zero allocations).
 */
export function computeDefensiveTacticalTarget(out, {
  role,
  laneBias,
  attackDir,
  ownGoalX,
  halfW,
  halfH,
  ballX,
  ballZ,
  presserX = ballX,
  presserZ = ballZ,
  runnerX = Number.NaN,
  runnerZ = Number.NaN,
  hasDangerousRunner = false,
  transitionRecover = 0,
  awareness = 0.88,
}) {
  const isBigPitch = halfW > 20;
  let tx;
  let tz;

  if (role === 'defender') {
    // Deep central goal-side cover anchored behind ball and presser
    const baseCoverX = (ballX + ownGoalX * 1.40) / 2.40;
    const baseCoverZ = clamp(ballZ * 0.42 + presserZ * 0.08, -halfH * 0.46, halfH * 0.46);

    if (hasDangerousRunner && Number.isFinite(runnerX) && Number.isFinite(runnerZ)) {
      // Blend toward goal-side tracking of a dangerous runner breaking toward own goal
      const trackX = clamp(runnerX - attackDir * 1.35, Math.min(ownGoalX + attackDir * 3.0, ownGoalX + attackDir * (halfW * 0.9)), Math.max(ownGoalX + attackDir * 3.0, ownGoalX + attackDir * (halfW * 0.9)));
      const trackZ = clamp(runnerZ * 0.82, -halfH * 0.58, halfH * 0.58);
      const trackWeight = 0.58 * awareness;
      tx = lerp(baseCoverX, trackX, trackWeight);
      tz = lerp(baseCoverZ, trackZ, trackWeight);
    } else {
      tx = baseCoverX;
      tz = baseCoverZ;
    }
    // Keep defender on goal side of the ball during deep pressure
    const safeLineX = ballX - attackDir * 1.6;
    if ((tx - safeLineX) * attackDir > 0) {
      tx = lerp(tx, safeLineX, 0.45 * awareness);
    }
  } else if (role === 'midfielder') {
    // Position between ball and own goal on assigned flank, shading inward to cut central passing lanes
    const baseMidX = clamp((ballX + ownGoalX * 0.58) / 1.58, -halfW + 4.2, halfW - 4.2);
    const wingSpread = halfH * (isBigPitch ? 0.46 : 0.42);
    const baseMidZ = ballZ * 0.30 + laneBias * wingSpread;

    if (hasDangerousRunner && Number.isFinite(runnerX) && Number.isFinite(runnerZ)) {
      // Shadow the passing lane midpoint between ball carrier and dangerous attacker
      const laneX = lerp(ballX, runnerX, 0.48);
      const laneZ = lerp(ballZ, runnerZ, 0.48);
      const laneWeight = 0.38 * awareness;
      tx = lerp(baseMidX, laneX, laneWeight);
      tz = lerp(baseMidZ, laneZ, laneWeight);
    } else {
      // Drop slightly deeper right after losing possession to re-form compact shape
      tx = baseMidX - attackDir * transitionRecover * (isBigPitch ? 2.2 : 1.4);
      tz = baseMidZ;
    }
  } else {
    // Striker stays higher as a counter-attack outlet while tucking slightly back during transitions
    const outletLead = (isBigPitch ? 5.6 : 4.0) - transitionRecover * (isBigPitch ? 1.8 : 1.2);
    tx = clamp(ballX + attackDir * outletLead, -halfW + 4.8, halfW - 3.8);
    tz = clamp(ballZ * 0.32, -halfH * 0.48, halfH * 0.48);
  }

  out.x = clamp(tx, -halfW + 1.8, halfW - 1.8);
  out.z = clamp(tz, -halfH + 1.35, halfH - 1.35);
  return out;
}
