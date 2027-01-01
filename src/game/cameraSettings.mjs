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
  const mode = candidate.mode === 'global' || candidate.mode === 'side' || candidate.mode === 'follow'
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

/** Mutate a reused target object with the current mode's desired camera and look-at points. */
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
) {
  const is5v5 = teamSize === 5;
  const baseY = is5v5 ? (isStreet ? 14 : 15.8) : (isStreet ? 12.2 : 14);
  const baseZ = is5v5 ? (isStreet ? 18.6 : 20.8) : (isStreet ? 16.4 : 17.8);
  let focusX = ballX;
  let focusZ = ballZ;

  if (settings.mode === 'follow' && Number.isFinite(playerX) && Number.isFinite(playerZ)) {
    const distance = Math.hypot(ballX - playerX, ballZ - playerZ);
    const ballWeight = clamp(0.32 + Math.max(0, distance - 2) * 0.065, 0.32, 0.80);
    focusX = playerX + (ballX - playerX) * ballWeight;
    focusZ = playerZ + (ballZ - playerZ) * ballWeight;
  } else if (settings.mode === 'global' || settings.mode === 'side') {
    let sumX = ballX * 1.6;
    let sumZ = ballZ * 1.6;
    let count = 1.6;
    for (let i = 0; i < players.length; i++) {
      const player = players[i];
      if (Math.hypot(player.x - ballX, player.z - ballZ) <= 8.5) {
        sumX += player.x;
        sumZ += player.z;
        count += 1;
      }
    }
    focusX = sumX / count;
    focusZ = sumZ / count;
  }

  const panX = halfW * (settings.mode === 'side' ? 0.48 : 0.56);
  const panZ = halfH * 0.42;
  let cameraY = baseY;
  let cameraDistance = baseZ;

  if (settings.mode === 'global') {
    cameraY += 4.1;
    cameraDistance += Math.min(7.5, halfW * 0.36);
  } else if (settings.mode === 'side') {
    cameraY += 4.8;
    cameraDistance = Math.max(baseZ + 8.5, halfW * 1.12);
  }

  if (phase === 'goal' && settings.mode === 'follow') {
    focusX += (ballX - focusX) * 0.72;
    focusZ += (ballZ - focusZ) * 0.72;
    cameraY = is5v5 ? 9.6 : 8.8;
    cameraDistance = is5v5 ? 13 : 12;
  }

  const zoom = settings.zoom;
  const trackedX = clamp(focusX, -panX, panX);
  const trackedZ = clamp(focusZ, -panZ, panZ);
  const cameraX = clamp(trackedX * 0.62, -panX, panX);

  target.x = cameraX;
  target.y = cameraY / zoom + settings.height;
  target.z = cameraDistance / zoom + (settings.mode === 'side' ? 0 : trackedZ * 0.24);
  target.lookX = clamp(trackedX * (settings.mode === 'follow' ? 0.68 : 0.82), -halfW * 0.6, halfW * 0.6);
  target.lookY = 0.7;
  target.lookZ = settings.mode === 'side' ? 0 : clamp(trackedZ * 0.55, -halfZLimit(halfH), halfZLimit(halfH));
}

const halfZLimit = (halfH) => halfH * 0.42;

/** Frame-rate independent smoothing step equivalent to Three.js MathUtils.damp. */
export function dampCameraValue(current, target, smoothing, dt) {
  return target + (current - target) * Math.exp(-smoothing * dt);
}
