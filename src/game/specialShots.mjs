/**
 * Shared, deterministic, zero-allocation helpers for Sprint 3T:
 * - Configurable match duration (2, 5, 10, 15, 20 min + custom clamp)
 * - Optional double-tap Fast Shot mechanic
 * - Super Striker energy meter (0–100) & confirmed-event earning rules
 * - Super Striker Shot eligibility, consumption & activation helpers
 *
 * Used by both the live Three.js engine and automated regression tests.
 */

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// ---------------------------------------------------------------------------
// 1. Match Duration
// ---------------------------------------------------------------------------

/** Preset match durations in seconds (2, 5, 10, 15, 20 minutes). */
export const MATCH_DURATION_PRESETS = Object.freeze([120, 300, 600, 900, 1200]);

/** Minimum & maximum allowed custom match duration in seconds. */
export const MATCH_DURATION_MIN_SEC = 60;
export const MATCH_DURATION_MAX_SEC = 1800;

/** Default friendly match duration (2 minutes). */
export const DEFAULT_MATCH_DURATION_SEC = 120;

/**
 * Safely normalizes any requested match duration (seconds) into [60, 1800].
 * Falls back cleanly on missing, NaN, or non-positive values.
 * @param {unknown} candidate
 * @param {number} [fallback]
 * @returns {number}
 */
export function normalizeMatchDuration(candidate, fallback = DEFAULT_MATCH_DURATION_SEC) {
  const num = Number(candidate);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.round(clamp(num, MATCH_DURATION_MIN_SEC, MATCH_DURATION_MAX_SEC));
}

/**
 * Compact display label for a match duration in seconds (e.g. 120 -> "2m", 90 -> "1m30").
 * @param {number} sec
 * @returns {string}
 */
