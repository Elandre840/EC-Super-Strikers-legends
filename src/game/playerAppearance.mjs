const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function stableHash(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Stable, cosmetic-only variation derived from an existing player identity and attributes. */
export function getPlayerVisualProfile(playerId, attributes = {}) {
  const hash = stableHash(String(playerId || 'ecss-player'));
  const unit = (shift) => ((hash >>> shift) & 255) / 255;
  const strength = clamp(Number(attributes.strength) || 65, 35, 99);
  const pace = clamp(Number(attributes.pace) || 65, 35, 99);
  const build = (strength - 65) / 34;

  return {
    height: 0.975 + unit(0) * 0.05,
    shoulder: clamp(0.97 + build * 0.065 + (unit(8) - 0.5) * 0.035, 0.94, 1.06),
    leg: clamp(0.98 + ((pace - 65) / 34) * 0.035 + (unit(16) - 0.5) * 0.025, 0.96, 1.04),
    face: hash % 3,
    hairstyle: hash % 6,
    bootAccent: unit(24) > 0.5,
  };
}

/** Visual elbow flex target; does not affect simulation or gameplay timing. */
export function getRunningElbowFlex(armSwing, isSprinting, hasBall) {
  const base = isSprinting ? 0.68 : hasBall ? 0.48 : 0.54;
  return Math.max(0.28, Math.min(0.9, base + Math.abs(armSwing) * 0.16));
}
