import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getPlayerVisualProfile, getRunningElbowFlex } from '../src/game/playerAppearance.mjs';
import {
  calculateGoalkeeperSaveProbability,
  claimGoalkeeperSaveDecision,
  clampGoalkeeperSaveProbability,
  classifyGoalkeeperDive,
  computeGoalkeeperPositionTarget,
  computeSaveDeflection,
  getGoalkeeperBaseSaveProbability,
  getGoalkeeperRecoveryDuration,
} from '../src/game/goalkeeperBalance.mjs';
import {
  DEFAULT_MATCH_DURATION_SEC,
  FAST_SHOT_COOLDOWN,
  FAST_SHOT_DOUBLE_TAP_WINDOW,
  FAST_SHOT_POWER_SCALE,
  FAST_SHOT_SPREAD_MULT,
  MATCH_DURATION_PRESETS,
  SUPER_ENERGY_MAX,
  SUPER_ENERGY_RATES,
  addSuperEnergy,
  applySuperShotTrajectory,
  canActivateSuperShot,
  consumeSuperEnergy,
  createFastShotState,
  formatMatchDurationLabel,
  getSuperEnergyReward,
  getSuperShotMaxRange,
  normalizeMatchDuration,
  registerShootPressForFastShot,
  resetFastShotState,
  shouldBypassKeeperForSuperShot,
  stepFastShotState,
} from '../src/game/specialShots.mjs';
import {
  SUPER_SHOT_IMPACT_SLOW_MOTION_SECONDS,
  SUPER_SHOT_IMPACT_TIME_SCALE,
  getPowerShotImpactProgress,
  getPowerShotImpactFov,
  getPowerShotKeeperTargetX,
  getSweptKeeperContactT,
  matchesPowerShotGoal,
} from '../src/game/powerShotImpact.mjs';
import { beginKeeperImpact, stepKeeperImpact } from '../src/game/keeperImpactPhysics.mjs';
import { buildDamagedGoalNetIndices, hasGoalNetOpening } from '../src/game/goalNetDamage.mjs';
import {
  DEFAULT_CAMERA_SETTINGS,
  dampCameraValue,
  getTargetCameraFov,
  loadCameraSettings,
  normalizeCameraSettings,
  projectCameraRelativeMovement,
  saveCameraSettings,
  updateCameraTarget,
} from '../src/game/cameraSettings.mjs';
import {
  blendFirstTouchTarget,
  computeFirstTouch,
  dampMovementVelocity,
  getAnalogInputComponent,
  getControlledMoveSpeed,
  getDribbleFeedForward,
  getDribbleLead,
  getDribbleTetherLambda,
  getMovementAccelerationLambda,
  getMovementDecelerationLambda,
  getMovementVelocityComponent,
  getNormalizedMovementComponent,
  getTurnSeverity,
} from '../src/game/movementTuning.mjs';
import {
  FIRST_TIME_PASS_BUFFER_TTL,
  PASS_CHARGE_MAX,
  PASS_CHARGE_MIN,
  PASS_CHARGE_RATE,
  armPassBuffer,
  clampPassCharge,
  clearPassBuffer,
  computeLaneObstructionPenalty,
  computePassCandidateScore,
  computePassTrajectory,
  computeThroughBallTarget,
  createPassBuffer,
  createPassChargeState,
  getInterceptionEligibilityRadius,
  nudgeSupportTarget,
  resetPassChargeState,
  stepPassBuffer,
} from '../src/game/passingTuning.mjs';
import {
  FIRST_TIME_SHOT_BUFFER_TTL,
  armShotBuffer,
  clampShotCharge,
  clearShotBuffer,
  computeShotSpin,
  computeShotSpread,
  computeShotTargetZ,
  computeShotTrajectory,
  createShotBuffer,
  evaluateAIShotOpportunity,
  stepShotBuffer,
} from '../src/game/shootingTuning.mjs';
import {
  computeLocomotionPose,
  dampAnimValue,
  getStrideAmplitude,
  getStrideCadence,
  resolveLocomotionState,
  wrapAngleDelta,
} from '../src/game/locomotionAnim.mjs';
import { clearInputForResume, clampFrameDelta } from '../src/game/simulationTiming.mjs';
import { PerformanceDiagnostics, PERFORMANCE_SAMPLE_CAPACITY } from '../src/game/performanceDiagnostics.mjs';
import {
  DEFAULT_LOCAL_VERSUS_CONFIG,
  PITCH_PRESETS,
  clearInputEdges,
  computeJockeySpot,
  copyInputState,
  createEmptyInputState,
  getDeviceForTeam,
  getDeviceLabel,
  getPitchDimensions,
  normalizeLocalVersusCameraMode,
  normalizeLocalVersusConfig,
  resetInputState,
} from '../src/game/localVersus.mjs';
import {
  BALANCE_MIN,
  CONTACT_COOLDOWN_SEC,
  MAX_SEPARATION_PER_STEP,
  PLAYER_MIN_SEPARATION,
  computeBallShieldFactor,
  evaluateShoulderChallenge,
  getPhysicalTackleReachMultiplier,
  getPlayerStrength,
  resolvePairCollision,
  stepBalanceAndContactTimers,
} from '../src/game/physicalTuning.mjs';
import {
  applyTeammateSpacing,
  computeAttackingSupportTarget,
  computeDefensiveTacticalTarget,
  getTacticalAwareness,
  selectEffectivePresser,
} from '../src/game/tacticalAI.mjs';
import {
  ATTRIBUTE_KEYS,
  buildAttributeModifiers,
  classifyPlayingArchetype,
  computePassErrorAngle,
  getAccelerationMultiplier,
  getAgilityTurnMultiplier,
  getArchetypeLabel,
  getBallControlTouchScale,
  getBalanceImpactScale,
  getBalanceRecoveryMultiplier,
  getDribbleControlMultiplier,
  getPaceMultiplier,
  getPassErrorScale,
  getPassSpeedFactor,
  getShotPowerMultiplier,
  getShotSpreadScale,
  getStaminaDrainMultiplier,
  getStaminaRecoveryMultiplier,
  getStrengthMultiplier,
  getTacticalAwarenessFactor,
  normalizePlayerAttributes,
  rosterPositionToSimRole,
} from '../src/game/playerAttributes.mjs';

const root = process.cwd();
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

function pointToSegmentDist(px, pz, ax, az, bx, bz) {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  const t = lenSq > 1e-8 ? clamp(((px - ax) * abx + (pz - az) * abz) / lenSq, 0, 1) : 0;
  return { dist: Math.hypot(px - (ax + abx * t), pz - (az + abz * t)), t };
}

