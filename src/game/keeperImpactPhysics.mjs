const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** Begin a bounded netward impulse from the real incoming ball velocity and chest contact. */
export function beginKeeperImpact(state, {
  x, y = 0, z, hitY = 1.05, hitZ, ballVx, ballVy, ballVz, keeperVx = 0, keeperVz = 0, goalDirection,
}) {
  const direction = Math.sign(ballVx) || Math.sign(goalDirection) || 1;
  const contactOffset = clamp(hitZ - z, -0.62, 0.62);
  const verticalOffset = clamp(hitY - 1.05, -0.62, 0.62);
  state.active = true;
  state.phase = 'impactHold';
  state.x = x;
  state.y = Math.max(0, y);
  state.z = z;
  state.vx = direction * clamp(Math.abs(ballVx) * 0.052 + Math.abs(keeperVx) * 0.12, 1.45, 2.65);
  state.vy = clamp(2.45 + Math.max(0, ballVy) * 0.025 + Math.abs(verticalOffset) * 0.32, 2.2, 3.0);
  state.vz = clamp(contactOffset * 1.45 + ballVz * 0.025 - keeperVz * 0.12, -1.25, 1.25);
  state.direction = direction;
  state.roll = clamp(contactOffset * 1.45 + verticalOffset * 0.24 + ballVz * 0.035, -0.95, 0.95);
  state.netHit = false;
  state.elapsed = 0;
  state.holdTimer = 0.17;
  return state;
}

/** Advance the keeper with bounded gravity, net collision, rebound, floor and landing hold. */
export function stepKeeperImpact(state, dt, netContactX, minZ = -Infinity, maxZ = Infinity, maxY = 1.0) {
  if (!state.active || !Number.isFinite(dt) || dt <= 0) return 0;
  if (state.phase === 'landed') {
    state.holdTimer = Math.max(0, state.holdTimer - dt);
    if (state.holdTimer === 0) {
      state.active = false;
      state.phase = 'done';
    }
    return 0;
  }

  if (state.phase === 'impactHold') {
    state.holdTimer = Math.max(0, state.holdTimer - dt);
    if (state.holdTimer === 0) state.phase = 'flight';
    return 0;
  }

  state.elapsed += dt;
  if (state.phase === 'flight') {
    state.vy -= 3.2 * dt;
    state.x += state.vx * dt;
    state.y += state.vy * dt;
    state.z += state.vz * dt;
    if (state.z < minZ || state.z > maxZ) {
      state.z = clamp(state.z, minZ, maxZ);
      state.vz *= -0.2;
    }
    if (state.y > maxY) {
      state.y = maxY;
      state.vy = Math.min(0, state.vy);
    }
    state.vx *= Math.pow(0.94, dt);
    state.vz *= Math.pow(0.52, dt);
    const crossedNet = state.direction > 0 ? state.x >= netContactX : state.x <= netContactX;
    if (crossedNet) {
      state.x = netContactX;
      state.y = clamp(state.y, 0, maxY);
      state.vx = -state.direction * Math.min(0.72, Math.abs(state.vx) * 0.22);
      state.vy = Math.max(0, state.vy) * 0.24;
      state.vz *= 0.35;
      state.phase = 'rebound';
      state.netHit = true;
      return 1;
    }
    if (state.y <= 0) {
      state.y = 0;
      state.vy = Math.max(0, state.vy) * 0.18;
    }
    return 0;
  }

  if (state.phase === 'rebound') {
    state.vy -= 8.2 * dt;
    state.x += state.vx * dt;
    state.y = Math.max(0, state.y + state.vy * dt);
    state.z += state.vz * dt;
    state.z = clamp(state.z, minZ, maxZ);
    state.y = Math.min(maxY, state.y);
    state.vx *= Math.pow(0.12, dt);
    state.vz *= Math.pow(0.08, dt);
    if (state.y <= 0.001 && state.vy < 0) {
      state.y = 0;
      state.vy = 0;
      state.vx = 0;
      state.vz = 0;
      state.phase = 'landed';
      state.holdTimer = 0.42;
      return 2;
    }
  }
  return 0;
}
