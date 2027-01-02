const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** Build a lightweight indexed net with one event-driven hole around the actual ball impact. */
export function buildDamagedGoalNetIndices({
  widthSegments = 12,
  heightSegments = 8,
  goalHalfWidth,
  goalHeight,
  localHitZ,
  hitY,
  holeRadius = 0.48,
}) {
  const indices = [];
  const cellW = (goalHalfWidth * 2) / widthSegments;
  const cellH = goalHeight / heightSegments;
  const centerY = hitY - goalHeight / 2;
  const safeRadius = clamp(Number.isFinite(holeRadius) ? holeRadius : 0.48, 0.32, 0.72);
  for (let row = 0; row < heightSegments; row++) {
    for (let col = 0; col < widthSegments; col++) {
      const localX = -goalHalfWidth + (col + 0.5) * cellW;
      const localY = goalHeight / 2 - (row + 0.5) * cellH;
      if ((localX - localHitZ) ** 2 + (localY - centerY) ** 2 < safeRadius ** 2) continue;
      const a = row * (widthSegments + 1) + col;
      const b = a + widthSegments + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return indices;
}

export function hasGoalNetOpening(indices, intactIndexCount) {
  return Array.isArray(indices) && indices.length < intactIndexCount;
}
