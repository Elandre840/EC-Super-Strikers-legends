/**
 * Sprint 3Q: Lightweight, deterministic, zero-allocation player attribute
 * model, playing-style archetype classification, and gameplay modifier helpers
 * for EC Super Strikers.
 *
 * Design principles:
 * - Single source of truth for all 10 football attributes (range 40..99, baseline 74)
 * - 100% backward-compatible with older PlayerProfile / RosterPlayer records
 * - Modest, believable differences (no superhuman/unusable extremes, no magnetic control)
 * - Strictly symmetric rules for Home and Away teams and all input devices
 * - Precomputed once per player on match spawn for zero per-frame allocations
 */

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;

export const ATTR_MIN = 40;
export const ATTR_MAX = 99;
export const ATTR_BASELINE = 74;

export const ATTRIBUTE_KEYS = Object.freeze([
  'pace',
  'acceleration',
  'agility',
  'ballControl',
  'passing',
  'shooting',
  'strength',
  'balance',
  'stamina',
  'tacticalAwareness',
]);

/** Role baselines centered around 74 so every position feels distinct yet balanced. */
const ROLE_BASELINES = Object.freeze({
  keeper: Object.freeze({
    pace: 66,
    acceleration: 68,
    agility: 74,
    ballControl: 66,
    passing: 70,
    shooting: 54,
    strength: 82,
    balance: 78,
    stamina: 74,
    tacticalAwareness: 78,
  }),
  defender: Object.freeze({
    pace: 70,
    acceleration: 68,
    agility: 69,
    ballControl: 69,
    passing: 72,
    shooting: 63,
    strength: 83,
    balance: 79,
    stamina: 77,
    tacticalAwareness: 78,
  }),
  midfielder: Object.freeze({
    pace: 74,
    acceleration: 75,
    agility: 78,
    ballControl: 79,
    passing: 81,
    shooting: 72,
    strength: 71,
    balance: 75,
    stamina: 80,
    tacticalAwareness: 81,
  }),
  striker: Object.freeze({
    pace: 79,
    acceleration: 80,
    agility: 78,
    ballControl: 77,
    passing: 72,
    shooting: 82,
    strength: 72,
    balance: 74,
    stamina: 76,
    tacticalAwareness: 77,
  }),
});

/** Small identity offsets derived from existing PlayStyle values. */
const PLAYSTYLE_OFFSETS = Object.freeze({
  'Speed Finisher': Object.freeze({
    pace: 6,
    acceleration: 6,
    agility: 3,
    ballControl: 1,
    passing: -2,
    shooting: 4,
    strength: -4,
    balance: -1,
    stamina: 2,
    tacticalAwareness: 0,
  }),
  'Street Trickster': Object.freeze({
    pace: 2,
    acceleration: 4,
    agility: 7,
    ballControl: 7,
    passing: 5,
    shooting: -1,
    strength: -5,
    balance: 4,
    stamina: 1,
    tacticalAwareness: 3,
  }),
  'Clinical Striker': Object.freeze({
    pace: 1,
    acceleration: 2,
    agility: 1,
    ballControl: 4,
    passing: 0,
    shooting: 8,
    strength: 3,
    balance: 2,
    stamina: 0,
    tacticalAwareness: 5,
  }),
  'Box-to-Box': Object.freeze({
    pace: 1,
    acceleration: 1,
    agility: 1,
    ballControl: 1,
    passing: 3,
    shooting: 0,
    strength: 5,
    balance: 4,
    stamina: 7,
    tacticalAwareness: 4,
  }),
});

/** Subtle club identity nudges (applied identically whether club is Home or Away). */
const CLUB_STYLE_OFFSETS = Object.freeze({
  Technical: Object.freeze({ ballControl: 3, passing: 4, agility: 2, tacticalAwareness: 2, strength: -2 }),
  Counter: Object.freeze({ pace: 4, acceleration: 4, shooting: 2, stamina: 2, passing: -1 }),
  Physical: Object.freeze({ strength: 5, balance: 4, stamina: 3, agility: -2, ballControl: -1 }),
  Balanced: Object.freeze({}),
});

/** Maps UI/roster short position codes to simulation PlayerRole. */
export function rosterPositionToSimRole(position) {
  if (position === 'GK') return 'keeper';
  if (position === 'DF' || position === 'RB') return 'defender';
  if (position === 'MF' || position === 'CM' || position === 'CAM') return 'midfielder';
  return 'striker';
}

function clampAttr(value, fallback) {
  return clamp(Math.round(Number.isFinite(value) ? value : fallback), ATTR_MIN, ATTR_MAX);
}

/**
 * Produces a complete, validated PlayerAttributes object from optional partial
 * saved overrides, falling back safely to role + existing PlayStyle + optional club style.
 */
