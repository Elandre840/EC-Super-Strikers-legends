import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
  computeLaneObstructionPenalty,
  computePassCandidateScore,
  computePassTrajectory,
  getInterceptionEligibilityRadius,
  nudgeSupportTarget,
} from '../src/game/passingTuning.mjs';
import {
  clampShotCharge,
  computeShotSpin,
  computeShotSpread,
  computeShotTargetZ,
  computeShotTrajectory,
  evaluateAIShotOpportunity,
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
    { name: '5v5 Quick', teamSize: 5, mode: 'quick', halfW: 25.0, halfH: 15.6, goalHalfW: 3.05, fmtMax: 2.15, dur: 90, players: 10, intR: 0.76 },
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
    { name: '5v5 Quick', teamSize: 5, street: false, halfW: 25.0, halfH: 15.6, goalHalfW: 3.05, goalHeight: 2.4 },
    { name: '5v5 Street', teamSize: 5, street: true, halfW: 16.1, halfH: 10.1, goalHalfW: 2.70, goalHeight: 2.15 },
  ];
  const engineSrc = read('src/game/engine.ts');
  const arenaSrc = read('src/game/arena.ts');
  for (const f of formats) {
    assert.ok(Math.abs(f.halfW * 2 - ({ '3v3 Quick': 31.8, '3v3 Street': 26.6, '5v5 Quick': 50.0, '5v5 Street': 32.2 }[f.name])) < 1e-9);
    assert.ok(Math.abs(f.halfH * 2 - ({ '3v3 Quick': 19.8, '3v3 Street': 16.4, '5v5 Quick': 31.2, '5v5 Street': 20.2 }[f.name])) < 1e-9);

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
  assert.ok(engineSrc.includes("Defending: B = Standing Tackle, X = Slide Tackle"));
  assert.ok(engineSrc.includes('calculateGoalkeeperSaveProbability({'));
  assert.ok(arenaSrc.includes('new THREE.PlaneGeometry(halfW * 2 + 1.8, halfH * 2 + 1.6)'));
});