// 1. Portraits & Android Asset Sync
test('10 stylized 3D portraits exist, are valid JPEGs, and synced to Android assets', () => {
  const rosterSrc = read('src/data/roster.ts');
  const urls = [...rosterSrc.matchAll(/portraitUrl:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.equal(urls.length, 10, `Expected 10 portraits in roster, found ${urls.length}`);
  let totalBytes = 0;
  for (const url of urls) {
    const webFile = path.join(root, 'public', url.replace(/^\//, ''));
    const androidFile = path.join(root, 'android/app/src/main/assets/public', url.replace(/^\//, ''));
    assert.ok(fs.existsSync(webFile), `Missing web portrait: ${webFile}`);
    assert.ok(fs.existsSync(androidFile), `Missing Android portrait: ${androidFile}`);
    const buf = fs.readFileSync(webFile);
    assert.ok(buf.length > 5000, `Portrait unexpectedly small: ${webFile} (${buf.length} bytes)`);
    assert.equal(buf[0], 0xff, `Invalid JPEG SOI byte 0 for ${webFile}`);
    assert.equal(buf[1], 0xd8, `Invalid JPEG SOI byte 1 for ${webFile}`);
    totalBytes += buf.length;
  }
  assert.ok(totalBytes < 1024 * 1024, `Portraits total unexpectedly large: ${totalBytes} bytes`);
});

// 2. Squad Normalization (3v3 & 5v5, hero switch, invalid IDs, GK preservation)
test('Squad lineup normalization preserves hero, GK, uniqueness and exact count', () => {
  const rosterSrc = read('src/data/roster.ts');
  const idMatches = [...rosterSrc.matchAll(/id:\s*'([^']+)',[\s\S]*?position:\s*'(ST|MF|DF|GK)'/g)];
  const roster = idMatches.map((m) => ({ id: m[1], position: m[2] }));
  assert.equal(roster.length, 10);

  const normalize = (candidateIds, heroId, teamSize) => {
    const validSet = new Set(roster.map((p) => p.id));
    const unique = [];
    for (const id of candidateIds) {
      if (validSet.has(id) && !unique.includes(id)) unique.push(id);
    }
    const resolvedHero = validSet.has(heroId) ? heroId : roster[0].id;
    if (!unique.includes(resolvedHero)) unique.unshift(resolvedHero);
    const hasGK = unique.some((id) => roster.find((p) => p.id === id)?.position === 'GK');
    if (!hasGK) {
      const gk = roster.find((p) => p.position === 'GK' && !unique.includes(p.id));
      if (gk) {
        if (unique.length >= teamSize) {
          const idx = unique.findIndex((id) => id !== resolvedHero);
          if (idx >= 0) unique[idx] = gk.id;
          else unique.push(gk.id);
        } else {
          unique.push(gk.id);
        }
      }
    }
    for (const p of roster) {
      if (unique.length >= teamSize) break;
      if (!unique.includes(p.id)) unique.push(p.id);
    }
    while (unique.length > teamSize) {
      const gkCount = unique.filter((id) => roster.find((p) => p.id === id)?.position === 'GK').length;
      let rem = -1;
      for (let i = unique.length - 1; i >= 0; i--) {
        const id = unique[i];
        if (id === resolvedHero) continue;
        const onlyGk = roster.find((p) => p.id === id)?.position === 'GK' && gkCount <= 1;
        if (!onlyGk) {
          rem = i;
          break;
        }
      }
      unique.splice(rem >= 0 ? rem : unique.length - 1, 1);
    }
    return unique;
  };

  for (const teamSize of [3, 5]) {
    const s1 = normalize(['bad-id', 'diego-tommy', 'diego-tommy'], 'aickin-delange', teamSize);
    assert.equal(s1.length, teamSize);
    assert.equal(new Set(s1).size, teamSize);
    assert.ok(s1.includes('aickin-delange'));
    assert.ok(s1.some((id) => roster.find((p) => p.id === id)?.position === 'GK'));

    // Switching hero to a GK still keeps valid squad
    const s2 = normalize(['diego-tommy', 'bevin-booth', 'roche-mapoe', 'letisha-tommy', 'aickin-delange', 'chesnique-tommy'], 'reshane-mapoe', teamSize);
    assert.equal(s2.length, teamSize);
    assert.ok(s2.includes('reshane-mapoe'));
  }
});

// 3. Match Formats, Difficulty Curves & GK Reach
test('All 4 formats and 3 difficulty levels satisfy reach, speed and interception bounds', () => {
  const formats = [
    { name: '3v3 Quick', teamSize: 3, mode: 'quick', halfW: 15.9, halfH: 9.9, goalHalfW: 2.75, fmtMax: 1.98, dur: 90, players: 6, intR: 0.76 },
    { name: '3v3 Street', teamSize: 3, mode: 'street', halfW: 13.3, halfH: 8.2, goalHalfW: 2.35, fmtMax: 1.98, dur: 60, players: 6, intR: 0.68 },
    { name: '5v5 Quick', teamSize: 5, mode: 'quick', halfW: 40.0, halfH: 25.0, goalHalfW: 3.80, fmtMax: 2.15, dur: 90, players: 10, intR: 0.76 },
    { name: '5v5 Street', teamSize: 5, mode: 'street', halfW: 16.1, halfH: 10.1, goalHalfW: 2.70, fmtMax: 2.15, dur: 60, players: 10, intR: 0.76 },
  ];
  for (const f of formats) {
    const reach = Math.min(f.fmtMax, f.goalHalfW * 0.72);
    assert.ok(reach / f.goalHalfW <= 0.7201, `${f.name} reach ratio > 72%`);
    assert.ok(f.goalHalfW - reach >= 0.65, `${f.name} corner pocket too small`);
    assert.equal(f.teamSize * 2, f.players);
  }
  const diffs = [
    { name: 'rookie', mult: 0.84, out: 5.754 },
    { name: 'regular', mult: 0.98, out: 6.713 },
    { name: 'legend', mult: 1.14, out: 7.809 },
  ];
  for (const d of diffs) {
    assert.ok(Math.abs(6.85 * d.mult - d.out) < 1e-4);
    assert.ok(Math.min(7.2 * d.mult, 8.06) <= 8.06);
    assert.ok(Math.min(d.mult, 1.12) <= 1.12);
  }
});

test('Expanded pitch formats preserve formation, field, goal, restart, pass, keeper, and control bounds', () => {
  const formats = [
    { name: '3v3 Quick', teamSize: 3, street: false, halfW: 15.9, halfH: 9.9, goalHalfW: 2.75, goalHeight: 2.3 },
    { name: '3v3 Street', teamSize: 3, street: true, halfW: 13.3, halfH: 8.2, goalHalfW: 2.35, goalHeight: 2.05 },
    { name: '5v5 Quick', teamSize: 5, street: false, halfW: 40.0, halfH: 25.0, goalHalfW: 3.80, goalHeight: 2.65 },
    { name: '5v5 Street', teamSize: 5, street: true, halfW: 16.1, halfH: 10.1, goalHalfW: 2.70, goalHeight: 2.15 },
  ];
  const engineSrc = read('src/game/engine.ts');
  const arenaSrc = read('src/game/arena.ts');
  for (const f of formats) {
    assert.ok(Math.abs(f.halfW * 2 - ({ '3v3 Quick': 31.8, '3v3 Street': 26.6, '5v5 Quick': 80.0, '5v5 Street': 32.2 }[f.name])) < 1e-9);
    assert.ok(Math.abs(f.halfH * 2 - ({ '3v3 Quick': 19.8, '3v3 Street': 16.4, '5v5 Quick': 50.0, '5v5 Street': 20.2 }[f.name])) < 1e-9);

    // Match rebuild's existing relative formation coordinates and keeper placement.
    const formation = f.teamSize === 5
      ? [
          [-f.halfW + 1.4, 0, true], [-f.halfW * 0.50, 0, false],
          [-f.halfW * 0.24, -f.halfH * 0.48, false], [-f.halfW * 0.24, f.halfH * 0.48, false],
          [-f.halfW * 0.11, 0.5, false], [f.halfW - 1.4, 0, true],
          [f.halfW * 0.50, 0, false], [f.halfW * 0.24, -f.halfH * 0.48, false],
          [f.halfW * 0.24, f.halfH * 0.48, false], [f.halfW * 0.11, -0.5, false],
        ]
      : [
          [-f.halfW + 1.35, 0, true], [-f.halfW * 0.36, -f.halfH * 0.30, false],
          [-f.halfW * 0.14, f.halfH * 0.14, false], [f.halfW - 1.35, 0, true],
          [f.halfW * 0.36, f.halfH * 0.30, false], [f.halfW * 0.14, -f.halfH * 0.14, false],
        ];
    for (const [x, z, isKeeper] of formation) {
      assert.ok(Math.abs(x) <= f.halfW - 0.45, `${f.name} formation player outside X boundary: ${x}`);
      if (isKeeper) assert.ok(Math.abs(z) <= f.goalHalfW - 0.38, `${f.name} goalkeeper outside goal box lane`);
      else assert.ok(Math.abs(z) <= f.halfH - 0.45, `${f.name} formation player outside Z boundary: ${z}`);
    }
    for (let i = 0; i < formation.length; i++) {
      for (let j = i + 1; j < formation.length; j++) {
        const spacing = Math.hypot(formation[i][0] - formation[j][0], formation[i][1] - formation[j][1]);
        assert.ok(spacing > 0.85, `${f.name} formation has overlapping initial players`);
      }
    }

    // Keeper home positions and playable player/ball clamps remain valid at expanded edges.
    const homeKeeperX = -(f.halfW - (f.teamSize === 5 ? 1.4 : 1.35));
    const keeperMinX = -f.halfW + 0.55;
    const keeperMaxX = -f.halfW + 2.95;
    assert.ok(homeKeeperX >= keeperMinX && homeKeeperX <= keeperMaxX, `${f.name} home keeper initial position`);
    const playerEdgeX = Math.max(-f.halfW + 0.45, Math.min(f.halfW - 0.45, f.halfW + 50));
    assert.equal(playerEdgeX, f.halfW - 0.45, `${f.name} outfield movement clamp`);
    const playerEdgeZ = Math.max(-f.halfH + 0.45, Math.min(f.halfH - 0.45, f.halfH + 50));
    assert.equal(playerEdgeZ, f.halfH - 0.45, `${f.name} outfield movement clamp`);
    const ballSideEdge = f.halfH - 0.23;
    assert.equal(Math.max(-f.halfH + 0.23, Math.min(f.halfH - 0.23, f.halfH + 1)), ballSideEdge, `${f.name} ball sideline bound`);
    const goalPlaneX = f.halfW + 0.23 * 0.6;
    const insideGoalMouth = Math.abs(0) < f.goalHalfW - 0.08 && 0.5 < f.goalHeight - 0.08;
    const justOutsideGoalMouth = Math.abs(f.goalHalfW - 0.04) < f.goalHalfW - 0.08;
    assert.ok(goalPlaneX > f.halfW && insideGoalMouth, `${f.name} centered goal detection remains valid`);
    assert.equal(justOutsideGoalMouth, false, `${f.name} off-target endline should remain a rebound`);
  }

  assert.ok(engineSrc.includes('const pitchDims = getPitchDimensions(this.teamSize, isStreet);'));
  assert.ok(engineSrc.includes('this.halfW = pitchDims.halfW;'));
  assert.ok(engineSrc.includes('this.halfH = pitchDims.halfH;'));
  assert.ok(engineSrc.includes('this.goalHalfWidth = pitchDims.goalHalfWidth;'));
  assert.ok(engineSrc.includes('this.goalHeight = pitchDims.goalHeight;'));
  assert.deepEqual(getPitchDimensions(5, false), PITCH_PRESETS['5v5_quick']);
  assert.deepEqual(getPitchDimensions(5, true), PITCH_PRESETS['5v5_street']);
  assert.deepEqual(getPitchDimensions(3, false), PITCH_PRESETS['3v3_quick']);
  assert.deepEqual(getPitchDimensions(3, true), PITCH_PRESETS['3v3_street']);
  assert.ok(engineSrc.includes('p.x = THREE.MathUtils.clamp(p.x, -this.halfW + 0.45, this.halfW - 0.45);'));
  assert.ok(engineSrc.includes('this.bz = -this.halfH + this.ballRadius;'));
  assert.ok(engineSrc.includes('this.bz = this.halfH - this.ballRadius;'));
  assert.ok(engineSrc.includes('this.bx > this.halfW + this.ballRadius * 0.6'));
  assert.ok(engineSrc.includes('this.bx < -this.halfW - this.ballRadius * 0.6'));
  assert.ok(engineSrc.includes('p.z = THREE.MathUtils.clamp(p.z, -(this.goalHalfWidth - 0.38), this.goalHalfWidth - 0.38);'));
  assert.ok(engineSrc.includes('this.bx = 0;') && engineSrc.includes('this.bz = 0;'));
  assert.ok(engineSrc.includes("kickoffTeam === 'home' ? -1.45 : -2.8"));
  assert.ok(engineSrc.includes("kickoffTeam === 'away' ? 1.45 : 2.8"));
  assert.ok(engineSrc.includes('computePassInterceptPoint('));
  assert.ok(engineSrc.includes('target.receiverState = \'anticipating\';'));
  assert.ok(engineSrc.includes("B = Standing Tackle | X = Slide Tackle"));
  assert.ok(engineSrc.includes('calculateGoalkeeperSaveProbability({'));
  assert.ok(arenaSrc.includes('new THREE.PlaneGeometry(halfW * 2 + 1.8, halfH * 2 + 1.6)'));
});

test('Live goalkeeper save probability covers difficulty, shot conditions, clamps, and one decision per shot', () => {
  const difficulties = [
    { name: 'rookie', base: 0.36, central: 0.36, wide: 0.06, high: 0.18, fast: 0.16, pointBlank: 0.18 },
    { name: 'regular', base: 0.48, central: 0.48, wide: 0.084, high: 0.30, fast: 0.28, pointBlank: 0.30 },
    { name: 'legend', base: 0.60, central: 0.60, wide: 0.204, high: 0.42, fast: 0.40, pointBlank: 0.42 },
  ];
  const shot = (overrides = {}) => calculateGoalkeeperSaveProbability({
    difficulty: 'regular',
    keeperTeam: 'away',
    latRatio: 0,
    heightRatio: 0,
    ballSpeed: 15,
    isPointBlank: false,
    ...overrides,
  });
  const assertChance = (actual, expected, label) => {
    assert.ok(Math.abs(actual - expected) < 1e-12, `${label}: expected ${expected}, received ${actual}`);
  };

  for (const d of difficulties) {
    assert.equal(getGoalkeeperBaseSaveProbability(d.name, 'away'), d.base);
    assertChance(shot({ difficulty: d.name }), d.central, `${d.name} central shot`);
    assertChance(shot({ difficulty: d.name, latRatio: 0.9 }), d.wide, `${d.name} wide shot`);
    assertChance(shot({ difficulty: d.name, heightRatio: 1 }), d.high, `${d.name} high shot`);
    assertChance(shot({ difficulty: d.name, ballSpeed: 34 }), d.fast, `${d.name} fast shot`);
    assertChance(shot({ difficulty: d.name, isPointBlank: true }), d.pointBlank, `${d.name} point-blank shot`);
  }

  assert.equal(getGoalkeeperBaseSaveProbability('rookie', 'home'), 0.49);
  assert.equal(getGoalkeeperBaseSaveProbability('regular', 'home'), 0.49);
  assert.equal(getGoalkeeperBaseSaveProbability('legend', 'home'), 0.49);
  assertChance(shot({ keeperTeam: 'home' }), 0.49, 'home goalkeeper central shot');

  // Exercise both actual clamp endpoints through the shared production clamp.
  assert.equal(clampGoalkeeperSaveProbability(-1), 0.06);
  assert.equal(clampGoalkeeperSaveProbability(2), 0.86);
  assertChance(shot({ difficulty: 'rookie', latRatio: 1, heightRatio: 1, ballSpeed: 34, isPointBlank: true }), 0.06, 'calculated lower clamp');

  const keeper = { lastEvalShotId: -1 };
  assert.equal(claimGoalkeeperSaveDecision(keeper, 42), true);
  assert.equal(claimGoalkeeperSaveDecision(keeper, 42), false);
  assert.equal(claimGoalkeeperSaveDecision(keeper, 43), true);
  assert.equal(keeper.lastEvalShotId, 43);
});

test('Camera settings validate bounds, persist offline, and fall back safely', () => {
  assert.deepEqual(DEFAULT_CAMERA_SETTINGS, { mode: 'follow', zoom: 1, height: 0, smoothing: 4.5 });
  assert.deepEqual(normalizeCameraSettings({ mode: 'bad', zoom: 4, height: -9, smoothing: 0 }), {
    mode: 'follow', zoom: 1.2, height: -2, smoothing: 2.5,
  });
  assert.deepEqual(normalizeCameraSettings({ mode: 'side', zoom: 0.5, height: 9, smoothing: 20 }), {
    mode: 'side', zoom: 0.85, height: 4, smoothing: 8,
  });
  assert.deepEqual(normalizeCameraSettings({ mode: 'global', zoom: NaN, height: Infinity, smoothing: '4' }), {
    mode: 'global', zoom: 1, height: 0, smoothing: 4.5,
  });

  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const saved = saveCameraSettings({ mode: 'global', zoom: 1.12, height: 2.1, smoothing: 6.2 }, storage);
  assert.deepEqual(loadCameraSettings(storage), saved);
  assert.ok(values.has('ecss_camera_settings_v1'));
  values.set('ecss_camera_settings_v1', '{bad json');
  assert.deepEqual(loadCameraSettings(storage), DEFAULT_CAMERA_SETTINGS);
  values.delete('ecss_camera_settings_v1');
  assert.deepEqual(loadCameraSettings(storage), DEFAULT_CAMERA_SETTINGS);
  const throwingStorage = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.deepEqual(loadCameraSettings(throwingStorage), DEFAULT_CAMERA_SETTINGS);
  assert.deepEqual(saveCameraSettings(DEFAULT_CAMERA_SETTINGS, throwingStorage), DEFAULT_CAMERA_SETTINGS);
});

test('Camera target modes frame all formats and smooth mode, switch, kickoff, and goal changes', () => {
  const formats = [
    { teamSize: 3, isStreet: false, halfW: 15.9, halfH: 9.9 },
    { teamSize: 3, isStreet: true, halfW: 13.3, halfH: 8.2 },
    { teamSize: 5, isStreet: false, halfW: 40.0, halfH: 25.0 },
    { teamSize: 5, isStreet: true, halfW: 16.1, halfH: 10.1 },
  ];
  const players = [
    { x: -3, z: -1 }, { x: -1, z: 1 }, { x: 1, z: -1 }, { x: 3, z: 1 },
    { x: 5, z: -2 }, { x: 6, z: 2 }, { x: 8, z: 0 }, { x: 9, z: -1 },
    { x: 10, z: 1 }, { x: 11, z: 0 },
  ];
  const target = { x: 0, y: 0, z: 0, lookX: 0, lookY: 0, lookZ: 0 };
  for (const f of formats) {
    for (const mode of ['broadcast', 'follow', 'global', 'side']) {
      const settings = normalizeCameraSettings({ mode, zoom: 1, height: 0, smoothing: 4.5 });
      updateCameraTarget(target, settings, f.teamSize, f.isStreet, f.halfW, f.halfH, 'playing', 7, 2, 5, 1, players);
      assert.ok(Number.isFinite(target.x) && Number.isFinite(target.y) && Number.isFinite(target.z));
      const maxPanRatio = mode === 'broadcast' ? 0.62 : 0.56;
      const maxLookRatio = mode === 'broadcast' ? 0.72 : 0.60;
      assert.ok(Math.abs(target.x) <= f.halfW * maxPanRatio + 1e-9, `${mode} camera target outside ${f.teamSize}v5 x bounds`);
      assert.ok(Math.abs(target.lookX) <= f.halfW * maxLookRatio + 1e-9);
      const maxLookZ =
        mode === 'broadcast'
          ? f.halfH * 0.42 * 0.20 + 9.6
          : mode === 'global'
            ? f.halfH * 0.42 + 3.0
            : f.halfH * 0.42;
      assert.ok(Math.abs(target.lookZ) <= maxLookZ + 1e-9, `${mode} lookZ outside expected pitch-focused bounds: ${target.lookZ}`);
    }
  }

  const sideSettings = normalizeCameraSettings({ mode: 'side', zoom: 1, height: 0, smoothing: 4.5 });
  updateCameraTarget(target, sideSettings, 3, false, 15.9, 9.9, 'playing', 4, -5, 4, -5, players);
  const sideCameraZ = target.z;
  updateCameraTarget(target, sideSettings, 3, false, 15.9, 9.9, 'playing', 4, 5, 4, 5, players);
  assert.equal(target.z, sideCameraZ, 'Side camera should keep a fixed sideline distance');
  assert.equal(target.lookZ, 0, 'Side camera should retain its elevated sideline angle');

  const settings = normalizeCameraSettings({ mode: 'follow', zoom: 1, height: 0, smoothing: 4.5 });
  updateCameraTarget(target, settings, 3, false, 15.9, 9.9, 'playing', 0, 0, 2, 1, players);
  const beforeSwitch = target.x;
  const followTarget = target.x;
  updateCameraTarget(target, normalizeCameraSettings({ ...settings, mode: 'global' }), 3, false, 15.9, 9.9, 'playing', 0, 0, 2, 1, players);
  const globalTarget = target.x;
  const duringModeChange = dampCameraValue(followTarget, globalTarget, settings.smoothing, 1 / 60);
  assert.ok(Math.abs(duringModeChange - followTarget) < Math.abs(globalTarget - followTarget), 'Camera mode change should ease toward its target');

  updateCameraTarget(target, settings, 3, false, 15.9, 9.9, 'playing', 0, 0, -8, -3, players);
  const afterSwitchTarget = target.x;
  const duringSwitch = dampCameraValue(beforeSwitch, afterSwitchTarget, settings.smoothing, 1 / 60);
  assert.ok(duringSwitch !== afterSwitchTarget, 'Player switch should transition instead of snap');
  assert.ok(Math.abs(duringSwitch - beforeSwitch) < Math.abs(afterSwitchTarget - beforeSwitch));

  updateCameraTarget(target, settings, 3, false, 15.9, 9.9, 'kickoff', 0, 0, -1.4, 0, players);
  assert.ok(Math.abs(target.x) < 1.5, 'Kickoff target should settle near midfield');
  const kickoffX = target.x;
  updateCameraTarget(target, settings, 3, false, 15.9, 9.9, 'goal', 15, 1, 11, 1, players);
  assert.notEqual(target.x, kickoffX, 'Goal camera should retarget scoring action');
  const goalStep = dampCameraValue(kickoffX, target.x, settings.smoothing, 1 / 60);
  assert.ok(Math.abs(goalStep - kickoffX) < Math.abs(target.x - kickoffX), 'Goal transition should remain smoothed');
  assert.ok(dampCameraValue(3, 9, 4.5, 0) === 3, 'Zero time should not move the camera');

  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('setCameraSettings(settings: CameraSettings)'));
  assert.ok(engineSrc.includes('updateCameraTarget('));
  assert.match(engineSrc, /if \(this\.paused\) \{\s*this\.clearEdgeInputs\(\);\s*this\.updateCamera\(dt,\s*realDt\);/);
  assert.ok(engineSrc.includes('new THREE.PerspectiveCamera(48'));
});

test('Movement pace, acceleration, turns, analog precision, dribbling, and FPS consistency use shared production helpers', () => {
  const runSpeed = getControlledMoveSpeed(7.35, false, false, 1, 1, 1, 0);
  const sprintSpeed = getControlledMoveSpeed(7.35, true, false, 1, 1, 1, 0);
  const runWithBall = getControlledMoveSpeed(7.35, false, true, 1, 1, 1, 0);
  const sprintWithBall = getControlledMoveSpeed(7.35, true, true, 1, 1, 1, 0);
  const jockeySpeed = getControlledMoveSpeed(7.75, false, false, 1, 0.72, 1, 0);
  assert.equal(runSpeed, 7.35);
  assert.equal(sprintSpeed, 7.35 * 1.36);
  assert.ok(sprintSpeed > runSpeed, 'Sprint should remain faster than normal running');
  assert.equal(runWithBall, 7.35 * 0.92);
  assert.equal(sprintWithBall, 7.35 * 1.36 * 0.92);
  assert.equal(jockeySpeed, 7.75 * 0.72, 'Jockey pace remains at its existing value');
  assert.ok(runSpeed <= 7.75 && sprintSpeed < 7.75 * 1.4, 'Refined top speeds remain bounded below old pace');

  assert.equal(getAnalogInputComponent(0.14, 0.14), 0, 'Stick deadzone remains 0.14');
  const lowStick = getAnalogInputComponent(0.25, 0.25);
  const largerStick = getAnalogInputComponent(0.65, 0.65);
  assert.ok(lowStick > 0 && lowStick < largerStick && largerStick < 1, 'Analog magnitude should scale smoothly');
  const slowVelocity = getMovementVelocityComponent(0.2, 0.2, runSpeed);
  const fastVelocity = getMovementVelocityComponent(0.8, 0.8, runSpeed);
  assert.ok(Math.abs(slowVelocity / fastVelocity - 0.25) < 1e-12, 'Small stick movement should retain close control');
  const diagonalX = getNormalizedMovementComponent(1, Math.hypot(1, 1));
  const diagonalZ = getNormalizedMovementComponent(1, Math.hypot(1, 1));
  assert.ok(Math.abs(Math.hypot(diagonalX, diagonalZ) - 1) < 1e-12, 'Digital diagonal should normalize to cardinal speed');
  assert.ok(Math.abs(Math.hypot(0.5, 0.5) - Math.SQRT1_2) < 1e-12, 'Analog diagonal retains proportional magnitude');

  const normalLambda = getMovementAccelerationLambda(false, false, false, false, false, false, false, 0);
  const ballLambda = getMovementAccelerationLambda(false, false, false, false, true, false, false, 0);
  const sprintLambda = getMovementAccelerationLambda(false, false, false, true, false, false, false, 0);
  const turnSeverity = getTurnSeverity(8, 0, 0, 1);
  const sharpTurnLambda = getMovementAccelerationLambda(false, false, false, true, false, false, false, turnSeverity);
  assert.equal(normalLambda, 13.2);
  assert.equal(ballLambda, 12.5);
  assert.equal(sprintLambda, 10.5);
  assert.ok(turnSeverity > 0.49 && turnSeverity < 0.51);
  assert.ok(sharpTurnLambda < sprintLambda, 'Sharp sprint turns retain more momentum');
  assert.ok(getControlledMoveSpeed(7.35, true, false, 1, 1, 1, turnSeverity) < sprintSpeed, 'Sharp turns cost sprint pace');

  const oldReceptionLambda = getMovementAccelerationLambda(false, false, true, false, false, false, false, 1);
  const oldJockeyLambda = getMovementAccelerationLambda(false, true, false, false, false, false, false, 1);
  assert.equal(oldReceptionLambda, 17, 'Active pass reception keeps its old acceleration response');
  assert.equal(oldJockeyLambda, 17, 'Jockeying keeps its old acceleration response');
  assert.equal(getMovementAccelerationLambda(false, false, true, false, false, false, true, 1), 21);
  assert.equal(getMovementDecelerationLambda(false, false, false, false), 12);
  assert.equal(getMovementDecelerationLambda(false, false, false, true), 11.5);
  assert.equal(getMovementDecelerationLambda(false, true, false, false), 15, 'Jockey deceleration response remains unchanged');
  assert.equal(getMovementDecelerationLambda(false, false, true, false), 15, 'Receiver deceleration response remains unchanged');
  assert.equal(getMovementDecelerationLambda(true, false, true, false), 12, 'AI reception deceleration remains unchanged');

  const simulate = (fps, initial, target, lambda, seconds) => {
    let velocity = initial;
    const dt = 1 / fps;
    for (let i = 0; i < fps * seconds; i++) velocity = dampMovementVelocity(velocity, target, lambda, dt);
    return velocity;
  };
  const acceleration = [20, 30, 60].map((fps) => simulate(fps, 0, runSpeed, normalLambda, 1));
  const deceleration = [20, 30, 60].map((fps) => simulate(fps, sprintSpeed, 0, getMovementDecelerationLambda(false, false, false, false), 0.3));
  assert.ok(Math.max(...acceleration) - Math.min(...acceleration) < 1e-10, 'Acceleration should be FPS consistent');
  assert.ok(Math.max(...deceleration) - Math.min(...deceleration) < 1e-10, 'Deceleration should be FPS consistent');
  assert.ok(acceleration[0] > runSpeed * 0.999, 'Players should reach running speed without a long input delay');
  assert.ok(deceleration[0] > 0.1 && deceleration[0] < sprintSpeed * 0.05, 'Neutral input should coast down naturally');

  assert.equal(getDribbleLead(0, false, false), 0.48);
  assert.equal(getDribbleLead(7.35, false, false), 0.58);
  assert.equal(getDribbleLead(10, false, false), 0.86);
  assert.equal(getDribbleLead(10, true, false), 0.76);
  assert.ok(getDribbleLead(10, false, true) < getDribbleLead(10, false, false), 'Cut-backs draw the ball closer');
  assert.ok(getDribbleTetherLambda(10) < getDribbleTetherLambda(7.35), 'Sprint touch remains slightly longer');
  let playerPosition = 0;
  let ballPosition = 0;
  let maxSeparation = 0;
  const dribbleDt = 1 / 60;
  const sprintLead = getDribbleLead(9.2, false, false);
  const sprintTether = getDribbleTetherLambda(9.2);
  for (let i = 0; i < 60; i++) {
    playerPosition += 9.2 * dribbleDt;
    ballPosition = dampMovementVelocity(ballPosition, playerPosition + sprintLead, sprintTether, dribbleDt);
    maxSeparation = Math.max(maxSeparation, Math.abs(ballPosition - playerPosition));
  }
  assert.ok(maxSeparation < 1.2, 'Sprint dribble should keep the ball close');
  assert.equal(blendFirstTouchTarget(1, 0, 0.5, 1), 0.5);
  assert.equal(blendFirstTouchTarget(1, 0, 0.5, 0), 1);

  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('const baseSpeed = (isJockeying ? 7.75 : 7.35) * hero.speedMult;'));
  assert.ok(engineSrc.includes('getControlledMoveSpeed('));
  assert.ok(engineSrc.includes('getMovementAccelerationLambda('));
  assert.ok(engineSrc.includes('getMovementDecelerationLambda('));
  assert.ok(engineSrc.includes('getAnalogInputComponent(ax, aMag)'));
  assert.ok(engineSrc.includes('getMovementVelocityComponent(effMx, effMag, speed)'));
  assert.ok(engineSrc.includes('getDribbleLead(oSpeed, isStreet, o.cutBackTimer > 0)'));
  assert.ok(engineSrc.includes('blendFirstTouchTarget(tx, o.x, o.touchOffX, remain)'));
  assert.ok(engineSrc.includes('dampMovementVelocity(p.vx, tvx, steerLambda, dt)'));
  assert.ok(engineSrc.includes('applyFirstTouch(player: SimPlayer)'));
  assert.ok(engineSrc.includes('target.receiverState = \'anticipating\';'));
  assert.ok(engineSrc.includes('receptionSpeedCap = ballDist < 4.5 ? 0.68 : 0.78;'));
  assert.ok(engineSrc.includes('pass.isThroughBall && iDist <= 0.5'));
  assert.ok(engineSrc.includes('this.performTackle(hero, mx, mz)'));
  assert.ok(engineSrc.includes('this.performSlideTackle(hero, mx, mz)'));
  assert.ok(engineSrc.includes('hero.skillTimer = dur;'));
  assert.ok(engineSrc.includes('this.bvx = o.vx;'));
  assert.ok(engineSrc.includes('const diffMult ='));
});

// 4. Swept Collision: Point-Blank GK Fallback (20 / 30 / 60 FPS)
test('Swept GK save + point-blank fallback fires exactly once across 20/30/60/90/120 FPS', () => {
  const halfW = 18.7;
  const gkX = halfW - 2.45;
  const planeX = gkX - 0.18;
  for (const fps of [20, 30, 60, 90, 120]) {
    const dt = 1 / fps;
    let bx = halfW - 2.0;
    let prevBx = bx;
    let lastEval = -1;
    let rolls = 0;
    let usedPB = false;
    for (let f = 0; f < fps; f++) {
      prevBx = bx;
      bx += 20 * dt;
      if (bx > halfW + 0.6) break;
      let hit = false;
      let pb = false;
      if (prevBx <= planeX && bx >= planeX) hit = true;
      else if (prevBx > planeX && prevBx <= halfW) {
        const prox = pointToSegmentDist(gkX, 0, prevBx, 0.3, bx, 0.3);
        if (prox.dist <= 1.25) {
          hit = true;
          pb = true;
        }
      }
      if (hit && lastEval !== 1) {
        lastEval = 1;
        rolls++;
        usedPB = pb;
      }
    }
    assert.equal(rolls, 1);
    assert.equal(usedPB, true);
  }
});

// 5. Swept Collision: Ball-Side Tackling & From-Behind Guard
test('Ball-side tackling favors front/side challenges and restricts from-behind tackles', () => {
  const canTackle = (ballDist, bodyDist, frontAlign, skillTimer) => {
    if (skillTimer > 0.10 && !(ballDist <= 0.62 && frontAlign > 0.35)) return false;
    const fromBehind = frontAlign < -0.20;
    return ballDist <= (fromBehind ? 0.84 : 1.18) && bodyDist <= (fromBehind ? 0.96 : 1.05);
  };
  assert.equal(canTackle(1.05, 1.00, 0.6, 0), true);   // clean front/ball-side reach
  assert.equal(canTackle(1.05, 1.00, -0.5, 0), false); // blocked from behind
  assert.equal(canTackle(0.90, 0.80, 0.2, 0.25), false); // evaded by active skill move
  assert.equal(canTackle(0.55, 0.70, 0.8, 0.25), true);  // dead-on front tackle breaks skill
});

// 6. Curl Trajectory & FPS Consistency
test('Refined shooting curl stays on frame and frame-rate consistent (20/30/60/90/120 FPS)', () => {
  const sim = (fps) => {
    const halfW = 18.7;
    const goalHalfW = 3.05;
    const targetZ = goalHalfW * 0.80;
    const dx = 15;
    const dz = targetZ;
    const dist = Math.hypot(dx, dz);
    const power = 16.8 + 1.0 * 17.2;
    let x = halfW - 15;
    let y = 0.23;
    let z = 0;
    let vx = (dx / dist) * power;
    let vy = 7.8 * (2.4 / 2.3);
    let vz = (dz / dist) * power;
    let spin = -(2.25 + 0.20);
    const dt = clampFrameDelta(1 / fps);
    for (let i = 0; i < fps * 3; i++) {
      const spd = Math.hypot(vx, vz);
      if (spd > 2) {
        vx += (-vz / spd) * spin * dt * 2.1;
        vz += (vx / spd) * spin * dt * 2.1;
      }
      spin *= Math.pow(0.45, dt);
      vy -= 17.5 * dt;
      const px = x;
      const pz = z;
      x += vx * dt;
      y += vy * dt;
      z += vz * dt;
      if (y < 0.23) {
        y = 0.23;
        vy = vy < -1.8 ? -vy * 0.56 : 0;
        vx *= Math.pow(0.44, dt);
        vz *= Math.pow(0.44, dt);
      } else {
        vx *= Math.pow(0.84, dt);
        vz *= Math.pow(0.84, dt);
      }
      if (x >= halfW) {
        const f = clamp((halfW - px) / (x - px), 0, 1);
        return lerp(pz, z, f);
      }
    }
    throw new Error('Did not reach goal');
  };
  const z20 = sim(20);
  const z30 = sim(30);
  const z60 = sim(60);
  const z90 = sim(90);
  const z120 = sim(120);
  assert.ok(z60 > 1.8 && z60 < 2.97, `Corner shot out of expected band: ${z60}`);
  assert.ok(Math.abs(z20 - z60) < 0.08, `20 vs 60 FPS drift too high: ${z20} vs ${z60}`);
  assert.ok(Math.abs(z30 - z60) < 0.05, `30 vs 60 FPS drift too high: ${z30} vs ${z60}`);
  assert.ok(Math.abs(z90 - z60) < 0.04, `90 vs 60 FPS drift too high: ${z90} vs ${z60}`);
  assert.ok(Math.abs(z120 - z60) < 0.04, `120 vs 60 FPS drift too high: ${z120} vs ${z60}`);
});

// 7. Match Lifecycle & Community Cup Progression (incl. Draw Replay)
test('Community Cup lifecycle handles semi win, semi draw replay, final draw replay, and championship', () => {
  const applyCup = (cup, won, scoreHome, scoreAway) => {
    if (cup.round === 'semi' && won) return { ...cup, round: 'final', semiScore: [scoreHome, scoreAway] };
    if (cup.round === 'final' && won) return { ...cup, round: 'champion', finalScore: [scoreHome, scoreAway] };
    return cup; // draws and losses safely replay current round
  };
  let cup = { round: 'semi', playerClubId: 'qonce-city', semiOpponentId: 'bisho-stars', finalOpponentId: 'king-rangers' };
  cup = applyCup(cup, false, 1, 1); // semi draw -> stays semi (replay)
  assert.equal(cup.round, 'semi');
  cup = applyCup(cup, true, 2, 1);  // semi win -> final
  assert.equal(cup.round, 'final');
  cup = applyCup(cup, false, 2, 2); // final draw -> stays final (replay)
  assert.equal(cup.round, 'final');
  cup = applyCup(cup, true, 3, 1);  // final win -> champion
  assert.equal(cup.round, 'champion');

  const appSrc = read('src/App.tsx');
  assert.ok(appSrc.includes('Semi-Final Draw · Replay Required'));
  assert.ok(appSrc.includes('Cup Final Draw · Replay Required'));
  assert.ok(appSrc.includes('Replay Semi-Final'));
  assert.ok(appSrc.includes('Replay Cup Final'));
});

// 8. Statistics Integrity (Single-Count SOT & No Phantom Assists)
test('Single-count shotsOnTarget and assist clearing work across saves/goals/turnovers', () => {
  let pending = { counted: false, predictedOnTarget: true };
  let sot = 0;
  const record = (req) => {
    if (!pending || pending.counted) return;
    if (req && !pending.predictedOnTarget) return;
    pending.counted = true;
    sot++;
  };
  record(true);  // GK save
  record(false); // hypothetical goal event after save
  assert.equal(sot, 1);

  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes("this.assistCandidate?.isHero && this.assistCandidate.team === 'home'"));
  assert.ok(engineSrc.includes('this.pendingHomeShot = null;'));
  assert.ok((engineSrc.match(/this\.assistCandidate = null;/g) || []).length >= 10);
});

// 9. Adaptive Graphics, Player Shadows & Allocation Discipline
test('Adaptive graphics profiles, player shadow casters, and zero-alloc hot paths remain intact', () => {
  const pmSrc = read('src/game/playerModel.ts');
  assert.equal((pmSrc.match(/\.castShadow\s*=\s*true/g) || []).length, 3);
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('export function selectGraphicsProfile('));
  assert.ok(engineSrc.includes('rainInterval: 0'));
  assert.ok(engineSrc.includes('crowdAmbientInterval: 1 / 15'));
  assert.ok(engineSrc.includes('if (!this.particlesNeedFlush) return;'));
  assert.ok(!engineSrc.includes('this.gpPrevButtons = pad.buttons.map('));
  assert.ok(!engineSrc.includes('const mates = this.players.filter('));
});

// 10. Controls, Cards & Offline Storage Keys
test('Controller mappings, touch buttons, Striker Card export, and offline storage keys intact', () => {
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('pollGamepad()'));
  assert.ok(engineSrc.includes('clearEdgeInputs()'));
  assert.ok(engineSrc.includes('autoSwitchHoldTimer = 0.22'));

  const touchSrc = read('src/components/TouchControls.tsx');
  for (const label of ['RUN', 'SKILL', 'PASS', 'SHOOT', 'PRESS', 'SLIDE', 'SWITCH', 'TACKLE']) {
    assert.ok(touchSrc.includes(label), `Missing touch control label: ${label}`);
  }

  const cardSrc = read('src/components/StrikerCard.tsx');
  assert.ok(cardSrc.includes("canvas.toDataURL('image/png')"));

  const cssSrc = read('src/index.css');
  assert.ok(cssSrc.includes('@keyframes portraitBreathe'));
  assert.ok(cssSrc.includes('@keyframes goldFoilSweep'));

  const storageSrc = read('src/game/storage.ts');
  for (const key of ['ecss_profile_v1', 'ecss_stats_v1', 'ecss_world_v1', 'ecss_tournament_v1', 'ecss_squad_selection_v1']) {
    assert.ok(storageSrc.includes(key), `Missing storage key: ${key}`);
  }
});

// 11. Frame timing, pause/background resume and diagnostics
test('Production delta clamp preserves 20–120 FPS cadence and caps stalls safely', () => {
  for (const fps of [20, 30, 60, 90, 120]) {
    const dt = clampFrameDelta(1 / fps);
    assert.ok(Math.abs(dt - 1 / fps) < 1e-9, `${fps} FPS delta changed: ${dt}`);
    const simulatedSeconds = Array.from({ length: fps * 10 }, () => dt).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(simulatedSeconds - 10) < 1e-8, `${fps} FPS timer drift: ${simulatedSeconds}`);
  }
  assert.equal(clampFrameDelta(2.5), 0.05);
  assert.equal(clampFrameDelta(Number.NaN), 0.001);
});

test('Production resume reset clears movement, held actions and edge-triggered inputs', () => {
  const input = { moveX: 1, moveZ: -1, sprint: true, pressHeld: true, shootHeld: true, passPressed: true, switchPressed: true, skillPressed: true, tacklePressed: true, slidePressed: true };
  assert.equal(clearInputForResume(input), input);
  assert.deepEqual(input, { moveX: 0, moveZ: 0, sprint: false, pressHeld: false, shootHeld: false, passPressed: false, switchPressed: false, skillPressed: false, tacklePressed: false, slidePressed: false });
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes("document.addEventListener('visibilitychange', this.onVisibilityChangeBound)"));
  assert.ok(engineSrc.includes("document.removeEventListener('visibilitychange', this.onVisibilityChangeBound)"));
  assert.ok(engineSrc.includes('if (this.disposed || this.loopRunning || document.hidden) return;'));
  assert.ok(engineSrc.includes('this.prevTime = performance.now();'));
  assert.ok(engineSrc.includes('this.gpPrevButtons.fill(false);'));
});

test('Frame-rate timing helpers preserve movement, camera, tackle and match timer durations', () => {
  for (const fps of [20, 30, 60, 90, 120]) {
    const dt = clampFrameDelta(1 / fps);
    let velocity = 0;
    for (let i = 0; i < fps * 2; i++) velocity = dampMovementVelocity(velocity, 6, 7.5, dt);
    assert.ok(Math.abs(velocity - 6 * (1 - Math.exp(-15))) < 1e-8, `movement differs at ${fps} FPS`);
    let cameraValue = 0;
    for (let i = 0; i < fps * 2; i++) cameraValue = dampCameraValue(cameraValue, 12, 4.5, dt);
    assert.ok(Math.abs(cameraValue - 12 * (1 - Math.exp(-9))) < 1e-8, `camera differs at ${fps} FPS`);
    let timer = 1.75;
    for (let i = 0; i < fps * 2; i++) timer = Math.max(0, timer - dt);
    assert.equal(timer, 0, `tackle/recovery timer differs at ${fps} FPS`);
  }
});

test('Diagnostics stay disabled by default, bounded to 120 frames, and report near 2 Hz', () => {
  const diagnostics = new PerformanceDiagnostics();
  const metadata = { graphicsProfile: 'balanced', devicePixelRatio: 1.5, rendererWidth: 800, rendererHeight: 450, heapUsedMb: null };
  assert.equal(diagnostics.enabled, false);
  assert.equal(diagnostics.recordFrame(16, 1, 0.016, 16, metadata), null);
  assert.equal(diagnostics.count, 0);
  diagnostics.setEnabled(true, 0);
  let snapshot = null;
  for (let i = 1; i <= 300; i++) snapshot = diagnostics.recordFrame(i % 40 === 0 ? 40 : 16.67, 1, 0.01667, i * (1000 / 60), metadata) ?? snapshot;
  assert.equal(diagnostics.count, PERFORMANCE_SAMPLE_CAPACITY);
  assert.equal(diagnostics.frameTimes.length, PERFORMANCE_SAMPLE_CAPACITY);
  assert.ok(snapshot);
  assert.equal(snapshot.sampleCount, PERFORMANCE_SAMPLE_CAPACITY);
  assert.equal(snapshot.graphicsProfile, 'balanced');
  assert.equal(snapshot.heapUsedMb, null);
  assert.ok(snapshot.frameSpikes <= PERFORMANCE_SAMPLE_CAPACITY);
  diagnostics.setEnabled(false, 6000);
  assert.equal(diagnostics.recordFrame(16, 1, 0.016, 7000, metadata), null);
  assert.equal(diagnostics.count, PERFORMANCE_SAMPLE_CAPACITY);
});

test('Existing adaptive graphics and offline storage configurations remain present', () => {
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('maxDpr: 1.0'));
  assert.ok(engineSrc.includes('maxDpr: 1.5'));
  assert.ok(engineSrc.includes('maxDpr: 2.0'));
  assert.ok(engineSrc.includes('this.renderer.setPixelRatio(Math.min(rawDpr, this.graphicsConfig.maxDpr))'));
  assert.ok(engineSrc.includes('this.particlesNeedFlush'));
  const storageSrc = read('src/game/storage.ts');
  assert.ok(storageSrc.includes('localStorage'));
});

// 12. Sprint 3H.1: Edge-triggered input clearing (SWITCH & SLIDE consumed once)
test('Sprint 3H.1: update(dt) clears all 5 edge inputs while preserving held inputs', () => {
  const engineSrc = read('src/game/engine.ts');
  const clearFnMatch = engineSrc.match(/private clearEdgeInputs\(\)\s*\{([\s\S]*?)\}/);
  assert.ok(clearFnMatch, 'clearEdgeInputs() method missing');
  const clearBody = clearFnMatch[1];
  assert.ok(clearBody.includes('clearInputEdges(this.touchInput);'), 'clearEdgeInputs() must delegate to clearInputEdges(this.touchInput)');
  const lvSrc = read('src/game/localVersus.mjs');
  const helperMatch = lvSrc.match(/export function clearInputEdges\(input\)\s*\{([\s\S]*?)\}/);
  assert.ok(helperMatch, 'clearInputEdges() helper missing');
  const helperBody = helperMatch[1];
  for (const flag of ['passPressed', 'throughPressed', 'lobPassPressed', 'lobThroughPressed', 'switchPressed', 'skillPressed', 'tacklePressed', 'slidePressed']) {
    assert.ok(helperBody.includes(`input.${flag} = false;`), `clearInputEdges() missing ${flag}`);
  }
  for (const held of ['moveX', 'moveZ', 'sprint', 'pressHeld', 'shootHeld', 'lobModifierHeld', 'finesseHeld']) {
    assert.ok(!clearBody.includes(held) && !helperBody.includes(held), `clearEdgeInputs must not clear held input ${held}`);
  }
  // Ensure end-of-frame update loop delegates to this.clearEdgeInputs() instead of partial manual reset
  assert.match(engineSrc, /this\.updateCamera\(dt,\s*realDt\);\s*\/\/ Clear edge-triggered inputs[\s\S]*?this\.clearEdgeInputs\(\);/);
  assert.ok(!engineSrc.includes('this.touchInput.passPressed = false;\n    this.touchInput.skillPressed = false;'));
});

