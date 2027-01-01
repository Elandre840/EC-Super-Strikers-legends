export const MAX_FRAME_DELTA_SECONDS = 0.05;
export const MIN_FRAME_DELTA_SECONDS = 0.001;

// Keep the existing variable-step update contract while bounding long stalls.
export function clampFrameDelta(rawSeconds) {
  if (!Number.isFinite(rawSeconds)) return MIN_FRAME_DELTA_SECONDS;
  return Math.min(MAX_FRAME_DELTA_SECONDS, Math.max(MIN_FRAME_DELTA_SECONDS, rawSeconds));
}

// Clear held and edge-triggered controls when a suspended WebView resumes.
export function clearInputForResume(input) {
  input.moveX = 0;
  input.moveZ = 0;
  input.sprint = false;
  input.pressHeld = false;
  input.shootHeld = false;
  input.passPressed = false;
  input.switchPressed = false;
  input.skillPressed = false;
  input.tacklePressed = false;
  input.slidePressed = false;
  return input;
}