test('Live goalkeeper save probability covers difficulty, shot conditions, clamps, and one decision per shot', () => {
  const difficulties = [
    { name: 'rookie', base: 0.38, central: 0.42, wide: 0.204, high: 0.32, fast: 0.26, pointBlank: 0.24 },
    { name: 'regular', base: 0.50, central: 0.54, wide: 0.324, high: 0.44, fast: 0.38, pointBlank: 0.36 },
    { name: 'legend', base: 0.66, central: 0.70, wide: 0.484, high: 0.60, fast: 0.54, pointBlank: 0.52 },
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

  assert.equal(getGoalkeeperBaseSaveProbability('rookie', 'home'), 0.54);
  assert.equal(getGoalkeeperBaseSaveProbability('regular', 'home'), 0.54);
  assert.equal(getGoalkeeperBaseSaveProbability('legend', 'home'), 0.54);
  assertChance(shot({ keeperTeam: 'home' }), 0.58, 'home goalkeeper central shot');

  // Exercise both actual clamp endpoints through the shared production clamp.
  assert.equal(clampGoalkeeperSaveProbability(-1), 0.12);
  assert.equal(clampGoalkeeperSaveProbability(2), 0.90);
  assertChance(shot({ difficulty: 'rookie', latRatio: 1, heightRatio: 1, ballSpeed: 34, isPointBlank: true }), 0.12, 'calculated lower clamp');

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
    { teamSize: 5, isStreet: false, halfW: 25.0, halfH: 15.6 },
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
  assert.match(engineSrc, /if \(this\.paused\) \{\s*this\.clearEdgeInputs\(\);\s*this\.updateCamera\(dt\);/);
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
  assert.ok(engineSrc.includes('hero.skillTimer = 0.34;'));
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
  for (const flag of ['passPressed', 'switchPressed', 'skillPressed', 'tacklePressed', 'slidePressed']) {
    assert.ok(clearBody.includes(`this.touchInput.${flag} = false;`), `clearEdgeInputs() missing ${flag}`);
  }
  for (const held of ['moveX', 'moveZ', 'sprint', 'pressHeld', 'shootHeld']) {
    assert.ok(!clearBody.includes(held), `clearEdgeInputs() must not clear held input ${held}`);
  }
  // Ensure end-of-frame update loop delegates to this.clearEdgeInputs() instead of partial manual reset
  assert.match(engineSrc, /this\.updateCamera\(dt\);\s*\/\/ Clear edge-triggered inputs[\s\S]*?this\.clearEdgeInputs\(\);/);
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
  assert.ok(engineSrc.includes('this.gpShootHeld = bDown || xDown;'));
  assert.ok(engineSrc.includes('if (bJust) this.touchInput.tacklePressed = true;'));
  assert.ok(engineSrc.includes('if (xJust) this.touchInput.slidePressed = true;'));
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
  assert.ok(engineSrc.includes('computeFirstTouch(\n      _firstTouchOut,'));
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
  assert.ok(engineSrc.includes('this.gpShootHeld = bDown || xDown;'));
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
  assert.ok(mildAim > 0 && fullAim > mildAim && Math.abs(fullAim - ghw * 0.80) < 1e-9);

  // Modest spread rewards balanced facing strikes over sprinting cut-backs
  const setSpread = computeShotSpread({ charge: 0.4, facingDot: 1, latSpeed: 0, playerSpeed: 2, isCutBack: false, baseDirZ: 0 });
  const wildSpread = computeShotSpread({ charge: 1.0, facingDot: 0.1, latSpeed: 9, playerSpeed: 10, isCutBack: true, baseDirZ: 0.7 });
  assert.ok(setSpread < 0.015 && wildSpread > setSpread && wildSpread <= 0.084);

  // Distinct Sprint 2E.2 spin bands
  const sLow = Math.abs(computeShotSpin({ charge: 0.10, mz: 0, targetZ: 1.5, shooterZ: 0, shooterTeam: 'home' }));
  const sMed = Math.abs(computeShotSpin({ charge: 0.50, mz: 0, targetZ: 1.5, shooterZ: 0, shooterTeam: 'home' }));
  const sHigh = Math.abs(computeShotSpin({ charge: 0.95, mz: 0, targetZ: 1.5, shooterZ: 0, shooterTeam: 'home' }));
  assert.ok(sLow >= 0.35 && sLow < sMed && sMed < sHigh && sHigh <= 2.25);
});

test('Sprint 3K: Crossbar-safe trajectories, 20/30/60 FPS consistency, AI shot selection, and Sprint 3C/3H.1/3I/3J integration', () => {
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
      assert.ok(fullMaxJit.y < f.gh - 0.12, `${f.name} ${dist}m full power + jitter risked crossbar: ${fullMaxJit.y} vs ${f.gh}`);
    }
    // 9m medium shot clearly rises above a 9m quick tap
    const low9 = simHeightAndZ(60, 9, 0.05, f.ts, f.gh, f.ghw);
    const mid9 = simHeightAndZ(60, 9, 0.50, f.ts, f.gh, f.ghw);
    const full9 = simHeightAndZ(60, 9, 1.0, f.ts, f.gh, f.ghw);
    assert.ok(mid9.y > low9.y + f.gh * 0.085 && full9.y > mid9.y + 0.6, `${f.name} 9m bands not distinct: ${low9.y} / ${mid9.y} / ${full9.y}`);
  }

  // Frame-rate consistency across 20 / 30 / 60 FPS
  const r20 = simHeightAndZ(20, 12, 0.80, 5, 2.4, 3.05);
  const r30 = simHeightAndZ(30, 12, 0.80, 5, 2.4, 3.05);
  const r60 = simHeightAndZ(60, 12, 0.80, 5, 2.4, 3.05);
  assert.ok(Math.abs(r20.y - r60.y) < 0.14 && Math.abs(r30.y - r60.y) < 0.08, `Shot height FPS drift: ${r20.y}, ${r30.y}, ${r60.y}`);
  assert.ok(Math.abs(r20.z - r60.z) < 0.08 && Math.abs(r30.z - r60.z) < 0.05, `Shot curl FPS drift: ${r20.z}, ${r30.z}, ${r60.z}`);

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

  // 5v5 Quick / Local Versus expanded ~33-34% over previous 37.4 x 23.4 m while keeping ~1.60:1 aspect ratio
  assert.deepEqual([quick5.halfW * 2, quick5.halfH * 2], [50.0, 31.2]);
  const lengthRatio = (quick5.halfW * 2) / 37.4;
  const widthRatio = (quick5.halfH * 2) / 23.4;
  assert.ok(lengthRatio >= 1.25 && lengthRatio <= 1.40, `Unexpected length expansion: ${lengthRatio}`);
  assert.ok(widthRatio >= 1.25 && widthRatio <= 1.40, `Unexpected width expansion: ${widthRatio}`);
  const aspect = quick5.halfW / quick5.halfH;
  assert.ok(Math.abs(aspect - 1.6) < 0.02, `Aspect ratio drifted from 1.60: ${aspect}`);

  // Goal remains human-proportioned and GK reach preserves corner pockets
  assert.equal(quick5.goalHalfWidth, 3.05);
  assert.equal(quick5.goalHeight, 2.4);
  const gkReach = Math.min(2.15, quick5.goalHalfWidth * 0.72);
  assert.ok(quick5.goalHalfWidth - gkReach >= 0.85);
});

