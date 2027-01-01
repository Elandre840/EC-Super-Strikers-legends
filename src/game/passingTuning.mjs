/**
 * Shared, deterministic, zero-allocation passing, teammate support,
 * and defensive interception helpers (used by both live engine and tests).
 */

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function pointToSegment(px, pz, ax, az, bx, bz) {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  const t = lenSq > 1e-6 ? clamp(((px - ax) * abx + (pz - az) * abz) / lenSq, 0, 1) : 0;
  const cx = ax + abx * t;
  const cz = az + abz * t;
  return { dist: Math.hypot(px - cx, pz - cz), t };
}

/**
 * Continuous lane-obstruction penalty for a single opponent relative to the pass line.
 * Closer blockers in the active middle of the lane penalize more than peripheral grazes.
 */
export function computeLaneObstructionPenalty(oppX, oppZ, passerX, passerZ, recX, recZ) {
  const { dist, t } = pointToSegment(oppX, oppZ, passerX, passerZ, recX, recZ);
  if (t <= 0.12 || t >= 0.90 || dist >= 1.15) return 0;
  const proximity = 1 - dist / 1.15;
  // Slightly stronger penalty when a defender stands close to the passer/mid-lane
  const laneWeight = t < 0.55 ? 1.1 : 0.92;
  return Math.min(0.45, (0.14 + proximity * 0.31) * laneWeight);
}

/**
 * Scores a candidate pass receiver in the intended aim direction while:
 * - strongly favoring directional alignment (including intentional backward aim!)
 * - avoiding teammates behind the intended direction
 * - mildly discouraging bunched <2.2m options when an open teammate is available
 * - weighing lane obstruction smoothly
 */
export function computePassCandidateScore({
  dirX,
  dirZ,
  dx,
  dz,
  dist,
  moveVx,
  moveVz,
  lanePenalty,
}) {
  const safeDist = dist > 0.001 ? dist : 1;
  const dot = (dx * dirX + dz * dirZ) / safeDist;

  // Strongly penalize teammates opposite the intended passing vector
  const behindPenalty = dot < 0 ? 0.55 + Math.abs(dot) * 0.35 : 0;

  // Mild bonus if teammate is moving in rhythm with the aimed direction
  const mSpeed = Math.hypot(moveVx, moveVz);
  const moveBonus = mSpeed > 1.2 ? ((moveVx * dirX + moveVz * dirZ) / mSpeed) * 0.16 : 0;

  // Avoid dumping passes to a teammate glued right next to the passer (<2.2m)
  const crowdPenalty = safeDist < 2.2 ? (2.2 - safeDist) * 0.14 : 0;

  // Gentle distance falloff for very long balls (>12m)
  const longPenalty = Math.max(0, safeDist - 12) * 0.04;

  return dot * 1.45 + moveBonus - behindPenalty - crowdPenalty - longPenalty - Math.min(0.75, lanePenalty);
}

/**
 * Smooth progressive pass velocity & loft (mutates `out` to avoid per-frame allocations).
 * Short passes stay crisp and controllable (~9–12 m/s); medium (~13–15.5 m/s); long (~18–21.5 m/s).
 */
export function computePassTrajectory(out, dist, teamSize) {
  const maxPassSpeed = teamSize === 5 ? 21.5 : 20.0;
  const safeDist = Math.max(0.5, dist);
  let speed;
  if (safeDist <= 6) {
    speed = 8.4 + safeDist * 0.62;
  } else if (safeDist <= 12) {
    speed = 12.12 + (safeDist - 6) * 0.88;
  } else {
    speed = 17.4 + (safeDist - 12) * 0.72;
  }
  out.speed = clamp(speed, 8.6, maxPassSpeed);
  out.bvy =
    safeDist < 10
      ? 0.20 + safeDist * 0.025
      : Math.min(1.38, 0.45 + (safeDist - 10) * 0.068);
  return out;
}

/**
 * Keeps supporting off-ball teammates from clustering too tightly on the ball carrier
 * and shifts them smoothly off an occupied passing lane (mutates `out`).
 */
export function nudgeSupportTarget(
  out,
  targetX,
  targetZ,
  carrierX,
  carrierZ,
  halfW,
  halfH,
) {
  let tx = targetX;
  let tz = targetZ;

  // Keep a healthy minimum triangle spacing from the ball carrier
  const dx = tx - carrierX;
  const dz = tz - carrierZ;
  const d = Math.hypot(dx, dz);
  if (d < 3.1 && d > 0.001) {
    const push = 3.1 - d;
    tx += (dx / d) * push;
    tz += (dz / d) * push;
  }

  out.x = clamp(tx, -halfW + 1.5, halfW - 1.5);
  out.z = clamp(tz, -halfH + 1.25, halfH - 1.25);
  return out;
}

/**
 * Computes realistic defensive interception radius:
 * - Preserves base reach (0.68m 3v3 Street Cage, 0.76m all others)
 * - Shrinks reach when recovering from a missed tackle/slide so timing matters
 * - Slightly trims reach on fast passes passing behind a defender's back
 */
export function getInterceptionEligibilityRadius(
  baseRadius,
  tackleRecoveryTimer,
  ballSpeed,
  bvx,
  bvz,
  defenderFacing,
  defenderVx,
  defenderVz,
) {
  let radius = baseRadius;
  if (tackleRecoveryTimer > 0.15) {
    radius *= 0.78;
  }
  if (ballSpeed > 12) {
    const fx = Math.sin(defenderFacing);
    const fz = Math.cos(defenderFacing);
    const bDirX = bvx / ballSpeed;
    const bDirZ = bvz / ballSpeed;
    // bDir · facing > 0.55 means ball is traveling the same way the defender faces (from behind)
    const fromBehind = bDirX * fx + bDirZ * fz > 0.55;
    const movingAway = (defenderVx * bDirX + defenderVz * bDirZ) > 3.5;
    if (fromBehind && movingAway) {
      radius *= 0.85;
    }
  }
  return radius;
}