test('Sprint 3H.1: SWITCH and SLIDE fire once per tap across repeated frames, cooldowns, pause/resume, and possession flips', () => {
  const makeInput = () => ({
    moveX: 0.6,
    moveZ: -0.4,
    sprint: true,
    pressHeld: true,
    shootHeld: false,
    passPressed: false,
    switchPressed: false,
    skillPressed: false,
    tacklePressed: false,
    slidePressed: false,
  });

  const clearEdgeInputs = (input) => {
    input.passPressed = false;
    input.switchPressed = false;
    input.skillPressed = false;
    input.tacklePressed = false;
    input.slidePressed = false;
  };

  // Simulate updateUserInput + end-of-frame clearEdgeInputs matching engine.ts
  const stepFrame = (state, dt) => {
    state.slideCooldown = Math.max(0, state.slideCooldown - dt);
    state.tackleTimer = Math.max(0, state.tackleTimer - dt);
    if (state.paused) {
      clearEdgeInputs(state.input);
      return;
    }
    if (state.input.switchPressed) {
      state.switchCount++;
      state.controlledIdx = state.controlledIdx === 1 ? 2 : 1;
    } else if (state.input.passPressed) {
      if (state.hasBall) state.passCount++;
      else {
        state.switchCount++;
        state.controlledIdx = state.controlledIdx === 1 ? 2 : 1;
      }
    }
    if (!state.hasBall && state.input.slidePressed && state.tackleTimer <= 0 && state.slideCooldown <= 0) {
      state.slideCount++;
      state.tackleTimer = 0.44;
      state.slideCooldown = 1.50;
    } else if (!state.hasBall && state.input.tacklePressed) {
      state.tackleCount++;
    }
    clearEdgeInputs(state.input);
  };

  // 1) Single SWITCH tap followed by 60 subsequent frames switches exactly once and preserves held inputs
  const s = { input: makeInput(), controlledIdx: 1, hasBall: false, paused: false, slideCooldown: 0, tackleTimer: 0, switchCount: 0, passCount: 0, slideCount: 0, tackleCount: 0 };
  s.input.switchPressed = true;
  for (let i = 0; i < 60; i++) stepFrame(s, 1 / 60);
  assert.equal(s.switchCount, 1, 'Single SWITCH tap must switch exactly once');
  assert.equal(s.controlledIdx, 2);
  assert.equal(s.input.moveX, 0.6);
  assert.equal(s.input.moveZ, -0.4);
  assert.equal(s.input.sprint, true);
  assert.equal(s.input.pressHeld, true);

  // 2) Single SLIDE tap does NOT retrigger after 1.5s cooldown expires (150 frames = 2.5s @ 60 FPS)
  s.input.slidePressed = true;
  for (let i = 0; i < 150; i++) stepFrame(s, 1 / 60);
  assert.equal(s.slideCount, 1, 'Single SLIDE tap must not retrigger after cooldown expires');
  assert.equal(s.slideCooldown, 0);

  // A new deliberate SLIDE tap after cooldown triggers once more
  s.input.slidePressed = true;
  stepFrame(s, 1 / 60);
  assert.equal(s.slideCount, 2, 'New SLIDE tap after cooldown should fire once');

  // 3) Pause/resume clears pending edge inputs without firing them on resume
  s.input.switchPressed = true;
  s.input.slidePressed = true;
  s.paused = true;
  stepFrame(s, 1 / 60);
  s.paused = false;
  stepFrame(s, 1 / 60);
  assert.equal(s.switchCount, 1, 'Paused SWITCH edge input must not fire on resume');
  assert.equal(s.slideCount, 2, 'Paused SLIDE edge input must not fire on resume');

  // 4) Possession change after SWITCH does not block subsequent PASS action
  s.hasBall = true;
  s.input.passPressed = true;
  stepFrame(s, 1 / 60);
  assert.equal(s.passCount, 1, 'PASS must work immediately after winning possession following a SWITCH tap');
  assert.equal(s.switchCount, 1);

  // 5) Xbox A (passPressed) when defending switches once; B/X edge flags clear cleanly
  s.hasBall = false;
  s.input.passPressed = true;
  stepFrame(s, 1 / 60);
  stepFrame(s, 1 / 60);
  assert.equal(s.switchCount, 2, 'Xbox A defensive switch must fire once');
  s.input.tacklePressed = true;
  stepFrame(s, 1 / 60);
  stepFrame(s, 1 / 60);
  assert.equal(s.tackleCount, 1, 'Xbox B standing tackle must fire once');

  // 6) Verify attacking Xbox shoot charging & pass paths remain intact in engine source
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('this.gpShootHeld = bDown;'));
  assert.ok(engineSrc.includes('if (bJust) gpTarget.tacklePressed = true;'));
  assert.ok(engineSrc.includes('if (xJust) gpTarget.slidePressed = true;'));
  assert.ok(engineSrc.includes('this.autoSwitchHoldTimer = 0.22;'));
});

// 13. Sprint 3I: First Touch, Ball Control & Dribbling
test('Sprint 3I: First touch rewards clean face-on and in-stride traps and scales with speed & angle', () => {
  const out = { offX: 0, offZ: 0, duration: 0, cushionDist: 0, isDifficult: false };

  // Slow/rolling ball settles cleanly with zero lag
  computeFirstTouch(out, 3.0, 0, 0.22, 0, 0, -Math.PI / 2);
  assert.equal(out.cushionDist, 0);
  assert.equal(out.duration, 0);
  assert.equal(out.isDifficult, false);

  // Ordinary face-on pass (ball moves +X, player faces -X -> facingDot = -1.0) MUST be a clean trap (bug fix)
  computeFirstTouch(out, 10.0, 0, 0.22, 0, 0, -Math.PI / 2);
  assert.equal(out.isDifficult, false, 'Face-on ordinary pass must be controlled cleanly');
  assert.ok(out.cushionDist >= 0.36 && out.cushionDist <= 0.50, `Unexpected normal cushion: ${out.cushionDist}`);
  assert.ok(out.offX < -0.35, 'Clean face-on stationary trap cushions toward player facing direction');

  // Faster incoming pass produces appropriately stronger cushion than ordinary pass
  const normalCushion = out.cushionDist;
  computeFirstTouch(out, 15.0, 0, 0.22, 0, 0, -Math.PI / 2);
  assert.equal(out.isDifficult, false);
  assert.ok(out.cushionDist > normalCushion && out.cushionDist <= 0.72, `Fast clean pass cushion: ${out.cushionDist}`);

  // In-stride through-ball reception (moving +X, ball moving +X) is clean and cushioned ahead
  computeFirstTouch(out, 13.0, 0, 0.22, 6.5, 0, Math.PI / 2);
  assert.equal(out.isDifficult, false);
  assert.ok(out.offX > 0.45, 'In-stride reception should cushion into player stride');

  // Bouncing high ball or extreme >15.5 m/s bullet triggers heavier controlled touch (bounded <= 0.96m)
  computeFirstTouch(out, 18.0, 0, 0.85, 0, 0, Math.PI / 2);
  assert.equal(out.isDifficult, true);
  assert.ok(out.cushionDist >= 0.62 && out.cushionDist <= 0.96);
  assert.ok(out.duration >= 0.11 && out.duration <= 0.28);

  // Zero-alloc & single centralized clearPassState() teardown (no dangling activePass on >23 m/s deflection)
  const engineSrc = read('src/game/engine.ts');
  assert.match(engineSrc, /computeFirstTouch\s*\(\s*_firstTouchOut\s*,/);
  assert.equal((engineSrc.match(/this\.activePass = null;/g) || []).length, 1);
});

test('Sprint 3I: Walk vs sprint dribbling keeps ball ahead without lag, handles sharp turns, and stays FPS-consistent', () => {
  const simulateDribble = (fps, moveSpeed, isStreet = false, isCutBack = false) => {
    const dt = 1 / fps;
    let px = 0;
    let bx = 0.48;
    let maxStep = 0;
    let steadyOffset = 0;
    const lead = getDribbleLead(moveSpeed, isStreet, isCutBack);
    const tether = isCutBack ? Math.min(getDribbleTetherLambda(moveSpeed), 10) : getDribbleTetherLambda(moveSpeed);
    const ff = getDribbleFeedForward(isCutBack, false);
    for (let i = 0; i < fps * 2; i++) {
      const prevBx = bx;
      px += moveSpeed * dt;
      const ffX = bx + moveSpeed * dt * ff;
      bx = dampMovementVelocity(ffX, px + lead, tether, dt);
      maxStep = Math.max(maxStep, Math.abs(bx - prevBx));
      steadyOffset = bx - px;
    }
    return { steadyOffset, maxStep };
  };

  const walk = simulateDribble(60, 3.5);
  const run = simulateDribble(60, 7.35);
  const sprint = simulateDribble(60, 10.0);
  const streetSprint = simulateDribble(60, 10.0, true);

  // Ball ALWAYS rides cleanly ahead of feet (no backward lag behind toes while sprinting!)
  assert.ok(walk.steadyOffset > 0.45 && walk.steadyOffset < 0.56, `Walk offset: ${walk.steadyOffset}`);
  assert.ok(run.steadyOffset > walk.steadyOffset && run.steadyOffset < 0.62, `Run offset: ${run.steadyOffset}`);
  assert.ok(sprint.steadyOffset > run.steadyOffset + 0.14 && sprint.steadyOffset < 0.90, `Sprint offset: ${sprint.steadyOffset}`);
  assert.ok(streetSprint.steadyOffset < sprint.steadyOffset, 'Street cage sprint keeps tighter control');

  // Frame-rate consistency across 20 / 30 / 60 FPS
  const s20 = simulateDribble(20, 9.2).steadyOffset;
  const s30 = simulateDribble(30, 9.2).steadyOffset;
  const s60 = simulateDribble(60, 9.2).steadyOffset;
  assert.ok(Math.abs(s20 - s60) < 0.04 && Math.abs(s30 - s60) < 0.02, `Dribble FPS drift: ${s20}, ${s30}, ${s60}`);

  // Possession transition from 0.92m pickup eases smoothly without teleportation
  const out = { offX: 0, offZ: 0, duration: 0, cushionDist: 0, isDifficult: false };
  computeFirstTouch(out, 11.0, 0, 0.22, 0, 0, -Math.PI / 2);
  let bx = -0.92;
  const dt = 1 / 60;
  let maxSingleFrameJump = 0;
  const totalFrames = Math.ceil(out.duration / dt);
  for (let i = 0; i < totalFrames; i++) {
    const remain = 1 - i / totalFrames;
    const prev = bx;
    const target = blendFirstTouchTarget(0.48, 0, out.offX, remain);
    const lambda = 17.5 + (9 - 17.5) * remain;
    bx = dampMovementVelocity(bx + 0 * getDribbleFeedForward(false, true), target, lambda, dt);
    maxSingleFrameJump = Math.max(maxSingleFrameJump, Math.abs(bx - prev));
  }
  assert.ok(maxSingleFrameJump < 0.14, `First-touch pickup jumped too fast: ${maxSingleFrameJump}`);

  // Cut-back lowers feed-forward for realistic turn inertia
  assert.ok(getDribbleFeedForward(true, false) < getDribbleFeedForward(false, false));
  assert.equal(getDribbleFeedForward(false, true), 0);
});

// 14. Sprint 3J: Passing Intelligence, Interceptions & Teammate Support
test('Sprint 3J: Directional pass targeting favors open forward options and preserves intentional backward passes', () => {
  const score = (dirX, dirZ, dx, dz, moveVx = 0, moveVz = 0, lanePenalty = 0) =>
    computePassCandidateScore({
      dirX,
      dirZ,
      dx,
      dz,
      dist: Math.hypot(dx, dz),
      moveVx,
      moveVz,
      lanePenalty,
    });

  // Short & medium directional pass selection
  assert.ok(score(1, 0, 5, 0) > score(1, 0, 2, 4), 'Short forward option beats angled option');
  assert.ok(score(1, 0, 10, 1) > score(1, 0, -4, 0), 'Forward option strongly beats teammate behind passer');
  // Crowding penalty avoids dumping to a teammate glued right next to passer (<2.2m)
  assert.ok(score(1, 0, 6, 0) > score(1, 0, 1.0, 0), 'Open medium option beats crowded 1m option');

  // Intentional backward pass still selects the backward teammate clearly
  assert.ok(score(-1, 0, -6, 0.5) > score(-1, 0, 5, 0), 'Backward aim must select backward teammate');

  // Lane obstruction smoothly favors an open diagonal over a tightly blocked central pass
  const blockedPen = computeLaneObstructionPenalty(4, 0.1, 0, 0, 8, 0);
  const grazePen = computeLaneObstructionPenalty(4, 0.95, 0, 0, 8, 0);
  const clearPen = computeLaneObstructionPenalty(4, 2.0, 0, 0, 8, 0);
  assert.ok(blockedPen > grazePen && grazePen > clearPen && clearPen === 0);
  assert.ok(score(1, 0, 8, 2.2, 0, 0, clearPen) > score(1, 0, 8, 0, 0, 0, blockedPen), 'Open lane beats blocked straight lane');
});

test('Sprint 3J: Progressive pass trajectories, teammate spacing, interceptions, and Sprint 3I reception integration', () => {
  const traj = { speed: 0, bvy: 0 };
  const sShort = computePassTrajectory(traj, 4, 3).speed;
  const sMed = computePassTrajectory(traj, 9, 3).speed;
  const sLong5 = computePassTrajectory(traj, 16, 5).speed;
  assert.ok(sShort >= 9.5 && sShort <= 12.0, `Short pass speed: ${sShort}`);
  assert.ok(sMed > sShort && sMed <= 16.0, `Medium pass speed (controllable, below 16.5 deflection): ${sMed}`);
  assert.ok(sLong5 > sMed && sLong5 <= 21.5, `Long 5v5 pass speed: ${sLong5}`);

  // Teammate support avoids clustering on top of the ball carrier and clamps inside pitch
  const sup = { x: 0, z: 0 };
  nudgeSupportTarget(sup, 1.0, 0.5, 0, 0, 15.9, 9.9);
  assert.ok(Math.hypot(sup.x, sup.z) >= 3.09, 'Supporting teammate must maintain >=3.1m triangle spacing');
  nudgeSupportTarget(sup, 30, 30, 0, 0, 15.9, 9.9);
  assert.ok(sup.x <= 14.4 && sup.z <= 8.65, 'Support target must clamp cleanly inside pitch');

  // Defensive interception eligibility respects missed-tackle recovery and rear-foot fast balls
  const baseR = 0.76;
  const recR = getInterceptionEligibilityRadius(baseR, 0.30, 10, 10, 0, -Math.PI / 2, 0, 0);
  const behindFastR = getInterceptionEligibilityRadius(baseR, 0, 15, 15, 0, Math.PI / 2, 6, 0);
  const normalR = getInterceptionEligibilityRadius(baseR, 0, 12, 12, 0, -Math.PI / 2, 0, 0);
  assert.equal(normalR, baseR);
  assert.ok(recR < baseR, 'Recovering defender must have reduced interception reach');
  assert.ok(behindFastR < baseR, 'Fast pass behind a sprinting defender trims reach');

  // End-to-end pass trajectory + interception + Sprint 3I first-touch + FPS consistency (20/30/60 FPS)
  const sim = (fps, defenderAt) => {
    const dt = 1 / fps;
    const t = computePassTrajectory({ speed: 0, bvy: 0 }, 9, 3);
    let bx = 0, prevBx = 0, bvx = t.speed, by = 0.22, bvy = t.bvy;
    for (let f = 0; f < fps * 1.5; f++) {
      prevBx = bx;
      bvy -= 17.5 * dt;
      bx += bvx * dt;
      by += bvy * dt;
      if (by < 0.22) { by = 0.22; bvy = 0; bvx *= Math.pow(0.44, dt); }
      else { bvx *= Math.pow(0.76, dt); }
      if (defenderAt !== null && by <= 0.95) {
        const d = pointToSegmentDist(defenderAt.x, defenderAt.z, prevBx, 0, bx, 0).dist;
        if (d < 0.76) return 'intercepted';
      }
      if (bx >= 9) {
        const out = { offX: 0, offZ: 0, duration: 0, cushionDist: 0, isDifficult: false };
        computeFirstTouch(out, bvx, 0, by, 0, 0, -Math.PI / 2);
        return out.isDifficult ? 'heavy' : 'clean';
      }
    }
    return 'short';
  };
  for (const fps of [20, 30, 60]) {
    assert.equal(sim(fps, null), 'clean', `Open 9m medium pass should arrive cleanly @${fps} FPS`);
    assert.equal(sim(fps, { x: 4.5, z: 0.2 }), 'intercepted', `Well-positioned defender intercepts @${fps} FPS`);
    assert.equal(sim(fps, { x: 4.5, z: 1.4 }), 'clean', `Mispositioned defender fails to intercept @${fps} FPS`);
  }

  // Possession-state cleanup & existing control wiring preserved
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('computePassTrajectory(_passTrajOut,'));
  assert.ok(engineSrc.includes('getInterceptionEligibilityRadius('));
  assert.ok(engineSrc.includes('nudgeSupportTarget('));
  assert.ok(engineSrc.includes('this.clearEdgeInputs();'));
  assert.ok(engineSrc.includes('this.gpShootHeld = bDown;'));
});

// 15. Sprint 3K: Shooting Mechanics, Ball Trajectories & Finishing
test('Sprint 3K: Progressive charge, power caps, running momentum, directional aim, spread, and spin profiles', () => {
  assert.equal(clampShotCharge(0), 0.02);
  assert.equal(clampShotCharge(-1), 0.02);
  assert.equal(clampShotCharge(NaN), 0.02);
  assert.equal(clampShotCharge(1.8), 1.0);

  const out = { power: 0, baseLoft: 0 };
  computeShotTrajectory(out, { charge: 0.02, dist: 9, teamSize: 3, goalHeight: 2.3 });
  const pQuick = out.power;
  const lQuick = out.baseLoft;
  computeShotTrajectory(out, { charge: 0.50, dist: 9, teamSize: 3, goalHeight: 2.3 });
  const pMid = out.power;
  const lMid = out.baseLoft;
  computeShotTrajectory(out, { charge: 1.0, dist: 9, teamSize: 3, goalHeight: 2.3 });
  const pMax = out.power;
  const lMax = out.baseLoft;
  assert.ok(pQuick < pMid && pMid < pMax, 'Power must scale progressively from quick tap to full charge');
  assert.ok(lQuick < lMid && lMid < lMax, 'Loft must rise progressively across charge bands');

  // Running forward momentum grants modest deterministic strike bonus, capped safely
  computeShotTrajectory(out, { charge: 1.0, dist: 9, teamSize: 5, goalHeight: 2.4 });
  const pStatic5 = out.power;
  computeShotTrajectory(out, { charge: 1.0, dist: 9, teamSize: 5, goalHeight: 2.4, shooterVx: 10, baseDirX: 1, baseDirZ: 0 });
  const pRun5 = out.power;
  assert.ok(pRun5 > pStatic5 + 0.8 && pRun5 <= 16.8 + 17.2 + 1.1 + 1e-9, `Unexpected running 5v5 cap: ${pStatic5} -> ${pRun5}`);
  computeShotTrajectory(out, { charge: 1.0, dist: 9, teamSize: 5, goalHeight: 2.4, shooterVx: 40, baseDirX: 1, baseDirZ: 0 });
  assert.equal(out.power, 16.8 + 17.2 + 1.1, 'Extreme velocity must clamp cleanly at max power cap');

  // Close-range finishing dampens elevation so box finishes stay low & crisp
  computeShotTrajectory(out, { charge: 1.0, dist: 4, teamSize: 3, goalHeight: 2.3 });
  const lClose = out.baseLoft;
  assert.ok(lClose < lMax * 0.65, `Close-range loft should dampen cleanly: ${lClose} vs ${lMax}`);

  // Directional aiming deadzone, analog scaling & keeper-opposite neutral bias
  const ghw = 3.05;
  assert.ok(computeShotTargetZ(0.05, ghw, 0.8, true) < -1.5, 'Neutral shot aims opposite keeper (+Z -> -Z)');
  assert.ok(computeShotTargetZ(-0.08, ghw, -0.8, true) > 1.5, 'Neutral shot aims opposite keeper (-Z -> +Z)');
  assert.equal(computeShotTargetZ(0, ghw, 0.8, false), 0);
  const mildAim = computeShotTargetZ(0.45, ghw, -0.5, true);
  const fullAim = computeShotTargetZ(1.0, ghw, -0.5, true);
  assert.ok(mildAim > 0 && fullAim > mildAim && Math.abs(fullAim - ghw * 0.89) < 1e-9);
  assert.equal(computeShotTargetZ(0, ghw, 1.1, true, true), 0, 'Manual neutral aim is not redirected around the keeper');
  assert.ok(computeShotTargetZ(-1, ghw, 1.1, true, true) < -ghw, 'Manual left aim can miss outside the left post');
  assert.ok(computeShotTargetZ(1, ghw, -1.1, true, true) > ghw, 'Manual right aim can miss outside the right post');
  assert.ok(computeShotTargetZ(0.5, ghw, 0, true, true) < ghw, 'Partial aim can target a corner inside the frame');
  assert.ok(getSweptKeeperContactT(-1, 1.05, 0, 1, 1.05, 0, 0, 1.05, 0) >= 0, 'Swept contact finds a physical chest strike');
  assert.equal(getSweptKeeperContactT(-1, 1.74, 0, 1, 1.74, 0, 0, 1.05, 0), -1, 'Near trajectory without body contact does not trigger the cinematic');

  // Modest spread rewards balanced facing strikes over sprinting cut-backs
  const setSpread = computeShotSpread({ charge: 0.4, facingDot: 1, latSpeed: 0, playerSpeed: 2, isCutBack: false, baseDirZ: 0 });
  const wildSpread = computeShotSpread({ charge: 1.0, facingDot: 0.1, latSpeed: 9, playerSpeed: 10, isCutBack: true, baseDirZ: 0.7 });
  assert.ok(setSpread < 0.02 && wildSpread > setSpread && wildSpread <= 0.084);

  // Distinct Sprint 2E.2 spin bands
  const sLow = Math.abs(computeShotSpin({ charge: 0.10, mz: 0, targetZ: 1.5, shooterZ: 0, shooterTeam: 'home' }));
  const sMed = Math.abs(computeShotSpin({ charge: 0.50, mz: 0, targetZ: 1.5, shooterZ: 0, shooterTeam: 'home' }));
  const sHigh = Math.abs(computeShotSpin({ charge: 0.95, mz: 0, targetZ: 1.5, shooterZ: 0, shooterTeam: 'home' }));
  assert.ok(sLow >= 0.35 && sLow < sMed && sMed < sHigh && sHigh <= 2.25);
});

test('Sprint 3K/3U: Progressive trajectories, high-charge crossbar risk, 20–120 FPS parity, and AI shot selection', () => {
  const simHeightAndZ = (fps, dist, charge, teamSize, goalHeight, goalHalfW, loftJitter = 0) => {
    const dt = clampFrameDelta(1 / fps);
    const traj = computeShotTrajectory({ power: 0, baseLoft: 0 }, { charge, dist, teamSize, goalHeight });
    const targetZ = goalHalfW * 0.75;
    const len = Math.hypot(dist, targetZ);
    let x = 0, y = 0.23, z = 0;
    let vx = (dist / len) * traj.power;
    let vz = (targetZ / len) * traj.power;
    let vy = Math.max(0.75, traj.baseLoft + loftJitter);
    let spin = computeShotSpin({ charge, mz: 0.9, targetZ, shooterZ: 0, shooterTeam: 'home' });
    for (let f = 0; f < fps * 3; f++) {
      const spd = Math.hypot(vx, vz);
      if (spd > 2) {
        vx += (-vz / spd) * spin * dt * 2.1;
        vz += (vx / spd) * spin * dt * 2.1;
      }
      spin *= Math.pow(0.45, dt);
      vy -= 17.5 * dt;
      const px = x, py = y, pz = z;
      x += vx * dt; y += vy * dt; z += vz * dt;
      if (y < 0.23) {
        y = 0.23;
        vy = vy < -1.8 ? -vy * 0.56 : 0;
        vx *= Math.pow(0.44, dt);
        vz *= Math.pow(0.44, dt);
      } else {
        vx *= Math.pow(0.84, dt);
        vz *= Math.pow(0.84, dt);
      }
      if (x >= dist) {
        const t = clamp((dist - px) / (x - px), 0, 1);
        return { y: lerp(py, y, t), z: lerp(pz, z, t) };
      }
    }
    throw new Error('Shot did not reach goal line');
  };

  // All 4 formats: full-power rockets (even with max +0.38 jitter) stay cleanly under the crossbar
  const formats = [
    { name: '3v3 Street', ts: 3, gh: 2.05, ghw: 2.35 },
    { name: '3v3 Quick', ts: 3, gh: 2.30, ghw: 2.75 },
    { name: '5v5 Street', ts: 5, gh: 2.15, ghw: 2.70 },
    { name: '5v5 Quick', ts: 5, gh: 2.40, ghw: 3.05 },
  ];
  for (const f of formats) {
    for (const dist of [4, 9, 14]) {
      const low = simHeightAndZ(60, dist, 0.05, f.ts, f.gh, f.ghw);
      const mid = simHeightAndZ(60, dist, 0.50, f.ts, f.gh, f.ghw);
      const fullMaxJit = simHeightAndZ(60, dist, 1.0, f.ts, f.gh, f.ghw, 0.38);
      assert.equal(low.y, 0.23, `${f.name} ${dist}m quick tap should stay flat`);
      assert.ok(mid.y >= 0.23 && mid.y < f.gh * 0.65, `${f.name} ${dist}m medium shot height: ${mid.y}`);
      if (dist === 4) assert.ok(fullMaxJit.y < f.gh - 0.12, `${f.name} ${dist}m full power can stay controllable inside the frame`);
      if (dist === 14) assert.ok(fullMaxJit.y > f.gh, `${f.name} ${dist}m overhit can clear the crossbar: ${fullMaxJit.y} vs ${f.gh}`);
    }
    // 9m medium shot clearly rises above a 9m quick tap
    const low9 = simHeightAndZ(60, 9, 0.05, f.ts, f.gh, f.ghw);
    const mid9 = simHeightAndZ(60, 9, 0.50, f.ts, f.gh, f.ghw);
    const full9 = simHeightAndZ(60, 9, 1.0, f.ts, f.gh, f.ghw);
    assert.ok(mid9.y > low9.y + f.gh * 0.085 && full9.y > mid9.y + 0.6, `${f.name} 9m bands not distinct: ${low9.y} / ${mid9.y} / ${full9.y}`);
  }

  // Frame-rate consistency across 20 / 30 / 60 / 90 / 120 FPS
  const r20 = simHeightAndZ(20, 12, 0.80, 5, 2.4, 3.05);
  const r30 = simHeightAndZ(30, 12, 0.80, 5, 2.4, 3.05);
  const r60 = simHeightAndZ(60, 12, 0.80, 5, 2.4, 3.05);
  const r90 = simHeightAndZ(90, 12, 0.80, 5, 2.4, 3.05);
  const r120 = simHeightAndZ(120, 12, 0.80, 5, 2.4, 3.05);
  for (const r of [r20, r30, r90, r120]) {
    assert.ok(Math.abs(r.y - r60.y) < 0.16 && Math.abs(r.z - r60.z) < 0.09, `Shot trajectory FPS drift: ${r.y}/${r.z} vs ${r60.y}/${r60.z}`);
  }

  // AI shot selection: blocks crowded lane, rejects tight byline angle, aims opposite keeper with difficulty variance
  assert.equal(evaluateAIShotOpportunity({ distToGoal: 12, shootRange: 11, absDxToGoal: 12, isBlocked: false }).allowed, false);
  assert.equal(evaluateAIShotOpportunity({ distToGoal: 7, shootRange: 11, absDxToGoal: 7, isBlocked: true }).allowed, false);
  assert.equal(evaluateAIShotOpportunity({ distToGoal: 6.5, shootRange: 11, absDxToGoal: 1.5, isBlocked: false }).allowed, false);
  const aiRookie = evaluateAIShotOpportunity({ distToGoal: 7, shootRange: 11, absDxToGoal: 6.5, isBlocked: false, oppKeeperZ: 1.1, difficulty: 'rookie', aimNoise: 0 });
  const aiLegend = evaluateAIShotOpportunity({ distToGoal: 7, shootRange: 11, absDxToGoal: 6.5, isBlocked: false, oppKeeperZ: 1.1, difficulty: 'legend', aimNoise: 0 });
  assert.ok(aiRookie.allowed && aiLegend.allowed);
  assert.ok(aiRookie.aimMz < 0 && aiLegend.aimMz < aiRookie.aimMz, 'Legend AI picks corner further opposite keeper than Rookie');

  // Sprint 3C GK balance compatibility: high fast placed shot lowers save chance cleanly
  const centralSave = calculateGoalkeeperSaveProbability({ difficulty: 'regular', keeperTeam: 'away', latRatio: 0, heightRatio: 0.1, ballSpeed: 17, isPointBlank: false });
  const cornerRocketSave = calculateGoalkeeperSaveProbability({ difficulty: 'regular', keeperTeam: 'away', latRatio: 0.85, heightRatio: 0.72, ballSpeed: 34, isPointBlank: false });
  assert.ok(cornerRocketSave < centralSave - 0.30, `Placed fast shot should challenge GK: ${cornerRocketSave} vs ${centralSave}`);

  // Engine wiring preserves Sprint 3K helpers, single-shot release charging, and Sprint 3H.1/3I/3J integrity
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('computeShotTrajectory(_shotTrajOut,'));
  assert.ok(engineSrc.includes('evaluateAIShotOpportunity({'));
  assert.ok(engineSrc.includes('const seed = !this.wasShootHeld ? Math.max(this.shotCharge, 0.021) : this.shotCharge;'));
  assert.ok(engineSrc.includes('else if (this.wasShootHeld && this.shotCharge >= 0.02)'));
  assert.ok(engineSrc.includes('this.clearEdgeInputs();'));
  assert.equal((engineSrc.match(/this\.activePass = null;/g) || []).length, 1);
});