export function formatMatchDurationLabel(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (r === 0) return `${m}m`;
  return `${m}m${String(r).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// 2. Double-Tap Fast Shot
// ---------------------------------------------------------------------------

export const FAST_SHOT_DOUBLE_TAP_WINDOW = 0.28; // seconds between two shoot presses
export const FAST_SHOT_TAP_HOLD_MAX = 0.16; // hold duration under which a release counts as a quick tap
export const FAST_SHOT_PENDING_RELEASE_SEC = 0.18; // brief wait after quick tap for second tap
export const FAST_SHOT_COOLDOWN = 0.45; // seconds before another fast shot can trigger
export const FAST_SHOT_POWER_SCALE = 1.12; // punchy fast strike velocity multiplier
export const FAST_SHOT_SPREAD_MULT = 1.24; // slightly less accurate than charged shot
export const FAST_SHOT_CHARGE_EQUIV = 0.78; // equivalent strike strength without wind-up

/**
 * Creates a reusable zero-allocation double-tap Fast Shot tracker.
 * @returns {{ lastTapTime: number, cooldown: number, pendingFast: boolean, pendingTapTimer: number, pendingTapCharge: number, pendingMx: number, pendingMz: number }}
 */
export function createFastShotState() {
  return {
    lastTapTime: -999,
    cooldown: 0,
    pendingFast: false,
    pendingTapTimer: 0,
    pendingTapCharge: 0,
    pendingMx: 0,
    pendingMz: 0,
  };
}

/**
 * Resets a Fast Shot tracker (pause, kickoff, turnover, switch).
 * @param {{ lastTapTime: number, cooldown: number, pendingFast: boolean, pendingTapTimer: number, pendingTapCharge: number, pendingMx: number, pendingMz: number }} state
 */
export function resetFastShotState(state) {
  state.lastTapTime = -999;
  state.cooldown = 0;
  state.pendingFast = false;
  state.pendingTapTimer = 0;
  state.pendingTapCharge = 0;
  state.pendingMx = 0;
  state.pendingMz = 0;
  return state;
}

/**
 * Ticks down the Fast Shot cooldown timer (frame-rate independent).
 * @param {{ lastTapTime: number, cooldown: number, pendingFast: boolean, pendingTapTimer: number, pendingTapCharge: number, pendingMx: number, pendingMz: number }} state
 * @param {number} dt
 */
export function stepFastShotState(state, dt) {
  if (state.cooldown > 0) {
    state.cooldown = Math.max(0, state.cooldown - dt);
  }
}

/**
 * Registers a fresh SHOOT press edge and detects a valid double-tap Fast Shot.
 * Returns `true` strictly once on the second tap within the window when off cooldown.
 * @param {{ lastTapTime: number, cooldown: number, pendingFast: boolean, pendingTapTimer: number, pendingTapCharge: number, pendingMx: number, pendingMz: number }} state
 * @param {number} nowSec
 * @param {number} [windowSec]
 * @returns {boolean}
 */
export function registerShootPressForFastShot(state, nowSec, windowSec = FAST_SHOT_DOUBLE_TAP_WINDOW) {
  if (state.cooldown > 0) return false;
  const elapsed = nowSec - state.lastTapTime;
  if (state.pendingTapTimer > 0 || (elapsed > 0 && elapsed <= windowSec)) {
    state.lastTapTime = -999;
    state.pendingTapTimer = 0;
    state.pendingTapCharge = 0;
    state.cooldown = FAST_SHOT_COOLDOWN;
    state.pendingFast = true;
    return true;
  }
  state.lastTapTime = nowSec;
  return false;
}

// ---------------------------------------------------------------------------
// 3. Super Striker Energy Meter (0–100)
// ---------------------------------------------------------------------------

export const SUPER_ENERGY_MIN = 0;
export const SUPER_ENERGY_MAX = 100;

export const SUPER_ENERGY_RATES = Object.freeze({
  groundPass: 3,
  throughPass: 5,
  skillMove: 5,
  standingTackle: 8,
  slideTackle: 15,
  goalScored: 20,
  missedTackle: 0,
});

/**
 * Adds energy for a confirmed gameplay event, safely clamped to [0, 100].
 * Ignores NaN, Infinity, zero, or negative inputs.
 * @param {number} current
 * @param {number} amount
 * @returns {number}
 */
export function addSuperEnergy(current, amount) {
  const base = Number.isFinite(current) ? current : 0;
  const delta = Number.isFinite(amount) && amount > 0 ? amount : 0;
  return clamp(base + delta, SUPER_ENERGY_MIN, SUPER_ENERGY_MAX);
}

/**
 * Returns the energy reward amount for a confirmed event type.
 * Missed tackles strictly yield 0.
 * @param {'groundPass' | 'throughPass' | 'skillMove' | 'standingTackle' | 'slideTackle' | 'goalScored' | 'missedTackle'} eventType
 * @returns {number}
 */
export function getSuperEnergyReward(eventType) {
  switch (eventType) {
    case 'groundPass':
      return SUPER_ENERGY_RATES.groundPass;
    case 'throughPass':
      return SUPER_ENERGY_RATES.throughPass;
    case 'skillMove':
      return SUPER_ENERGY_RATES.skillMove;
    case 'standingTackle':
      return SUPER_ENERGY_RATES.standingTackle;
    case 'slideTackle':
      return SUPER_ENERGY_RATES.slideTackle;
    case 'goalScored':
      return SUPER_ENERGY_RATES.goalScored;
    default:
      return 0;
  }
}

/**
 * Consumes a full Super Striker meter exactly once.
 * Returns 0 when full, otherwise returns the unchanged current value.
 * @param {number} current
 * @returns {{ consumed: boolean, nextEnergy: number }}
 */
export function consumeSuperEnergy(current) {
  const val = Number.isFinite(current) ? current : 0;
  if (val >= SUPER_ENERGY_MAX) {
    return { consumed: true, nextEnergy: 0 };
  }
  return { consumed: false, nextEnergy: clamp(val, SUPER_ENERGY_MIN, SUPER_ENERGY_MAX) };
}

// ---------------------------------------------------------------------------
// 4. Super Striker Shot Eligibility & Trajectory
// ---------------------------------------------------------------------------

export const SUPER_SHOT_SPEED_MULT = 1.24; // fierce fireball impulse within physics stability
export const SUPER_SHOT_MAX_DURATION = 2.2; // seconds before fireball state auto-clears
export const SUPER_SHOT_MIN_AIM_DOT = 0.05; // prevents firing backward away from goal

/**
 * Returns the maximum valid Super Striker Shot distance from the opponent goal line.
 * Scales sensibly with pitch size (3v3 vs expanded 80×50m 5v5).
 * @param {number} halfW
 * @returns {number}
 */
export function getSuperShotMaxRange(halfW) {
  const hw = Number.isFinite(halfW) && halfW > 0 ? halfW : 16;
  return hw * 1.15;
}

/**
 * Strictly validates all Super Striker Shot activation preconditions.
 * @param {{
 *   enabled: boolean,
 *   energy: number,
 *   hasBall: boolean,
 *   isControlled: boolean,
 *   isKeeper: boolean,
 *   isInPlay: boolean,
 *   distToGoal: number,
 *   maxRange: number,
 *   aimDotGoal: number,
 * }} params
 * @returns {boolean}
 */
export function canActivateSuperShot({
  enabled,
  energy,
  hasBall,
  isControlled,
  isKeeper,
  isInPlay,
  distToGoal,
  maxRange,
  aimDotGoal,
}) {
  if (!enabled) return false;
  if (!Number.isFinite(energy) || energy < SUPER_ENERGY_MAX) return false;
  if (!hasBall || !isControlled || isKeeper || !isInPlay) return false;
  if (!Number.isFinite(distToGoal) || !Number.isFinite(maxRange) || distToGoal > maxRange) return false;
  if (!Number.isFinite(aimDotGoal) || aimDotGoal < SUPER_SHOT_MIN_AIM_DOT) return false;
  return true;
}

/**
 * Checks whether an incoming shot bypasses the opposing goalkeeper because it is an
 * active Super Striker Shot. Never affects ordinary shots or friendly keepers.
 * @param {{ active: boolean, team: 'home' | 'away', shotId: number }} activeSuper
 * @param {number} currentShotId
 * @param {'home' | 'away'} keeperTeam
 * @returns {boolean}
 */
export function shouldBypassKeeperForSuperShot(activeSuper, currentShotId, keeperTeam) {
  if (!activeSuper || !activeSuper.active) return false;
  if (currentShotId <= 0 || activeSuper.shotId !== currentShotId) return false;
  return keeperTeam !== activeSuper.team;
}

/**
 * Scales a standard full-charge shot trajectory into a real-physics Super Striker Shot
 * (powerful, crisp, crossbar-safe, no teleportation).
 * @param {{ power: number, baseLoft: number }} out
 * @param {number} goalHeight
 * @param {number} maxSpeedCap
 */
export function applySuperShotTrajectory(out, goalHeight, maxSpeedCap = 44.0) {
  const safeCap = Math.min(maxSpeedCap, Math.max(36.0, maxSpeedCap));
  out.power = clamp(out.power * SUPER_SHOT_SPEED_MULT, 24.0, safeCap);
  out.baseLoft = clamp(out.baseLoft * 0.88, 1.4, goalHeight * 1.95);
  return out;
}