export function normalizePlayerAttributes(rawAttributes, role = 'midfielder', playStyle = 'Box-to-Box', clubPlayStyle = 'Balanced') {
  const baseRole = ROLE_BASELINES[role] || ROLE_BASELINES.midfielder;
  const styleMod = PLAYSTYLE_OFFSETS[playStyle] || PLAYSTYLE_OFFSETS['Box-to-Box'];
  const clubMod = CLUB_STYLE_OFFSETS[clubPlayStyle] || CLUB_STYLE_OFFSETS.Balanced;
  const raw = rawAttributes && typeof rawAttributes === 'object' ? rawAttributes : null;

  const out = {};
  for (let i = 0; i < ATTRIBUTE_KEYS.length; i++) {
    const k = ATTRIBUTE_KEYS[i];
    const derived = baseRole[k] + (styleMod[k] || 0) + (clubMod[k] || 0);
    const val = raw && raw[k] !== undefined ? raw[k] : derived;
    out[k] = clampAttr(val, derived);
  }
  return out;
}

/**
 * Classifies a player's emergent playing archetype directly from their attributes.
 * Purely descriptive & emergent — grants no extra hidden abilities or buttons.
 */
export function classifyPlayingArchetype(attrs) {
  const a = attrs || ROLE_BASELINES.midfielder;
  const speedScore = (a.pace + a.acceleration) * 0.5;
  const playmakerScore = (a.passing + a.ballControl + a.tacticalAwareness) / 3;
  const finisherScore = a.shooting * 0.78 + a.tacticalAwareness * 0.22;
  const ballWinnerScore = (a.strength + a.balance) * 0.5;

  const avg = (speedScore + playmakerScore + finisherScore + ballWinnerScore) * 0.25;
  const maxScore = Math.max(speedScore, playmakerScore, finisherScore, ballWinnerScore);

  // Truly balanced players stay ALL_ROUNDER when no pillar leads clearly
  if (maxScore - avg < 3.0) {
    return 'ALL_ROUNDER';
  }
  if (maxScore === speedScore && speedScore >= 79) return 'SPEEDSTER';
  if (maxScore === finisherScore && finisherScore >= 78) return 'FINISHER';
  if (maxScore === ballWinnerScore && ballWinnerScore >= 78) return 'BALL_WINNER';
  if (maxScore === playmakerScore && playmakerScore >= 77) return 'PLAYMAKER';
  return 'ALL_ROUNDER';
}

export function getArchetypeLabel(archetype) {
  if (archetype === 'SPEEDSTER') return 'Speedster';
  if (archetype === 'PLAYMAKER') return 'Playmaker';
  if (archetype === 'FINISHER') return 'Finisher';
  if (archetype === 'BALL_WINNER') return 'Ball Winner';
  return 'All-Rounder';
}

/** Normalized offset from baseline 74 in [-1, +1] (at 48..99). */
function normOffset(val) {
  return clamp(((Number.isFinite(val) ? val : ATTR_BASELINE) - ATTR_BASELINE) / 25, -1.2, 1.0);
}

/** Sprint/base pace multiplier [0.93..1.07]. Centered cleanly at 1.0 for attribute 74. */
export function getPaceMultiplier(attrs) {
  return clamp(1.0 + normOffset(attrs?.pace) * 0.068, 0.93, 1.07);
}

/** Acceleration response multiplier [0.88..1.12]. */
export function getAccelerationMultiplier(attrs) {
  return clamp(1.0 + normOffset(attrs?.acceleration) * 0.115, 0.88, 1.12);
}

/** Agility multiplier for turning retention, facing snap & cut-back poise [0.88..1.14]. */
export function getAgilityTurnMultiplier(attrs) {
  return clamp(1.0 + normOffset(attrs?.agility) * 0.13, 0.88, 1.14);
}

/**
 * First-touch ball control scale [0.84..1.16].
 * > 1.0 = cleaner, tighter trap & slightly quicker recovery;
 * < 1.0 = modestly heavier cushion on difficult passes (never magnetic).
 */
export function getBallControlTouchScale(attrs) {
  return clamp(1.0 + normOffset(attrs?.ballControl) * 0.15, 0.84, 1.16);
}

/** Close dribble tether responsiveness multiplier [0.92..1.08]. */
export function getDribbleControlMultiplier(attrs) {
  return clamp(1.0 + normOffset(attrs?.ballControl) * 0.045 + normOffset(attrs?.agility) * 0.035, 0.92, 1.08);
}

/** Pass velocity consistency factor [0.96..1.05]. */
export function getPassSpeedFactor(attrs) {
  return clamp(1.0 + normOffset(attrs?.passing) * 0.045, 0.96, 1.05);
}

