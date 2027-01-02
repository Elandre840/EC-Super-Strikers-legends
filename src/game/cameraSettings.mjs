/** @typedef {import('../types').CameraSettings} CameraSettings */

/** @type {Readonly<CameraSettings>} */
export const DEFAULT_CAMERA_SETTINGS = Object.freeze({
  mode: 'follow',
  zoom: 1,
  height: 0,
  smoothing: 4.5,
});

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** Validate untrusted saved or UI settings and return a fresh settings value. */
export function normalizeCameraSettings(value) {
  const candidate = value && typeof value === 'object' ? value : {};
  const mode =
    candidate.mode === 'broadcast' ||
    candidate.mode === 'global' ||
    candidate.mode === 'side' ||
    candidate.mode === 'follow'
      ? candidate.mode
      : DEFAULT_CAMERA_SETTINGS.mode;
  const numberOrDefault = (v, fallback, min, max) =>
    typeof v === 'number' && Number.isFinite(v) ? clamp(v, min, max) : fallback;

  return {
    mode,
    zoom: numberOrDefault(candidate.zoom, DEFAULT_CAMERA_SETTINGS.zoom, 0.85, 1.20),
    height: numberOrDefault(candidate.height, DEFAULT_CAMERA_SETTINGS.height, -2, 4),
    smoothing: numberOrDefault(candidate.smoothing, DEFAULT_CAMERA_SETTINGS.smoothing, 2.5, 8),
  };
}

/** Offline-safe persistence helpers accept an injectable storage for deterministic tests. */
export function loadCameraSettings(storage) {
  try {
    const store = storage || globalThis.localStorage;
    const raw = store?.getItem('ecss_camera_settings_v1');
    return raw ? normalizeCameraSettings(JSON.parse(raw)) : { ...DEFAULT_CAMERA_SETTINGS };
  } catch {
    return { ...DEFAULT_CAMERA_SETTINGS };
  }
}

export function saveCameraSettings(value, storage) {
  const settings = normalizeCameraSettings(value);
  try {
    const store = storage || globalThis.localStorage;
    store?.setItem('ecss_camera_settings_v1', JSON.stringify(settings));
  } catch {
    // Camera preferences are optional; a storage failure leaves in-memory settings active.
  }
  return settings;
}

/**
 * Project screen/joystick input (mx = right, mz = down/back) onto the horizontal XZ pitch plane
 * using the camera's yaw so pushing forward moves straight into the visible pitch direction
 * with zero vertical component and zero pitch feedback loop.
 * Mutates `out` (zero allocations).
 */
export function projectCameraRelativeMovement(out, mx, mz, camYaw) {
  const fwdX = Math.sin(camYaw);
  const fwdZ = Math.cos(camYaw);
  // Right vector = cross(forward, up) = (-fwdZ, 0, fwdX)
  const rightX = -fwdZ;
  const rightZ = fwdX;
  const forwardAmt = -mz; // joystick up (-1) = forward (+1)
  const rightAmt = mx;
  out.mx = forwardAmt * fwdX + rightAmt * rightX;
  out.mz = forwardAmt * fwdZ + rightAmt * rightZ;
  return out;
}

/**
 * Compute desired camera position & look-at target (mutates `target` with zero allocations).
 * Supports:
 * - 'broadcast': Elevated sideline TV/Tele camera with pitch-focused framing (~90% pitch).
 * - 'follow':    Stable behind-the-player Third-Person Follow camera when `playerYaw` is supplied
 *                (fixed bounded pitch angle — never dives into turf when near walls or running forward).
 * - 'global':    Wide tactical overhead-angled view.
 * - 'side':      Fixed-distance elevated sideline rail camera.
 */