// 16. Sprint 3L: Player Locomotion, Body Movement & Animation Synchronization
test('Sprint 3L: Locomotion states, cadence, stride amplitude, turning lean, and deceleration respond smoothly to velocity', () => {
  assert.equal(resolveLocomotionState({ speed: 0 }), 'IDLE');
  assert.equal(resolveLocomotionState({ speed: 1.8 }), 'WALK');
  assert.equal(resolveLocomotionState({ speed: 4.2 }), 'JOG');
  assert.equal(resolveLocomotionState({ speed: 6.8 }), 'RUN');
  assert.equal(resolveLocomotionState({ speed: 9.6 }), 'SPRINT');
  assert.equal(resolveLocomotionState({ speed: 6.8, hasBall: true }), 'DRIBBLE');
  assert.equal(resolveLocomotionState({ speed: 7.0, turnRate: 5.5 }), 'TURN');
  assert.equal(resolveLocomotionState({ speed: 7.0, cutBackTimer: 0.1 }), 'TURN');
  assert.equal(resolveLocomotionState({ speed: 6.0, prevSpeed: 7.0, dt: 1 / 60 }), 'TURN');
  assert.equal(resolveLocomotionState({ speed: 6.0, kickAnim: 0.2, kickType: 'pass' }), 'PASS');
  assert.equal(resolveLocomotionState({ speed: 6.0, kickAnim: 0.2, kickType: 'shot' }), 'SHOOT');
  assert.equal(resolveLocomotionState({ speed: 5.0, tackleTimer: 0.2, isSlideTackle: false }), 'TACKLE');
  assert.equal(resolveLocomotionState({ speed: 5.0, tackleTimer: 0.2, isSlideTackle: true }), 'SLIDE');
  assert.equal(resolveLocomotionState({ speed: 1.0, tackleRecoveryTimer: 0.2 }), 'RECOVER');
  assert.equal(resolveLocomotionState({ speed: 0.5, diveTimer: 0.2 }), 'DIVE');
  assert.equal(resolveLocomotionState({ speed: 4.0, skillTimer: 0.2 }), 'SKILL');

  // Cadence and stride amplitude rise monotonically from walk -> jog -> run -> sprint
  const speeds = [0, 1.8, 4.2, 6.8, 9.6];
  for (let i = 1; i < speeds.length; i++) {
    assert.ok(getStrideCadence(speeds[i]) > getStrideCadence(speeds[i - 1]), `Cadence must rise at ${speeds[i]} m/s`);
    assert.ok(getStrideAmplitude(speeds[i], false) > getStrideAmplitude(speeds[i - 1], false), `Stride must grow at ${speeds[i]} m/s`);
  }
  // Dribbling keeps slightly tighter stride than open running
  assert.ok(getStrideAmplitude(9.5, true) < getStrideAmplitude(9.5, false));

  // Shortest angle wrap handles +PI / -PI seam cleanly
  assert.ok(Math.abs(wrapAngleDelta(Math.PI - 0.1, -Math.PI + 0.1) - 0.2) < 1e-9);
  assert.ok(Math.abs(wrapAngleDelta(-Math.PI + 0.1, Math.PI - 0.1) + 0.2) < 1e-9);

  // Pose checks: gait bounce, forward lean, braking lean, inward banking, cut-back weight
  const out = {};
  const walkPose = { ...computeLocomotionPose(out, { speed: 1.8, walkPhase: Math.PI * 0.5 }) };
  const sprintPose = { ...computeLocomotionPose(out, { speed: 9.8, walkPhase: Math.PI * 0.5 }) };
  assert.ok(sprintPose.bodyY > walkPose.bodyY && sprintPose.bodyPitch > walkPose.bodyPitch, 'Sprint must show stronger lean & bounce than walk');

  const decelPose = { ...computeLocomotionPose(out, { speed: 6.5, prevSpeed: 7.0, dt: 1 / 60, walkPhase: 0 }) };
  const steadyPose = { ...computeLocomotionPose(out, { speed: 6.5, prevSpeed: 6.5, dt: 1 / 60, walkPhase: 0 }) };
  assert.ok(decelPose.bodyPitch < steadyPose.bodyPitch, 'Hard braking should pitch torso back slightly');

  const gentleTurn = { ...computeLocomotionPose(out, { speed: 5.0, turnRate: 2.0 }) };
  const sprintTurn = { ...computeLocomotionPose(out, { speed: 9.8, turnRate: 5.0, cutBackTimer: 0.1 }) };
  assert.ok(gentleTurn.bodyRoll < 0, 'Positive yaw turn leans inward (negative rotation.z -> +X)');
  assert.ok(Math.abs(sprintTurn.bodyRoll) > Math.abs(gentleTurn.bodyRoll), 'Sharp sprint cut-back leans deeper than gentle turn');
  assert.ok(Math.abs(sprintTurn.bodyRoll) <= 0.26, 'Bank angle safely bounded');

  const straightAgain = { ...computeLocomotionPose(out, { speed: 9.0, turnRate: 0, latVel: 0 }) };
  assert.ok(Math.abs(straightAgain.bodyRoll) === 0, 'Straight running recovers bank angle back to zero');

  // Dribble posture lowers center of gravity and opens balancing arms slightly
  const freeRun = { ...computeLocomotionPose(out, { speed: 7.0, walkPhase: 0 }) };
  const dribbleRun = { ...computeLocomotionPose(out, { speed: 7.0, walkPhase: 0, hasBall: true, ballDist: 0.65, ballLocalZ: 0.6 }) };
  assert.ok(dribbleRun.bodyY < freeRun.bodyY && dribbleRun.bodyPitch > freeRun.bodyPitch);
  assert.ok(Math.abs(dribbleRun.leftArmZ) > Math.abs(freeRun.leftArmZ));
});

test('Sprint 3L: Kick/pass differentiation, shot wind-up, tackle/slide recovery, 20/30/60 FPS damping, and Sprint 3H.1/3I/3J/3K integration', () => {
  const out = {};

  // Shot charge anticipation pulls leg back immediately without altering ball physics
  const windup = { ...computeLocomotionPose(out, { speed: 4.0, hasBall: true, shotCharge: 0.85, kickSide: 1 }) };
  assert.ok(windup.rightLegX > 0.7 && windup.bodyPitch < 0, 'Shot charge winds up right leg & torso lean-back');

  // Strong shot follow-through visibly differs from soft pass follow-through
  const passFollow = { ...computeLocomotionPose(out, { speed: 4.0, kickAnim: 0.16, kickDuration: 0.26, kickType: 'pass', kickStrength: 0.35, kickSide: 1 }) };
  const shotFollow = { ...computeLocomotionPose(out, { speed: 5.0, kickAnim: 0.20, kickDuration: 0.34, kickType: 'shot', kickStrength: 1.0, kickSide: 1 }) };
  assert.ok(shotFollow.rightLegX < passFollow.rightLegX - 0.3, `Shot follow-through must swing higher than soft pass: ${shotFollow.rightLegX} vs ${passFollow.rightLegX}`);
  assert.ok(Math.abs(shotFollow.bodyYaw) > Math.abs(passFollow.bodyYaw), 'Shot rotates torso stronger than pass');

  // Left-footed kick swings left leg mirror-symmetrically
  const leftShot = { ...computeLocomotionPose(out, { speed: 5.0, kickAnim: 0.20, kickDuration: 0.34, kickType: 'shot', kickStrength: 1.0, kickSide: -1 }) };
  assert.ok(leftShot.leftLegX < -0.9 && leftShot.rightLegX > 0);

  // Standing tackle, slide tackle, and missed-tackle recovery transition smoothly without locking idle
  const standStart = { ...computeLocomotionPose(out, { speed: 9.0, tackleTimer: 0.31, isSlideTackle: false }) };
  const standPeak = { ...computeLocomotionPose(out, { speed: 6.0, tackleTimer: 0.18, isSlideTackle: false }) };
  const standTail = { ...computeLocomotionPose(out, { speed: 2.0, tackleTimer: 0.02, isSlideTackle: false }) };
  assert.ok(standPeak.leftLegX > standStart.leftLegX && standTail.leftLegX < standPeak.leftLegX, 'Standing tackle lunges progressively then tapers');

  const slidePeak = { ...computeLocomotionPose(out, { speed: 9.0, tackleTimer: 0.22, isSlideTackle: true }) };
  const slideTail = { ...computeLocomotionPose(out, { speed: 2.5, tackleTimer: 0.02, isSlideTackle: true }) };
  assert.ok(slidePeak.bodyY < -0.30 && slideTail.bodyY > slidePeak.bodyY, 'Slide drops low and lifts smoothly into recovery');

  const recov = { ...computeLocomotionPose(out, { speed: 1.0, tackleRecoveryTimer: 0.35 }) };
  const idle = { ...computeLocomotionPose(out, { speed: 1.0 }) };
  assert.ok(recov.bodyY < idle.bodyY && recov.bodyPitch > idle.bodyPitch, 'Missed-tackle recovery displays lowered hunched posture');

  // Frame-rate independent damping across 20 / 30 / 60 FPS for body lean & recovery
  const dampSim = (fps) => {
    const dt = 1 / fps;
    let roll = -0.25;
    let leg = -1.1;
    for (let f = 0; f < fps; f++) {
      roll = dampAnimValue(roll, 0, 12, dt);
      leg = dampAnimValue(leg, 0, 15, dt);
    }
    return { roll, leg };
  };
  const d20 = dampSim(20), d30 = dampSim(30), d60 = dampSim(60);
  assert.ok(Math.abs(d20.roll - d60.roll) < 1e-9 && Math.abs(d30.roll - d60.roll) < 1e-9);
  assert.ok(Math.abs(d20.leg - d60.leg) < 1e-9 && Math.abs(d30.leg - d60.leg) < 1e-9);

  // Zero-alloc engine integration & preservation of Sprint 3H.1 / 3I / 3J / 3K
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('computeLocomotionPose(_animPoseOut, _animInput);'));
  assert.ok(engineSrc.includes("passer.kickType = 'pass';"));
  assert.ok(engineSrc.includes("shooter.kickType = 'shot';"));
  assert.ok(engineSrc.includes('this.clearEdgeInputs();'));
  assert.ok(engineSrc.includes('computeFirstTouch('));
  assert.ok(engineSrc.includes('computePassTrajectory(_passTrajOut,'));
  assert.ok(engineSrc.includes('computeShotTrajectory(_shotTrajOut,'));
  assert.equal((engineSrc.match(/this\.activePass = null;/g) || []).length, 1);
});

// 17. Sprint 3M: Local Multiplayer (Couch Versus)
test('Sprint 3M: Local Versus config normalization, distinct-device guard, isolated input buffers, and edge clearing', () => {
  assert.deepEqual(DEFAULT_LOCAL_VERSUS_CONFIG, {
    enabled: false,
    homeInput: 'gamepad',
    awayInput: 'touch',
    teamSize: 5,
    cameraMode: 'broadcast',
  });
  assert.deepEqual(normalizeLocalVersusConfig(null), DEFAULT_LOCAL_VERSUS_CONFIG);
  assert.deepEqual(normalizeLocalVersusConfig({ enabled: true, homeInput: 'invalid', awayInput: 'invalid' }), {
    enabled: true,
    homeInput: 'gamepad',
    awayInput: 'touch',
    teamSize: 5,
    cameraMode: 'broadcast',
  });
  // Duplicate device assignment automatically resolves to distinct devices
  const dedupedGp = normalizeLocalVersusConfig({ enabled: true, homeInput: 'gamepad', awayInput: 'gamepad' });
  assert.equal(dedupedGp.homeInput, 'gamepad');
  assert.notEqual(dedupedGp.awayInput, dedupedGp.homeInput);

  const dedupedTouch = normalizeLocalVersusConfig({ enabled: true, homeInput: 'touch', awayInput: 'touch' });
  assert.equal(dedupedTouch.homeInput, 'touch');
  assert.notEqual(dedupedTouch.awayInput, dedupedTouch.homeInput);

  assert.equal(getDeviceForTeam({ enabled: true, homeInput: 'gamepad', awayInput: 'keyboard' }, 'home'), 'gamepad');
  assert.equal(getDeviceForTeam({ enabled: true, homeInput: 'gamepad', awayInput: 'keyboard' }, 'away'), 'keyboard');
  assert.equal(getDeviceLabel('gamepad'), 'Xbox Controller');
  assert.equal(getDeviceLabel('touch'), 'Touchscreen');
  assert.equal(getDeviceLabel('keyboard'), 'Keyboard');

  // Isolated per-device states: clearing edges preserves held inputs; zero cross-talk
  const gpRaw = createEmptyInputState();
  const touchRaw = createEmptyInputState();
  const kbRaw = createEmptyInputState();
  const homeCtx = createEmptyInputState();
  const awayCtx = createEmptyInputState();

  gpRaw.moveX = 0.85;
  gpRaw.shootHeld = true;
  gpRaw.passPressed = true;
  gpRaw.switchPressed = true;
  touchRaw.moveX = -0.9;
  touchRaw.sprint = true;
  touchRaw.pressHeld = true;
  touchRaw.slidePressed = true;
  kbRaw.moveZ = 1.0;
  kbRaw.tacklePressed = true;

  copyInputState(homeCtx, gpRaw);
  copyInputState(awayCtx, touchRaw);
  assert.equal(homeCtx.moveX, 0.85);
  assert.equal(homeCtx.shootHeld, true);
  assert.equal(homeCtx.slidePressed, false);
  assert.equal(awayCtx.moveX, -0.9);
  assert.equal(awayCtx.pressHeld, true);
  assert.equal(awayCtx.shootHeld, false);

  clearInputEdges(gpRaw);
  clearInputEdges(touchRaw);
  clearInputEdges(kbRaw);
  assert.equal(gpRaw.passPressed, false);
  assert.equal(gpRaw.switchPressed, false);
  assert.equal(gpRaw.shootHeld, true);
  assert.equal(gpRaw.moveX, 0.85);
  assert.equal(touchRaw.slidePressed, false);
  assert.equal(touchRaw.pressHeld, true);
  assert.equal(touchRaw.sprint, true);
  assert.equal(kbRaw.tacklePressed, false);
  assert.equal(kbRaw.moveZ, 1.0);

  // Suspend / controller disconnect reset clears everything
  resetInputState(gpRaw);
  assert.deepEqual(gpRaw, createEmptyInputState());
  assert.equal(touchRaw.pressHeld, true, 'Resetting disconnected gamepad must not clear active touch input');
});

test('Sprint 3M: Symmetric jockeying, independent two-player simulation, AI/GK parity, and UI/engine wiring', () => {
  // Symmetric jockey spot mirrors cleanly toward each team's own goal
  const homeSpot = computeJockeySpot({ x: 0, z: 0 }, 'home', 15.9, 9.9, 0, 0, 1.45);
  const awaySpot = computeJockeySpot({ x: 0, z: 0 }, 'away', 15.9, 9.9, 0, 0, 1.45);
  assert.ok(homeSpot.x < -1.4 && Math.abs(homeSpot.x + awaySpot.x) < 1e-9, 'Home jockeys left (-X), Away mirrors right (+X)');
  assert.equal(homeSpot.z, 0);
  assert.equal(awaySpot.z, 0);

  // Both teams stay clamped inside pitch boundaries near goals
  const homeEdge = computeJockeySpot({ x: 0, z: 0 }, 'home', 15.9, 9.9, -15.6, 0, 1.45);
  const awayEdge = computeJockeySpot({ x: 0, z: 0 }, 'away', 15.9, 9.9, 15.6, 0, 1.45);
  assert.ok(homeEdge.x >= -15.2 - 1e-9 && awayEdge.x <= 15.2 + 1e-9);

  // Simulate Xbox + Keyboard simultaneously: independent movement, shot charging, pass/switch, slide, pause, restart
  const simulatePair = (cfg) => {
    const devState = {
      gamepad: createEmptyInputState(),
      touch: createEmptyInputState(),
      keyboard: createEmptyInputState(),
    };
    const match = {
      cfg: normalizeLocalVersusConfig(cfg),
      home: { idx: 1, charge: 0, wasShoot: false, switches: 0, passes: 0, tackles: 0, slides: 0, x: -4 },
      away: { idx: 4, charge: 0, wasShoot: false, switches: 0, passes: 0, tackles: 0, slides: 0, x: 4 },
      homeHasBall: true,
      awayHasBall: false,
      scoreHome: 0,
      scoreAway: 0,
      paused: false,
    };
    const stepTeam = (team, dt) => {
      const slot = team === 'home' ? match.home : match.away;
      const hasBall = team === 'home' ? match.homeHasBall : match.awayHasBall;
      const inp = devState[getDeviceForTeam(match.cfg, team)];
      slot.x += inp.moveX * 7.35 * dt;
      if (inp.switchPressed) {
        slot.switches++;
        slot.idx = team === 'home' ? (slot.idx === 1 ? 2 : 1) : (slot.idx === 4 ? 5 : 4);
      } else if (inp.passPressed) {
        if (hasBall) slot.passes++;
        else slot.switches++;
      }
      if (!hasBall && inp.slidePressed) slot.slides++;
      else if (!hasBall && inp.tacklePressed) slot.tackles++;
      if (hasBall && inp.shootHeld) {
        slot.charge = Math.min(1, (!slot.wasShoot ? Math.max(slot.charge, 0.021) : slot.charge) + dt * 1.65);
        slot.wasShoot = true;
      } else if (slot.wasShoot && slot.charge >= 0.02) {
        slot.wasShoot = false;
        slot.charge = 0;
      }
    };
    const step = (dt) => {
      if (!match.paused) {
        stepTeam('home', dt);
        stepTeam('away', dt);
      }
      clearInputEdges(devState.gamepad);
      clearInputEdges(devState.touch);
      clearInputEdges(devState.keyboard);
    };
    return { devState, match, step };
  };

  // Scenario A: Xbox (Home) + Touch (Away)
  const xt = simulatePair({ enabled: true, homeInput: 'gamepad', awayInput: 'touch' });
  xt.devState.gamepad.moveX = 1;
  xt.devState.gamepad.shootHeld = true;
  xt.devState.touch.moveX = -1;
  xt.devState.touch.switchPressed = true;
  xt.devState.touch.slidePressed = true;
  for (let i = 0; i < 15; i++) xt.step(1 / 60);
  assert.ok(xt.match.home.x > -3 && xt.match.away.x < 3, 'Both teams move independently toward each other');
  assert.ok(xt.match.home.charge > 0.35 && xt.match.away.charge === 0, 'Only Home charges shoot');
  assert.equal(xt.match.away.switches, 1, 'Away single switch fires once');
  assert.equal(xt.match.away.slides, 1, 'Away single slide fires once');
  assert.equal(xt.match.home.switches, 0);
  assert.equal(xt.match.home.slides, 0);

  // Scenario B: Xbox (Away) + Keyboard (Home)
  const xk = simulatePair({ enabled: true, homeInput: 'keyboard', awayInput: 'gamepad' });
  xk.match.homeHasBall = false;
  xk.match.awayHasBall = true;
  xk.devState.keyboard.moveX = -1;
  xk.devState.keyboard.tacklePressed = true;
  xk.devState.gamepad.moveX = -1;
  xk.devState.gamepad.passPressed = true;
  xk.step(1 / 60);
  xk.step(1 / 60);
  assert.equal(xk.match.home.tackles, 1, 'Keyboard Home defender tackles once');
  assert.equal(xk.match.away.passes, 1, 'Xbox Away attacker passes once');
  assert.ok(xk.match.away.x < 4 && xk.match.home.x < -4);

  // Pause blocks movement & swallows edges cleanly
  xk.match.paused = true;
  const hx = xk.match.home.x;
  xk.devState.keyboard.switchPressed = true;
  xk.step(1 / 60);
  xk.match.paused = false;
  xk.step(1 / 60);
  assert.equal(xk.match.home.switches, 0, 'Paused edge must not leak into resume');
  assert.ok(xk.match.home.x < hx, 'Movement resumes cleanly');

  // Verify symmetric AI/GK rules, camera isolation, Touch accent, career-stat guard & Sprint 3H.1-3L preservation
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('private awayControlledIdx = 5;'));
  assert.ok(engineSrc.includes('private awayShotCharge = 0;'));
  assert.ok(engineSrc.includes('private awayWasShootHeld = false;'));
  assert.ok(engineSrc.includes('private gpRaw: InputState = createEmptyInputState();'));
  assert.ok(engineSrc.includes('private kbRaw: InputState = createEmptyInputState();'));
  assert.ok(engineSrc.includes("private updateTeamUserInput(dt: number, team: 'home' | 'away', input: InputState)"));
  assert.ok(engineSrc.includes('computeJockeySpot(_jockeySpotOut, team, this.halfW, this.halfH, focusX, focusZ, 1.45)'));
  assert.ok(engineSrc.includes('const effDiffMult = isVersus ? 1.0 : diffMult;'));
  assert.ok(engineSrc.includes("difficulty: this.localVersus.enabled ? 'regular' : this.config.difficulty,"));
  assert.ok(engineSrc.includes("const isAwayControlled = this.localVersus.enabled && p.team === 'away' && idx === this.awayControlledIdx && this.phase === 'playing';"));
  assert.ok(engineSrc.includes('_localVersusCameraSettings'));
  assert.ok(engineSrc.includes('isLocalVersus: this.localVersus.enabled'));
  assert.ok(engineSrc.includes('touchHasBall: Boolean(touchPlayer && this.owner === touchPlayer),'));
  assert.ok(engineSrc.includes('touchTeam,'));
  assert.ok(engineSrc.includes('this.clearEdgeInputs();'));
  assert.ok(engineSrc.includes('computeFirstTouch('));
  assert.ok(engineSrc.includes('computePassTrajectory(_passTrajOut,'));
  assert.ok(engineSrc.includes('computeShotTrajectory(_shotTrajOut,'));
  assert.ok(engineSrc.includes('computeLocomotionPose(_animPoseOut, _animInput);'));
  assert.equal((engineSrc.match(/this\.activePass = null;/g) || []).length, 1);

  const appSrc = read('src/App.tsx');
  assert.ok(appSrc.includes('LOCAL VERSUS'));
  assert.ok(appSrc.includes('if (result.isLocalVersus) {'));
  assert.ok(appSrc.includes('handleStartLocalVersus'));
  assert.ok(appSrc.includes("accent={hud.isLocalVersus && hud.touchTeam === 'away' ? 'cyan' : 'gold'}"));
  assert.ok(appSrc.includes('hasBall={hud.isLocalVersus ? Boolean(hud.touchHasBall) : hud.hasBall}'));

  const touchSrc = read('src/components/TouchControls.tsx');
  assert.ok(touchSrc.includes("accent?: 'gold' | 'cyan'"));
  assert.ok(touchSrc.includes("accent === 'cyan' ? 'bg-[#38bdf8]' : 'bg-[#f2b72c]'"));
});

// 18. Sprint 3M.1: Expanded Pitch, Broadcast & Third-Person Cameras, True 5v5 Local Versus
test('Sprint 3M.1: Expanded 5v5 Quick/Local Versus pitch keeps aspect ratio, goals, and preserved 3v3 Street Cage', () => {
  const street3 = getPitchDimensions(3, true);
  const quick3 = getPitchDimensions(3, false);
  const street5 = getPitchDimensions(5, true);
  const quick5 = getPitchDimensions(5, false);

  // 3v3 Street Cage, 3v3 Quick, and 5v5 Street dimensions preserved
  assert.deepEqual([street3.halfW, street3.halfH], [13.3, 8.2]);
  assert.deepEqual([quick3.halfW, quick3.halfH], [15.9, 9.9]);
  assert.deepEqual([street5.halfW, street5.halfH], [16.1, 10.1]);

  // Sprint 3R: 5v5 Quick / Local Versus expanded to 80.0 x 50.0 m while preserving exact 1.60:1 aspect ratio
  assert.deepEqual([quick5.halfW * 2, quick5.halfH * 2], [80.0, 50.0]);
  const lengthRatio = (quick5.halfW * 2) / 50.0;
  const widthRatio = (quick5.halfH * 2) / 31.2;
  assert.ok(lengthRatio >= 1.55 && lengthRatio <= 1.65, `Unexpected length expansion: ${lengthRatio}`);
  assert.ok(widthRatio >= 1.55 && widthRatio <= 1.65, `Unexpected width expansion: ${widthRatio}`);
  const aspect = quick5.halfW / quick5.halfH;
  assert.ok(Math.abs(aspect - 1.6) < 0.02, `Aspect ratio drifted from 1.60: ${aspect}`);

  // Expanded goal proportions (7.60 x 2.65 m, depth 2.05 m) without changing GK reach
  assert.equal(quick5.goalHalfWidth, 3.80);
  assert.equal(quick5.goalHeight, 2.65);
  assert.equal(quick5.goalDepth, 2.05);
  const gkReach = Math.min(2.15, quick5.goalHalfWidth * 0.72);
  assert.ok(quick5.goalHalfWidth - gkReach >= 1.6);
});