/**
 * Pass inaccuracy scale [0.35..1.55] used for modest contextual pass variance.
 * High passing keeps passes crisp; lower passing adds mild spread on long/pressured balls.
 */
export function getPassErrorScale(attrs) {
  return clamp(1.0 - normOffset(attrs?.passing) * 0.55, 0.35, 1.55);
}

/**
 * Deterministic contextual pass error angle (radians).
 * Returns 0 on short open passes for skilled passers; modest deviation on long/pressured balls.
 */
export function computePassErrorAngle(attrs, dist, isPressured, signedNoise = 0) {
  const errScale = getPassErrorScale(attrs);
  const distFactor = clamp((dist - 5.0) / 16.0, 0, 1);
  const pressFactor = isPressured ? 0.018 : 0.005;
  const maxErr = clamp((distFactor * 0.026 + pressFactor) * errScale, 0, 0.058);
  return clamp(signedNoise, -1, 1) * maxErr;
}

/** Modest shot power multiplier [0.95..1.06]. */
export function getShotPowerMultiplier(attrs) {
  return clamp(1.0 + normOffset(attrs?.shooting) * 0.055, 0.95, 1.06);
}

/**
 * Shot spread scale [0.72..1.26] (lower = tighter accuracy).
 * Avoids guaranteed lasers while rewarding composed finishers.
 */
export function getShotSpreadScale(attrs) {
  return clamp(1.0 - normOffset(attrs?.shooting) * 0.25, 0.72, 1.26);
}

/**
 * Physical strength multiplier relative to role neutral [0.90..1.14].
 * Preserves goalkeeper baseline anchor while allowing strong defenders & agile wingers to differ.
 */
export function getStrengthMultiplier(attrs, role = 'midfielder') {
  const roleBase = ROLE_BASELINES[role]?.strength ?? ATTR_BASELINE;
  const delta = clamp(((attrs?.strength ?? roleBase) - roleBase) / 25, -1, 1);
  const roleFloor = role === 'keeper' ? 1.12 : role === 'defender' ? 1.06 : role === 'striker' ? 0.98 : 1.0;
  return clamp(roleFloor + delta * 0.085, 0.90, 1.16);
}

/** Balance recovery speed multiplier [0.86..1.18]. */
export function getBalanceRecoveryMultiplier(attrs) {
  return clamp(1.0 + normOffset(attrs?.balance) * 0.16, 0.86, 1.18);
}

/** Balance dip multiplier when absorbing contact (lower = sturdier) [0.84..1.16]. */
export function getBalanceImpactScale(attrs) {
  return clamp(1.0 - normOffset(attrs?.balance) * 0.14, 0.84, 1.16);
}

/** Sprint/skill stamina drain multiplier (lower = lasts longer) [0.82..1.18]. */
export function getStaminaDrainMultiplier(attrs) {
  return clamp(1.0 - normOffset(attrs?.stamina) * 0.16, 0.82, 1.18);
}

/** Stamina recovery rate multiplier [0.88..1.16]. */
export function getStaminaRecoveryMultiplier(attrs) {
  return clamp(1.0 + normOffset(attrs?.stamina) * 0.14, 0.88, 1.16);
}

/** Tactical awareness multiplier blended softly into Sprint 3P [0.86..1.12]. */
export function getTacticalAwarenessFactor(attrs) {
  return clamp(1.0 + normOffset(attrs?.tacticalAwareness) * 0.12, 0.86, 1.12);
}

/**
 * Convenience helper to precompute all cached runtime multipliers once on player spawn
 * so hot simulation loops stay strictly zero-allocation and branch-light.
 */
export function buildAttributeModifiers(attrs, role) {
  return {
    paceMult: getPaceMultiplier(attrs),
    accelMult: getAccelerationMultiplier(attrs),
    agilityMult: getAgilityTurnMultiplier(attrs),
    ballControlScale: getBallControlTouchScale(attrs),
    dribbleMult: getDribbleControlMultiplier(attrs),
    passSpeedFactor: getPassSpeedFactor(attrs),
    passErrScale: getPassErrorScale(attrs),
    shotPowerMult: getShotPowerMultiplier(attrs),
    shotSpreadScale: getShotSpreadScale(attrs),
    strengthMult: getStrengthMultiplier(attrs, role),
    balanceRecMult: getBalanceRecoveryMultiplier(attrs),
    balanceDipScale: getBalanceImpactScale(attrs),
    staminaDrainMult: getStaminaDrainMultiplier(attrs),
    staminaRecMult: getStaminaRecoveryMultiplier(attrs),
    awarenessFactor: getTacticalAwarenessFactor(attrs),
    archetype: classifyPlayingArchetype(attrs),
  };
}
