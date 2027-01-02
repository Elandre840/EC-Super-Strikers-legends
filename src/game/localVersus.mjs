/**
 * Shared, deterministic, zero-allocation local couch-versus configuration,
 * pitch preset dimensions, and independent input-routing helpers
 * (used by engine & regression tests).
 *
 * @typedef {'gamepad' | 'touch' | 'keyboard'} LocalInputDevice
 * @typedef {'broadcast' | 'follow' | 'global' | 'side'} CameraMode
 * @typedef {3 | 5} TeamSize
 * @typedef {{ enabled: boolean, homeInput: LocalInputDevice, awayInput: LocalInputDevice, teamSize: TeamSize, cameraMode: CameraMode }} LocalVersusConfig
 * @typedef {{ halfW: number, halfH: number, goalHalfWidth: number, goalHeight: number, goalDepth: number, matchDuration: number }} PitchDimensions
 */

/**
 * Configurable pitch dimensions by match format.
 * 5v5 Quick & Local Versus expanded ~34% in length & width (50.0 x 31.2 m)
 * preserving the 1.60:1 aspect ratio and existing goal/player physical scale.
 * @type {Readonly<Record<'3v3_street' | '3v3_quick' | '5v5_street' | '5v5_quick', Readonly<PitchDimensions>>>}
 */
export const PITCH_PRESETS = Object.freeze({
  '3v3_street': Object.freeze({ halfW: 13.3, halfH: 8.2, goalHalfWidth: 2.35, goalHeight: 2.05, goalDepth: 1.65, matchDuration: 60 }),
  '3v3_quick': Object.freeze({ halfW: 15.9, halfH: 9.9, goalHalfWidth: 2.75, goalHeight: 2.3, goalDepth: 1.65, matchDuration: 90 }),
  '5v5_street': Object.freeze({ halfW: 16.1, halfH: 10.1, goalHalfWidth: 2.7, goalHeight: 2.15, goalDepth: 1.75, matchDuration: 60 }),
  '5v5_quick': Object.freeze({ halfW: 25.0, halfH: 15.6, goalHalfWidth: 3.05, goalHeight: 2.4, goalDepth: 1.75, matchDuration: 90 }),
});

/**
 * Returns the active pitch dimensions for a given team size and mode.
 * @param {TeamSize} teamSize
 * @param {boolean} isStreet
 * @returns {Readonly<PitchDimensions>}
 */
export function getPitchDimensions(teamSize, isStreet) {
  if (teamSize === 5) {
    return isStreet ? PITCH_PRESETS['5v5_street'] : PITCH_PRESETS['5v5_quick'];
  }
  return isStreet ? PITCH_PRESETS['3v3_street'] : PITCH_PRESETS['3v3_quick'];
}

/** @type {LocalInputDevice[]} */
export const LOCAL_INPUT_DEVICES = ['gamepad', 'touch', 'keyboard'];

/** @type {LocalVersusConfig} */
export const DEFAULT_LOCAL_VERSUS_CONFIG = {
  enabled: false,
  homeInput: 'gamepad',
  awayInput: 'touch',
  teamSize: 5,
  cameraMode: 'broadcast',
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
 * Returns a valid shared Local Versus camera mode ('broadcast' | 'global' | 'side'),
 * defaulting safely to 'broadcast' so Third-Person Follow never favors one human.
 * @param {unknown} value
 * @param {CameraMode} [fallback]
 * @returns {CameraMode}
 */
export function normalizeLocalVersusCameraMode(value, fallback = 'broadcast') {
  return value === 'broadcast' || value === 'global' || value === 'side'
    ? value
    : fallback;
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
  const teamSize = candidate.teamSize === 3 ? 3 : 5;
  const cameraMode = normalizeLocalVersusCameraMode(candidate.cameraMode, 'broadcast');
  return { enabled, homeInput, awayInput, teamSize, cameraMode };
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
