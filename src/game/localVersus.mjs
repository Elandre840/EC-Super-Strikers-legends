/**
 * Shared, deterministic, zero-allocation local couch-versus configuration
 * and independent input-routing helpers (used by engine & regression tests).
 *
 * @typedef {'gamepad' | 'touch' | 'keyboard'} LocalInputDevice
 * @typedef {{ enabled: boolean, homeInput: LocalInputDevice, awayInput: LocalInputDevice }} LocalVersusConfig
 */

/** @type {LocalInputDevice[]} */
export const LOCAL_INPUT_DEVICES = ['gamepad', 'touch', 'keyboard'];

/** @type {LocalVersusConfig} */
export const DEFAULT_LOCAL_VERSUS_CONFIG = {
  enabled: false,
  homeInput: 'gamepad',
  awayInput: 'touch',
};

/**
 * Returns a valid input device string, defaulting safely to `fallback`.
 * @param {unknown} value
 * @param {LocalInputDevice} [fallback]
 * @returns {LocalInputDevice}
 */
export function normalizeLocalInputDevice(value, fallback = 'gamepad') {
  return value === 'gamepad' || value === 'touch' || value === 'keyboard' ? value : fallback;
}

/**
 * Normalizes a Local Versus configuration ensuring both teams always have
 * distinct, valid input devices (no shared/conflicting control assignment).
 * @param {Partial<LocalVersusConfig> | null | undefined} candidate
 * @returns {LocalVersusConfig}
 */
export function normalizeLocalVersusConfig(candidate) {
  if (!candidate || typeof candidate !== 'object') {
    return { ...DEFAULT_LOCAL_VERSUS_CONFIG };
  }
  const enabled = Boolean(candidate.enabled);
  const homeInput = normalizeLocalInputDevice(candidate.homeInput, 'gamepad');
  let awayInput = normalizeLocalInputDevice(candidate.awayInput, homeInput === 'touch' ? 'gamepad' : 'touch');
  if (awayInput === homeInput) {
    awayInput = LOCAL_INPUT_DEVICES.find((d) => d !== homeInput) || 'touch';
  }
  return { enabled, homeInput, awayInput };
}

/** Creates a fresh, isolated per-device / per-player input state object. */
export function createEmptyInputState() {
  return {
    moveX: 0,
    moveZ: 0,
    sprint: false,
    pressHeld: false,
    shootHeld: false,
    passPressed: false,
    switchPressed: false,
    skillPressed: false,
    tacklePressed: false,
    slidePressed: false,
  };
}

/** Clears only one-shot edge flags (preserves Sprint 3H.1 held inputs). */
export function clearInputEdges(input) {
  input.passPressed = false;
  input.switchPressed = false;
  input.skillPressed = false;
  input.tacklePressed = false;
  input.slidePressed = false;
  return input;
}

/** Resets both movement/held and edge flags (safe on pause/suspend/disconnect). */
export function resetInputState(input) {
  input.moveX = 0;
  input.moveZ = 0;
  input.sprint = false;
  input.pressHeld = false;
  input.shootHeld = false;
  return clearInputEdges(input);
}

/** Copies one isolated device buffer into a team's input state without allocating. */
export function copyInputState(target, source) {
  target.moveX = source.moveX;
  target.moveZ = source.moveZ;
  target.sprint = source.sprint;
  target.pressHeld = source.pressHeld;
  target.shootHeld = source.shootHeld;
  target.passPressed = source.passPressed;
  target.switchPressed = source.switchPressed;
  target.skillPressed = source.skillPressed;
  target.tacklePressed = source.tacklePressed;
  target.slidePressed = source.slidePressed;
  return target;
}

/** Returns which device owns a given team in Local Versus mode. */
export function getDeviceForTeam(config, team) {
  return team === 'away' ? config.awayInput : config.homeInput;
}

/** Returns human-friendly label for a local input device. */
export function getDeviceLabel(device) {
  if (device === 'gamepad') return 'Xbox Controller';
  if (device === 'touch') return 'Touchscreen';
  return 'Keyboard';
}

/** Symmetric defensive jockey position toward own goal for home (-halfW) or away (+halfW). */
export function computeJockeySpot(out, team, halfW, halfH, focusX, focusZ, jockeyDist = 1.45) {
  const ownGoalX = team === 'away' ? halfW : -halfW;
  const goalDirX = ownGoalX - focusX;
  const goalDirZ = -focusZ;
  const goalDist = Math.hypot(goalDirX, goalDirZ) || 1;
  out.x = Math.max(-halfW + 0.7, Math.min(halfW - 0.7, focusX + (goalDirX / goalDist) * jockeyDist));
  out.z = Math.max(-halfH + 0.7, Math.min(halfH - 0.7, focusZ + (goalDirZ / goalDist) * jockeyDist));
  return out;
}