export function updateCameraTarget(
  target,
  settings,
  teamSize,
  isStreet,
  halfW,
  halfH,
  phase,
  ballX,
  ballZ,
  playerX,
  playerZ,
  players,
  playerYaw = Number.NaN,
) {
  const is5v5 = teamSize === 5;
  const zoom = settings.zoom;
  const pitchScale = Math.max(1, halfW / 18.7);
  const clampedCamScale = Math.min(1.48, pitchScale);
  const baseY = is5v5
    ? (isStreet ? 13.4 : 15.8 + (clampedCamScale - 1) * 5.2)
    : (isStreet ? 11.6 : 13.2);
  const baseZ = is5v5
    ? (isStreet ? 16.4 : 19.6 + (clampedCamScale - 1) * 6.0)
    : (isStreet ? 14.2 : 16.0);

  // True behind-player Third-Person Follow camera (stable pitch, never ground-dives)
  if (
    settings.mode === 'follow' &&
    Number.isFinite(playerX) &&
    Number.isFinite(playerZ) &&
    Number.isFinite(playerYaw) &&
    phase !== 'kickoff' &&
    phase !== 'attract'
  ) {
    const fwdX = Math.sin(playerYaw);
    const fwdZ = Math.cos(playerYaw);
    const backDist = (is5v5 ? 9.6 : 8.6) / zoom;
    const baseHeight = clamp((is5v5 ? 4.4 : 4.0) / zoom + settings.height * 0.45, 2.9, 6.2);

    // Fixed, bounded downward pitch angle (radians) — NEVER derived from joystick or wall clamp!
    const pitchAngle = clamp(0.28 + settings.height * 0.025, 0.21, 0.40); // ~16 deg default (12..23 deg)
    const lookHorizDist = 11.0;

    let rawCamX = playerX - fwdX * backDist;
    let rawCamZ = playerZ - fwdZ * backDist;
    let camY = baseHeight;

    // Gentle horizontal ball sightline offset (does NOT alter vertical pitch!)
    let sightYaw = playerYaw;
    const bdx = ballX - playerX;
    const bdz = ballZ - playerZ;
    const bDist = Math.hypot(bdx, bdz);
    if (bDist > 2.0) {
      const ballYaw = Math.atan2(bdx, bdz);
      let dYaw = ballYaw - playerYaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      sightYaw = playerYaw + clamp(dYaw * 0.20, -0.22, 0.22);
    }

    if (phase === 'goal') {
      rawCamX = ballX - fwdX * 8.2;
      rawCamZ = ballZ + 4.2;
      camY = clamp(4.2 + settings.height * 0.35, 3.1, 5.8);
      sightYaw = Math.atan2(ballX - rawCamX, ballZ - rawCamZ);
    }

    // Clamp away from north grandstand (-Z) & end walls without tilting camera straight down
    const minZ = -(halfH + 0.8);
    const maxZ = halfH + 3.2;
    const maxAbsX = halfW + 2.0;
    const camX = clamp(rawCamX, -maxAbsX, maxAbsX);
    const camZ = clamp(rawCamZ, minZ, maxZ);

    const lookFwdX = Math.sin(sightYaw);
    const lookFwdZ = Math.cos(sightYaw);
    const lookX = camX + lookFwdX * lookHorizDist;
    const lookZ = camZ + lookFwdZ * lookHorizDist;
    // Derive lookY from FIXED pitch angle relative to camera height so pitch stays rock-solid
    const lookY = camY - Math.tan(pitchAngle) * lookHorizDist;

    target.x = camX;
    target.y = camY;
    target.z = camZ;
    target.lookX = lookX;
    target.lookY = lookY;
    target.lookZ = lookZ;
    return;
  }

  let focusX = ballX;
  let focusZ = ballZ;

  if (settings.mode === 'follow' && Number.isFinite(playerX) && Number.isFinite(playerZ)) {
    const distance = Math.hypot(ballX - playerX, ballZ - playerZ);
    const ballWeight = clamp(0.32 + Math.max(0, distance - 2) * 0.065, 0.32, 0.80);
    focusX = playerX + (ballX - playerX) * ballWeight;
    focusZ = playerZ + (ballZ - playerZ) * ballWeight;
  } else if (settings.mode === 'broadcast' || settings.mode === 'global' || settings.mode === 'side') {
    const ballWeight = settings.mode === 'broadcast' ? 2.2 : 1.6;
    const clusterRadius = settings.mode === 'broadcast' ? 12.0 : 8.5;
    let sumX = ballX * ballWeight;
    let sumZ = ballZ * ballWeight;
    let count = ballWeight;
    for (let i = 0; i < players.length; i++) {
      const player = players[i];
      if (Math.hypot(player.x - ballX, player.z - ballZ) <= clusterRadius) {
        sumX += player.x;
        sumZ += player.z;
        count += 1;
      }
    }
    focusX = sumX / count;
    focusZ = sumZ / count;
  }

  const panXRatio = settings.mode === 'side' ? 0.48 : settings.mode === 'broadcast' ? 0.62 : 0.56;
  const panX = halfW * panXRatio;
  const panZ = halfH * 0.42;
  let cameraY = baseY;
  let cameraDistance = baseZ;
  let lookZBias = 0;

  if (settings.mode === 'broadcast') {
    // Low-angle telephoto TV/Tele framing (far touchline & thin board strip at top edge, upright players, ~90%+ grass)
    cameraY = is5v5
      ? (isStreet ? 7.6 : 9.5 * Math.min(1.08, pitchScale / 1.337 + 0.001))
      : (isStreet ? 6.8 : 7.5);
    cameraDistance = is5v5
      ? (isStreet ? 19.2 : 25.0 * Math.min(1.08, pitchScale / 1.337 + 0.001))
      : (isStreet ? 16.4 : 19.0);
    // Shift look target toward near side so top edge hugs the far touchline / thin board strip at FOV=36
    lookZBias = is5v5 ? (isStreet ? 6.2 : 9.3) : (isStreet ? 5.1 : 6.1);
    if (phase === 'goal') {
      focusX += (ballX - focusX) * 0.72;
      focusZ += (ballZ - focusZ) * 0.72;
      cameraY = Math.max(7.2, cameraY * 0.90);
      cameraDistance = Math.max(15.5, cameraDistance * 0.82);
      lookZBias = 0;
    }
  } else if (settings.mode === 'global') {
    cameraY += 4.4;
    cameraDistance += Math.min(6.5, halfW * 0.25);
    lookZBias = is5v5 ? 2.6 : 1.6;
  } else if (settings.mode === 'side') {
    cameraY += 4.8;
    cameraDistance = Math.max(baseZ + 6.5, halfW * 1.02);
  }

  if (phase === 'goal' && settings.mode === 'follow') {
    focusX += (ballX - focusX) * 0.72;
    focusZ += (ballZ - focusZ) * 0.72;
    cameraY = is5v5 ? 9.6 : 8.8;
    cameraDistance = is5v5 ? 13 : 12;
  }

  const trackedX = clamp(focusX, -panX, panX);
  const trackedZ = clamp(focusZ, -panZ, panZ);
  const cameraXScale = settings.mode === 'broadcast' ? 0.78 : 0.62;
  const lookXScale = settings.mode === 'follow' ? 0.68 : settings.mode === 'broadcast' ? 0.90 : 0.82;
  const lookZScale = settings.mode === 'broadcast' ? 0.20 : 0.55;
  const camZTrackScale = settings.mode === 'side' ? 0 : settings.mode === 'broadcast' ? 0.14 : 0.22;
  const maxLookX = halfW * (settings.mode === 'broadcast' ? 0.72 : 0.60);
  const cameraX = clamp(trackedX * cameraXScale, -panX, panX);

  target.x = cameraX;
  target.y = Math.max(2.5, cameraY / zoom + settings.height);
  target.z = cameraDistance / zoom + trackedZ * camZTrackScale;
  target.lookX = clamp(trackedX * lookXScale, -maxLookX, maxLookX);
  target.lookY = 0.7;
  target.lookZ =
    settings.mode === 'side'
      ? 0
      : clamp(trackedZ * lookZScale, -halfZLimit(halfH), halfZLimit(halfH)) + lookZBias;
}

/** Vertical FOV (degrees) used for telephoto Broadcast framing during active play vs default 48 deg elsewhere. */
export function getTargetCameraFov(mode, phase) {
  return mode === 'broadcast' && phase === 'playing' ? 36 : 48;
}

const halfZLimit = (halfH) => halfH * 0.42;

/** Frame-rate independent smoothing step equivalent to Three.js MathUtils.damp. */
export function dampCameraValue(current, target, smoothing, dt) {
  return target + (current - target) * Math.exp(-smoothing * dt);
}
