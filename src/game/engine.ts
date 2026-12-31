import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  Club,
  Difficulty,
  GameMode,
  HometownWorld,
  LiveHUDState,
  MatchSummary,
  PlayerProfile,
} from '../types';
import { buildQonceArena, ArenaBuild } from './arena';
import { createPlayerRig, PlayerRig } from './playerModel';
import { soundEngine } from './sound';
import { createBallTexture, createContactShadowTexture } from './textures';

export interface EngineCallbacks {
  onHUDUpdate: (hud: LiveHUDState) => void;
  onCommentaryEvent: (event: {
    eventType: string;
    playerName: string;
    detail?: string;
    scoreHome: number;
    scoreAway: number;
    minute: number;
  }) => void;
  onMatchEnd: (summary: MatchSummary) => void;
}

export interface EngineConfig {
  mode: GameMode;
  difficulty: Difficulty;
  homeClub: Club;
  awayClub: Club;
  profile: PlayerProfile;
  world: HometownWorld;
  isTournamentFinal?: boolean;
}

interface SimPlayer {
  id: string;
  name: string;
  team: 'home' | 'away';
  role: 'keeper' | 'defender' | 'striker';
  isHero: boolean;
  x: number;
  z: number;
  vx: number;
  vz: number;
  facing: number;
  homeX: number;
  homeZ: number;
  stamina: number;
  skillTimer: number;
  skillCooldown: number;
  tackleTimer: number;
  tackleCooldown: number;
  stunTimer: number;
  kickAnim: number;
  walkPhase: number;
  rig: PlayerRig;
  speedMult: number;
}

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  color: THREE.Color;
  size: number;
}

export interface InputState {
  moveX: number;
  moveZ: number;
  sprint: boolean;
  shootHeld: boolean;
  passPressed: boolean;
  skillPressed: boolean;
  tacklePressed: boolean;
}

// Reusable scratch math objects (zero GC inside frame loop)
const _v3 = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _goldColor = new THREE.Color('#f2b72c');
const _whiteColor = new THREE.Color('#f6f4ee');
const _sparkRed = new THREE.Color('#ff6b35');
const _turfColor = new THREE.Color('#3ca35c');