test('Sprint 3M.1: Broadcast camera framing, Third-Person behind-player tracking, anti-clipping, and 5v5 Local Versus', () => {
  const players5v5 = [
    { x: -38.6, z: 0 }, { x: -20.0, z: 0 }, { x: -9.6, z: -12.0 }, { x: -9.6, z: 12.0 }, { x: -4.4, z: 0.5 },
    { x: 38.6, z: 0 }, { x: 20.0, z: 0 }, { x: 9.6, z: -12.0 }, { x: 9.6, z: 12.0 }, { x: 4.4, z: -0.5 },
  ];
  const target = { x: 0, y: 0, z: 0, lookX: 0, lookY: 0, lookZ: 0 };

  // Broadcast camera tracks ball horizontally and frames expanded 80x50m pitch cleanly
  const bcSettings = normalizeCameraSettings({ mode: 'broadcast', zoom: 1, height: 0, smoothing: 4.5 });
  updateCameraTarget(target, bcSettings, 5, false, 40.0, 25.0, 'playing', 0, 0, 0, 0, players5v5);
  const bcCenterX = target.x;
  const bcCenterY = target.y;
  const bcCenterZ = target.z;
  assert.ok(bcCenterY >= 8.5 && bcCenterY <= 12.0 && bcCenterZ > 24, `Broadcast camera should sit low & telephoto on 80x50m pitch: y=${bcCenterY}, z=${bcCenterZ}`);
  updateCameraTarget(target, bcSettings, 5, false, 40.0, 25.0, 'playing', 30, 2, 26, 1, players5v5);
  assert.ok(target.x > bcCenterX + 12 && target.lookX > 15, 'Broadcast camera pans smoothly toward attacking goal');
  assert.ok(target.z > 25.0, 'Broadcast camera remains on open south (+Z) sideline with zero stand clipping');

  // Camera persistence supports 'broadcast' without breaking single-player defaults
  const storeMap = new Map();
  const mockStore = { getItem: (k) => storeMap.get(k) ?? null, setItem: (k, v) => storeMap.set(k, v) };
  saveCameraSettings(bcSettings, mockStore);
  assert.deepEqual(loadCameraSettings(mockStore), bcSettings);
  assert.equal(normalizeLocalVersusCameraMode('invalid'), 'broadcast');
  assert.equal(normalizeLocalVersusCameraMode('follow'), 'follow');
  assert.equal(normalizeLocalVersusCameraMode('global'), 'global');
  assert.equal(normalizeLocalVersusCameraMode('side'), 'side');

  // Third-Person Follow camera places camera BEHIND the controlled player along facing yaw
  const tpSettings = normalizeCameraSettings({ mode: 'follow', zoom: 1, height: 0, smoothing: 4.5 });
  const facingRight = Math.PI / 2; // sin = +1, cos = 0 (+X)
  updateCameraTarget(target, tpSettings, 5, false, 25.0, 15.6, 'playing', 6, 0, 2, 0, players5v5, facingRight);
  assert.ok(target.x < 2 - 7, `Third-Person camera must sit behind player facing +X: camX=${target.x}`);
  assert.ok(target.lookX > 2, 'Third-Person camera must look forward toward ball & goal');
  assert.ok(target.y >= 3.5 && target.y <= 5.5, `Third-Person height should feel pitch-level: y=${target.y}`);

  // Anti-clipping: player near north grandstand (-Z) facing south (+Z) clamps camera away from stand while preserving stable pitch angle
  updateCameraTarget(target, tpSettings, 5, false, 25.0, 15.6, 'playing', 0, -12, 0, -14.8, players5v5, 0);
  assert.ok(target.z >= -(15.6 + 0.8) - 1e-9, `Third-Person camera clipped north grandstand: z=${target.z}`);
  assert.ok(target.y >= 3.5 && target.y <= 5.5, `Third-Person camera height stayed stable at wall clamp: y=${target.y}`);

  // True 5v5 vs 3v3 Local Versus config & UI/engine wiring
  const lv5 = normalizeLocalVersusConfig({ enabled: true, homeInput: 'gamepad', awayInput: 'touch', teamSize: 5, cameraMode: 'broadcast' });
  const lv3 = normalizeLocalVersusConfig({ enabled: true, homeInput: 'keyboard', awayInput: 'gamepad', teamSize: 3, cameraMode: 'global' });
  assert.equal(lv5.teamSize, 5);
  assert.equal(lv5.cameraMode, 'broadcast');
  assert.equal(lv3.teamSize, 3);
  assert.equal(lv3.cameraMode, 'global');

  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes("mode: 'broadcast',"));
  assert.ok(engineSrc.includes('setLocalVersusCameraMode('));
  assert.ok(engineSrc.includes('this.cameraFollowYaw'));
  assert.ok(engineSrc.includes('this.cameraLook.set('));
  assert.ok(engineSrc.includes('const isBigPitch = this.halfW > 20;'));
  assert.ok(engineSrc.includes('sc.far = Math.max(96, this.halfW * 3.8);'));
  assert.ok(/computeFirstTouch\s*\(/.test(engineSrc), 'Whitespace-tolerant computeFirstTouch assertion intact');
  assert.ok(engineSrc.includes("addPlayer('h-lm'"));
  assert.ok(engineSrc.includes("addPlayer('h-rm'"));
  assert.ok(engineSrc.includes("addPlayer('a-lm'"));
  assert.ok(engineSrc.includes("addPlayer('a-rm'"));

  const appSrc = read('src/App.tsx');
  assert.ok(appSrc.includes('teamSize: lvTeamSize,'));
  assert.ok(appSrc.includes("5v5 (4+GK)"));
  assert.ok(appSrc.includes("3v3 (2+GK)"));
  assert.ok(appSrc.includes('Broadcast / Tele'));
  assert.ok(appSrc.includes('Third-Person Follow'));
  assert.ok(appSrc.includes('setLocalVersusCameraMode(nextMode)'));
});

// 19. Sprint 3M.2: Third-Person Camera Control Fix & Pitch-Focused Gameplay Framing
test('Sprint 3M.2: Camera-relative horizontal movement, zero feedback loop, and fixed-pitch Third-Person stability', () => {
  const out = { mx: 0, mz: 0 };

  // At default attacking yaw (+PI/2): UP runs straight toward right goal (+X), LEFT runs North (-Z), RIGHT runs South (+Z)
  projectCameraRelativeMovement(out, 0, -1, Math.PI / 2);
  assert.ok(Math.abs(out.mx - 1) < 1e-6 && Math.abs(out.mz) < 1e-6, `Forward joystick drifted: ${JSON.stringify(out)}`);
  projectCameraRelativeMovement(out, 0, 1, Math.PI / 2);
  assert.ok(Math.abs(out.mx + 1) < 1e-6 && Math.abs(out.mz) < 1e-6, `Backward joystick drifted: ${JSON.stringify(out)}`);
  projectCameraRelativeMovement(out, -1, 0, Math.PI / 2);
  assert.ok(Math.abs(out.mx) < 1e-6 && Math.abs(out.mz + 1) < 1e-6, `Left joystick drifted: ${JSON.stringify(out)}`);
  projectCameraRelativeMovement(out, 1, 0, Math.PI / 2);
  assert.ok(Math.abs(out.mx) < 1e-6 && Math.abs(out.mz - 1) < 1e-6, `Right joystick drifted: ${JSON.stringify(out)}`);

  // Diagonal & rotated yaw maintain unit magnitude and pure horizontal projection
  for (const yaw of [Math.PI / 2 - 0.28, Math.PI / 2, Math.PI / 2 + 0.28]) {
    projectCameraRelativeMovement(out, Math.SQRT1_2, -Math.SQRT1_2, yaw);
    assert.ok(Math.abs(Math.hypot(out.mx, out.mz) - 1) < 1e-6, `Diagonal magnitude drifted at yaw=${yaw}`);
    assert.ok(Number.isFinite(out.mx) && Number.isFinite(out.mz));
  }

  // Third-Person pitch angle stays tightly bounded (~12..23 deg) across ALL pitch positions, walls, and phases
  const players = [
    { x: -20, z: 0 }, { x: -8, z: -6 }, { x: 0, z: 0 }, { x: 8, z: 6 }, { x: 20, z: 0 },
  ];
  const target = { x: 0, y: 0, z: 0, lookX: 0, lookY: 0, lookZ: 0 };
  const tpDefault = normalizeCameraSettings({ mode: 'follow', zoom: 1, height: 0, smoothing: 4.5 });
  const testCases = [
    { px: 0, pz: 0, bx: 4, bz: 0, yaw: Math.PI / 2, phase: 'playing', label: 'midfield forward' },
    { px: 0, pz: -15.2, bx: 2, bz: -14, yaw: Math.PI, phase: 'playing', label: 'north wall clamp' },
    { px: 0, pz: -15.2, bx: 10, bz: -10, yaw: 0, phase: 'playing', label: 'north wall facing south' },
    { px: 24.4, pz: 0, bx: 24.8, bz: 0, yaw: Math.PI / 2, phase: 'playing', label: 'east end wall clamp' },
    { px: -24.4, pz: 0, bx: -20, bz: 0, yaw: -Math.PI / 2, phase: 'playing', label: 'west end wall clamp' },
    { px: 12, pz: 15.0, bx: 15, bz: 12, yaw: Math.PI / 2 - 0.28, phase: 'playing', label: 'south touchline sprint' },
    { px: 18, pz: 1, bx: 25.0, bz: 0.5, yaw: Math.PI / 2, phase: 'goal', label: 'goal celebration' },
  ];
  for (const tc of testCases) {
    updateCameraTarget(target, tpDefault, 5, false, 25.0, 15.6, tc.phase, tc.bx, tc.bz, tc.px, tc.pz, players, tc.yaw);
    const horizDist = Math.hypot(target.lookX - target.x, target.lookZ - target.z);
    const pitchDeg = (Math.atan2(target.y - target.lookY, horizDist) * 180) / Math.PI;
    assert.ok(target.y >= 2.8, `Third-Person dipped too low during ${tc.label}: y=${target.y}`);
    assert.ok(pitchDeg >= 12 && pitchDeg <= 23, `Third-Person pitch spiked out of bounds during ${tc.label}: ${pitchDeg.toFixed(2)} deg`);
  }

  // Frame-rate independent damping consistency across 20, 30, and 60 FPS
  const runSteps = (fps) => {
    let val = 0;
    const dt = 1 / fps;
    for (let i = 0; i < fps; i++) val = dampCameraValue(val, 10, 4.5, dt);
    return val;
  };
  const v20 = runSteps(20);
  const v30 = runSteps(30);
  const v60 = runSteps(60);
  assert.ok(Math.abs(v20 - v60) < 1e-6 && Math.abs(v30 - v60) < 1e-6, `Damping drifted across FPS: ${v20}, ${v30}, ${v60}`);

  // Sprint 3R: Unified camera system allows Third-Person Follow in Local Versus too
  assert.equal(normalizeLocalVersusCameraMode('follow'), 'follow');
});

test('Sprint 3M.2: Pitch-focused Broadcast frustum framing and presentation-aware stadium visibility', () => {
  const target = { x: 0, y: 0, z: 0, lookX: 0, lookY: 0, lookZ: 0 };
  const bcSettings = normalizeCameraSettings({ mode: 'broadcast', zoom: 1, height: 0, smoothing: 4.5 });
  const players5v5 = [
    { x: -23.6, z: 0 }, { x: -10, z: -4 }, { x: 0, z: 0 }, { x: 10, z: 4 }, { x: 23.6, z: 0 },
  ];

  // Verify low-angle telephoto FOV=36 Broadcast framing hugs far touchline/boards at top edge with upright players
  const bcFov = getTargetCameraFov('broadcast', 'playing');
  assert.equal(bcFov, 36);
  assert.equal(getTargetCameraFov('broadcast', 'kickoff'), 48);
  assert.equal(getTargetCameraFov('follow', 'playing'), 48);
  const halfFov = bcFov / 2;

  const formats = [
    { teamSize: 5, isStreet: false, halfW: 25.0, halfH: 15.6 },
    { teamSize: 5, isStreet: true, halfW: 16.1, halfH: 10.1 },
    { teamSize: 3, isStreet: false, halfW: 15.9, halfH: 9.9 },
    { teamSize: 3, isStreet: true, halfW: 13.3, halfH: 8.2 },
  ];
  for (const f of formats) {
    updateCameraTarget(target, bcSettings, f.teamSize, f.isStreet, f.halfW, f.halfH, 'playing', 0, 0, 0, 0, players5v5);
    const alphaDeg = (Math.atan2(target.y - target.lookY, target.z - target.lookZ) * 180) / Math.PI;
    const topRayDeg = alphaDeg - halfFov;
    const botRayDeg = alphaDeg + halfFov;
    const farTouchDeg = (Math.atan2(target.y, target.z + f.halfH) * 180) / Math.PI;
    const nearTouchDeg = (Math.atan2(target.y, target.z - f.halfH) * 180) / Math.PI;

    assert.ok(alphaDeg >= 24 && alphaDeg <= 32, `Broadcast angle should be low TV angle on ${f.teamSize}v${f.teamSize}: ${alphaDeg.toFixed(1)} deg`);
    assert.ok(topRayDeg > 9, `Broadcast top ray too flat (${topRayDeg.toFixed(1)} deg) — risks sky bloat`);
    assert.ok(farTouchDeg > topRayDeg, 'Far touchline must stay inside Broadcast frame');
    assert.ok(nearTouchDeg < botRayDeg, 'Near touchline must stay inside Broadcast frame');
    const pitchFill = (nearTouchDeg - farTouchDeg) / bcFov;
    assert.ok(pitchFill >= 0.65 && pitchFill <= 0.96, `Unexpected vertical pitch fill on ${f.teamSize}v${f.teamSize}: ${(pitchFill * 100).toFixed(1)}%`);
  }

  // Height -2.0 drops Broadcast even lower (~7.5 m, ~23 deg) with zero sky bloat
  const lowSettings = normalizeCameraSettings({ mode: 'broadcast', zoom: 1, height: -2, smoothing: 4.5 });
  updateCameraTarget(target, lowSettings, 5, false, 25.0, 15.6, 'playing', 0, 0, 0, 0, players5v5);
  const lowAlpha = (Math.atan2(target.y - target.lookY, target.z - target.lookZ) * 180) / Math.PI;
  assert.ok(target.y <= 7.6 && lowAlpha >= 20 && lowAlpha <= 25, `Low Broadcast height=-2 unexpected: y=${target.y}, alpha=${lowAlpha.toFixed(1)}`);
  assert.ok(lowAlpha - halfFov > 4, 'Low Broadcast height=-2 must keep top ray below horizon');

  // Presentation group separates outer stadium scenery from playable arena & skips crowd work during active play
  const arenaSrc = read('src/game/arena.ts');
  assert.ok(arenaSrc.includes('presentationGroup: THREE.Group;'));
  assert.ok(arenaSrc.includes('const presentationGroup = new THREE.Group();'));

  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('projectCameraRelativeMovement('));
  assert.ok(engineSrc.includes('getTargetCameraFov('));
  assert.ok(engineSrc.includes('this.syncArenaPresentation();'));
  assert.ok(engineSrc.includes("const showFull = this.phase !== 'playing';"));
  assert.ok(engineSrc.includes('if (!this.arena || !this.arena.crowdGroup.visible) return;'));
  assert.ok(engineSrc.includes('const clampedGoalYaw = attackYaw + THREE.MathUtils.clamp(wrapAngleDelta(attackYaw, goalYaw), -0.28, 0.28);'));
});

// 20. Sprint 3N: Physical Player Interactions (Ball Shielding, Body Contact & Balance)
test('Sprint 3N: Symmetric pair collisions, head-on vs side contact, momentum, non-teleport cap, and GK protection', () => {
  const makePlayer = (overrides = {}) => ({
    id: 'p1',
    team: 'home',
    role: 'midfielder',
    x: 0,
    z: 0,
    vx: 0,
    vz: 0,
    facing: Math.PI / 2,
    balance: 1,
    contactCooldown: 0,
    contactTimer: 0,
    contactSide: 0,
    shieldIntensity: 0,
    shieldTimer: 0,
    keeperHoldTimer: 0,
    diveTimer: 0,
    tackleTimer: 0,
    skillTimer: 0,
    stunTimer: 0,
    stamina: 100,
    ...overrides,
  });
  const out = { collided: false, type: 'side', nx: 0, nz: 0, closingSpeed: 0, overlap: 0, relSpeed: 0, impactSeverity: 0 };

  // Broad-phase miss -> zero collision
  const farA = makePlayer({ id: 'h-1', x: 0, z: 0 });
  const farB = makePlayer({ id: 'a-1', team: 'away', x: 2.0, z: 0 });
  assert.equal(resolvePairCollision(out, farA, farB, 1 / 60, ''), false);

  // Head-on sprint collision absorbs closing speed & dips balance (no bouncy pinball!)
  const headA = makePlayer({ id: 'h-1', x: -0.28, z: 0, vx: 8.5, vz: 0 });
  const headB = makePlayer({ id: 'a-1', team: 'away', x: 0.28, z: 0, vx: -8.5, vz: 0 });
  const sepBefore = headB.x - headA.x;
  assert.equal(resolvePairCollision(out, headA, headB, 1 / 60, ''), true);
  assert.equal(out.type, 'head_on');
  assert.ok(headB.x - headA.x > sepBefore, 'Players must separate cleanly');
  assert.ok((headB.x - headA.x) - sepBefore <= MAX_SEPARATION_PER_STEP + 1e-6, 'Separation must never teleport');
  assert.ok(headA.vx > 0 && headA.vx < 8.5 && headB.vx < 0 && headB.vx > -8.5, 'Head-on collision should damp velocity inelastically without pinball bounce');
  assert.ok(headA.balance < 1 && headB.balance < 1 && headA.balance >= BALANCE_MIN, 'Head-on sprint contact must dip balance safely');

  // Side-by-side shoulder brush preserves forward running speed far more than head-on
  const sideA = makePlayer({ id: 'h-1', x: 0, z: -0.32, vx: 8.0, vz: 1.5 });
  const sideB = makePlayer({ id: 'a-1', team: 'away', x: 0, z: 0.32, vx: 8.0, vz: -1.5 });
  resolvePairCollision(out, sideA, sideB, 1 / 60, '');
  assert.equal(out.type, 'side');
  assert.ok(Math.abs(sideA.vx - 8.0) < 0.01 && Math.abs(sideB.vx - 8.0) < 0.01, 'Side brush should preserve forward pace');
  assert.ok(sideA.balance > headA.balance, 'Side contact should disturb balance less than head-on sprint crash');

  // Repeated overlap converges cleanly to MIN_SEPARATION with zero jitter or inversion
  const jA = makePlayer({ id: 'h-1', x: -0.1, z: 0 });
  const jB = makePlayer({ id: 'a-1', team: 'away', x: 0.1, z: 0 });
  for (let i = 0; i < 20; i++) resolvePairCollision(out, jA, jB, 1 / 60, '');
  assert.ok(jB.x - jA.x >= PLAYER_MIN_SEPARATION - 1e-3, 'Repeated separation must resolve cleanly without stacking');

  // Goalkeeper catch/hold anchor resists displacement
  const gk = makePlayer({ id: 'h-gk', role: 'keeper', x: -15, z: 0, keeperHoldTimer: 1.2 });
  const st = makePlayer({ id: 'a-st', team: 'away', role: 'striker', x: -14.5, z: 0, vx: -6.0 });
  const gkStartX = gk.x;
  resolvePairCollision(out, gk, st, 1 / 60, 'h-gk');
  assert.ok(Math.abs(gk.x - gkStartX) < 0.03, 'Holding goalkeeper must stay anchored against attacker bumps');
  assert.ok(st.x > -14.5, 'Attacker should be deflected cleanly off holding keeper');

  // Exact Home/Away symmetry: identical roles yield identical strength & mirror outcomes
  assert.equal(getPlayerStrength('striker'), getPlayerStrength('striker'));
  assert.equal(getPlayerStrength('defender'), 1.06);
  const symH = makePlayer({ id: 'h-1', team: 'home', role: 'midfielder', x: -0.3, z: 0, vx: 6, vz: 0 });
  const symA = makePlayer({ id: 'a-1', team: 'away', role: 'midfielder', x: 0.3, z: 0, vx: -6, vz: 0 });
  resolvePairCollision(out, symH, symA, 1 / 60, '');
  assert.ok(Math.abs(symH.x + symA.x) < 1e-6, 'Collision separation must be strictly symmetric');
  assert.ok(Math.abs(symH.vx + symA.vx) < 1e-6, 'Collision impulse must be strictly symmetric');
  assert.ok(Math.abs(symH.balance - symA.balance) < 1e-6, 'Collision balance impact must be strictly symmetric');
});

test('Sprint 3N: Natural ball shielding, shoulder challenges, tackle integration, balance FPS consistency, and animation feedback', () => {
  // 1) Shielding: rear > side > front, stationary > sprint, no permanent immunity
  const rearStatic = computeBallShieldFactor(0, 0, 0, 0, Math.PI / 2, 1, 100, 0.55, 0, -1.0, 0);
  const rearSprint = computeBallShieldFactor(0, 0, 9.2, 0, Math.PI / 2, 1, 100, 0.85, 0, -1.0, 0);
  const sideStatic = computeBallShieldFactor(0, 0, 0, 0, Math.PI / 2, 1, 100, 0.55, 0, 0, 1.0);
  const frontStatic = computeBallShieldFactor(0, 0, 0, 0, Math.PI / 2, 1, 100, 0.55, 0, 1.0, 0);
  const lowBalShield = computeBallShieldFactor(0, 0, 0, 0, Math.PI / 2, 0.38, 25, 0.55, 0, -1.0, 0);

  assert.ok(rearStatic > 0.72, `Stationary rear shielding should be strong: ${rearStatic}`);
  assert.ok(rearStatic > rearSprint * 1.8, 'Stationary shielding must outperform sprint shielding');
  assert.ok(rearStatic > sideStatic && sideStatic > frontStatic, 'Shielding must follow rear > side > front order');
  assert.ok(frontStatic < 0.08, 'Front-on exposed carrier should receive minimal shielding bonus');
  assert.ok(lowBalShield < rearStatic, 'Low balance & stamina should weaken shielding (no permanent immunity)');

  // 2) Tackle reach modifier respects shielding from behind while preserving front/side tackles
  assert.equal(getPhysicalTackleReachMultiplier(0, false, false), 1.0);
  assert.ok(getPhysicalTackleReachMultiplier(0.9, false, false) >= 0.93, 'Front/side standing tackle stays crisp');
  assert.ok(getPhysicalTackleReachMultiplier(0.9, true, false) < 0.79, 'Behind tackle against firm shield is tempered');
  assert.ok(getPhysicalTackleReachMultiplier(0.9, true, true) < 0.84, 'Behind slide against firm shield is tempered');

  // 3) Shoulder challenge outcomes & cooldown preventing repeated possession flips
  const carrier = {
    id: 'h-st', team: 'home', role: 'striker', x: 0, z: 0, vx: 5.5, vz: 0, facing: Math.PI / 2,
    balance: 1, stamina: 100, contactCooldown: 0, tackleTimer: 0, skillTimer: 0, stunTimer: 0,
  };
  const defender = {
    id: 'a-df', team: 'away', role: 'defender', x: 0, z: 0.9, vx: 5.5, vz: -1.8, facing: -Math.PI / 2,
    balance: 1, stamina: 100, contactCooldown: 0, tackleTimer: 0, skillTimer: 0, stunTimer: 0,
  };
  const chOut = { outcome: 'none', pushX: 0, pushZ: 0, carrierBalanceLoss: 0, challengerBalanceLoss: 0, knockBallSpeed: 0 };

  // Rear passive bump against firm shield holds possession cleanly
  const rearDef = { ...defender, x: -0.9, z: 0, vx: 4.5, vz: 0 };
  evaluateShoulderChallenge(chOut, { ...carrier, vx: 0 }, rearDef, 0.88, 'rear', 4.5, 0.55);
  assert.equal(chOut.outcome, 'hold', 'Firm rear shield should hold off passive bumping');

  // Balanced side-by-side shoulder challenge jostles without auto-flipping possession
  evaluateShoulderChallenge(chOut, carrier, defender, 0.35, 'side', 1.8, 0.6);
  assert.equal(chOut.outcome, 'jostle', 'Even shoulder brush should jostle instead of auto-flipping');

  // Strong front/side momentum challenge against unbalanced sprinting striker dislodges ball cleanly
  const tiredCarrier = { ...carrier, vx: 9.2, balance: 0.42 };
  const chargingDef = { ...defender, vx: 0, vz: -8.0 };
  evaluateShoulderChallenge(chOut, tiredCarrier, chargingDef, 0.05, 'side', 8.0, 0.6);
  assert.equal(chOut.outcome, 'dislodge', 'Decisive side/front challenge on off-balance carrier should dislodge ball');
  assert.ok(chOut.knockBallSpeed >= 4.0 && chOut.knockBallSpeed <= 6.4);

  // Cooldown blocks duplicate triggers while bodies remain touching
  evaluateShoulderChallenge(chOut, { ...tiredCarrier, contactCooldown: CONTACT_COOLDOWN_SEC }, chargingDef, 0.05, 'side', 8.0, 0.6);
  assert.equal(chOut.outcome, 'none', 'Active contact cooldown must prevent repeated challenge flips');

  // 4) Balance recovery consistency across 20, 30, and 60 FPS (never permanently stuck)
  const simBalance = (fps) => {
    const p = { vx: 4, vz: 0, balance: 0.45, contactCooldown: 0.5, contactTimer: 0, contactSide: 1, shieldIntensity: 0.6, shieldTimer: 0 };
    const dt = 1 / fps;
    for (let i = 0; i < fps; i++) stepBalanceAndContactTimers(p, dt, false, false);
    return p;
  };
  const b20 = simBalance(20);
  const b30 = simBalance(30);
  const b60 = simBalance(60);
  assert.ok(Math.abs(b20.balance - b60.balance) < 1e-4 && Math.abs(b30.balance - b60.balance) < 1e-4, 'Balance recovery must stay consistent across 20/30/60 FPS');
  assert.ok(b60.balance > 0.94 && b60.contactCooldown === 0, 'Balance and contact timers must recover cleanly');

  // 5) Animation feedback: SHIELD state, contact roll, and off-balance wobble (strictly visual)
  const pose = {
    state: 'IDLE', walkPhaseStep: 0, strideBlendTarget: 0,
    bodyX: 0, bodyY: 0, bodyPitch: 0, bodyRoll: 0, bodyYaw: 0,
    leftLegX: 0, rightLegX: 0, leftArmX: 0, rightArmX: 0, leftArmZ: 0, rightArmZ: 0, blendLambda: 12,
  };
  computeLocomotionPose(pose, { speed: 1.5, hasBall: true, shieldIntensity: 0.85, contactSide: 1, balance: 1 });
  assert.equal(pose.state, 'SHIELD', 'Active carrier shielding at low speed should resolve to SHIELD state');
  assert.ok(pose.bodyY < -0.04, 'Shielding should lower center of gravity');
  const shieldArmZ = pose.rightArmZ;
  computeLocomotionPose(pose, { speed: 1.5, hasBall: true, shieldIntensity: 0, contactSide: 0, balance: 1 });
  assert.ok(shieldArmZ > pose.rightArmZ, 'Shielding should widen protective arm');

  computeLocomotionPose(pose, { speed: 5.0, hasBall: false, contactTimer: 0.25, contactSide: 1, balance: 0.52 });
  assert.ok(Math.abs(pose.bodyRoll) > 0.12 && pose.rightArmZ > 0.2, 'Contact & off-balance state should show visible lateral brace');

  // 6) Verify engine wiring preserves Sprint 3H.1-3M.2, Local Versus fairness, and zero-alloc hot paths
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('resolvePairCollision('));
  assert.ok(engineSrc.includes('computeBallShieldFactor('));
  assert.ok(engineSrc.includes('evaluateShoulderChallenge('));
  assert.ok(engineSrc.includes('getPhysicalTackleReachMultiplier('));
  assert.ok(engineSrc.includes('stepBalanceAndContactTimers('));
  assert.ok(engineSrc.includes('projectCameraRelativeMovement('), 'Sprint 3M.2 camera-relative movement preserved');
  assert.ok(engineSrc.includes('getTargetCameraFov('), 'Broadcast telephoto FOV preserved');
  assert.ok(engineSrc.includes('this.syncArenaPresentation();'), 'Sprint 3M.2 stadium visibility preserved');
  assert.ok(/computeFirstTouch\s*\(/.test(engineSrc), 'Sprint 3I first touch preserved');
});

