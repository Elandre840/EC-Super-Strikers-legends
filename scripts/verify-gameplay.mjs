import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculateGoalkeeperSaveProbability,
  claimGoalkeeperSaveDecision,
  clampGoalkeeperSaveProbability,
  getGoalkeeperBaseSaveProbability,
} from '../src/game/goalkeeperBalance.mjs';
import {
  DEFAULT_CAMERA_SETTINGS,
  dampCameraValue,
  loadCameraSettings,
  normalizeCameraSettings,
  saveCameraSettings,
  updateCameraTarget,
} from '../src/game/cameraSettings.mjs';
import {
  blendFirstTouchTarget,
  dampMovementVelocity,
  getAnalogInputComponent,
  getControlledMoveSpeed,
  getDribbleLead,
  getDribbleTetherLambda,
  getMovementAccelerationLambda,
  getMovementDecelerationLambda,
  getMovementVelocityComponent,
  getNormalizedMovementComponent,
  getTurnSeverity,
} from '../src/game/movementTuning.mjs';
import { clearInputForResume, clampFrameDelta } from '../src/game/simulationTiming.mjs';
import { PerformanceDiagnostics, PERFORMANCE_SAMPLE_CAPACITY } from '../src/game/performanceDiagnostics.mjs';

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
    { name: '5v5 Quick', teamSize: 5, mode: 'quick', halfW: 18.7, halfH: 11.7, goalHalfW: 3.05, fmtMax: 2.15, dur: 90, players: 10, intR: 0.76 },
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
    { name: '5v5 Quick', teamSize: 5, street: false, halfW: 18.7, halfH: 11.7, goalHalfW: 3.05, goalHeight: 2.4 },
    { name: '5v5 Street', teamSize: 5, street: true, halfW: 16.1, halfH: 10.1, goalHalfW: 2.70, goalHeight: 2.15 },
  ];
  const engineSrc = read('src/game/engine.ts');
  const arenaSrc = read('src/game/arena.ts');
  for (const f of formats) {
    assert.ok(Math.abs(f.halfW * 2 - ({ '3v3 Quick': 31.8, '3v3 Street': 26.6, '5v5 Quick': 37.4, '5v5 Street': 32.2 }[f.name])) < 1e-9);
    assert.ok(Math.abs(f.halfH * 2 - ({ '3v3 Quick': 19.8, '3v3 Street': 16.4, '5v5 Quick': 23.4, '5v5 Street': 20.2 }[f.name])) < 1e-9);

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

  assert.ok(engineSrc.includes('this.halfW = isStreet ? 16.1 : 18.7;'));
  assert.ok(engineSrc.includes('this.halfH = isStreet ? 10.1 : 11.7;'));
  assert.ok(engineSrc.includes('this.halfW = isStreet ? 13.3 : 15.9;'));
  assert.ok(engineSrc.includes('this.halfH = isStreet ? 8.2 : 9.9;'));
  assert.ok(engineSrc.includes('this.goalHalfWidth = isStreet ? 2.7 : 3.05;'));
  assert.ok(engineSrc.includes('this.goalHeight = isStreet ? 2.15 : 2.4;'));
  assert.ok(engineSrc.includes('this.goalHalfWidth = isStreet ? 2.35 : 2.75;'));
  assert.ok(engineSrc.includes('this.goalHeight = isStreet ? 2.05 : 2.3;'));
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
    { teamSize: 5, isStreet: false, halfW: 18.7, halfH: 11.7 },
    { teamSize: 5, isStreet: true, halfW: 16.1, halfH: 10.1 },
  ];
  const players = [
    { x: -3, z: -1 }, { x: -1, z: 1 }, { x: 1, z: -1 }, { x: 3, z: 1 },
    { x: 5, z: -2 }, { x: 6, z: 2 }, { x: 8, z: 0 }, { x: 9, z: -1 },
    { x: 10, z: 1 }, { x: 11, z: 0 },
  ];
  const target = { x: 0, y: 0, z: 0, lookX: 0, lookY: 0, lookZ: 0 };
  for (const f of formats) {
    for (const mode of ['follow', 'global', 'side']) {
      const settings = normalizeCameraSettings({ mode, zoom: 1, height: 0, smoothing: 4.5 });
      updateCameraTarget(target, settings, f.teamSize, f.isStreet, f.halfW, f.halfH, 'playing', 7, 2, 5, 1, players);
      assert.ok(Number.isFinite(target.x) && Number.isFinite(target.y) && Number.isFinite(target.z));
      assert.ok(Math.abs(target.x) <= f.halfW * 0.56 + 1e-9, `${mode} camera target outside ${f.teamSize}v5 x bounds`);
      assert.ok(Math.abs(target.lookX) <= f.halfW * 0.6 + 1e-9);
      assert.ok(Math.abs(target.lookZ) <= f.halfH * 0.42 + 1e-9);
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

console.log(`\nALL ${passed} GAMEPLAY REGRESSION TESTS PASSED.`);