export class StreetFootballEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private frameId = 0;
  private disposed = false;

  private callbacks: EngineCallbacks;
  private config: EngineConfig;

  // Pitch dimensions
  private halfW = 13;
  private halfH = 8;
  private goalHalfWidth = 2.45;
  private goalHeight = 2.15;
  private goalDepth = 1.6;
  private ballRadius = 0.23;

  // Arena & entities
  private arena: ArenaBuild | null = null;
  private contactShadowTex: THREE.Texture;
  private ballMesh!: THREE.Mesh;
  private ballShadow!: THREE.Mesh;
  private ballTrailPositions!: Float32Array;
  private ballTrailLine!: THREE.Line;
  private passLine!: THREE.Line;

  // Particle system (pooled via InstancedMesh)
  private particleMesh!: THREE.InstancedMesh;
  private particles: Particle[] = [];
  private maxParticles = 140;

  // Ball state
  private bx = 0;
  private by = 0.23;
  private bz = 0;
  private bvx = 0;
  private bvy = 0;
  private bvz = 0;
  private bSpinY = 0;
  private owner: SimPlayer | null = null;
  private lastTouchPlayer: SimPlayer | null = null;
  private assistCandidate: SimPlayer | null = null;
  private kickLockout = 0;

  // Teams
  private players: SimPlayer[] = [];
  private controlledIdx = 2; // home[2] is user hero initially

  // Match state
  private phase: LiveHUDState['phase'] = 'attract';
  private scoreHome = 0;
  private scoreAway = 0;
  private matchDuration = 90;
  private timeRemaining = 90;
  private phaseTimer = 0;
  private goalScorer = '';
  private goalTeam: 'home' | 'away' | null = null;
  private goalDetail = '';
  private netBulgeLeft = 0;
  private netBulgeRight = 0;
  private hitstopTimer = 0;
  private shakeIntensity = 0;
  private hudThrottle = 0;
  private elapsedTotal = 0;
  private paused = false;

  // Stats tracking
  private playerGoals = 0;
  private playerAssists = 0;
  private playerTricks = 0;
  private playerTackles = 0;
  private shotsOnTarget = 0;
  private homePossessionTicks = 0;
  private totalActiveTicks = 0;
  private trickStreak = 0;
  private lastGoalMinute = 0;

  // Input state
  private keys = new Set<string>();
  public touchInput: InputState = {
    moveX: 0,
    moveZ: 0,
    sprint: false,
    shootHeld: false,
    passPressed: false,
    skillPressed: false,
    tacklePressed: false,
  };
  private shotCharge = 0;
  private wasShootHeld = false;
  private prevTime = 0;
  private crowdAnimTimer = 0;
  private lastWoodworkSound = 0;

  // Bound listeners
  private onResizeBound: () => void;
  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;

  constructor(container: HTMLElement, config: EngineConfig, callbacks: EngineCallbacks) {
    this.container = container;
    this.config = config;
    this.callbacks = callbacks;

    this.isSoftwareGl = (() => {
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#090d16');
    this.scene.fog = new THREE.FogExp2('#090d16', 0.0145);

    this.camera = new THREE.PerspectiveCamera(48, w / Math.max(1, h), 0.2, 220);
    this.camera.position.set(0, 14, 19);
    this.camera.lookAt(0, 0, 0);

    // Mandatory studio/night reflection environment
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Warm/cool night stadium 3-point lighting rig
    const hemi = new THREE.HemisphereLight('#6f92c8', '#1f3320', 0.92);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight('#ffd794', 2.15);
    key.position.set(16, 26, 18);
    key.castShadow = !this.isSoftwareGl;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 4;
    key.shadow.camera.far = 75;
    key.shadow.camera.left = -22;
    key.shadow.camera.right = 22;
    key.shadow.camera.top = 18;
    key.shadow.camera.bottom = -18;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.03;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight('#7ea8ff', 0.85);
    rim.position.set(-18, 14, -18);
    this.scene.add(rim);

    // Warm corner floodlight accent pools
    const p1 = new THREE.PointLight('#ffbf5c', 22, 42, 1.4);
    p1.position.set(-14, 12, -10);
    const p2 = new THREE.PointLight('#ffbf5c', 22, 42, 1.4);
    p2.position.set(14, 12, -10);
    this.scene.add(p1, p2);

    this.contactShadowTex = createContactShadowTexture();
    this.setupBallAndFX();
    this.rebuildMatch(config, true);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind events
    this.onResizeBound = () => this.handleResize();
    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onContextLostBound = (e) => {
      e.preventDefault();
      this.stopLoop();
    };
    this.onContextRestoredBound = () => {
      if (!this.disposed) this.startLoop();
    };

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestoredBound);

    this.prevTime = performance.now();
    this.startLoop();
  }

  private setupBallAndFX() {
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const ballGeo = new THREE.SphereGeometry(this.ballRadius, 24, 20);
    const ballMat = new THREE.MeshStandardMaterial({
      map: createBallTexture(maxAniso),
      roughness: 0.34,
      metalness: 0.08,
    });
    this.ballMesh = new THREE.Mesh(ballGeo, ballMat);
    this.ballMesh.castShadow = true;
    this.ballMesh.position.set(0, this.ballRadius, 0);
    this.scene.add(this.ballMesh);

    const bShadowGeo = new THREE.PlaneGeometry(0.75, 0.75);
    const bShadowMat = new THREE.MeshBasicMaterial({
      map: this.contactShadowTex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.ballShadow = new THREE.Mesh(bShadowGeo, bShadowMat);
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.y = 0.025;
    this.scene.add(this.ballShadow);

    // Ball glowing trail ribbon
    const trailLen = 14;
    this.ballTrailPositions = new Float32Array(trailLen * 3);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(this.ballTrailPositions, 3));
    const trailMat = new THREE.LineBasicMaterial({
      color: '#ffd166',
      transparent: true,
      opacity: 0.7,
    });
    this.ballTrailLine = new THREE.Line(trailGeo, trailMat);
    this.ballTrailLine.frustumCulled = false;
    this.scene.add(this.ballTrailLine);

    // Ground pass target indicator line
    const passGeo = new THREE.BufferGeometry();
    passGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    const passMat = new THREE.LineBasicMaterial({
      color: '#ffe08a',
      transparent: true,
      opacity: 0.45,
    });
    this.passLine = new THREE.Line(passGeo, passMat);
    this.passLine.frustumCulled = false;
    this.scene.add(this.passLine);

    // Pooled instanced particle bursts (goals, tackles, skills, rain splashes)
    const pGeo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    const pMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, this.maxParticles);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.frustumCulled = false;
    for (let i = 0; i < this.maxParticles; i++) {
      _dummy.position.set(0, -20, 0);
      _dummy.scale.setScalar(0.001);
      _dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummy.matrix);
      this.particleMesh.setColorAt(i, _goldColor);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.particleMesh);
  }

  public rebuildMatch(config: EngineConfig, attractMode = false) {
    this.config = config;
    const isStreet = config.mode === 'street';

    this.halfW = isStreet ? 11.2 : 13.4;
    this.halfH = isStreet ? 6.8 : 8.2;
    this.goalHalfWidth = isStreet ? 2.15 : 2.55;
    this.goalHeight = isStreet ? 1.95 : 2.2;
    this.goalDepth = 1.6;
    this.matchDuration = isStreet ? 60 : 90;

    // Clear old arena
    if (this.arena) {
      this.scene.remove(this.arena.group);
      this.arena.dispose();
      this.arena = null;
    }

    // Clear old players
    this.players.forEach((p) => {
      this.scene.remove(p.rig.root);
      p.rig.dispose();
    });
    this.players = [];

    // Build new arena
    this.arena = buildQonceArena({
      halfW: this.halfW,
      halfH: this.halfH,
      goalHalfWidth: this.goalHalfWidth,
      goalHeight: this.goalHeight,
      goalDepth: this.goalDepth,
      isStreetCage: isStreet,
      townName: config.world.town,
      maxAnisotropy: this.renderer.capabilities.getMaxAnisotropy(),
    });
    this.scene.add(this.arena.group);

    // Ensure opposing teams always have readable kit contrast
    const homePrimary = config.homeClub.primaryHex;
    const homeSecondary = config.homeClub.secondaryHex;
    let awayPrimary = config.awayClub.primaryHex;
    let awaySecondary = config.awayClub.secondaryHex;
    if (awayPrimary.toLowerCase() === homePrimary.toLowerCase()) {
      awayPrimary = '#e04f3e';
      awaySecondary = '#f5f5f5';
    }

    const skinPalette = ['#4a2e1e', '#6b442a', '#8c5a37', '#b47b52', '#d2a27d'];
    const randSkin = (idx: number) => skinPalette[idx % skinPalette.length];

    const addPlayer = (
      id: string,
      name: string,
      team: 'home' | 'away',
      role: 'keeper' | 'defender' | 'striker',
      isHero: boolean,
      homeX: number,
      homeZ: number,
      jerseyNumber: number,
      idx: number,
    ) => {
      const rig = createPlayerRig({
        primaryHex: team === 'home' ? homePrimary : awayPrimary,
        secondaryHex: team === 'home' ? homeSecondary : awaySecondary,
        skinTone: isHero ? config.profile.skinTone : randSkin(idx + (team === 'away' ? 2 : 0)),
        hairColor: isHero ? config.profile.hairColor : '#141210',
        bootColor: isHero ? config.profile.bootColor : team === 'home' ? '#f2b72c' : '#e5e7eb',
        jerseyNumber,
        isUserHero: isHero,
        isKeeper: role === 'keeper',
        contactShadowTex: this.contactShadowTex,
      });
      rig.root.position.set(homeX, 0, homeZ);
      this.scene.add(rig.root);

      const styleBonus =
        isHero && config.profile.playStyle === 'Speed Finisher' ? 1.07 : isHero ? 1.03 : 1.0;

      this.players.push({
        id,
        name,
        team,
        role,
        isHero,
        x: homeX,
        z: homeZ,
        vx: 0,
        vz: 0,
        facing: team === 'home' ? Math.PI / 2 : -Math.PI / 2,
        homeX,
        homeZ,
        stamina: 100,
        skillTimer: 0,
        skillCooldown: 0,
        tackleTimer: 0,
        tackleCooldown: 0,
        stunTimer: 0,
        kickAnim: 0,
        walkPhase: Math.random() * Math.PI * 2,
        rig,
        speedMult: styleBonus,
      });
    };

    // Home team (attacks +X)
    const homeMates = config.homeClub.teammates;
    addPlayer('h-gk', homeMates[0] || 'Keeper', 'home', 'keeper', false, -(this.halfW - 1.35), 0, 1, 0);
    addPlayer('h-df', homeMates[1] || 'Mate', 'home', 'defender', false, -4.4, -2.5, 8, 1);
    addPlayer(
      'h-hero',
      config.profile.name || 'You',
      'home',
      'striker',
      true,
      -1.8,
      1.2,
      config.profile.jerseyNumber || 10,
      2,
    );

    // Away team (attacks -X)
    const awayMates = config.awayClub.teammates;
    addPlayer('a-gk', awayMates[0] || 'Rival GK', 'away', 'keeper', false, this.halfW - 1.35, 0, 1, 3);
    addPlayer('a-df', awayMates[1] || 'Rival Def', 'away', 'defender', false, 4.4, 2.4, 4, 4);
    addPlayer('a-st', awayMates[2] || 'Rival ST', 'away', 'striker', false, 2.2, -1.2, 9, 5);

    this.controlledIdx = 2;
    this.scoreHome = 0;
    this.scoreAway = 0;
    this.timeRemaining = this.matchDuration;
    this.playerGoals = 0;
    this.playerAssists = 0;
    this.playerTricks = 0;
    this.playerTackles = 0;
    this.shotsOnTarget = 0;
    this.homePossessionTicks = 0;
    this.totalActiveTicks = 0;
    this.trickStreak = 0;
    this.lastGoalMinute = 0;
    this.shotCharge = 0;
    this.paused = false;

    this.resetKickoff('home');

    if (attractMode) {
      this.phase = 'attract';
    } else {
      this.phase = 'kickoff';
      this.phaseTimer = 1.6;
      soundEngine.unlock();
      soundEngine.whistle('double');
      this.callbacks.onCommentaryEvent({
        eventType: 'kickoff',
        playerName: config.profile.name,
        detail: `${config.homeClub.name} vs ${config.awayClub.name} at ${config.world.stadiumName}`,
        scoreHome: 0,
        scoreAway: 0,
        minute: 1,
      });
    }
    this.pushHUD();
  }

  public startMatch(config?: EngineConfig) {
    soundEngine.unlock();
    this.rebuildMatch(config || this.config, false);
  }

  public returnToAttract() {
    this.paused = false;
    this.phase = 'attract';
    this.resetKickoff('home');
    this.pushHUD();
  }

  public togglePause(): boolean {
    this.paused = !this.paused;
    this.pushHUD();
    return this.paused;
  }

  public setMuted(m: boolean) {
    soundEngine.setMuted(m);
    this.pushHUD();
  }

  public triggerTouchAction(action: 'pass' | 'skill' | 'tackle') {
    soundEngine.unlock();
    if (action === 'pass') this.touchInput.passPressed = true;
    if (action === 'skill') this.touchInput.skillPressed = true;
    if (action === 'tackle') this.touchInput.tacklePressed = true;
  }

  private resetKickoff(kickoffTeam: 'home' | 'away') {
    this.bx = 0;
    this.by = this.ballRadius;
    this.bz = 0;
    this.bvx = 0;
    this.bvy = 0;
    this.bvz = 0;
    this.bSpinY = 0;
    this.owner = null;
    this.lastTouchPlayer = null;
    this.assistCandidate = null;
    this.kickLockout = 0.2;
    this.shotCharge = 0;

    // Reset trail
    for (let i = 0; i < this.ballTrailPositions.length; i += 3) {
      this.ballTrailPositions[i] = 0;
      this.ballTrailPositions[i + 1] = this.ballRadius;
      this.ballTrailPositions[i + 2] = 0;
    }

    this.players.forEach((p) => {
      p.x = p.homeX;
      p.z = p.homeZ;
      if (p.role === 'striker') {
        p.x = p.team === 'home' ? (kickoffTeam === 'home' ? -1.4 : -2.6) : (kickoffTeam === 'away' ? 1.4 : 2.6);
        p.z = p.team === 'home' ? 0.35 : -0.35;
      }
      p.vx = 0;
      p.vz = 0;
      p.stunTimer = 0;
      p.tackleTimer = 0;
      p.skillTimer = 0;
      p.facing = p.team === 'home' ? Math.PI / 2 : -Math.PI / 2;
      p.rig.root.position.set(p.x, 0, p.z);
    });
    this.controlledIdx = 2;
  }

  private handleResize() {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private handleKeyDown(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    soundEngine.unlock();
    if (!this.keys.has(code)) {
      if (code === 'KeyJ' || code === 'KeyZ' || code === 'KeyE') {
        this.touchInput.passPressed = true;
      }
      if (code === 'KeyL' || code === 'KeyC' || code === 'KeyQ') {
        this.touchInput.skillPressed = true;
      }
      if (code === 'KeyP' || code === 'Escape') {
        if (this.phase === 'playing' || this.phase === 'kickoff') {
          this.togglePause();
        }
      }
    }
    this.keys.add(code);
  }

  private handleKeyUp(e: KeyboardEvent) {
    this.keys.delete(e.code);
  }

  private startLoop() {
    const tick = () => {
      if (this.disposed) return;
      const now = performance.now();
      const rawDt = (now - this.prevTime) / 1000;
      this.prevTime = now;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));

      this.update(dt);
      this.renderer.render(this.scene, this.camera);

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.afterDraw(tick);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || !gl.fenceSync) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private stopLoop() {
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
  }

  public dispose() {
    this.disposed = true;
    this.stopLoop();
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestoredBound);

    if (this.arena) this.arena.dispose();
    this.players.forEach((p) => p.rig.dispose());
    this.contactShadowTex.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private spawnParticles(x: number, y: number, z: number, count: number, color: THREE.Color, speed = 5.5, life = 0.7) {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= this.maxParticles) this.particles.shift();
      const angle = Math.random() * Math.PI * 2;
      const spd = (0.35 + Math.random() * 0.85) * speed;
      this.particles.push({
        x,
        y,
        z,
        vx: Math.cos(angle) * spd,
        vy: 1.8 + Math.random() * speed * 0.7,
        vz: Math.sin(angle) * spd,
        life: life * (0.7 + Math.random() * 0.5),
        maxLife: life,
        color: color.clone(),
        size: 0.7 + Math.random() * 1.1,
      });
    }
  }

  private update(dt: number) {
    this.elapsedTotal += dt;
    this.updateRain(dt);
    this.updateParticles(dt);

    // Decay net bulge & camera shake
    this.netBulgeLeft = THREE.MathUtils.damp(this.netBulgeLeft, 0, 5, dt);
    this.netBulgeRight = THREE.MathUtils.damp(this.netBulgeRight, 0, 5, dt);
    if (this.arena) {
      this.arena.leftNet.position.x = -this.halfW - this.goalDepth - this.netBulgeLeft;
      this.arena.rightNet.position.x = this.halfW + this.goalDepth + this.netBulgeRight;
    }
    this.shakeIntensity = THREE.MathUtils.damp(this.shakeIntensity, 0, 8, dt);

    // Attract mode cinematic stadium orbit
    if (this.phase === 'attract') {
      this.updateAttract(dt);
      this.updateCrowd(dt, false);
      return;
    }

    if (this.paused) {
      this.updateCrowd(dt, false);
      return;
    }

    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      return;
    }

    // Phase timers
    if (this.phase === 'kickoff') {
      this.phaseTimer -= dt;
      this.updateCrowd(dt, false);
      this.updateVisuals(dt);
      this.updateCamera(dt);
      if (this.phaseTimer <= 0) {
        this.phase = 'playing';
        this.pushHUD();
      }
      return;
    }

    if (this.phase === 'goal') {
      this.phaseTimer -= dt;
      this.updateBallPhysics(dt);
      this.players.forEach((p) => {
        if (p.team === this.goalTeam) {
          p.walkPhase += dt * 10;
          p.rig.leftArmPivot.rotation.x = THREE.MathUtils.damp(p.rig.leftArmPivot.rotation.x, -2.55, 8, dt);
          p.rig.rightArmPivot.rotation.x = THREE.MathUtils.damp(p.rig.rightArmPivot.rotation.x, -2.55, 8, dt);
          p.rig.body.position.y = Math.abs(Math.sin(p.walkPhase)) * 0.28;
        }
      });
      this.updateCrowd(dt, true);
      this.updateVisuals(dt);
      this.updateCamera(dt);
      if (this.phaseTimer <= 0) {
        if (this.timeRemaining <= 0) {
          this.finishMatch();
        } else {
          const conceding = this.goalTeam === 'home' ? 'away' : 'home';
          this.resetKickoff(conceding);
          this.phase = 'kickoff';
          this.phaseTimer = 1.2;
          soundEngine.whistle('short');
          this.pushHUD();
        }
      }
      return;
    }

    if (this.phase === 'fulltime') {
      this.updateCrowd(dt, this.scoreHome > this.scoreAway);
      this.updateVisuals(dt);
      this.updateCamera(dt);
      return;
    }

    // ACTIVE PLAYING PHASE
    this.timeRemaining = Math.max(0, this.timeRemaining - dt);
    this.kickLockout = Math.max(0, this.kickLockout - dt);
    this.totalActiveTicks++;
    if (this.owner?.team === 'home') this.homePossessionTicks++;

    this.updateUserInput(dt);
    this.updateAI(dt);
    this.updatePlayerMovement(dt);
    this.updateBallPhysics(dt);
    this.updateBallPossession(dt);
    this.updateCrowd(dt, false);
    this.updateVisuals(dt);
    this.updateCamera(dt);

    // Clear edge-triggered inputs
    this.touchInput.passPressed = false;
    this.touchInput.skillPressed = false;
    this.touchInput.tacklePressed = false;

    if (this.timeRemaining <= 0) {
      this.finishMatch();
      return;
    }

    this.hudThrottle += dt;
    if (this.hudThrottle >= 0.08) {
      this.hudThrottle = 0;
      this.pushHUD();
    }
  }

  private updateAttract(dt: number) {
    const t = this.elapsedTotal;
    // Gentle players warmup bobbing
    this.players.forEach((p, idx) => {
      p.walkPhase += dt * 3;
      p.rig.body.position.y = Math.abs(Math.sin(p.walkPhase + idx)) * 0.05;
      p.rig.leftLegPivot.rotation.x = Math.sin(p.walkPhase + idx) * 0.14;
      p.rig.rightLegPivot.rotation.x = -Math.sin(p.walkPhase + idx) * 0.14;
      p.rig.selectionRing.visible = false;
      p.rig.chargeArc.visible = false;
    });
    this.ballMesh.rotation.y += dt * 0.8;
    this.ballMesh.position.set(Math.sin(t * 0.5) * 2.2, this.ballRadius + Math.abs(Math.sin(t * 2.1)) * 0.35, Math.cos(t * 0.4) * 1.1);
    this.ballShadow.position.set(this.ballMesh.position.x, 0.025, this.ballMesh.position.z);

    // Sweeping dramatic stadium orbit
    const radius = 21.5;
    this.camera.position.set(
      Math.sin(t * 0.16) * radius,
      9.2 + Math.sin(t * 0.11) * 1.8,
      Math.cos(t * 0.16) * radius * 0.72 + 4,
    );
    this.camera.lookAt(0, 1.0, -1.2);
  }

  private getMoveVector(): { mx: number; mz: number; sprint: boolean; shootHeld: boolean } {
    let mx = this.touchInput.moveX;
    let mz = this.touchInput.moveZ;

    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mz += 1;

    const mag = Math.hypot(mx, mz);
    if (mag > 1) {
      mx /= mag;
      mz /= mag;
    }

    const sprint =
      this.touchInput.sprint ||
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight');
    const shootHeld =
      this.touchInput.shootHeld ||
      this.keys.has('Space') ||
      this.keys.has('KeyK') ||
      this.keys.has('KeyX');

    return { mx, mz, sprint, shootHeld };
  }

  private updateUserInput(dt: number) {
    const hero = this.players[this.controlledIdx];
    if (!hero || hero.team !== 'home') return;

    const { mx, mz, sprint, shootHeld } = this.getMoveVector();
    const hasBall = this.owner === hero;

    // Movement acceleration
    if (hero.stunTimer <= 0 && hero.tackleTimer <= 0) {
      const baseSpeed = 6.9 * hero.speedMult;
      const isSprinting = sprint && hero.stamina > 6 && (Math.abs(mx) > 0.1 || Math.abs(mz) > 0.1);
      const speed = isSprinting ? baseSpeed * 1.38 : baseSpeed;
      const dribbleSlow = hasBall ? 0.91 : 1.0;

      if (Math.abs(mx) > 0.05 || Math.abs(mz) > 0.05) {
        const tx = mx * speed * dribbleSlow;
        const tz = mz * speed * dribbleSlow;
        hero.vx = THREE.MathUtils.damp(hero.vx, tx, 14, dt);
        hero.vz = THREE.MathUtils.damp(hero.vz, tz, 14, dt);
        const targetFacing = Math.atan2(mx, mz);
        hero.facing = this.dampAngle(hero.facing, targetFacing, 14, dt);

        if (isSprinting) {
          hero.stamina = Math.max(0, hero.stamina - 28 * dt);
        } else {
          hero.stamina = Math.min(100, hero.stamina + 16 * dt);
        }
      } else {
        hero.vx = THREE.MathUtils.damp(hero.vx, 0, 12, dt);
        hero.vz = THREE.MathUtils.damp(hero.vz, 0, 12, dt);
        hero.stamina = Math.min(100, hero.stamina + 24 * dt);
      }
    }

    // Skill move (Roulette / Elastico burst!)
    if (this.touchInput.skillPressed && hero.skillCooldown <= 0 && hero.stunTimer <= 0) {
      const dirX = Math.abs(mx) > 0.1 || Math.abs(mz) > 0.1 ? mx : Math.sin(hero.facing);
      const dirZ = Math.abs(mx) > 0.1 || Math.abs(mz) > 0.1 ? mz : Math.cos(hero.facing);
      hero.vx = dirX * 13.5;
      hero.vz = dirZ * 13.5;
      hero.skillTimer = 0.34;
      hero.skillCooldown = 1.65;
      hero.stamina = Math.max(0, hero.stamina - 16);
      soundEngine.skill();
      this.spawnParticles(hero.x, 0.3, hero.z, 12, _goldColor, 4.2, 0.45);
      if (hasBall) {
        this.playerTricks++;
        this.trickStreak++;
        if (this.trickStreak === 2 || this.trickStreak === 4) {
          this.fireCommentary('skill', hero.name, `Pulled off ${this.trickStreak} electric street skills`);
        }
      }
    }

    // PASS / SWITCH
    if (this.touchInput.passPressed) {
      if (hasBall) {
        this.performPass(hero, mx, mz);
      } else {
        this.switchToClosestHomePlayer();
      }
    }

    // SHOOT (charge while held, fire on release!) OR TACKLE (when defending)
    if (hasBall) {
      if (shootHeld) {
        this.shotCharge = Math.min(1, this.shotCharge + dt * 1.45);
      } else if (this.wasShootHeld && this.shotCharge > 0.05) {
        this.performShot(hero, this.shotCharge, mx, mz);
        this.shotCharge = 0;
      }
    } else {
      this.shotCharge = 0;
      if ((shootHeld && !this.wasShootHeld) || this.touchInput.tacklePressed) {
        this.performTackle(hero, mx, mz);
      }
    }
    this.wasShootHeld = shootHeld;
  }

  private performPass(passer: SimPlayer, mx: number, mz: number) {
    const mates = this.players.filter((p) => p.team === passer.team && p !== passer && p.role !== 'keeper');
    let target = mates[0] || this.players.find((p) => p.team === passer.team && p !== passer)!;

    // Pick best teammate in aim direction
    if (mates.length > 0 && (Math.abs(mx) > 0.1 || Math.abs(mz) > 0.1)) {
      let bestScore = -999;
      mates.forEach((m) => {
        const dx = m.x - passer.x;
        const dz = m.z - passer.z;
        const dist = Math.hypot(dx, dz) || 1;
        const dot = (dx * mx + dz * mz) / dist;
        if (dot > bestScore) {
          bestScore = dot;
          target = m;
        }
      });
    }

    const dx = target.x + target.vx * 0.25 - this.bx;
    const dz = target.z + target.vz * 0.25 - this.bz;
    const dist = Math.hypot(dx, dz) || 1;
    const speed = Math.min(17.5, Math.max(10.5, dist * 1.55));
    this.owner = null;
    this.assistCandidate = passer;
    this.lastTouchPlayer = passer;
    this.kickLockout = 0.22;
    this.bvx = (dx / dist) * speed;
    this.bvz = (dz / dist) * speed;
    this.bvy = 1.1;
    this.bSpinY = 0;
    passer.kickAnim = 0.26;
    soundEngine.pass();

    if (passer.team === 'home' && target.role !== 'keeper') {
      this.controlledIdx = this.players.indexOf(target);
    }
  }

  private performShot(shooter: SimPlayer, charge: number, mx: number, mz: number) {
    const goalX = shooter.team === 'home' ? this.halfW : -this.halfW;
    // Smart aim into corners based on Z input
    let targetZ = 0;
    if (Math.abs(mz) > 0.18) {
      targetZ = Math.sign(mz) * (this.goalHalfWidth * 0.72);
    } else {
      // Aim opposite the opposing keeper slightly!
      const oppKeeper = this.players.find((p) => p.team !== shooter.team && p.role === 'keeper');
      if (oppKeeper) {
        targetZ = oppKeeper.z > 0 ? -(this.goalHalfWidth * 0.62) : this.goalHalfWidth * 0.62;
      }
    }

    const dx = goalX - this.bx;
    const dz = targetZ - this.bz;
    const dist = Math.hypot(dx, dz) || 1;

    // Power curve: rocket at high charge!
    const power = 14.5 + charge * 15.5;
    const loft = 2.0 + charge * 4.4;

    this.owner = null;
    this.lastTouchPlayer = shooter;
    this.kickLockout = 0.26;
    this.bvx = (dx / dist) * power;
    this.bvz = (dz / dist) * power;
    this.bvy = loft;
    // Satisfying Magnus curve spin on charged strikes
    this.bSpinY = (mx * 0.1 + (targetZ > 0 ? -1 : 1) * charge * 4.2) * (shooter.team === 'home' ? 1 : -1);
    shooter.kickAnim = 0.34;
    shooter.facing = Math.atan2(dx, dz);

    if (shooter.team === 'home') {
      this.shotsOnTarget++;
    }

    soundEngine.kick(0.5 + charge * 0.5);
    this.spawnParticles(this.bx, this.by, this.bz, 10, charge > 0.65 ? _sparkRed : _goldColor, 4.8, 0.35);
    if (charge > 0.65) {
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.28);
    }
  }

  private performTackle(player: SimPlayer, mx: number, mz: number) {
    if (player.tackleCooldown > 0 || player.stunTimer > 0) return;
    let dx = mx;
    let dz = mz;
    if (Math.hypot(dx, dz) < 0.1) {
      dx = this.bx - player.x;
      dz = this.bz - player.z;
    }
    const len = Math.hypot(dx, dz) || 1;
    player.vx = (dx / len) * 13.8;
    player.vz = (dz / len) * 13.8;
    player.facing = Math.atan2(dx, dz);
    player.tackleTimer = 0.32;
    player.tackleCooldown = 1.05;
    player.stamina = Math.max(0, player.stamina - 14);
    soundEngine.tackle();
    this.spawnParticles(player.x, 0.15, player.z, 8, _turfColor, 3.6, 0.42);
  }

  private switchToClosestHomePlayer() {
    let bestIdx = this.controlledIdx;
    let bestDist = Infinity;
    this.players.forEach((p, i) => {
      if (p.team === 'home' && p.role !== 'keeper' && i !== this.controlledIdx) {
        const d = Math.hypot(p.x - this.bx, p.z - this.bz);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
    });
    this.controlledIdx = bestIdx;
  }

  private updateAI(dt: number) {
    const diffMult =
      this.config.difficulty === 'rookie'
        ? 0.78
        : this.config.difficulty === 'legend'
          ? 1.12
          : 0.95;

    this.players.forEach((p, i) => {
      if (p.team === 'home' && i === this.controlledIdx) return;
      if (p.stunTimer > 0 || p.tackleTimer > 0) return;

      const attackDir = p.team === 'home' ? 1 : -1;
      const oppGoalX = attackDir * this.halfW;
      const ownGoalX = -attackDir * this.halfW;

      let targetX = p.homeX;
      let targetZ = p.homeZ;
      let speed = (p.team === 'away' ? 5.65 * diffMult : 6.1) * p.speedMult;

      if (p.role === 'keeper') {
        // Track ball angle smoothly inside the goalmouth!
        targetX = ownGoalX + attackDir * 1.25;
        targetZ = THREE.MathUtils.clamp(this.bz * 0.72, -this.goalHalfWidth + 0.45, this.goalHalfWidth - 0.45);
        speed = p.team === 'away' ? 6.4 * diffMult : 6.7;

        // If keeper holds ball, distribute quickly
        if (this.owner === p) {
          this.performPass(p, attackDir, 0);
          return;
        }

        // Reflex dive on fast incoming shots
        const shotIncoming =
          (p.team === 'away' && this.bvx > 6 && this.bx > this.halfW - 6) ||
          (p.team === 'home' && this.bvx < -6 && this.bx < -(this.halfW - 6));
        if (shotIncoming && Math.abs(this.bz - p.z) < 2.1 && Math.abs(this.bx - p.x) < 2.2 && this.by < this.goalHeight) {
          const saveProb = p.team === 'away' ? 0.56 * diffMult : 0.65;
          if (Math.random() < saveProb * dt * 10) {
            this.bvx = -this.bvx * 0.55;
            this.bvz += (p.z - this.bz) * 3.5;
            this.bvy = 2.1;
            this.kickLockout = 0.25;
            soundEngine.save();
            this.spawnParticles(this.bx, this.by, this.bz, 10, _whiteColor, 4.5, 0.4);
            this.fireCommentary('save', p.name, 'Acrobatic fingertip stop');
          }
        }
      } else if (this.owner === p) {
        // AI player dribbling toward opponent goal
        const distToGoal = Math.hypot(oppGoalX - p.x, 0 - p.z);
        targetX = oppGoalX - attackDir * 2.2;
        targetZ = THREE.MathUtils.clamp(p.z * 0.4, -2.0, 2.0);
        speed *= 0.9;

        // Shoot when in range!
        if (distToGoal < 9.2 && Math.random() < dt * (p.team === 'away' ? 1.5 * diffMult : 0.9)) {
          this.performShot(p, 0.45 + Math.random() * 0.42, attackDir, Math.random() * 2 - 1);
          return;
        }
        // Pass if pressured
        const nearestOpp = this.findNearestOpponent(p);
        if (nearestOpp && Math.hypot(nearestOpp.x - p.x, nearestOpp.z - p.z) < 2.1 && Math.random() < dt * 2.4) {
          this.performPass(p, attackDir, 0);
          return;
        }
      } else if (this.owner?.team === p.team) {
        // Team has ball: support run forward into space!
        targetX = THREE.MathUtils.clamp(this.bx + attackDir * 3.4, -this.halfW + 3, this.halfW - 2.5);
        targetZ = this.bz > 0 ? -Math.min(this.halfH - 2, 3.3) : Math.min(this.halfH - 2, 3.3);
      } else {
        // Defend / chase ball
        const isStriker = p.role === 'striker';
        const distBall = Math.hypot(this.bx - p.x, this.bz - p.z);
        if (isStriker || distBall < 5.5) {
          targetX = this.bx;
          targetZ = this.bz;
          // Lunge tackle chance for rival
          if (
            this.owner &&
            this.owner.team !== p.team &&
            distBall < 1.9 &&
            this.owner.skillTimer <= 0 &&
            Math.random() < dt * 1.45 * diffMult
          ) {
            this.performTackle(p, this.bx - p.x, this.bz - p.z);
            return;
          }
        } else {
          // Hold defensive lane halfway between ball and own goal
          targetX = (this.bx + ownGoalX) * 0.48;
          targetZ = this.bz * 0.65;
        }
      }

      const dx = targetX - p.x;
      const dz = targetZ - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.25) {
        p.vx = THREE.MathUtils.damp(p.vx, (dx / dist) * speed, 10, dt);
        p.vz = THREE.MathUtils.damp(p.vz, (dz / dist) * speed, 10, dt);
        p.facing = this.dampAngle(p.facing, Math.atan2(dx, dz), 11, dt);
      } else {
        p.vx = THREE.MathUtils.damp(p.vx, 0, 10, dt);
        p.vz = THREE.MathUtils.damp(p.vz, 0, 10, dt);
      }
    });
  }

  private findNearestOpponent(p: SimPlayer): SimPlayer | null {
    let best: SimPlayer | null = null;
    let dBest = Infinity;
    this.players.forEach((other) => {
      if (other.team !== p.team) {
        const d = Math.hypot(other.x - p.x, other.z - p.z);
        if (d < dBest) {
          dBest = d;
          best = other;
        }
      }
    });
    return best;
  }

  private updatePlayerMovement(dt: number) {
    this.players.forEach((p) => {
      p.skillTimer = Math.max(0, p.skillTimer - dt);
      p.skillCooldown = Math.max(0, p.skillCooldown - dt);
      p.tackleTimer = Math.max(0, p.tackleTimer - dt);
      p.tackleCooldown = Math.max(0, p.tackleCooldown - dt);
      p.stunTimer = Math.max(0, p.stunTimer - dt);
      p.kickAnim = Math.max(0, p.kickAnim - dt);

      if (p.tackleTimer > 0) {
        p.vx = THREE.MathUtils.damp(p.vx, 0, 5.5, dt);
        p.vz = THREE.MathUtils.damp(p.vz, 0, 5.5, dt);
      }

      p.x += p.vx * dt;
      p.z += p.vz * dt;

      // Soft player-player separation so they never stack
      this.players.forEach((q) => {
        if (q === p) return;
        const dx = p.x - q.x;
        const dz = p.z - q.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.001 && d < 0.85) {
          const push = (0.85 - d) * 0.5;
          p.x += (dx / d) * push;
          p.z += (dz / d) * push;
        }
      });

      // Keep inside stadium bounds
      p.x = THREE.MathUtils.clamp(p.x, -this.halfW + 0.45, this.halfW - 0.45);
      p.z = THREE.MathUtils.clamp(p.z, -this.halfH + 0.45, this.halfH - 0.45);
    });
  }

  private updateBallPossession(dt: number) {
    // Check tackling steals
    this.players.forEach((tackler) => {
      if (tackler.tackleTimer <= 0) return;
      if (this.owner && this.owner.team !== tackler.team && this.owner.skillTimer <= 0) {
        const d = Math.hypot(tackler.x - this.owner.x, tackler.z - this.owner.z);
        if (d < 1.32) {
          const victim = this.owner;
          victim.stunTimer = 0.55;
          this.owner = tackler;
          this.lastTouchPlayer = tackler;
          this.kickLockout = 0.35;
          this.hitstopTimer = 0.035;
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.22);
          this.spawnParticles(this.bx, 0.25, this.bz, 14, _goldColor, 5.2, 0.5);
          if (tackler.team === 'home') {
            this.playerTackles++;
            this.controlledIdx = this.players.indexOf(tackler);
          } else {
            this.trickStreak = 0;
          }
        }
      }
    });

    // If ball is owned, stick smoothly in front of player's boots
    if (this.owner) {
      const o = this.owner;
      const lead = 0.52;
      const tx = o.x + Math.sin(o.facing) * lead;
      const tz = o.z + Math.cos(o.facing) * lead;
      this.bx = THREE.MathUtils.damp(this.bx, tx, 20, dt);
      this.bz = THREE.MathUtils.damp(this.bz, tz, 20, dt);
      this.by = THREE.MathUtils.damp(this.by, this.ballRadius, 18, dt);
      this.bvx = o.vx;
      this.bvz = o.vz;
      this.bvy = 0;
      this.bSpinY *= 0.85;
      return;
    }

    if (this.kickLockout > 0) return;

    // Loose ball pickup
    let closest: SimPlayer | null = null;
    let bestD = 0.92;
    this.players.forEach((p) => {
      if (p.stunTimer > 0) return;
      if (this.by > 1.35 && p.role !== 'keeper') return;
      const d = Math.hypot(p.x - this.bx, p.z - this.bz);
      if (d < bestD) {
        bestD = d;
        closest = p;
      }
    });

    if (closest) {
      const picked = closest as SimPlayer;
      this.owner = picked;
      this.lastTouchPlayer = picked;
      if (picked.team === 'home' && picked.role !== 'keeper') {
        this.controlledIdx = this.players.indexOf(picked);
      }
    }
  }

  private updateBallPhysics(dt: number) {
    if (this.owner) return;

    // Magnus curve force from spin!
    if (Math.abs(this.bSpinY) > 0.05) {
      const spd = Math.hypot(this.bvx, this.bvz);
      if (spd > 2) {
        const perpX = -this.bvz / spd;
        const perpZ = this.bvx / spd;
        this.bvx += perpX * this.bSpinY * dt * 2.1;
        this.bvz += perpZ * this.bSpinY * dt * 2.1;
      }
      this.bSpinY *= Math.pow(0.45, dt);
    }

    // Gravity
    this.bvy -= 17.5 * dt;

    // Integrate
    this.bx += this.bvx * dt;
    this.by += this.bvy * dt;
    this.bz += this.bvz * dt;

    // Ground collision & bounce
    if (this.by < this.ballRadius) {
      this.by = this.ballRadius;
      if (this.bvy < -1.8) {
        this.bvy = -this.bvy * 0.56;
      } else {
        this.bvy = 0;
      }
      // Wet pitch turf drag (slightly slicker in Street Kings!)
      const drag = this.config.mode === 'street' ? 0.52 : 0.44;
      this.bvx *= Math.pow(drag, dt);
      this.bvz *= Math.pow(drag, dt);
    } else {
      // Air resistance
      this.bvx *= Math.pow(0.84, dt);
      this.bvz *= Math.pow(0.84, dt);
    }

    // Sideline rebound walls
    const wallRestitution = this.config.mode === 'street' ? 0.86 : 0.68;
    if (this.bz < -this.halfH + this.ballRadius) {
      this.bz = -this.halfH + this.ballRadius;
      this.bvz = Math.abs(this.bvz) * wallRestitution;
      soundEngine.wallBounce();
      this.spawnParticles(this.bx, this.by, this.bz, 4, _goldColor, 2.5, 0.25);
    } else if (this.bz > this.halfH - this.ballRadius) {
      this.bz = this.halfH - this.ballRadius;
      this.bvz = -Math.abs(this.bvz) * wallRestitution;
      soundEngine.wallBounce();
      this.spawnParticles(this.bx, this.by, this.bz, 4, _goldColor, 2.5, 0.25);
    }

    // Goalmouth check vs end-wall rebound
    const insideMouthZ = Math.abs(this.bz) < this.goalHalfWidth - 0.08;
    const insideMouthY = this.by < this.goalHeight - 0.08;

    // Goal posts clang deflection!
    if (Math.abs(Math.abs(this.bx) - this.halfW) < 0.32) {
      const distPost = Math.min(
        Math.abs(Math.abs(this.bz) - this.goalHalfWidth),
      );
      if (distPost < 0.24 && this.by < this.goalHeight + 0.1) {
        this.bvx = -this.bvx * 0.72;
        this.bvz += (this.bz > 0 ? -1 : 1) * 2.5;
        if (performance.now() - this.lastWoodworkSound > 260) {
          soundEngine.postClang();
          this.lastWoodworkSound = performance.now();
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.35);
          this.spawnParticles(this.bx, this.by, this.bz, 16, _whiteColor, 6.5, 0.5);
          this.fireCommentary('post', this.lastTouchPlayer?.name || 'Striker', 'Rattled the upright!');
        }
      } else if (insideMouthZ && Math.abs(this.by - this.goalHeight) < 0.22 && this.bvy > -4) {
        this.bvx = -this.bvx * 0.68;
        this.bvy = Math.abs(this.bvy) * 0.5 + 1.5;
        if (performance.now() - this.lastWoodworkSound > 260) {
          soundEngine.postClang();
          this.lastWoodworkSound = performance.now();
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.35);
          this.fireCommentary('post', this.lastTouchPlayer?.name || 'Striker', 'Off the crossbar!');
        }
      }
    }

    // Score detection!
    if (this.phase === 'playing') {
      if (this.bx > this.halfW + this.ballRadius * 0.6 && insideMouthZ && insideMouthY) {
        this.registerGoal('home');
        return;
      }
      if (this.bx < -this.halfW - this.ballRadius * 0.6 && insideMouthZ && insideMouthY) {
        this.registerGoal('away');
        return;
      }
    }

    // Goal net containment after goal
    if (this.phase === 'goal') {
      if (this.bx > this.halfW + this.goalDepth - this.ballRadius) {
        this.bx = this.halfW + this.goalDepth - this.ballRadius;
        this.bvx *= -0.18;
        this.netBulgeRight = Math.min(0.65, this.netBulgeRight + 0.38);
      }
      if (this.bx < -(this.halfW + this.goalDepth - this.ballRadius)) {
        this.bx = -(this.halfW + this.goalDepth - this.ballRadius);
        this.bvx *= -0.18;
        this.netBulgeLeft = Math.min(0.65, this.netBulgeLeft + 0.38);
      }
      this.bz = THREE.MathUtils.clamp(this.bz, -this.goalHalfWidth + 0.25, this.goalHalfWidth - 0.25);
      return;
    }

    // End walls (rebound!) outside the goalmouth
    if (!insideMouthZ || !insideMouthY) {
      if (this.bx > this.halfW - this.ballRadius) {
        this.bx = this.halfW - this.ballRadius;
        this.bvx = -Math.abs(this.bvx) * wallRestitution;
        soundEngine.wallBounce();
      } else if (this.bx < -this.halfW + this.ballRadius) {
        this.bx = -this.halfW + this.ballRadius;
        this.bvx = Math.abs(this.bvx) * wallRestitution;
        soundEngine.wallBounce();
      }
    }
  }

  private registerGoal(scoringTeam: 'home' | 'away') {
    this.phase = 'goal';
    this.phaseTimer = 2.4;
    this.goalTeam = scoringTeam;
    if (scoringTeam === 'home') {
      this.scoreHome++;
      this.netBulgeRight = 0.55;
      if (this.lastTouchPlayer?.isHero) {
        this.playerGoals++;
      } else if (this.assistCandidate?.isHero) {
        this.playerAssists++;
      }
      this.goalScorer = this.lastTouchPlayer?.team === 'home' ? this.lastTouchPlayer.name : this.config.profile.name;
      this.goalDetail = this.trickStreak > 0 ? 'Street skill combo finish!' : 'Thunderbolt under the lights!';
    } else {
      this.scoreAway++;
      this.netBulgeLeft = 0.55;
      this.goalScorer = this.lastTouchPlayer?.team === 'away' ? this.lastTouchPlayer.name : this.config.awayClub.shortName;
      this.goalDetail = `${this.config.awayClub.name} strike back`;
      this.trickStreak = 0;
    }

    this.lastGoalMinute = Math.min(
      90,
      Math.max(1, Math.round(((this.matchDuration - this.timeRemaining) / this.matchDuration) * 90)),
    );

    this.hitstopTimer = 0.055;
    this.shakeIntensity = 0.65;
    soundEngine.crowdGoalRoar();
    soundEngine.whistle('short');

    // Huge golden celebration burst!
    const gx = scoringTeam === 'home' ? this.halfW : -this.halfW;
    this.spawnParticles(gx, 1.4, this.bz, 45, _goldColor, 9.5, 1.35);
    this.spawnParticles(gx, 1.8, this.bz, 25, _sparkRed, 7.5, 1.15);

    this.fireCommentary(
      'goal',
      this.goalScorer,
      this.goalDetail,
    );
    this.pushHUD();
  }

  private fireCommentary(eventType: string, playerName: string, detail?: string) {
    const minute = Math.min(
      90,
      Math.max(1, Math.round(((this.matchDuration - this.timeRemaining) / this.matchDuration) * 90)),
    );
    this.callbacks.onCommentaryEvent({
      eventType,
      playerName,
      detail,
      scoreHome: this.scoreHome,
      scoreAway: this.scoreAway,
      minute,
    });
  }

  private finishMatch() {
    this.phase = 'fulltime';
    soundEngine.whistle('fulltime');

    const won = this.scoreHome > this.scoreAway;
    const draw = this.scoreHome === this.scoreAway;
    const isStreet = this.config.mode === 'street';
    const isCupFinal = Boolean(this.config.isTournamentFinal);

    const breakdown: { label: string; points: number }[] = [
      { label: 'Match Completed', points: 60 },
    ];
    if (won) breakdown.push({ label: 'Victory Bonus', points: 140 });
    else if (draw) breakdown.push({ label: 'Hard-Fought Draw', points: 65 });
    if (this.playerGoals > 0) breakdown.push({ label: `${this.playerGoals} Goal${this.playerGoals > 1 ? 's' : ''}`, points: this.playerGoals * 75 });
    if (this.playerAssists > 0) breakdown.push({ label: `${this.playerAssists} Assist${this.playerAssists > 1 ? 's' : ''}`, points: this.playerAssists * 45 });
    if (this.playerTricks > 0) breakdown.push({ label: `${this.playerTricks} Street Skills`, points: this.playerTricks * (isStreet ? 35 : 20) });
    if (this.playerTackles > 0) breakdown.push({ label: `${this.playerTackles} Clean Tackles`, points: this.playerTackles * 20 });
    if (isStreet) breakdown.push({ label: 'Street Kings Cage Multiplier', points: 60 });
    if (won && isCupFinal) breakdown.push({ label: 'Community Cup Champion', points: 320 });

    const respectEarned = breakdown.reduce((sum, item) => sum + item.points, 0);
    const possessionPct = this.totalActiveTicks > 0
      ? Math.round((this.homePossessionTicks / this.totalActiveTicks) * 100)
      : 50;

    this.callbacks.onCommentaryEvent({
      eventType: 'fulltime',
      playerName: this.config.profile.name,
      detail: won ? `${this.config.homeClub.name} take the night!` : 'What a battle under the lights!',
      scoreHome: this.scoreHome,
      scoreAway: this.scoreAway,
      minute: 90,
    });

    this.callbacks.onMatchEnd({
      mode: this.config.mode,
      homeClub: this.config.homeClub,
      awayClub: this.config.awayClub,
      scoreHome: this.scoreHome,
      scoreAway: this.scoreAway,
      playerGoals: this.playerGoals,
      playerAssists: this.playerAssists,
      playerTricks: this.playerTricks,
      playerTackles: this.playerTackles,
      shotsOnTarget: this.shotsOnTarget,
      possessionPct,
      respectEarned,
      respectBreakdown: breakdown,
      won,
      draw,
      isTournamentFinal: isCupFinal,
      wonCup: won && isCupFinal,
      lastGoalMinute: this.lastGoalMinute,
    });
    this.pushHUD();
  }

  private updateVisuals(dt: number) {
    // Update players
    this.players.forEach((p, idx) => {
      p.rig.root.position.set(p.x, 0, p.z);
      p.rig.root.rotation.y = p.facing;

      const speed = Math.hypot(p.vx, p.vz);
      if (p.skillTimer > 0) {
        // Dramatic roulette spin!
        p.rig.body.rotation.y += dt * 19;
        p.rig.body.position.y = Math.sin((p.skillTimer / 0.34) * Math.PI) * 0.25;
      } else {
        p.rig.body.rotation.y = THREE.MathUtils.damp(p.rig.body.rotation.y, 0, 14, dt);
        p.rig.body.position.y = 0;
      }

      if (p.tackleTimer > 0) {
        p.rig.body.rotation.x = THREE.MathUtils.damp(p.rig.body.rotation.x, -0.78, 16, dt);
        p.rig.leftLegPivot.rotation.x = 1.1;
        p.rig.rightLegPivot.rotation.x = -0.35;
      } else {
        p.rig.body.rotation.x = THREE.MathUtils.damp(p.rig.body.rotation.x, speed * 0.025, 10, dt);
        if (speed > 0.35) {
          p.walkPhase += dt * (4.5 + speed * 1.45);
          const swing = Math.min(0.92, speed * 0.11);
          p.rig.leftLegPivot.rotation.x = Math.sin(p.walkPhase) * swing;
          p.rig.rightLegPivot.rotation.x = -Math.sin(p.walkPhase) * swing;
          p.rig.leftArmPivot.rotation.x = -Math.sin(p.walkPhase) * swing * 0.75;
          p.rig.rightArmPivot.rotation.x = Math.sin(p.walkPhase) * swing * 0.75;
        } else {
          p.rig.leftLegPivot.rotation.x = THREE.MathUtils.damp(p.rig.leftLegPivot.rotation.x, 0, 10, dt);
          p.rig.rightLegPivot.rotation.x = THREE.MathUtils.damp(p.rig.rightLegPivot.rotation.x, 0, 10, dt);
          p.rig.leftArmPivot.rotation.x = THREE.MathUtils.damp(p.rig.leftArmPivot.rotation.x, 0, 10, dt);
          p.rig.rightArmPivot.rotation.x = THREE.MathUtils.damp(p.rig.rightArmPivot.rotation.x, 0, 10, dt);
        }
      }

      if (p.kickAnim > 0) {
        p.rig.rightLegPivot.rotation.x = -1.15;
      }

      const isControlled = p.team === 'home' && idx === this.controlledIdx && this.phase === 'playing';
      p.rig.selectionRing.visible = isControlled;
      (p.rig.selectionRing.material as THREE.MeshBasicMaterial).opacity = isControlled ? 0.82 : 0;

      const showCharge = isControlled && this.shotCharge > 0.04;
      p.rig.chargeArc.visible = showCharge;
      if (showCharge) {
        const mat = p.rig.chargeArc.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.85;
        mat.color.setHex(this.shotCharge > 0.65 ? 0xff4d4d : 0xf2b72c);
        p.rig.chargeArc.scale.setScalar(0.85 + this.shotCharge * 0.65);
      }
    });

    // Update ball mesh + spin
    this.ballMesh.position.set(this.bx, this.by, this.bz);
    this.ballMesh.rotation.z -= this.bvx * dt * 2.2;
    this.ballMesh.rotation.x += this.bvz * dt * 2.2;
    this.ballShadow.position.set(this.bx, 0.025, this.bz);
    const heightScale = Math.max(0.45, 1 - this.by * 0.14);
    this.ballShadow.scale.setScalar(heightScale);

    // Update ball trail
    const trail = this.ballTrailPositions;
    for (let i = trail.length - 3; i >= 3; i -= 3) {
      trail[i] = trail[i - 3];
      trail[i + 1] = trail[i - 2];
      trail[i + 2] = trail[i - 1];
    }
    trail[0] = this.bx;
    trail[1] = this.by;
    trail[2] = this.bz;
    const ballSpeed = Math.hypot(this.bvx, this.bvz);
    (this.ballTrailLine.material as THREE.LineBasicMaterial).opacity = Math.min(0.8, Math.max(0, (ballSpeed - 9) / 14));
    this.ballTrailLine.geometry.attributes.position.needsUpdate = true;

    // Update pass aim line
    const hero = this.players[this.controlledIdx];
    if (this.phase === 'playing' && hero && this.owner === hero) {
      const mates = this.players.filter((p) => p.team === 'home' && p !== hero && p.role !== 'keeper');
      if (mates.length > 0) {
        const pos = this.passLine.geometry.attributes.position as THREE.BufferAttribute;
        pos.setXYZ(0, hero.x, 0.06, hero.z);
        pos.setXYZ(1, mates[0].x, 0.06, mates[0].z);
        pos.needsUpdate = true;
        this.passLine.visible = true;
      } else {
        this.passLine.visible = false;
      }
    } else {
      this.passLine.visible = false;
    }
  }

  private updateCamera(dt: number) {
    let targetX = THREE.MathUtils.clamp(this.bx * 0.62, -6.5, 6.5);
    let targetY = this.config.mode === 'street' ? 11.2 : 12.6;
    let targetZ = THREE.MathUtils.clamp(this.bz * 0.45 + 15.8, 12.5, 20.5);

    if (this.phase === 'goal') {
      targetX = this.bx * 0.72;
      targetY = 8.4;
      targetZ = this.bz * 0.4 + 11.5;
    }

    const sx = (Math.random() - 0.5) * this.shakeIntensity;
    const sy = (Math.random() - 0.5) * this.shakeIntensity;

    this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, targetX, 4.5, dt) + sx;
    this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, targetY, 4.5, dt) + sy;
    this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, targetZ, 4.5, dt);

    _v3.set(
      THREE.MathUtils.clamp(this.bx * 0.55, -7.2, 7.2),
      0.7,
      THREE.MathUtils.clamp(this.bz * 0.42, -3.5, 3.5),
    );
    this.camera.lookAt(_v3);
  }

  private updateCrowd(dt: number, excited: boolean) {
    if (!this.arena) return;
    this.crowdAnimTimer += dt * (excited ? 9.5 : 2.1);
    const { crowdMesh, crowdBasePositions, crowdCount } = this.arena;
    const amp = excited ? 0.42 : 0.05;
    for (let i = 0; i < crowdCount; i++) {
      const bx = crowdBasePositions[i * 3];
      const by = crowdBasePositions[i * 3 + 1];
      const bz = crowdBasePositions[i * 3 + 2];
      const jump = Math.abs(Math.sin(this.crowdAnimTimer + i * 0.45)) * amp;
      _dummy.position.set(bx, by + jump, bz);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      crowdMesh.setMatrixAt(i, _dummy.matrix);
    }
    crowdMesh.instanceMatrix.needsUpdate = true;
  }

  private updateRain(dt: number) {
    if (!this.arena) return;
    const attr = this.arena.rainPoints.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < attr.count; i++) {
      let y = attr.getY(i) - dt * 11.5;
      if (y < 0) y = 13.5 + Math.random() * 2;
      attr.setY(i, y);
    }
    attr.needsUpdate = true;
  }

  private updateParticles(dt: number) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.vy -= 12 * dt;
      pt.x += pt.vx * dt;
      pt.y = Math.max(0.05, pt.y + pt.vy * dt);
      pt.z += pt.vz * dt;
    }

    for (let i = 0; i < this.maxParticles; i++) {
      if (i < this.particles.length) {
        const pt = this.particles[i];
        const s = (pt.life / pt.maxLife) * pt.size;
        _dummy.position.set(pt.x, pt.y, pt.z);
        _dummy.rotation.set(pt.life * 6, pt.life * 4, 0);
        _dummy.scale.setScalar(s);
        _dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, _dummy.matrix);
        this.particleMesh.setColorAt(i, pt.color);
      } else {
        _dummy.position.set(0, -30, 0);
        _dummy.scale.setScalar(0.001);
        _dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, _dummy.matrix);
      }
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
  }

  private dampAngle(a: number, b: number, lambda: number, dt: number): number {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * (1 - Math.exp(-lambda * dt));
  }

  private pushHUD() {
    const hero = this.players[this.controlledIdx];
    this.callbacks.onHUDUpdate({
      phase: this.phase,
      scoreHome: this.scoreHome,
      scoreAway: this.scoreAway,
      timeRemaining: this.timeRemaining,
      matchDuration: this.matchDuration,
      stamina: hero ? Math.round(hero.stamina) : 100,
      shotCharge: this.shotCharge,
      skillCooldown: hero ? hero.skillCooldown : 0,
      hasBall: Boolean(hero && this.owner === hero),
      canSwitch: this.owner?.team !== 'home',
      goalScorer: this.goalScorer,
      goalTeam: this.goalTeam,
      goalDetail: this.goalDetail,
      trickStreak: this.trickStreak,
      muted: soundEngine.isMuted(),
      paused: this.paused,
    });
  }
}