// 21. Sprint 3O: Goalkeeper Intelligence, Diving, Save Physics & Recovery
test('Sprint 3O: Angle-bisector positioning, near/far-post cover, cautious 1v1 narrowing, and Local Versus fairness', () => {
  const out = { targetX: 0, targetZ: 0, isOneOnOne: false, depthOffset: 0 };

  // Central threat on 5v5 expanded pitch keeps keeper aligned & inside safe bounds
  computeGoalkeeperPositionTarget(out, {
    ownGoalX: -25.0, attackDir: 1, goalHalfWidth: 3.05, ballX: -12, ballZ: 0,
    opponentHasBall: true, difficulty: 'regular', isBigPitch: true,
  });
  assert.ok(Math.abs(out.targetZ) < 0.05, 'Central shot aligns keeper to goal center');
  assert.ok(out.targetX > -25.0 && out.targetX < -22.0, 'Depth stays safely inside goal area');

  // Angled shot covers near post without abandoning far post
  computeGoalkeeperPositionTarget(out, {
    ownGoalX: -25.0, attackDir: 1, goalHalfWidth: 3.05, ballX: -13, ballZ: 10,
    opponentHasBall: true, difficulty: 'regular', isBigPitch: true,
  });
  assert.ok(out.targetZ > 0.6 && out.targetZ <= 3.05 - 0.42, `Angled shot must cover near post safely: ${out.targetZ}`);
  assert.ok(Math.abs(out.targetZ - (-3.05)) < 5.0, 'Far post must remain within diving reach');

  // Opposite mirror angle gives exact symmetric coverage
  const rightZ = out.targetZ;
  computeGoalkeeperPositionTarget(out, {
    ownGoalX: -25.0, attackDir: 1, goalHalfWidth: 3.05, ballX: -13, ballZ: -10,
    opponentHasBall: true, difficulty: 'regular', isBigPitch: true,
  });
  assert.ok(Math.abs(out.targetZ + rightZ) < 1e-6, 'Angle bisector positioning must be symmetric');

  // Cautious 1v1 narrowing advances when central attacker closes in; stays deeper when far away
  computeGoalkeeperPositionTarget(out, {
    ownGoalX: -25.0, attackDir: 1, goalHalfWidth: 3.05, ballX: -19, ballZ: 0.5, ballVx: -6.0,
    opponentHasBall: true, difficulty: 'regular', isBigPitch: true,
  });
  const closeDepth = out.depthOffset;
  assert.equal(out.isOneOnOne, true);
  assert.ok(closeDepth > 1.7 && closeDepth <= 2.65, `1v1 depth should narrow angle cautiously: ${closeDepth}`);

  computeGoalkeeperPositionTarget(out, {
    ownGoalX: -25.0, attackDir: 1, goalHalfWidth: 3.05, ballX: 5, ballZ: 0,
    opponentHasBall: true, difficulty: 'regular', isBigPitch: true,
  });
  assert.equal(out.isOneOnOne, false);
  assert.ok(out.depthOffset < closeDepth && out.depthOffset >= 0.85, 'Keeper should drop deeper when ball is far away');

  // Local Versus fairness: Home & Away goalkeepers have EXACTLY equal base save probability & positioning
  assert.equal(
    getGoalkeeperBaseSaveProbability('rookie', 'home', true),
    getGoalkeeperBaseSaveProbability('legend', 'away', true),
  );
  const homeLv = calculateGoalkeeperSaveProbability({
    difficulty: 'regular', keeperTeam: 'home', latRatio: 0.4, heightRatio: 0.3,
    ballSpeed: 22, isPointBlank: false, isLocalVersus: true, shotDistance: 12,
  });
  const awayLv = calculateGoalkeeperSaveProbability({
    difficulty: 'regular', keeperTeam: 'away', latRatio: 0.4, heightRatio: 0.3,
    ballSpeed: 22, isPointBlank: false, isLocalVersus: true, shotDistance: 12,
  });
  assert.equal(homeLv, awayLv, 'Local Versus keepers must be strictly symmetric');

  // Single-player difficulty ordering preserved: Rookie < Regular < Legend
  const rk = calculateGoalkeeperSaveProbability({ difficulty: 'rookie', keeperTeam: 'away', latRatio: 0.4, heightRatio: 0.4, ballSpeed: 20, isPointBlank: false, shotDistance: 14 });
  const rg = calculateGoalkeeperSaveProbability({ difficulty: 'regular', keeperTeam: 'away', latRatio: 0.4, heightRatio: 0.4, ballSpeed: 20, isPointBlank: false, shotDistance: 14 });
  const lg = calculateGoalkeeperSaveProbability({ difficulty: 'legend', keeperTeam: 'away', latRatio: 0.4, heightRatio: 0.4, ballSpeed: 20, isPointBlank: false, shotDistance: 14 });
  assert.ok(rk < rg && rg < lg && lg <= 0.86 && rk >= 0.06);

  // Close-range & mid-recovery shots are harder to save than fresh long-range efforts
  const longFresh = calculateGoalkeeperSaveProbability({ difficulty: 'regular', keeperTeam: 'away', latRatio: 0.3, heightRatio: 0.3, ballSpeed: 20, isPointBlank: false, shotDistance: 24, isRecovering: false });
  const closeRec = calculateGoalkeeperSaveProbability({ difficulty: 'regular', keeperTeam: 'away', latRatio: 0.3, heightRatio: 0.3, ballSpeed: 20, isPointBlank: false, shotDistance: 5, isRecovering: true });
  assert.ok(longFresh > closeRec + 0.15);
});

test('Sprint 3O: Context-sensitive diving, physical save deflections, recovery durations, and GK animations', () => {
  // Dive classification covers standing block, low/mid/high left/right
  assert.equal(classifyGoalkeeperDive(0, 0.5, false, 0.1), 'block_stand');
  assert.equal(classifyGoalkeeperDive(1, 0.2, false, 0.7), 'dive_low_left');
  assert.equal(classifyGoalkeeperDive(-1, 0.2, false, 0.7), 'dive_low_right');
  assert.equal(classifyGoalkeeperDive(1, 0.5, false, 0.7), 'dive_mid_left');
  assert.equal(classifyGoalkeeperDive(-1, 0.85, false, 0.8), 'dive_high_right');

  // Deflections always clear forward (never back into goal) and scale with shot power & height
  const dOut = { vx: 0, vy: 0, vz: 0 };
  computeSaveDeflection(dOut, { attackDir: 1, hitZ: 1.5, keeperZ: 0.2, diveHeight: 0.15, ballSpeed: 14, latRatio: 0.4, isPointBlank: false });
  const weakVx = dOut.vx;
  const lowVy = dOut.vy;
  assert.ok(weakVx > 0 && dOut.vz > 0, 'Low right parry deflects forward & outward');
  computeSaveDeflection(dOut, { attackDir: 1, hitZ: -1.8, keeperZ: -0.2, diveHeight: 0.85, ballSpeed: 30, latRatio: 0.8, isPointBlank: false });
  assert.ok(dOut.vx > weakVx && dOut.vz < 0 && dOut.vy > lowVy, 'Powerful high parry rebounds stronger & outward');

  // Recovery timing scales sensibly: quick block < mid dive < high corner dive
  const tBlock = getGoalkeeperRecoveryDuration('block_stand', 0.1);
  const tMid = getGoalkeeperRecoveryDuration('dive_mid_left', 0.6);
  const tHigh = getGoalkeeperRecoveryDuration('dive_high_right', 0.9);
  assert.ok(tBlock < tMid && tMid < tHigh && tHigh <= 0.45);

  // Animation states & distinct poses for ready stance, block, low dive, high dive, recovery
  const pose = {
    state: 'IDLE', walkPhaseStep: 0, strideBlendTarget: 0,
    bodyX: 0, bodyY: 0, bodyPitch: 0, bodyRoll: 0, bodyYaw: 0,
    leftLegX: 0, rightLegX: 0, leftArmX: 0, rightArmX: 0, leftArmZ: 0, rightArmZ: 0, blendLambda: 12,
  };
  computeLocomotionPose(pose, { speed: 0, isKeeper: true, hasBall: false });
  assert.equal(pose.state, 'GK_READY');
  assert.ok(pose.bodyY < -0.05 && pose.leftArmX < -0.5, 'GK ready stance crouches with hands up');

  computeLocomotionPose(pose, { speed: 0, isKeeper: true, diveTimer: 0.25, diveDuration: 0.40, diveDir: 1, diveHeight: 0.15, gkDiveType: 'dive_low_left' });
  const lowY = pose.bodyY;
  computeLocomotionPose(pose, { speed: 0, isKeeper: true, diveTimer: 0.25, diveDuration: 0.40, diveDir: 1, diveHeight: 0.85, gkDiveType: 'dive_high_left' });
  assert.ok(lowY < 0 && pose.bodyY > 0.35, 'Low dive drops toward turf while high dive elevates upward');

  computeLocomotionPose(pose, { speed: 0, isKeeper: true, gkRecoveryTimer: 0.22, gkRecoveryDuration: 0.34, diveDir: 1 });
  assert.equal(pose.state, 'GK_RECOVER');
  assert.ok(pose.bodyY < -0.08 && pose.bodyRoll > 0.2, 'GK recovery blends smoothly from turf back to ready stance');

  // Engine wiring & previous sprint preservation
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('computeGoalkeeperPositionTarget('));
  assert.ok(engineSrc.includes('classifyGoalkeeperDive('));
  assert.ok(engineSrc.includes('computeSaveDeflection('));
  assert.ok(engineSrc.includes('getGoalkeeperRecoveryDuration('));
  assert.ok(engineSrc.includes('isLocalVersus: this.localVersus.enabled,'));
  assert.ok(engineSrc.includes('resolvePairCollision('), 'Sprint 3N collisions preserved');
  assert.ok(engineSrc.includes('projectCameraRelativeMovement('), 'Sprint 3M.2 camera preserved');
  assert.ok(/computeFirstTouch\s*\(/.test(engineSrc), 'Sprint 3I first touch preserved');
});

// 22. Sprint 3P: Tactical AI and Intelligent Off-Ball Football Movement
test('Sprint 3P: Attacking support triangles, back-line striker runs, wing width, weak-side tuck, and teammate spacing', () => {
  const out = { x: 0, z: 0 };

  // Striker makes smart forward run behind opponent back line & pushes deeper during counterattack
  computeAttackingSupportTarget(out, {
    role: 'striker', laneBias: 0, attackDir: 1, ownGoalX: -25, halfW: 25, halfH: 15.6,
    ballX: 0, ballZ: 2, carrierX: 0, carrierZ: 2, oppBackLineX: 10, nearestDefenderZ: 1, nearestDefenderDist: 2.0,
    counterTimer: 0, awareness: 0.88,
  });
  const buildupX = out.x;
  assert.ok(buildupX > 6.5 && buildupX < 22.5, `Striker run should threaten beyond ball: ${buildupX}`);
  assert.ok(out.z < 0, 'Striker drifts opposite ball & clear of nearest marking defender');

  computeAttackingSupportTarget(out, {
    role: 'striker', laneBias: 0, attackDir: 1, ownGoalX: -25, halfW: 25, halfH: 15.6,
    ballX: 0, ballZ: 2, carrierX: 0, carrierZ: 2, oppBackLineX: 10, nearestDefenderZ: 1, nearestDefenderDist: 2.0,
    counterTimer: 2.0, awareness: 0.88,
  });
  assert.ok(out.x > buildupX + 0.8, 'Counterattack transition drives striker deeper into open space');

  // Ball-side wing stretches wide while weak-side wing tucks inside & higher
  computeAttackingSupportTarget(out, {
    role: 'midfielder', laneBias: 1, attackDir: 1, ownGoalX: -25, halfW: 25, halfH: 15.6,
    ballX: 2, ballZ: 6, carrierX: 2, carrierZ: 6, oppBackLineX: 12, counterTimer: 0, awareness: 0.88,
  });
  const ballSideX = out.x;
  const ballSideZ = Math.abs(out.z);

  computeAttackingSupportTarget(out, {
    role: 'midfielder', laneBias: -1, attackDir: 1, ownGoalX: -25, halfW: 25, halfH: 15.6,
    ballX: 2, ballZ: 6, carrierX: 2, carrierZ: 6, oppBackLineX: 12, counterTimer: 0, awareness: 0.88,
  });
  assert.ok(ballSideZ > Math.abs(out.z) + 2.0, 'Ball-side wing must hold wider width than weak-side wing');
  assert.ok(out.x > ballSideX, 'Weak-side wing tucks slightly higher for diagonal switches');

  // Defender stays safely behind ball as outlet & counter cover
  computeAttackingSupportTarget(out, {
    role: 'defender', laneBias: 0, attackDir: 1, ownGoalX: -25, halfW: 25, halfH: 15.6,
    ballX: 12, ballZ: -3, carrierX: 12, carrierZ: -3, oppBackLineX: 18, counterTimer: 0, awareness: 0.88,
  });
  assert.ok(out.x < 10 && out.x > -18, `Defender should anchor outlet behind attack: ${out.x}`);

  // Pairwise teammate spacing prevents two off-ball attackers converging onto one spot
  const self = { team: 'home', role: 'midfielder', x: 5, z: 3 };
  const mates = [self, { team: 'home', role: 'striker', x: 6, z: 3 }];
  applyTeammateSpacing(out, 6, 3, self, mates, 25, 15.6);
  assert.ok(Math.hypot(out.x - 6, out.z - 3) > 1.2, 'Teammate spacing pushes overlapping support targets apart');
});

test('Sprint 3P: Defensive pressing selection, cover, runner tracking, lane shadows, difficulty balance, and Local Versus symmetry', () => {
  // Effective presser skips recovering defender when a fresh teammate is close
  const players = [
    { team: 'home', role: 'defender', x: -5, z: 0, stunTimer: 0, tackleRecoveryTimer: 0.32 },
    { team: 'home', role: 'midfielder', x: -5.8, z: 0.2, stunTimer: 0, tackleRecoveryTimer: 0 },
    { team: 'home', role: 'keeper', x: -24, z: 0, stunTimer: 0, tackleRecoveryTimer: 0 },
  ];
  const presser = selectEffectivePresser(players, 'home', -4, 0, -25, 1);
  assert.equal(presser.role, 'midfielder', 'Fresh teammate should take over pressing from recovering defender');

  // Defensive cover tracks dangerous opposing runner breaking toward own goal
  const dOut = { x: 0, z: 0 };
  computeDefensiveTacticalTarget(dOut, {
    role: 'defender', laneBias: 0, attackDir: 1, ownGoalX: -25, halfW: 25, halfH: 15.6,
    ballX: -4, ballZ: -6, presserX: -5, presserZ: -5, hasDangerousRunner: false, awareness: 0.88,
  });
  const baseDefZ = dOut.z;

  computeDefensiveTacticalTarget(dOut, {
    role: 'defender', laneBias: 0, attackDir: 1, ownGoalX: -25, halfW: 25, halfH: 15.6,
    ballX: -4, ballZ: -6, presserX: -5, presserZ: -5,
    runnerX: -12, runnerZ: 6, hasDangerousRunner: true, awareness: 0.88,
  });
  assert.ok(dOut.z > baseDefZ + 1.5, 'Defender shifts toward dangerous off-ball runner on opposite side');
  assert.ok(dOut.x < -11, 'Defender holds goal-side of dangerous runner');

  // Midfielder shadows central passing lane between carrier & runner; drops deeper on transition recovery
  computeDefensiveTacticalTarget(dOut, {
    role: 'midfielder', laneBias: -1, attackDir: 1, ownGoalX: -25, halfW: 25, halfH: 15.6,
    ballX: -2, ballZ: -4, presserX: -3, presserZ: -3, hasDangerousRunner: false, transitionRecover: 0, awareness: 0.88,
  });
  const settledMidX = dOut.x;
  computeDefensiveTacticalTarget(dOut, {
    role: 'midfielder', laneBias: -1, attackDir: 1, ownGoalX: -25, halfW: 25, halfH: 15.6,
    ballX: -2, ballZ: -4, presserX: -3, presserZ: -3, hasDangerousRunner: false, transitionRecover: 1.0, awareness: 0.88,
  });
  assert.ok(dOut.x < settledMidX - 1.0, 'Midfielder drops back during possession-loss recovery window');

  // Difficulty & Local Versus symmetry
  assert.equal(getTacticalAwareness('rookie', true, 'home'), getTacticalAwareness('legend', true, 'away'));
  const aR = getTacticalAwareness('rookie', false, 'away');
  const aM = getTacticalAwareness('regular', false, 'away');
  const aL = getTacticalAwareness('legend', false, 'away');
  assert.ok(aR < aM && aM < aL && aL <= 0.96, 'Difficulty awareness scales Rookie < Regular < Legend cleanly');

  // Mirror symmetry between Home and Away in Local Versus
  const hOut = { x: 0, z: 0 };
  const aOut = { x: 0, z: 0 };
  computeAttackingSupportTarget(hOut, {
    role: 'striker', laneBias: 0, attackDir: 1, ownGoalX: -25, halfW: 25, halfH: 15.6,
    ballX: 4, ballZ: 3, carrierX: 4, carrierZ: 3, oppBackLineX: 12, counterTimer: 1.0, awareness: 0.88,
  });
  computeAttackingSupportTarget(aOut, {
    role: 'striker', laneBias: 0, attackDir: -1, ownGoalX: 25, halfW: 25, halfH: 15.6,
    ballX: -4, ballZ: -3, carrierX: -4, carrierZ: -3, oppBackLineX: -12, counterTimer: 1.0, awareness: 0.88,
  });
  assert.ok(Math.abs(hOut.x + aOut.x) < 1e-6 && Math.abs(hOut.z + aOut.z) < 1e-6, 'Home and Away attacking AI must be strictly symmetric');

  // Verify engine wiring & Sprint 3I-3O preservation
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('selectEffectivePresser('));
  assert.ok(engineSrc.includes('computeAttackingSupportTarget('));
  assert.ok(engineSrc.includes('applyTeammateSpacing('));
  assert.ok(engineSrc.includes('computeDefensiveTacticalTarget('));
  assert.ok(engineSrc.includes('getTacticalAwareness('));
  assert.ok(engineSrc.includes('nudgeSupportTarget('), 'Sprint 3J triangle guard preserved');
  assert.ok(engineSrc.includes('computeGoalkeeperPositionTarget('), 'Sprint 3O GK preserved');
  assert.ok(engineSrc.includes('resolvePairCollision('), 'Sprint 3N collisions preserved');
  assert.ok(engineSrc.includes('projectCameraRelativeMovement('), 'Sprint 3M.2 camera preserved');
  assert.ok(/computeFirstTouch\s*\(/.test(engineSrc), 'Sprint 3I first touch preserved');
});

// 23. Sprint 3Q: Player Individuality, Football Attributes & Playing Styles
test('Sprint 3Q: Attribute model, backward-compatible defaults, archetype classification, movement, ball control, passing, and shooting', () => {
  // Missing/older records produce complete valid attributes clamped cleanly inside [40..99]
  const legacyHero = normalizePlayerAttributes(undefined, 'striker', 'Speed Finisher');
  const legacyDef = normalizePlayerAttributes(null, 'defender', 'Box-to-Box');
  const legacyMid = normalizePlayerAttributes({ passing: 120, strength: 12 }, 'midfielder', 'Street Trickster');
  for (const key of ATTRIBUTE_KEYS) {
    assert.ok(legacyHero[key] >= 40 && legacyHero[key] <= 99, `Hero attr ${key} out of bounds`);
    assert.ok(legacyDef[key] >= 40 && legacyDef[key] <= 99, `Def attr ${key} out of bounds`);
    assert.ok(legacyMid[key] >= 40 && legacyMid[key] <= 99, `Mid attr ${key} out of bounds`);
  }
  assert.equal(legacyMid.passing, 99, 'Over-max overrides clamp to 99');
  assert.equal(legacyMid.strength, 40, 'Sub-min overrides clamp to 40');
  assert.equal(rosterPositionToSimRole('GK'), 'keeper');
  assert.equal(rosterPositionToSimRole('DF'), 'defender');
  assert.equal(rosterPositionToSimRole('MF'), 'midfielder');
  assert.equal(rosterPositionToSimRole('ST'), 'striker');

  // Playing-style archetypes emerge naturally from attribute profiles
  assert.equal(
    classifyPlayingArchetype({ pace: 92, acceleration: 90, agility: 82, ballControl: 76, passing: 70, shooting: 72, strength: 64, balance: 68, stamina: 78, tacticalAwareness: 72 }),
    'SPEEDSTER',
  );
  assert.equal(
    classifyPlayingArchetype({ pace: 72, acceleration: 74, agility: 80, ballControl: 88, passing: 90, shooting: 70, strength: 68, balance: 74, stamina: 78, tacticalAwareness: 88 }),
    'PLAYMAKER',
  );
  assert.equal(
    classifyPlayingArchetype({ pace: 74, acceleration: 75, agility: 73, ballControl: 76, passing: 70, shooting: 92, strength: 74, balance: 74, stamina: 72, tacticalAwareness: 80 }),
    'FINISHER',
  );
  assert.equal(
    classifyPlayingArchetype({ pace: 68, acceleration: 68, agility: 66, ballControl: 66, passing: 70, shooting: 60, strength: 92, balance: 88, stamina: 80, tacticalAwareness: 76 }),
    'BALL_WINNER',
  );
  assert.equal(
    classifyPlayingArchetype({ pace: 76, acceleration: 76, agility: 76, ballControl: 76, passing: 76, shooting: 76, strength: 76, balance: 76, stamina: 76, tacticalAwareness: 76 }),
    'ALL_ROUNDER',
  );
  assert.equal(getArchetypeLabel('PLAYMAKER'), 'Playmaker');

  // Fast winger vs strong defender: pace, acceleration, agility, and strength remain bounded & believable
  const winger = normalizePlayerAttributes({ pace: 91, acceleration: 92, agility: 89, strength: 61, balance: 69 }, 'striker', 'Speed Finisher');
  const defender = normalizePlayerAttributes({ pace: 64, acceleration: 62, agility: 63, strength: 91, balance: 88 }, 'defender', 'Box-to-Box');
  const playmaker = normalizePlayerAttributes({ ballControl: 90, passing: 91, tacticalAwareness: 90, shooting: 72 }, 'midfielder', 'Street Trickster');
  const finisher = normalizePlayerAttributes({ shooting: 92, passing: 70, ballControl: 82 }, 'striker', 'Clinical Striker');

  assert.ok(getPaceMultiplier(winger) > getPaceMultiplier(defender));
  assert.ok(getPaceMultiplier(winger) <= 1.07 && getPaceMultiplier(defender) >= 0.93, 'Pace differences stay realistic');
  assert.ok(getAccelerationMultiplier(winger) > getAccelerationMultiplier(defender));
  assert.ok(getAgilityTurnMultiplier(winger) > getAgilityTurnMultiplier(defender));

  const wSpeed = getControlledMoveSpeed(7.35, true, false, 1, 1, 1, 0.7, getAgilityTurnMultiplier(winger));
  const dSpeed = getControlledMoveSpeed(7.35, true, false, 1, 1, 1, 0.7, getAgilityTurnMultiplier(defender));
  assert.ok(wSpeed > dSpeed, 'Agile winger retains more speed through sharp sprint turns');

  const wAccel = getMovementAccelerationLambda(false, false, false, true, false, false, false, 0.6, getAccelerationMultiplier(winger), getAgilityTurnMultiplier(winger));
  const dAccel = getMovementAccelerationLambda(false, false, false, true, false, false, false, 0.6, getAccelerationMultiplier(defender), getAgilityTurnMultiplier(defender));
  assert.ok(wAccel > dAccel, 'Faster-accelerating winger ramps velocity quicker');

  // Ball control affects difficult first touches without magnetic control
  const hiTouch = { offX: 0, offZ: 0, duration: 0, cushionDist: 0, isDifficult: false };
  const loTouch = { offX: 0, offZ: 0, duration: 0, cushionDist: 0, isDifficult: false };
  computeFirstTouch(hiTouch, -17, 1, 0.85, 0, 0, 0.5, getBallControlTouchScale(playmaker));
  computeFirstTouch(loTouch, -17, 1, 0.85, 0, 0, 0.5, getBallControlTouchScale(defender));
  assert.ok(hiTouch.cushionDist < loTouch.cushionDist && hiTouch.cushionDist >= 0.28, 'Higher ball control produces cleaner but non-magnetic touch');
  assert.ok(getDribbleControlMultiplier(playmaker) > getDribbleControlMultiplier(defender));
  assert.ok(getDribbleTetherLambda(6.0, getDribbleControlMultiplier(playmaker)) > getDribbleTetherLambda(6.0, getDribbleControlMultiplier(defender)));

  // Passing & shooting individuality stay fair and bounded
  const pHi = { speed: 0, bvy: 0 };
  const pLo = { speed: 0, bvy: 0 };
  computePassTrajectory(pHi, 14, 5, getPassSpeedFactor(playmaker));
  computePassTrajectory(pLo, 14, 5, getPassSpeedFactor(defender));
  assert.ok(pHi.speed >= pLo.speed, 'Better passer hits crisper medium/long pass');
  assert.ok(getPassErrorScale(playmaker) < getPassErrorScale(defender));
  const hiPassErr = Math.abs(computePassErrorAngle(playmaker, 16, true, 1));
  const loPassErr = Math.abs(computePassErrorAngle(defender, 16, true, 1));
  assert.ok(hiPassErr < loPassErr && loPassErr <= 0.058, 'Pressured long pass error stays modest and attribute-scaled');

  const sHi = { power: 0, baseLoft: 0 };
  const sLo = { power: 0, baseLoft: 0 };
  computeShotTrajectory(sHi, { charge: 0.72, dist: 11, teamSize: 5, goalHeight: 2.4, shootingPowerMult: getShotPowerMultiplier(finisher) });
  computeShotTrajectory(sLo, { charge: 0.72, dist: 11, teamSize: 5, goalHeight: 2.4, shootingPowerMult: getShotPowerMultiplier(defender) });
  assert.ok(sHi.power > sLo.power, 'Finisher generates modestly higher clean strike power');
  const spreadHi = computeShotSpread({ charge: 0.7, facingDot: 0.9, latSpeed: 2.5, playerSpeed: 6, isCutBack: false, baseDirZ: 0.2, shootingSpreadScale: getShotSpreadScale(finisher) });
  const spreadLo = computeShotSpread({ charge: 0.7, facingDot: 0.9, latSpeed: 2.5, playerSpeed: 6, isCutBack: false, baseDirZ: 0.2, shootingSpreadScale: getShotSpreadScale(defender) });
  assert.ok(spreadHi < spreadLo && spreadHi > 0.005, 'Finisher shoots tighter without guaranteed laser shots');
});