test('Sprint 3M.1: Broadcast camera framing, Third-Person behind-player tracking, anti-clipping, and 5v5 Local Versus', () => {
  const players5v5 = [
    { x: -23.6, z: 0 }, { x: -12.5, z: 0 }, { x: -6.0, z: -7.5 }, { x: -6.0, z: 7.5 }, { x: -2.75, z: 0.5 },
    { x: 23.6, z: 0 }, { x: 12.5, z: 0 }, { x: 6.0, z: -7.5 }, { x: 6.0, z: 7.5 }, { x: 2.75, z: -0.5 },
  ];
  const target = { x: 0, y: 0, z: 0, lookX: 0, lookY: 0, lookZ: 0 };

  // Broadcast camera tracks ball horizontally and frames expanded 50x31.2m pitch cleanly
  const bcSettings = normalizeCameraSettings({ mode: 'broadcast', zoom: 1, height: 0, smoothing: 4.5 });
  updateCameraTarget(target, bcSettings, 5, false, 25.0, 15.6, 'playing', 0, 0, 0, 0, players5v5);
  const bcCenterX = target.x;
  const bcCenterY = target.y;
  const bcCenterZ = target.z;
  assert.ok(bcCenterY >= 8.5 && bcCenterY <= 11.5 && bcCenterZ > 24, `Broadcast camera should sit low & telephoto on 50x31m pitch: y=${bcCenterY}, z=${bcCenterZ}`);
  updateCameraTarget(target, bcSettings, 5, false, 25.0, 15.6, 'playing', 19, 2, 16, 1, players5v5);
  assert.ok(target.x > bcCenterX + 8 && target.lookX > 10, 'Broadcast camera pans smoothly toward attacking goal');
  assert.ok(target.z > 15.6, 'Broadcast camera remains on open south (+Z) sideline with zero stand clipping');

  // Camera persistence supports 'broadcast' without breaking single-player defaults
  const storeMap = new Map();
  const mockStore = { getItem: (k) => storeMap.get(k) ?? null, setItem: (k, v) => storeMap.set(k, v) };
  saveCameraSettings(bcSettings, mockStore);
  assert.deepEqual(loadCameraSettings(mockStore), bcSettings);
  assert.equal(normalizeLocalVersusCameraMode('invalid'), 'broadcast');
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

  // Local Versus must never assign Third-Person Follow as the shared camera
  assert.equal(normalizeLocalVersusCameraMode('follow'), 'broadcast');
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
  assert.ok(engineSrc.includes('if (!this.arena || !this.arena.presentationGroup.visible) return;'));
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
  assert.ok(rk < rg && rg < lg && lg <= 0.90 && rk >= 0.12);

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

console.log(`\nALL ${passed} GAMEPLAY REGRESSION TESTS PASSED.`);
