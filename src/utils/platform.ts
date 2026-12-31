import { Capacitor } from '@capacitor/core';

/**
 * Returns true when running inside the packaged Capacitor Android/iOS app.
 */
export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/**
 * Returns true when optional server-backed AI endpoints (/api/*) are unavailable
 * because the device is offline or running as a standalone APK without a backend.
 */
export function isAIOfflineOrStandalone(): boolean {
  if (isNativeApp()) return true;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  return false;
}