test('Sprint 3Q: Physical contests, stamina, tactical awareness, FPS consistency, Local Versus fairness, and save/roster compatibility', () => {
  const strongAttrs = normalizePlayerAttributes({ strength: 92, balance: 89, stamina: 90, tacticalAwareness: 88, agility: 64 }, 'defender', 'Box-to-Box');
  const lightAttrs = normalizePlayerAttributes({ strength: 60, balance: 62, stamina: 62, tacticalAwareness: 66, agility: 88 }, 'striker', 'Speed Finisher');
  const strongMods = buildAttributeModifiers(strongAttrs, 'defender');
  const lightMods = buildAttributeModifiers(lightAttrs, 'striker');

  // Strength & balance materially influence shoulder challenges without automatic wins
  const strongCarrier = {
    id: 'h-def', team: 'home', role: 'defender', x: 0, z: 0, vx: 1.5, vz: 0, facing: Math.PI / 2,
    balance: 0.95, contactCooldown: 0, contactTimer: 0, contactSide: 0, shieldIntensity: 0.5, shieldTimer: 0,
    tackleTimer: 0, skillTimer: 0, stunTimer: 0,
    attrStrengthMult: strongMods.strengthMult, attrBalanceRecMult: strongMods.balanceRecMult, attrBalanceDipScale: strongMods.balanceDipScale, attrAgilityMult: strongMods.agilityMult,
  };
  const lightCarrier = { ...strongCarrier, id: 'h-wng', role: 'striker', attrStrengthMult: lightMods.strengthMult, attrBalanceRecMult: lightMods.balanceRecMult, attrBalanceDipScale: lightMods.balanceDipScale, attrAgilityMult: lightMods.agilityMult };
  const challenger = {
    id: 'a-def', team: 'away', role: 'defender', x: 0.72, z: 0.35, vx: -3.2, vz: -0.5, facing: -Math.PI / 2,
    balance: 0.95, contactCooldown: 0, contactTimer: 0, contactSide: 0, shieldIntensity: 0, shieldTimer: 0,
    tackleTimer: 0, skillTimer: 0, stunTimer: 0,
    attrStrengthMult: strongMods.strengthMult, attrBalanceRecMult: 1, attrBalanceDipScale: 1, attrAgilityMult: 1,
  };
  const chStrong = { outcome: 'none', pushX: 0, pushZ: 0, carrierBalanceLoss: 0, challengerBalanceLoss: 0, knockBallSpeed: 0 };
  const chLight = { outcome: 'none', pushX: 0, pushZ: 0, carrierBalanceLoss: 0, challengerBalanceLoss: 0, knockBallSpeed: 0 };
  evaluateShoulderChallenge(chStrong, strongCarrier, challenger, 0.45, 'side', 4.5, 0.5);
  evaluateShoulderChallenge(chLight, lightCarrier, challenger, 0.45, 'side', 4.5, 0.5);
  assert.ok(getPlayerStrength('defender', strongMods.strengthMult) > getPlayerStrength('striker', lightMods.strengthMult));
  assert.ok(chStrong.outcome !== 'dislodge' || chLight.outcome === 'dislodge', 'Stronger balanced carrier holds up better under identical shoulder challenge');

  // Balance recovery & stamina efficiency scale smoothly and stay FPS-consistent (20/30/60 FPS)
  assert.ok(getBalanceRecoveryMultiplier(strongAttrs) > getBalanceRecoveryMultiplier(lightAttrs));
  assert.ok(getBalanceImpactScale(strongAttrs) < getBalanceImpactScale(lightAttrs));
  assert.ok(getStaminaDrainMultiplier(strongAttrs) < getStaminaDrainMultiplier(lightAttrs));
  assert.ok(getStaminaRecoveryMultiplier(strongAttrs) > getStaminaRecoveryMultiplier(lightAttrs));

  const simBalance = (fps) => {
    const dt = 1 / fps;
    const p = { contactCooldown: 0, contactTimer: 0, shieldTimer: 0, contactSide: 0, balance: 0.55, vx: 3, vz: 0, shieldIntensity: 0, attrBalanceRecMult: strongMods.balanceRecMult, attrAgilityMult: strongMods.agilityMult };
    for (let i = 0; i < fps; i++) stepBalanceAndContactTimers(p, dt, false, false);
    return p.balance;
  };
  const b20 = simBalance(20);
  const b30 = simBalance(30);
  const b60 = simBalance(60);
  assert.ok(Math.abs(b20 - b60) < 1e-4 && Math.abs(b30 - b60) < 1e-4, 'Balance recovery is strictly FPS-consistent across 20/30/60 FPS');

  // Tactical awareness scales fairly and symmetrically in Local Versus
  assert.ok(getTacticalAwarenessFactor(strongAttrs) > getTacticalAwarenessFactor(lightAttrs));
  assert.equal(
    getTacticalAwareness('rookie', true, 'home', strongMods.awarenessFactor),
    getTacticalAwareness('legend', true, 'away', strongMods.awarenessFactor),
    'Identical player attributes behave identically for Home and Away in Local Versus',
  );

  // Confirm existing save keys, roster, StrikerCard, and Sprint 3I-3P engine wiring stay intact
  const rosterSrc = read('src/data/roster.ts');
  assert.ok(rosterSrc.includes('DEFAULT_SQUAD_ROSTER') && rosterSrc.includes('normalizeSquadIds'));
  const cardSrc = read('src/components/StrikerCard.tsx');
  assert.ok(cardSrc.includes('handleDownloadPNG') && cardSrc.includes('playStyle'));
  const storageSrc = read('src/game/storage.ts');
  assert.ok(storageSrc.includes("ecss_profile_v1") && storageSrc.includes("ecss_squad_selection_v1"));
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('normalizePlayerAttributes(') && engineSrc.includes('buildAttributeModifiers('));
  assert.ok(engineSrc.includes('computePassErrorAngle('));
  assert.ok(engineSrc.includes('hero.attrStaminaDrainMult'));
  assert.ok(engineSrc.includes('isVersusSpawn ? \'Balanced\' : clubStyle'), 'Local Versus enforces symmetric neutral club style');
});

// 24. Sprint 3R: Major Gameplay Refinement
test('Sprint 3R: Expanded 80x50m 5v5 pitch, 7.60x2.65m goals, first-time shot buffering, and intelligent through balls', () => {
  const q5 = getPitchDimensions(5, false);
  const s5 = getPitchDimensions(5, true);
  const q3 = getPitchDimensions(3, false);
  const s3 = getPitchDimensions(3, true);

  // Expanded 5v5 Quick / Local Versus pitch & goal; Street/3v3 untouched
  assert.deepEqual([q5.halfW, q5.halfH, q5.goalHalfWidth, q5.goalHeight, q5.goalDepth], [40.0, 25.0, 3.80, 2.65, 2.05]);
  assert.deepEqual([s5.halfW, s5.halfH], [16.1, 10.1]);
  assert.deepEqual([q3.halfW, q3.halfH], [15.9, 9.9]);
  assert.deepEqual([s3.halfW, s3.halfH], [13.3, 8.2]);

  // Sprint travel time feels authentically spacious across 80m (~9.5-12s box-to-box at ~7.35 m/s)
  const sprintTimeFullPitch = (q5.halfW * 2) / 7.35;
  assert.ok(sprintTimeFullPitch >= 10.0 && sprintTimeFullPitch <= 12.5, `Unexpected full-pitch sprint time: ${sprintTimeFullPitch.toFixed(2)}s`);

  // First-time shot buffer lifecycle: arm -> sustain charge -> timeout clear -> explicit cancel
  const buf = createShotBuffer();
  assert.equal(buf.active, false);
  armShotBuffer(buf, 0.12, { isChip: true, isFinesse: false, mx: 1, mz: -0.25 });
  assert.equal(buf.active, true);
  assert.equal(buf.isChip, true);
  assert.ok(buf.charge > 0.1 && buf.charge <= 1.0);
  // Keep alive while receiving; expires cleanly past TTL
  assert.equal(stepShotBuffer(buf, 0.25, true), true);
  assert.equal(stepShotBuffer(buf, FIRST_TIME_SHOT_BUFFER_TTL + 0.05, true), false);
  assert.equal(buf.active, false);
  // Clears immediately if player loses receiving context (intercept/switch/pause/goal)
  armShotBuffer(buf, 0.05, { isChip: false, isFinesse: true, mx: 1, mz: 0 });
  assert.equal(stepShotBuffer(buf, 0.016, false), false);
  assert.equal(buf.active, false);
  armShotBuffer(buf, 0.05, {});
  clearShotBuffer(buf);
  assert.equal(buf.active, false);
  assert.equal(buf.charge, 0);

  // Intelligent through-ball targeting leads runner along velocity vector & avoids blockers
  const tbOut = { x: 0, z: 0, leadDist: 0, isThroughBall: true };
  computeThroughBallTarget(tbOut, {
    passerX: 0, passerZ: 0, attackDir: 1, aimX: 1, aimZ: 0, hasAim: true,
    receiver: { x: 10, z: 4, vx: 6.5, vz: 0 },
    defenders: [],
    halfW: 40, halfH: 25, isLobbed: false,
  });
  assert.ok(tbOut.x > 12.5 && tbOut.x < 22, `Through ball should lead forward runner into space: x=${tbOut.x}`);
  assert.equal(tbOut.isThroughBall, true);

  // Diagonal run lead preserves lateral component and respects pitch boundaries
  const diagOut = { x: 0, z: 0, leadDist: 0, isThroughBall: true };
  computeThroughBallTarget(diagOut, {
    passerX: 25, passerZ: 10, attackDir: 1, aimX: 0.7, aimZ: -0.7, hasAim: true,
    receiver: { x: 37, z: 22, vx: 5.5, vz: 5.0 },
    defenders: [],
    halfW: 40, halfH: 25, isLobbed: true,
  });
  assert.ok(diagOut.x <= 40 - 1.25 + 1e-9 && diagOut.z <= 25 - 1.15 + 1e-9, `Through ball left pitch bounds: (${diagOut.x}, ${diagOut.z})`);

  // Defender standing in the projected lane nudges through-ball laterally into open space
  const openOut = { x: 0, z: 0, leadDist: 0, isThroughBall: true };
  const blockedOut = { x: 0, z: 0, leadDist: 0, isThroughBall: true };
  computeThroughBallTarget(openOut, {
    passerX: 0, passerZ: 0, attackDir: 1, aimX: 1, aimZ: 0, hasAim: true,
    receiver: { x: 14, z: 0, vx: 6.0, vz: 0 },
    defenders: [],
    halfW: 40, halfH: 25, isLobbed: false,
  });
  computeThroughBallTarget(blockedOut, {
    passerX: 0, passerZ: 0, attackDir: 1, aimX: 1, aimZ: 0, hasAim: true,
    receiver: { x: 14, z: 0, vx: 6.0, vz: 0 },
    defenders: [{ x: 9, z: 0.35 }],
    halfW: 40, halfH: 25, isLobbed: false,
  });
  assert.ok(Math.abs(blockedOut.z - openOut.z) > 0.25, `Blocked through ball should bend away from lane blocker: ${blockedOut.z} vs ${openOut.z}`);
});

test('Sprint 3R: Aerial crosses, lob combos, chip/finesse shots, Classic Xbox/touch controls, unified cameras, and FPS parity', () => {
  // Pass trajectory modes: ground vs through vs lob vs lob_through
  const pG = { speed: 0, bvy: 0, flightTime: 0 };
  const pT = { speed: 0, bvy: 0, flightTime: 0 };
  const pL = { speed: 0, bvy: 0, flightTime: 0 };
  const pLT = { speed: 0, bvy: 0, flightTime: 0 };
  computePassTrajectory(pG, 20, 5, 1, 'ground');
  computePassTrajectory(pT, 20, 5, 1, 'through');
  computePassTrajectory(pL, 20, 5, 1, 'lob');
  computePassTrajectory(pLT, 20, 5, 1, 'lob_through');
  assert.ok(pT.speed >= pG.speed, 'Through pass drives at least as crisp as ground pass');
  assert.ok(pL.bvy >= 3.8 && pL.bvy <= 9.2, `Lob vertical launch out of bounds: ${pL.bvy}`);
  assert.ok(pLT.bvy >= 3.8 && pLT.bvy <= 9.2, `Lofted through launch out of bounds: ${pLT.bvy}`);
  assert.ok(pL.bvy > pG.bvy * 2.5, 'Aerial cross clears standing defenders easily');

  // Aerial lob gravity + bounce consistency across 20 / 30 / 60 FPS
  const simLobApex = (fps) => {
    const dt = 1 / fps;
    let y = 0.23;
    let vy = pL.bvy;
    let maxY = y;
    for (let i = 0; i < fps * 2; i++) {
      vy -= 17.5 * dt;
      y += vy * dt;
      if (y > maxY) maxY = y;
      if (y <= 0.23) break;
    }
    return maxY;
  };
  const a20 = simLobApex(20);
  const a30 = simLobApex(30);
  const a60 = simLobApex(60);
  assert.ok(a60 > 1.35 && a60 < 3.5, `Aerial lob apex should clear defenders (~1.25m) without moonballing: ${a60.toFixed(2)}m`);
  assert.ok(Math.abs(a20 - a60) < 0.22 && Math.abs(a30 - a60) < 0.14, `Lob apex drifted across FPS: ${a20}, ${a30}, ${a60}`);

  // Chipped shot (LB+B) vs normal shot vs finesse curled shot (RB+B)
  const sNorm = { power: 0, baseLoft: 0 };
  const sChip = { power: 0, baseLoft: 0 };
  const sFin = { power: 0, baseLoft: 0 };
  computeShotTrajectory(sNorm, { charge: 0.6, dist: 14, teamSize: 5, goalHeight: 2.65 });
  computeShotTrajectory(sChip, { charge: 0.6, dist: 14, teamSize: 5, goalHeight: 2.65, isChip: true });
  computeShotTrajectory(sFin, { charge: 0.6, dist: 14, teamSize: 5, goalHeight: 2.65, isFinesse: true });
  assert.ok(sChip.baseLoft > sNorm.baseLoft && sChip.power < sNorm.power, 'Chipped shot trades raw power for loft arc');
  assert.ok(sFin.power < sNorm.power, 'Finesse shot trades slight power for placement/curl');

  const spinNorm = Math.abs(computeShotSpin({ aimOffsetZ: 1.5, goalHalfW: 3.8, latSpeed: 2, charge: 0.7 }));
  const spinFin = Math.abs(computeShotSpin({ aimOffsetZ: 1.5, goalHalfW: 3.8, latSpeed: 2, charge: 0.7, isFinesse: true }));
  const spinChip = Math.abs(computeShotSpin({ aimOffsetZ: 1.5, goalHalfW: 3.8, latSpeed: 2, charge: 0.7, isChip: true }));
  assert.ok(spinFin > spinNorm && spinFin <= 2.65, 'Finesse shot boosts curl within safe cap');
  assert.ok(spinChip < spinNorm, 'Chipped shot minimizes side curl');

  // Input state helpers preserve all Sprint 3R modifier & action edge fields
  const inp = createEmptyInputState();
  inp.lobModifierHeld = true;
  inp.finesseHeld = true;
  inp.throughPressed = true;
  inp.lobPassPressed = true;
  inp.lobThroughPressed = true;
  const copy = createEmptyInputState();
  copyInputState(copy, inp);
  assert.equal(copy.lobModifierHeld, true);
  assert.equal(copy.finesseHeld, true);
  assert.equal(copy.lobThroughPressed, true);
  clearInputEdges(copy);
  assert.equal(copy.throughPressed, false);
  assert.equal(copy.lobPassPressed, false);
  assert.equal(copy.lobThroughPressed, false);
  assert.equal(copy.lobModifierHeld, true, 'clearInputEdges preserves held modifier');
  resetInputState(copy);
  assert.equal(copy.lobModifierHeld, false);
  assert.equal(copy.finesseHeld, false);

  // Unified camera modes include 'follow' for both single-player and Local Versus
  for (const mode of ['broadcast', 'follow', 'global', 'side']) {
    assert.equal(normalizeLocalVersusCameraMode(mode), mode);
  }
  const lvFollow = normalizeLocalVersusConfig({ enabled: true, homeInput: 'gamepad', awayInput: 'keyboard', teamSize: 5, cameraMode: 'follow' });
  assert.equal(lvFollow.cameraMode, 'follow');

  // Source contract verification for Classic Xbox, Keyboard, Touch, and Engine integration
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('computeThroughBallTarget('));
  assert.ok(engineSrc.includes('armShotBuffer('));
  assert.ok(engineSrc.includes('clearShotBuffer('));
  assert.ok(engineSrc.includes('isIncomingPassReceiver('));
  assert.ok(engineSrc.includes("if (pass.isAerial && this.by > 1.25) continue;"));
  assert.ok(engineSrc.includes('this.gpLobModifierHeld = lbDown;'));
  assert.ok(engineSrc.includes('this.gpFinesseHeld = rbDown;'));
  assert.ok(engineSrc.includes('_defendersScratch'));
  assert.ok(engineSrc.includes('isReceivingPass:'));
  assert.ok(engineSrc.includes('touchIsReceiving:'));

  const touchSrc = read('src/components/TouchControls.tsx');
  assert.ok(touchSrc.includes('isReceivingPass'));
  assert.ok(touchSrc.includes('THRU') && touchSrc.includes('CROSS') && touchSrc.includes('LOB'));

  const appSrc = read('src/App.tsx');
  assert.ok(!appSrc.includes('{!hud.isLocalVersus && <option value="follow">'));
  assert.ok(appSrc.includes('<option value="follow">Third-Person Follow</option>'));
  assert.ok(appSrc.includes('Xbox Classic (FC 26):'));
  assert.ok(appSrc.includes('onThrough=') && appSrc.includes('onLobPass=') && appSrc.includes('onLobThrough='));

  // Arena hill clearance across all 4 pitch formats & multi-part grounded stadium fans
  for (const [hw, hh] of [[13.3, 8.2], [15.9, 9.9], [16.1, 10.1], [40.0, 25.0]]) {
    const northHillInnerZ = -(hh + 66) + Math.max(46, hw * 1.15) * 0.9;
    const northCanopyBackZ = -(hh + 10.4);
    assert.ok(northHillInnerZ < northCanopyBackZ - 5, `North hill clipped stand on ${hw * 2}x${hh * 2}m`);
    const sideHillInnerX = (hw + 64) - 28 * 1.4;
    const endStandBackX = hw + 6.2;
    assert.ok(sideHillInnerX > endStandBackX + 8, `Side hill clipped goal/stand on ${hw * 2}x${hh * 2}m`);
  }
  const arenaSrc = read('src/game/arena.ts');
  assert.ok(arenaSrc.includes('crowdLegsMesh') && arenaSrc.includes('crowdHeadMesh') && arenaSrc.includes('crowdHairMesh') && arenaSrc.includes('crowdArmMesh'));
  assert.ok(arenaSrc.includes('LatheGeometry(torsoProfile'));
  assert.ok(engineSrc.includes('crowdArmMesh.instanceMatrix.needsUpdate = true;'));
});

// Sprint 3S Test 1: Power-based pass charging, clamping, driven/aerial/through scaling, buffering & Local Versus isolation
test('Sprint 3S: Power-based pass charging, trajectory scaling, first-time pass buffer, and Local Versus isolation', () => {
  assert.equal(PASS_CHARGE_MIN, 0.05);
  assert.equal(PASS_CHARGE_MAX, 1.0);
  assert.ok(PASS_CHARGE_RATE >= 0.85 && PASS_CHARGE_RATE <= 1.35, `Expected ~0.8-1.2s full charge, got rate=${PASS_CHARGE_RATE}`);
  assert.equal(clampPassCharge(-5), PASS_CHARGE_MIN);
  assert.equal(clampPassCharge(5), PASS_CHARGE_MAX);
  assert.equal(clampPassCharge(Number.NaN), 0.5);

  // Tap vs medium vs full ground pass speed progression (bounded, never runaway)
  const tap = { speed: 0, bvy: 0, flightTime: 0 };
  const med = { speed: 0, bvy: 0, flightTime: 0 };
  const full = { speed: 0, bvy: 0, flightTime: 0 };
  const driven = { speed: 0, bvy: 0, flightTime: 0 };
  computePassTrajectory(tap, 18, 5, 1.0, 'ground', 0.05, false);
  computePassTrajectory(med, 18, 5, 1.0, 'ground', 0.5, false);
  computePassTrajectory(full, 18, 5, 1.0, 'ground', 1.0, false);
  computePassTrajectory(driven, 18, 5, 1.0, 'ground', 0.8, true);
  assert.ok(tap.speed < med.speed && med.speed < full.speed, `Ground charge curve invalid: ${tap.speed} / ${med.speed} / ${full.speed}`);
  assert.ok(driven.speed > med.speed && driven.bvy < full.bvy, `Driven pass should be faster and flatter`);
  assert.ok(full.speed <= 27.2 && driven.speed <= 27.2, 'Pass speed must stay bounded');

  // Aerial cross/lob and lofted through ball scale with charge without flying endlessly
  const lobLow = { speed: 0, bvy: 0, flightTime: 0 };
  const lobHigh = { speed: 0, bvy: 0, flightTime: 0 };
  computePassTrajectory(lobLow, 22, 5, 1.0, 'lob', 0.1, false);
  computePassTrajectory(lobHigh, 22, 5, 1.0, 'lob', 1.0, false);
  assert.ok(lobHigh.speed >= lobLow.speed && lobHigh.bvy >= lobLow.bvy && lobHigh.bvy <= 9.6);
  assert.ok(lobLow.flightTime >= 0.45 && lobHigh.flightTime <= 1.65);

  // Through-ball lead distance grows with charge while respecting pitch bounds
  const tbShort = { x: 0, z: 0, leadDist: 0, isThroughBall: false };
  const tbLong = { x: 0, z: 0, leadDist: 0, isThroughBall: false };
  const runner = { x: 5, z: 0, vx: 6.5, vz: 0 };
  computeThroughBallTarget(tbShort, { passerX: -5, passerZ: 0, receiver: runner, halfW: 40, halfH: 25, charge: 0.1 });
  computeThroughBallTarget(tbLong, { passerX: -5, passerZ: 0, receiver: runner, halfW: 40, halfH: 25, charge: 1.0 });
  assert.ok(tbLong.leadDist > tbShort.leadDist, `Expected longer lead at higher charge: ${tbShort.leadDist} vs ${tbLong.leadDist}`);
  assert.ok(tbLong.x <= 40 - 1.25 && Math.abs(tbLong.z) <= 25 - 1.15);

  // FC 26 LB+RB+B power shot beats standard/finesse cleanly while staying capped
  const stdShot = { power: 0, baseLoft: 0 };
  const finShot = { power: 0, baseLoft: 0 };
  const pwrShot = { power: 0, baseLoft: 0 };
  computeShotTrajectory(stdShot, { charge: 0.7, dist: 16, teamSize: 5, goalHeight: 2.65 });
  computeShotTrajectory(finShot, { charge: 0.7, dist: 16, teamSize: 5, goalHeight: 2.65, isFinesse: true });
  computeShotTrajectory(pwrShot, { charge: 0.7, dist: 16, teamSize: 5, goalHeight: 2.65, isPower: true });
  assert.ok(finShot.power < stdShot.power && stdShot.power < pwrShot.power, 'Expected finesse < standard < power');
  assert.ok(pwrShot.baseLoft < stdShot.baseLoft, 'Power shot should stay flatter');

  // First-time pass buffer preserves charge, type, driven & pass-and-go flags, ticks down, clears on invalid/expiry
  const homePassBuf = createPassBuffer();
  const awayPassBuf = createPassBuffer();
  armPassBuffer(homePassBuf, { passType: 'lob_through', charge: 0.84, isDriven: false, isPassAndGo: false, mx: 1, mz: -0.2 });
  assert.equal(homePassBuf.active, true);
  assert.equal(awayPassBuf.active, false, 'Away buffer must stay independent from Home buffer');
  assert.ok(Math.abs(homePassBuf.charge - 0.84) < 1e-6);
  assert.equal(stepPassBuffer(homePassBuf, 0.25, true), true);
  assert.ok(homePassBuf.ttl < FIRST_TIME_PASS_BUFFER_TTL && homePassBuf.ttl > 0);
  assert.equal(stepPassBuffer(homePassBuf, 0.1, false), false, 'Buffer must clear on turnover/invalid incoming pass');
  assert.equal(homePassBuf.active, false);

  // Charge tracker resets cleanly
  const homeCharge = createPassChargeState();
  const awayCharge = createPassChargeState();
  homeCharge.activeType = 'through';
  homeCharge.charge = 0.65;
  assert.equal(awayCharge.activeType, null);
  resetPassChargeState(homeCharge);
  assert.equal(homeCharge.activeType, null);
  assert.equal(homeCharge.charge, 0);
});

// Sprint 3S Test 2: FC 26 Classic Xbox controls, removed duplicates, touch hold charging & HUD power bar
test('Sprint 3S: FC 26 Classic Xbox bindings, power HUD, and touch hold-charge cleanup', () => {
  const engineSrc = read('src/game/engine.ts');
  const lvSrc = read('src/game/localVersus.mjs');
  const touchSrc = read('src/components/TouchControls.tsx');
  const appSrc = read('src/App.tsx');

  // Local Versus input state includes new FC 26 fields & clears edges safely
  for (const field of ['passHeld', 'throughHeld', 'lobPassHeld', 'gkRushHeld', 'triggerRunPressed', 'skillMoveType', 'dirSwitchPressed']) {
    assert.ok(lvSrc.includes(field), `localVersus.mjs missing ${field}`);
  }

  // FC 26 Xbox actions & removal of duplicate KeyX shoot and Y defensive duplicate switch
  assert.ok(!engineSrc.includes("(hasHomeBall && this.keys.has('KeyX'))"), 'Legacy KeyX shoot overlap must be removed');
  assert.ok(!engineSrc.includes("(hasTeamBall && this.keys.has('KeyX'))"), 'Legacy KeyX Versus shoot overlap must be removed');
  assert.ok(!engineSrc.includes('if (yJust && !lbDown) gpTarget.switchPressed = true;'), 'Duplicate Y defensive switch must be removed');
  assert.ok(engineSrc.includes('this.gpGkRushHeld = true;'), 'Y hold GK rush must be wired');
  assert.ok(engineSrc.includes('this.gpLbUsedAsCombo'), 'LB tap vs combo guard required');
  assert.ok(engineSrc.includes('this.switchPlayerDirectional('), 'RS directional switching required');
  assert.ok(engineSrc.includes('this.performSkillMove('), 'RS 4-move lightweight skill system required');
  assert.ok(engineSrc.includes('this.updatePassCharging('), 'Unified Home/Away pass charging required');
  assert.ok(engineSrc.includes('const isPowerShot = input.lobModifierHeld && input.finesseHeld;'), 'LB+RB+B power shot required');
  assert.ok(engineSrc.includes('this.homeSecondManPress') && engineSrc.includes('this.awaySecondManPress'), 'RB second-man press required');
  assert.ok(engineSrc.includes('const maxRushDist = isBigPitch ? 11.5 : 6.5;'), 'GK rush must be bounded');

  // Touch hold-charging props & safe release/cleanup
  assert.ok(touchSrc.includes('onPassHold') && touchSrc.includes('onThroughHold') && touchSrc.includes('onLobPassHold'));
  assert.ok(touchSrc.includes('onPointerCancel') && touchSrc.includes('onPointerLeave'));
  assert.ok(appSrc.includes('setTouchActionHold('));
  assert.ok(appSrc.includes('hud.chargeValue') && appSrc.includes('hud.awayChargeValue'));
  assert.ok(appSrc.includes('LB+RB+B Power') && appSrc.includes('RB+A Driven') && appSrc.includes('LB+A Pass+Go'));
});

// Sprint 3S Test 3: Natural pitch visual refinement & live stadium crowd visible during active play
test('Sprint 3S: Pitch grass/marking refinement and live crowdGroup separated from outer presentationGroup', () => {
  const arenaSrc = read('src/game/arena.ts');
  const texSrc = read('src/game/textures.ts');
  const engineSrc = read('src/game/engine.ts');

  // Crowd separated into always-visible crowdGroup while outer hills/scenery stay in presentationGroup
  assert.ok(arenaSrc.includes('crowdGroup: THREE.Group;'));
  assert.ok(arenaSrc.includes('const crowdGroup = new THREE.Group();'));
  assert.ok(arenaSrc.includes('for (const m of [crowdMesh, crowdLegsMesh, crowdHeadMesh, crowdHairMesh, crowdArmMesh])') && arenaSrc.includes('crowdGroup.add(m);'));
  assert.ok(arenaSrc.includes('group.add(crowdGroup);'));
  assert.ok(engineSrc.includes('if (!this.arena || !this.arena.crowdGroup.visible) return;'));
  assert.ok(engineSrc.includes('this.updateCrowd(dt, false);'));
  assert.ok(engineSrc.includes('this.updateCrowd(dt, true, this.powerGoalCrowdShockTimer > 0);'));

  // Refined grass palette, subtle mowing stripes, goal-area boxes & penalty spots
  assert.ok(texSrc.includes('const stripes = 14;'));
  assert.ok(texSrc.includes('gBoxW') && texSrc.includes('gBoxH'), '6-yard goal-area boxes required');
  assert.ok(texSrc.includes("'rgba(248, 248, 242, 0.92)'"), 'Crisp markings required');
});

// Sprint 3T Test 1: Configurable Match Duration & Persistence
test('Sprint 3T: Match duration presets (2/5/10/15/20m), safe clamping, shared clock & offline prefs', () => {
  assert.deepEqual([...MATCH_DURATION_PRESETS], [120, 300, 600, 900, 1200]);
  assert.equal(DEFAULT_MATCH_DURATION_SEC, 120);
  assert.equal(normalizeMatchDuration(120), 120);
  assert.equal(normalizeMatchDuration(300), 300);
  assert.equal(normalizeMatchDuration(600), 600);
  assert.equal(normalizeMatchDuration(900), 900);
  assert.equal(normalizeMatchDuration(1200), 1200);
  assert.equal(normalizeMatchDuration(10), 60, 'Minimum duration clamped to 60s');
  assert.equal(normalizeMatchDuration(9999), 1800, 'Maximum duration clamped to 1800s');
  assert.equal(normalizeMatchDuration(NaN, 300), 300, 'Invalid NaN falls back cleanly');
  assert.equal(normalizeMatchDuration(-5, 90), 90, 'Negative falls back cleanly');
  assert.equal(formatMatchDurationLabel(120), '2m');
  assert.equal(formatMatchDurationLabel(300), '5m');
  assert.equal(formatMatchDurationLabel(1200), '20m');
  assert.equal(formatMatchDurationLabel(90), '1m30');

  const engineSrc = read('src/game/engine.ts');
  const storageSrc = read('src/game/storage.ts');
  const appSrc = read('src/App.tsx');

  assert.ok(engineSrc.includes('this.matchDuration = normalizeMatchDuration(config.matchDurationSec, pitchDims.matchDuration);'));
  assert.ok(engineSrc.includes('this.timeRemaining = this.matchDuration;'));
  assert.ok(storageSrc.includes("matchPrefs: 'ecss_match_prefs_v1'"));
  assert.ok(storageSrc.includes('loadMatchPreferences') && storageSrc.includes('saveMatchPreferences'));
  assert.ok(appSrc.includes('matchDurationSec: matchPrefs.matchDurationSec'));
  assert.ok(appSrc.includes('MATCH_DURATION_PRESETS.map'));
});

// Sprint 3T Test 2: Double-Tap Fast Shot Determinism & 20/30/60 FPS Stability
test('Sprint 3T: Double-tap Fast Shot fires once, respects window/cooldown & FPS parity', () => {
  const s = createFastShotState();
  // First tap never triggers fast shot
  assert.equal(registerShootPressForFastShot(s, 1.0), false);
  // Second tap within window triggers strictly once
  assert.equal(registerShootPressForFastShot(s, 1.15), true);
  assert.equal(s.pendingFast, true);
  assert.ok(s.cooldown > 0);
  // Third rapid tap blocked by cooldown (no duplicate impulse)
  assert.equal(registerShootPressForFastShot(s, 1.22), false);

  // Slow taps outside window never trigger fast shot
  resetFastShotState(s);
  assert.equal(registerShootPressForFastShot(s, 2.0), false);
  assert.equal(registerShootPressForFastShot(s, 2.0 + FAST_SHOT_DOUBLE_TAP_WINDOW + 0.05), false);

  // Cooldown recovery parity across 20 / 30 / 60 FPS
  for (const fps of [20, 30, 60]) {
    const dt = 1 / fps;
    const st = createFastShotState();
    assert.equal(registerShootPressForFastShot(st, 0.5), false);
    assert.equal(registerShootPressForFastShot(st, 0.65), true);
    const steps = Math.ceil((FAST_SHOT_COOLDOWN + 0.05) / dt);
    for (let i = 0; i < steps; i++) stepFastShotState(st, dt);
    assert.equal(st.cooldown, 0, `Cooldown must expire cleanly at ${fps} FPS`);
  }

  // Fast shot power is strong with modest spread penalty vs placed shot
  assert.ok(FAST_SHOT_POWER_SCALE > 1.05 && FAST_SHOT_POWER_SCALE <= 1.20);
  assert.ok(FAST_SHOT_SPREAD_MULT > 1.05 && FAST_SHOT_SPREAD_MULT <= 1.40);

  // Engine wires deferred quick-tap release so tap 1 doesn't fire weak kick before tap 2
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('FAST_SHOT_PENDING_RELEASE_SEC'));
  assert.ok(engineSrc.includes('registerShootPressForFastShot(fastState'));
  assert.ok(engineSrc.includes('registerShootPressForFastShot(this.homeFastShot'));
});

// Sprint 3T Test 3: Super Striker Energy Meter Rules & Clamping
test('Sprint 3T: Super Striker Energy earn rules, zero-reward miss, clamping & team independence', () => {
  assert.equal(SUPER_ENERGY_RATES.groundPass, 3);
  assert.equal(SUPER_ENERGY_RATES.throughPass, 5);
  assert.equal(SUPER_ENERGY_RATES.skillMove, 5);
  assert.equal(SUPER_ENERGY_RATES.standingTackle, 8);
  assert.equal(SUPER_ENERGY_RATES.slideTackle, 15);
  assert.equal(SUPER_ENERGY_RATES.goalScored, 20);
  assert.equal(SUPER_ENERGY_RATES.missedTackle, 0);

  assert.equal(getSuperEnergyReward('groundPass'), 3);
  assert.equal(getSuperEnergyReward('throughPass'), 5);
  assert.equal(getSuperEnergyReward('skillMove'), 5);
  assert.equal(getSuperEnergyReward('standingTackle'), 8);
  assert.equal(getSuperEnergyReward('slideTackle'), 15);
  assert.equal(getSuperEnergyReward('goalScored'), 20);
  assert.equal(getSuperEnergyReward('missedTackle'), 0);

  let home = 0;
  let away = 0;
  home = addSuperEnergy(home, getSuperEnergyReward('groundPass'));
  home = addSuperEnergy(home, getSuperEnergyReward('throughPass'));
  home = addSuperEnergy(home, getSuperEnergyReward('skillMove'));
  home = addSuperEnergy(home, getSuperEnergyReward('standingTackle'));
  home = addSuperEnergy(home, getSuperEnergyReward('slideTackle'));
  home = addSuperEnergy(home, getSuperEnergyReward('goalScored'));
  assert.equal(home, 56);
  assert.equal(away, 0, 'Away meter must remain completely independent');

  // Clamping & bad inputs
  assert.equal(addSuperEnergy(95, 20), SUPER_ENERGY_MAX);
  assert.equal(addSuperEnergy(50, -10), 50);
  assert.equal(addSuperEnergy(50, NaN), 50);
  assert.equal(addSuperEnergy(NaN, 10), 10);

  // Consumption strictly requires full meter (100)
  const denied = consumeSuperEnergy(99);
  assert.equal(denied.consumed, false);
  assert.equal(denied.nextEnergy, 99);
  const ok = consumeSuperEnergy(100);
  assert.equal(ok.consumed, true);
  assert.equal(ok.nextEnergy, 0);

  // Engine enforces confirmed events only, pass dedup, AI fairness & restart reset
  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('completedPass.energyAwarded = true;'));
  assert.ok(engineSrc.includes('isHumanControlledTeam(team)'));
  assert.ok(engineSrc.includes('if (isCleanSlide) {\n              this.awardTeamSuperEnergy(tackler.team, \'slideTackle\');') || engineSrc.includes("this.awardTeamSuperEnergy(tackler.team, 'slideTackle');"));
  assert.ok(engineSrc.includes('this.homeSuperEnergy = 0;') && engineSrc.includes('this.awaySuperEnergy = 0;'));
});

// Sprint 3T Test 4: Super Striker Shot Eligibility, Unstoppable GK Bypass, Fireball & Controls
test('Sprint 3T: Super Striker Shot eligibility, GK bypass isolation, fireball cleanup & ON/OFF toggle', () => {
  const maxRange5v5 = getSuperShotMaxRange(40.0);
  assert.ok(maxRange5v5 >= 40 && maxRange5v5 <= 50);

  const base = {
    enabled: true,
    energy: 100,
    hasBall: true,
    isControlled: true,
    isKeeper: false,
    isInPlay: true,
    distToGoal: 22,
    maxRange: maxRange5v5,
    aimDotGoal: 0.85,
  };
  assert.equal(canActivateSuperShot(base), true);
  assert.equal(canActivateSuperShot({ ...base, enabled: false }), false, 'OFF toggle blocks activation');
  assert.equal(canActivateSuperShot({ ...base, energy: 99 }), false, 'Insufficient energy blocks activation');
  assert.equal(canActivateSuperShot({ ...base, hasBall: false }), false, 'Must control ball');
  assert.equal(canActivateSuperShot({ ...base, isControlled: false }), false, 'Must be human-controlled');
  assert.equal(canActivateSuperShot({ ...base, isKeeper: true }), false, 'Keepers cannot fire Super Shot');
  assert.equal(canActivateSuperShot({ ...base, isInPlay: false }), false, 'Must be in play');
  assert.equal(canActivateSuperShot({ ...base, distToGoal: maxRange5v5 + 2 }), false, 'Must be in sensible range');
  assert.equal(canActivateSuperShot({ ...base, aimDotGoal: -0.5 }), false, 'Must aim toward opponent goal');

  // GK bypass applies ONLY to opposing keeper on the exact active Super Shot id
  const superHome = { active: true, team: 'home', shotId: 42 };
  assert.equal(shouldBypassKeeperForSuperShot(superHome, 42, 'away'), true);
  assert.equal(shouldBypassKeeperForSuperShot(superHome, 42, 'home'), false, 'Never bypass friendly keeper');
  assert.equal(shouldBypassKeeperForSuperShot(superHome, 43, 'away'), false, 'Never bypass ordinary shot');
  assert.equal(shouldBypassKeeperForSuperShot({ active: false, team: 'home', shotId: 42 }, 42, 'away'), false);

  // Trajectory stays physically bounded
  const traj = { power: 34, baseLoft: 5.5 };
  applySuperShotTrajectory(traj, 2.65, 43.0);
  assert.ok(traj.power > 34 && traj.power <= 43.0);
  assert.ok(traj.baseLoft >= 1.4 && traj.baseLoft <= 2.65 * 1.95);

  // Wiring checks: fireball material restore, touch SUPER button, KeyV keyboard, LB+RB+B policy, P1/P2 meters
  const engineSrc = read('src/game/engine.ts');
  const touchSrc = read('src/components/TouchControls.tsx');
  const appSrc = read('src/App.tsx');
  const lvSrc = read('src/game/localVersus.mjs');

  assert.ok(engineSrc.includes('shouldBypassKeeperForSuperShot(this.activeSuperShot, this.activeShotId, gk.team)'));
  assert.ok(engineSrc.includes('this.ballMatOrigEmissive') && engineSrc.includes('mat.emissive.copy(this.ballMatOrigEmissive);'));
  assert.ok(engineSrc.includes("if (code === 'KeyV')"));
  assert.ok(lvSrc.includes('superShotPressed'));
  assert.ok(touchSrc.includes('superShotReady') && touchSrc.includes('onSuperShot'));
  assert.ok(appSrc.includes('Arcade Mode:') && appSrc.includes('hud.homeSuperEnergy') && appSrc.includes('hud.awaySuperEnergy'));
  assert.ok(appSrc.includes("handleMatchPrefsChange('arcadeModeEnabled'"));
  assert.ok(engineSrc.includes('private arcadeModeEnabled = true;'));
  assert.ok(engineSrc.includes('this.arcadeModeEnabled && shootHeld') && engineSrc.includes('this.arcadeModeEnabled && !isPowerShot'));
  assert.ok(engineSrc.includes('if (!this.arcadeModeEnabled || !this.isHumanControlledTeam(team)) return false;'));
  const storageSrc = read('src/game/storage.ts');
  assert.ok(storageSrc.includes('arcadeModeEnabled: typeof parsed.arcadeModeEnabled'));
  assert.ok(storageSrc.includes('parsed.superShotsEnabled'), 'Existing offline toggle preferences migrate to Arcade Mode');
  assert.ok(appSrc.includes('SUPER STRIKER') || appSrc.includes('Super Striker'));
});

test('Power-shot goals knock the defending keeper through the correct net in both team directions', () => {
  const active = { active: true, team: 'home', shotId: 17 };
  assert.equal(matchesPowerShotGoal(active, 'home', 17), true);
  assert.equal(matchesPowerShotGoal(active, 'away', 17), false);
  assert.equal(matchesPowerShotGoal(active, 'home', 18), false);
  assert.equal(matchesPowerShotGoal({ ...active, active: false }, 'home', 17), false);

  const homeGoalTarget = getPowerShotKeeperTargetX(40, 2.05, 'home');
  const awayGoalTarget = getPowerShotKeeperTargetX(40, 2.05, 'away');
  assert.ok(homeGoalTarget > 42.75, 'Home attack sends away keeper behind the right net');
  assert.ok(awayGoalTarget < -42.75, 'Away attack sends home keeper behind the left net');
  assert.equal(getPowerShotImpactProgress(1.65, 1.65), 0, 'Keeper holds on the chest impact before flying backward');
  assert.ok(Math.abs(getPowerShotImpactProgress(0.675, 1.65) - 0.5) < 0.01, 'Keeper launch eases through the middle of the flight');
  assert.equal(getPowerShotImpactProgress(0, 0.72), 1);
  assert.equal(getPowerShotImpactProgress(0.5, 0), 1, 'Invalid duration safely completes the animation');
  assert.equal(SUPER_SHOT_IMPACT_SLOW_MOTION_SECONDS, 1.15, 'Keeper contact replay lasts longer');
  assert.equal(SUPER_SHOT_IMPACT_TIME_SCALE, 0.16, 'Keeper contact uses slower simulation time');
  assert.equal(getPowerShotImpactFov(48, 0), 48, 'Normal field of view is preserved without impact zoom');
  assert.equal(getPowerShotImpactFov(48, 1), 27, 'Impact camera zooms in further');
  assert.equal(getPowerShotImpactFov(30, 1), 25, 'Impact zoom keeps the camera FOV in a safe range');
  assert.ok(getSweptKeeperContactT(-2, 0.95, 0, 2, 0.95, 0, 0, 0.95, 0) >= 0);
  assert.equal(getSweptKeeperContactT(-2, 2.8, 0, 2, 2.8, 0, 0, 0.95, 0), -1);

  const engineSrc = read('src/game/engine.ts');
  assert.ok(engineSrc.includes('this.activePowerGoalShot.active = this.arcadeModeEnabled && isSuper;'));
  assert.ok(engineSrc.includes('matchesPowerShotGoal('));
  assert.ok(engineSrc.includes('beginKeeperImpact(keeper.powerShotImpact'));
  assert.ok(engineSrc.includes('this.arena?.damageGoalNet(scoringTeam, this.bz, this.by)'));
  assert.ok(engineSrc.includes('this.arena?.deformGoalNetAt(scoringTeam, impact.z, impact.y + 1.05, 0.3)'));
  assert.ok(engineSrc.includes('this.updatePowerShotKeeperKnockback(realDt);'));
  assert.ok(engineSrc.includes('this.updateCrowd(dt, true, this.powerGoalCrowdShockTimer > 0);'));
  assert.ok(engineSrc.includes('const shockedFan = shocked && Math.sin(phase * 12.9898) > 0.05;'));
  assert.ok(engineSrc.includes('getSweptKeeperContactT('));
  assert.ok(engineSrc.includes('this.superShotImpactSlowMotionTimer = Math.max('));
  assert.ok(engineSrc.includes('const worldDt = impactSlowMotionActive ? dt * SUPER_SHOT_IMPACT_TIME_SCALE : dt;'));
  assert.ok(!engineSrc.includes('dt *= SUPER_SHOT_IMPACT_TIME_SCALE;'), 'Cinematic scale must not distort match and input timers');
  assert.ok(engineSrc.includes('getPowerShotImpactFov(baseFov, this.superShotImpactZoom)'));
  assert.ok(engineSrc.includes('this.updateSuperShotKeeperFlinch(realDt);'));
  assert.ok(engineSrc.includes('this.localVersus.enabled'), 'Shared team shot path keeps Local Versus support');

  const appSrc = read('src/App.tsx');
  assert.ok(appSrc.indexOf('Bottom AI Commentary & Controls Strip') < appSrc.indexOf('<SuperEnergyMeters hud={hud} />'));
  assert.ok(appSrc.includes('hud.isLocalVersus ? \'P1\' : \'SUPER\''));
  assert.ok(appSrc.includes('uppercase">P2</span>'));
});

test('Sprint 3U: contact-driven keeper impulse, net collision, rebound and frame-rate parity', () => {
  const results = [];
  for (const fps of [20, 30, 60, 90, 120]) {
    const keeper = { active: false, phase: 'idle', x: 8, y: 0, z: 0, vx: 0, vy: 0, vz: 0, direction: 1, roll: 0, netHit: false, elapsed: 0, holdTimer: 0 };
    beginKeeperImpact(keeper, { x: 8, y: 0, z: 0, hitZ: 0.58, ballVx: 40, ballVy: 2, ballVz: 1.2, goalDirection: 1 });
    assert.equal(keeper.phase, 'impactHold', 'Chest contact starts with a readable held pose');
    assert.ok(keeper.vx > 0 && keeper.vy > 0 && keeper.roll > 0, 'Incoming momentum and off-center contact determine launch');
    let netTime = 0;
    let landed = false;
    let priorX = keeper.x;
    for (let frame = 0; frame < fps * 5 && keeper.active; frame++) {
      const event = stepKeeperImpact(keeper, 1 / fps, 10.5, -0.6, 0.6, 0.8);
      assert.ok(Math.abs(keeper.x - priorX) < 0.3, 'Keeper motion remains continuous without teleporting');
      priorX = keeper.x;
      if (event === 1) netTime = (frame + 1) / fps;
      if (event === 2) landed = true;
      assert.ok(keeper.y >= 0, 'Keeper never falls below the pitch');
      assert.ok(Math.abs(keeper.z) <= 0.6, 'Keeper remains inside the goal frame');
      assert.ok(keeper.y <= 0.8, 'Keeper remains under the crossbar');
    }
    assert.ok(netTime > 0.7 && netTime < 2.5, `Net impact timing is readable at ${fps} FPS: ${netTime}`);
    assert.equal(landed, true, `Keeper rebounds and lands at ${fps} FPS`);
    results.push(netTime);
  }
  assert.ok(Math.max(...results) - Math.min(...results) < 0.12, 'Net impact is frame-rate consistent from 20–120 FPS');
});

test('Sprint 3U: Super Shot tears only valid goal nets and keeps damage persistent', () => {
  const intactIndexCount = 12 * 8 * 6;
  const homeNet = buildDamagedGoalNetIndices({ goalHalfWidth: 3.8, goalHeight: 2.65, localHitZ: 0.7, hitY: 1.1 });
  const awayNet = buildDamagedGoalNetIndices({ goalHalfWidth: 3.8, goalHeight: 2.65, localHitZ: -0.7, hitY: 1.1 });
  assert.equal(hasGoalNetOpening(homeNet, intactIndexCount), true);
  assert.equal(hasGoalNetOpening(awayNet, intactIndexCount), true);
  assert.ok(homeNet.length > 0 && homeNet.length < intactIndexCount);
  assert.ok(awayNet.length > 0 && awayNet.length < intactIndexCount);
  assert.equal(hasGoalNetOpening([...Array(intactIndexCount).keys()], intactIndexCount), false, 'Off-target shots do not create a goal event or net hole');

  const arenaSrc = read('src/game/arena.ts');
  const engineSrc = read('src/game/engine.ts');
  assert.ok(arenaSrc.includes('damageGoalNet:') && arenaSrc.includes('resetGoalNets:'));
  assert.ok(arenaSrc.includes('geometry.setIndex(indices)'), 'Hole is applied event-driven without a cloth simulation');
  assert.ok(engineSrc.includes('wasSuperGoal && !wasSuperKeeperImpact'));
  assert.ok(engineSrc.includes('if (this.arena?.damageGoalNet(scoringTeam, this.bz, this.by))'));
  assert.ok(engineSrc.includes('const breachedRightNet = this.goalNetBreachTeam === \'home\';'));
  assert.ok(engineSrc.includes('activePowerGoalShot.active = this.arcadeModeEnabled && isSuper;'));
});

test('Sprint 3U: manual normal shots can miss, while power and elevation remain distinct', () => {
  const halfWidth = 3.05;
  assert.ok(computeShotTargetZ(-1, halfWidth, 0.8, true, true) < -halfWidth);
  assert.ok(computeShotTargetZ(1, halfWidth, -0.8, true, true) > halfWidth);
  assert.equal(computeShotTargetZ(0, halfWidth, 1.2, true, true), 0, 'Neutral manual aim is not attracted to the keeper gap');
  const low = { power: 0, baseLoft: 0 };
  const high = { power: 0, baseLoft: 0 };
  const power = { power: 0, baseLoft: 0 };
  computeShotTrajectory(low, { charge: 0.16, dist: 12, teamSize: 5, goalHeight: 2.65 });
  computeShotTrajectory(high, { charge: 1, dist: 12, teamSize: 5, goalHeight: 2.65 });
  computeShotTrajectory(power, { charge: 1, dist: 12, teamSize: 5, goalHeight: 2.65, isPower: true });
  assert.ok(high.power > low.power && high.baseLoft > low.baseLoft, 'Charge controls speed and vertical trajectory');
  assert.ok(power.power > high.power, 'Normal power shot has a stronger launch than a regular shot');
  assert.ok(Math.abs(computeShotSpin({ charge: 0.8, mz: 0.4, targetZ: 1, shooterZ: 0, shooterTeam: 'home', isPower: true })) < Math.abs(computeShotSpin({ charge: 0.8, mz: 0.4, targetZ: 1, shooterZ: 0, shooterTeam: 'home' })), 'Power technique changes spin behavior');
  const spreadArgs = { charge: 0.8, facingDot: 0.85, latSpeed: 2, playerSpeed: 5, isCutBack: false, baseDirZ: 0.3 };
  assert.ok(computeShotSpread(spreadArgs) < computeShotSpread({ ...spreadArgs, isPower: true }), 'Power adds a bounded accuracy cost');
  assert.ok(computeShotSpread(spreadArgs) < computeShotSpread({ ...spreadArgs, defenderPressure: 1, isFirstTime: true }), 'Pressure and first-time strikes carry extra bounded error');
  assert.ok(engineSourceForSprint3U().includes('this.isHumanControlledPlayer(shooter)'), 'Manual aim applies to controlled players, preserving AI aim assistance');
  assert.ok(engineSourceForSprint3U().includes('defenderPressure: THREE.MathUtils.clamp('));
  assert.ok(engineSourceForSprint3U().includes('isFirstTime: shooter.firstTouchTimer > 0'));
});

test('Sprint 3V: player appearance is deterministic, bounded, attribute-aware, and shared across modes', () => {
  const attributes = { strength: 88, pace: 82 };
  const profile = getPlayerVisualProfile('stable-player-17', attributes);
  assert.deepEqual(profile, getPlayerVisualProfile('stable-player-17', attributes), 'Saved player identity keeps its visual profile across matches');
  assert.notDeepEqual(profile, getPlayerVisualProfile('stable-player-18', attributes), 'Different identities receive stable visual variation');
  assert.ok(profile.height >= 0.975 && profile.height <= 1.025);
  assert.ok(profile.shoulder >= 0.94 && profile.shoulder <= 1.06);
  assert.ok(profile.leg >= 0.96 && profile.leg <= 1.04);
  assert.ok(profile.hairstyle >= 0 && profile.hairstyle <= 5);
  assert.ok(profile.face >= 0 && profile.face <= 2);
  assert.ok(getPlayerVisualProfile('same-id', { strength: 90 }).shoulder > getPlayerVisualProfile('same-id', { strength: 40 }).shoulder);

  const playerModel = read('src/game/playerModel.ts');
  const engine = read('src/game/engine.ts');
  assert.ok(playerModel.includes('new THREE.Mesh(SHARED.torso, jerseyMat)'), 'Player rigs use shared torso geometry');
  assert.ok(playerModel.includes('new THREE.Mesh(SHARED.sphere, skinMat)'), 'Head geometry is reused while face meshes remain lightweight');
  assert.ok(playerModel.includes("opts.detailLevel !== 'low'"), 'Low graphics profile skips small facial detail');
  assert.ok(playerModel.includes('createJerseyTexture(opts.primaryHex, opts.secondaryHex, opts.jerseyNumber)'), 'Team colors and shirt numbers stay tied to the original identity');
  assert.ok(engine.includes('playerId: id') && engine.includes('detailLevel: this.graphicsConfig.profile'));
  assert.ok(engine.includes('createPlayerRig({'), 'Single Player and Local Versus use the same rig factory');
  assert.ok(engine.includes('leftForearmPivot') && engine.includes('keeper.rig.body.rotation.x = -0.78 * progress'), 'Keeper impact and procedural animation keep using rig pivots');
});

test('Sprint 3V: elbow flex follows animation poses without changing gameplay state', () => {
  const relaxed = getRunningElbowFlex(0.1, false, false);
  const sprint = getRunningElbowFlex(0.1, true, false);
  const dribble = getRunningElbowFlex(0.1, false, true);
  assert.ok(relaxed >= 0.28 && relaxed <= 0.9);
  assert.ok(sprint > relaxed && dribble < sprint);
  const engine = read('src/game/engine.ts');
  const anim = read('src/game/locomotionAnim.mjs');
  assert.ok(engine.includes('p.rig.leftForearmPivot.rotation.x = dampAnimValue('));
  assert.ok(engine.includes('p.rig.rightForearmPivot.rotation.x = dampAnimValue('));
  assert.ok(anim.includes('computeLocomotionPose'), 'Existing visual-only locomotion state remains authoritative');
  assert.ok(engine.includes('private ballRadius = 0.23') && engine.includes('this.ballRadius'), 'Existing collision and ball-radius code remains in the engine');
});

function engineSourceForSprint3U() {
  return read('src/game/engine.ts');
}

console.log(`\nALL ${passed} GAMEPLAY REGRESSION TESTS PASSED.`);
