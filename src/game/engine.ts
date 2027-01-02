import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  Club,
  CameraSettings,
  Difficulty,
  GameMode,
  HometownWorld,
  LiveHUDState,
  LocalInputDevice,
  LocalVersusConfig,
  MatchSummary,
  PerformanceDiagnosticsSnapshot,
  PlayerProfile,
  RosterPlayer,
  TeamSize,
} from '../types';
import { buildQonceArena, ArenaBuild } from './arena';
import { createPlayerRig, PlayerRig } from './playerModel';
import { soundEngine } from './sound';
import { createBallTexture, createContactShadowTexture } from './textures';
import {
  calculateGoalkeeperSaveProbability,
  claimGoalkeeperSaveDecision,
  classifyGoalkeeperDive,
  computeGoalkeeperPositionTarget,
  computeSaveDeflection,
  getGoalkeeperRecoveryDuration,
} from './goalkeeperBalance.mjs';
import {
  DEFAULT_CAMERA_SETTINGS,
  dampCameraValue,
  getTargetCameraFov,
  normalizeCameraSettings,
  projectCameraRelativeMovement,
  updateCameraTarget,
} from './cameraSettings.mjs';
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
} from './movementTuning.mjs';
import {
  computeLaneObstructionPenalty,
  computePassCandidateScore,
  computePassTrajectory,
  getInterceptionEligibilityRadius,
  nudgeSupportTarget,
} from './passingTuning.mjs';
import {
  clampShotCharge,
  computeShotSpin,
  computeShotSpread,
  computeShotTargetZ,
  computeShotTrajectory,
  evaluateAIShotOpportunity,
} from './shootingTuning.mjs';
import {
  computeLocomotionPose,
  dampAnimValue,
  wrapAngleDelta,
} from './locomotionAnim.mjs';
import {
  CONTACT_COOLDOWN_SEC,
  computeBallShieldFactor,
  evaluateShoulderChallenge,
  getPhysicalTackleReachMultiplier,
  resolvePairCollision,
  stepBalanceAndContactTimers,
} from './physicalTuning.mjs';
import {
  clearInputEdges,
  computeJockeySpot,
  copyInputState,
  createEmptyInputState,
  DEFAULT_LOCAL_VERSUS_CONFIG,
  getDeviceForTeam,
  getPitchDimensions,
  normalizeLocalVersusCameraMode,
  normalizeLocalVersusConfig,
  resetInputState,
} from './localVersus.mjs';
import { clearInputForResume, clampFrameDelta } from './simulationTiming.mjs';
import { PerformanceDiagnostics } from './performanceDiagnostics.mjs';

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
  onPerformanceUpdate: (snapshot: PerformanceDiagnosticsSnapshot) => void;
}

export interface EngineConfig {
  mode: GameMode;
  difficulty: Difficulty;
  teamSize: TeamSize;
  homeClub: Club;
  awayClub: Club;
  profile: PlayerProfile;
  world: HometownWorld;
  isTournamentFinal?: boolean;
  selectedSquad?: RosterPlayer[];
  selectedHeroId?: string;
  localVersus?: LocalVersusConfig;
}

type PlayerRole = 'keeper' | 'defender' | 'midfielder' | 'striker';
export type ReceiverState = 'normal' | 'anticipating' | 'receiving' | 'controlled';

interface SimPlayer {
  id: string;
  name: string;
  team: 'home' | 'away';
  role: PlayerRole;
  laneBias: number; // -1 = top/left wing, 0 = central, +1 = bottom/right wing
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
  slideCooldown: number;
  isSlideTackle: boolean;
  tackleRecoveryTimer: number;
  tackleMadeContact: boolean;
  prevX: number;
  prevZ: number;
  stunTimer: number;
  kickAnim: number;
  kickDuration: number;
  kickType: 'none' | 'pass' | 'shot';
  kickStrength: number;
  kickSide: -1 | 1;
  prevFacing: number;
  prevSpeed: number;
  walkPhase: number;
  firstTouchTimer: number;
  firstTouchDuration: number;
  touchOffX: number;
  touchOffZ: number;
  cutBackTimer: number;
  diveTimer: number;
  diveDuration: number;
  diveDir: number;
  diveHeight: number;
  gkRecoveryTimer: number;
  gkRecoveryDuration: number;
  gkDiveType: string;
  keeperHoldTimer: number;
  lastEvalShotId: number;
  receiverState: ReceiverState;
  receiveAssistTimer: number;
  receiveAssistDuration: number;
  balance: number;
  contactCooldown: number;
  contactTimer: number;
  contactSide: number;
  shieldIntensity: number;
  shieldTimer: number;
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
  pressHeld: boolean;
  shootHeld: boolean;
  passPressed: boolean;
  switchPressed: boolean;
  skillPressed: boolean;
  tacklePressed: boolean;
  slidePressed: boolean;
}

export type GraphicsProfile = 'high' | 'balanced' | 'low';

export interface GraphicsProfileConfig {
  profile: GraphicsProfile;
  maxDpr: number;
  shadowMapEnabled: boolean;
  shadowMapSize: number;
  shadowMapType: THREE.ShadowMapType;
  antialias: boolean;
  crowdAmbientInterval: number;
  crowdExcitedInterval: number;
  rainInterval: number;
}

export interface GraphicsCapabilitySample {
  isSoftwareGl: boolean;
  maxTextureSize: number;
  deviceMemory?: number;
  hardwareConcurrency?: number;
  hasCoarsePointer: boolean;
  devicePixelRatio: number;
}

export function getGraphicsProfileConfig(profile: GraphicsProfile): GraphicsProfileConfig {
  if (profile === 'low') {
    return {
      profile: 'low',
      maxDpr: 1.0,
      shadowMapEnabled: false,
      shadowMapSize: 512,
      shadowMapType: THREE.BasicShadowMap,
      antialias: false,
      crowdAmbientInterval: 1 / 10,
      crowdExcitedInterval: 1 / 20,
      rainInterval: 1 / 20,
    };
  }
  if (profile === 'balanced') {
    return {
      profile: 'balanced',
      maxDpr: 1.5,
      shadowMapEnabled: true,
      shadowMapSize: 1024,
      shadowMapType: THREE.PCFShadowMap,
      antialias: true,
      crowdAmbientInterval: 1 / 15,
      crowdExcitedInterval: 1 / 30,
      rainInterval: 1 / 30,
    };
  }
  return {
    profile: 'high',
    maxDpr: 2.0,
    shadowMapEnabled: true,
    shadowMapSize: 2048,
    shadowMapType: THREE.PCFSoftShadowMap,
    antialias: true,
    crowdAmbientInterval: 1 / 15,
    crowdExcitedInterval: 1 / 30,
    rainInterval: 0,
  };
}

export function selectGraphicsProfile(caps: GraphicsCapabilitySample): GraphicsProfile {
  if (caps.isSoftwareGl) return 'low';
  if (caps.maxTextureSize > 0 && caps.maxTextureSize < 4096) return 'low';
  if (caps.deviceMemory !== undefined && caps.deviceMemory <= 2) return 'low';
  if (caps.hardwareConcurrency !== undefined && caps.hardwareConcurrency <= 2) return 'low';

  if (caps.deviceMemory !== undefined && caps.deviceMemory <= 4) return 'balanced';
  if (caps.hardwareConcurrency !== undefined && caps.hardwareConcurrency <= 4) return 'balanced';
  if (caps.hasCoarsePointer && caps.maxTextureSize < 16384 && (caps.deviceMemory === undefined || caps.deviceMemory <= 6)) {
    return 'balanced';
  }
  if (caps.hasCoarsePointer && caps.devicePixelRatio >= 2.5) {
    return 'balanced';
  }
  return 'high';
}

// Reusable scratch math objects (zero GC inside frame loop)
const _v3 = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _goldColor = new THREE.Color('#f2b72c');
const _whiteColor = new THREE.Color('#f6f4ee');
const _sparkRed = new THREE.Color('#ff6b35');
const _turfColor = new THREE.Color('#3ca35c');
const _firstTouchOut = {
  offX: 0,
  offZ: 0,
  duration: 0,
  cushionDist: 0,
  isDifficult: false,
};
const _passTrajOut = { speed: 0, bvy: 0 };
const _supportTargetOut = { x: 0, z: 0 };
const _shotTrajOut = { power: 0, baseLoft: 0 };
const _animPoseOut = {
  state: 'IDLE',
  walkPhaseStep: 0,
  strideBlendTarget: 0,
  bodyX: 0,
  bodyY: 0,
  bodyPitch: 0,
  bodyRoll: 0,
  bodyYaw: 0,
  leftLegX: 0,
  rightLegX: 0,
  leftArmX: 0,
  rightArmX: 0,
  leftArmZ: 0,
  rightArmZ: 0,
  blendLambda: 12,
};
const _animInput = {
  speed: 0,
  prevSpeed: 0,
  dt: 1 / 60,
  walkPhase: 0,
  turnRate: 0,
  latVel: 0,
  cutBackTimer: 0,
  hasBall: false,
  ballDist: 99,
  ballLocalZ: 0,
  kickAnim: 0,
  kickDuration: 0.26,
  kickType: 'none' as 'none' | 'pass' | 'shot',
  kickStrength: 0.5,
  kickSide: 1,
  shotCharge: 0,
  tackleTimer: 0,
  isSlideTackle: false,
  tackleRecoveryTimer: 0,
  diveTimer: 0,
  diveDuration: 0.36,
  diveDir: 0,
  diveHeight: 0.5,
  isPressing: false,
  isDefending: false,
  skillTimer: 0,
  shieldIntensity: 0,
  contactTimer: 0,
  contactSide: 0,
  balance: 1,
  isKeeper: false,
  gkRecoveryTimer: 0,
  gkRecoveryDuration: 0.30,
  gkDiveType: 'none',
};
const _jockeySpotOut = { x: 0, z: 0 };
const _camMoveOut = { mx: 0, mz: 0 };
const _gkPosOut = { targetX: 0, targetZ: 0, isOneOnOne: false, depthOffset: 1.2 };
const _gkDeflectOut = { vx: 0, vy: 0, vz: 0 };
const _pairContactOut = {
  collided: false,
  type: 'side' as 'head_on' | 'side' | 'rear',
  nx: 0,
  nz: 0,
  closingSpeed: 0,
  overlap: 0,
  relSpeed: 0,
  impactSeverity: 0,
};
const _challengeOut = {
  outcome: 'none' as 'none' | 'hold' | 'jostle' | 'dislodge',
  pushX: 0,
  pushZ: 0,
  carrierBalanceLoss: 0,
  challengerBalanceLoss: 0,
  knockBallSpeed: 0,
};
const _localVersusCameraSettings: CameraSettings = {
  mode: 'broadcast',
  zoom: 1.0,
  height: 0.0,
  smoothing: 4.5,
};

export class StreetFootballEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private cameraSettings: CameraSettings = { ...DEFAULT_CAMERA_SETTINGS };
  private cameraTarget = { x: 0, y: 14, z: 19, lookX: 0, lookY: 0.7, lookZ: 0 };
  private cameraLook = new THREE.Vector3(0, 0.7, 0);
  private cameraFollowYaw = Math.PI / 2;
  private isSoftwareGl: boolean;
  private graphicsConfig: GraphicsProfileConfig;
  private frameId = 0;
  private loopRunning = false;
  private disposed = false;
  private performanceDiagnostics = new PerformanceDiagnostics();
  private performanceMetadata = {
    graphicsProfile: 'low' as GraphicsProfile,
    devicePixelRatio: 1,
    rendererWidth: 0,
    rendererHeight: 0,
    heapUsedMb: null as number | null,
  };

  private callbacks: EngineCallbacks;
  private config: EngineConfig;

  // Pitch dimensions & active format
  private teamSize: TeamSize = 3;
  private halfW = 15.4;
  private halfH = 9.6;
  private goalHalfWidth = 2.75;
  private goalHeight = 2.3;
  private goalDepth = 1.65;
  private ballRadius = 0.23;

  // Dynamic lighting references (rescaled with pitch size)
  private keyLight!: THREE.DirectionalLight;
  private floodPoolLeft!: THREE.PointLight;
  private floodPoolRight!: THREE.PointLight;

  // Arena & entities
  private arena: ArenaBuild | null = null;
  private contactShadowTex: THREE.Texture;
  private ballMesh!: THREE.Mesh;
  private ballShadow!: THREE.Mesh;
  private ballTrailPositions!: Float32Array;
  private ballTrailLine!: THREE.Line;
  private passLine!: THREE.Line;

  // Particle system (pre-allocated ring pool via InstancedMesh)
  private particleMesh!: THREE.InstancedMesh;
  private particles: Particle[] = [];
  private particleCursor = 0;
  private particlesNeedFlush = false;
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
  private lastKicker: SimPlayer | null = null;
  private lastKickerIgnore = 0;
  private interceptIgnorePlayer: SimPlayer | null = null;
  private interceptIgnoreTimer = 0;
  private activePass: {
    passer: SimPlayer;
    receiver: SimPlayer;
    team: 'home' | 'away';
    timeRemaining: number;
    deflected: boolean;
    aimX: number;
    aimZ: number;
    isThroughBall: boolean;
    estimatedFlight: number;
    passInputX: number;
    passInputZ: number;
    hasPassInput: boolean;
    abandoned: boolean;
  } | null = null;
  private prevBx = 0;
  private prevBy = 0.23;
  private prevBz = 0;
  private activeShotId = 0;
  private nextShotId = 1;
  private pendingHomeShot: {
    counted: boolean;
    predictedOnTarget: boolean;
    timeRemaining: number;
  } | null = null;

  // Teams
  private players: SimPlayer[] = [];
  private controlledIdx = 2; // home[2] is user hero initially
  private autoSwitchHoldTimer = 0;
  private localVersus: LocalVersusConfig = { ...DEFAULT_LOCAL_VERSUS_CONFIG };
  private awayControlledIdx = 5;
  private awayAutoSwitchHoldTimer = 0;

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
    pressHeld: false,
    shootHeld: false,
    passPressed: false,
    switchPressed: false,
    skillPressed: false,
    tacklePressed: false,
    slidePressed: false,
  };
  private shotCharge = 0;
  private wasShootHeld = false;
  private awayShotCharge = 0;
  private awayWasShootHeld = false;
  private gpMoveX = 0;
  private gpMoveZ = 0;
  private gpSprint = false;
  private gpPressHeld = false;
  private gpShootHeld = false;
  private gpRaw: InputState = createEmptyInputState();
  private kbRaw: InputState = createEmptyInputState();
  private homeCtxInput: InputState = createEmptyInputState();
  private awayCtxInput: InputState = createEmptyInputState();
  private gpPrevButtons: boolean[] = [];
  private prevTime = 0;
  private crowdAnimTimer = 0;
  private crowdUpdateAccum = 1;
  private crowdLastExcited = false;
  private rainUpdateAccum = 0;
  private lastWoodworkSound = 0;

  // Bound listeners
  private onResizeBound: () => void;
  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;
  private onVisibilityChangeBound: () => void;

  constructor(container: HTMLElement, config: EngineConfig, callbacks: EngineCallbacks) {
    this.container = container;
    this.config = config;
    this.callbacks = callbacks;

    const probe = (() => {
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return { isSoftwareGl: true, maxTextureSize: 0 };
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return {
          isSoftwareGl: /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu),
          maxTextureSize,
        };
      } catch {
        return { isSoftwareGl: true, maxTextureSize: 0 };
      }
    })();

    this.isSoftwareGl = probe.isSoftwareGl;
    const nav = navigator as Navigator & { deviceMemory?: number };
    const hasCoarsePointer =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    const rawDpr = window.devicePixelRatio || 1;
    const profile = selectGraphicsProfile({
      isSoftwareGl: probe.isSoftwareGl,
      maxTextureSize: probe.maxTextureSize,
      deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
      hardwareConcurrency: typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : undefined,
      hasCoarsePointer,
      devicePixelRatio: rawDpr,
    });
    this.graphicsConfig = getGraphicsProfileConfig(profile);

    this.renderer = new THREE.WebGLRenderer({
      antialias: this.graphicsConfig.antialias,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setPixelRatio(Math.min(rawDpr, this.graphicsConfig.maxDpr));
    this.renderer.shadowMap.enabled = this.graphicsConfig.shadowMapEnabled;
    this.renderer.shadowMap.type = this.graphicsConfig.shadowMapType;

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
    key.castShadow = this.graphicsConfig.shadowMapEnabled;
    key.shadow.mapSize.set(this.graphicsConfig.shadowMapSize, this.graphicsConfig.shadowMapSize);
    key.shadow.camera.near = 4;
    key.shadow.camera.far = 90;
    key.shadow.camera.left = -26;
    key.shadow.camera.right = 26;
    key.shadow.camera.top = 20;
    key.shadow.camera.bottom = -20;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.03;
    this.keyLight = key;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight('#7ea8ff', 0.85);
    rim.position.set(-18, 14, -18);
    this.scene.add(rim);

    // Warm corner floodlight accent pools (positioned dynamically per pitch size)
    const p1 = new THREE.PointLight('#ffbf5c', 26, 54, 1.35);
    p1.position.set(-16, 13, -11);
    const p2 = new THREE.PointLight('#ffbf5c', 26, 54, 1.35);
    p2.position.set(16, 13, -11);
    this.floodPoolLeft = p1;
    this.floodPoolRight = p2;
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
      this.clearInputsAfterSuspend();
    };
    this.onContextRestoredBound = () => {
      if (!this.disposed && !document.hidden) this.startLoop();
    };
    this.onVisibilityChangeBound = () => {
      if (document.hidden) {
        this.stopLoop();
        this.clearInputsAfterSuspend();
      } else if (!this.disposed) {
        this.clearInputsAfterSuspend();
        this.startLoop();
      }
    };

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestoredBound);
    document.addEventListener('visibilitychange', this.onVisibilityChangeBound);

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
    this.particles = [];
    for (let i = 0; i < this.maxParticles; i++) {
      this.particles.push({
        x: 0,
        y: -30,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        color: _goldColor.clone(),
        size: 1,
      });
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
    const is5v5 = config.teamSize === 5;
    this.teamSize = is5v5 ? 5 : 3;

    // Configurable pitch dimensions (5v5 Quick & Local Versus expanded to 50.0 x 31.2 m)
    const pitchDims = getPitchDimensions(this.teamSize, isStreet);
    this.halfW = pitchDims.halfW;
    this.halfH = pitchDims.halfH;
    this.goalHalfWidth = pitchDims.goalHalfWidth;
    this.goalHeight = pitchDims.goalHeight;
    this.goalDepth = pitchDims.goalDepth;
    this.matchDuration = pitchDims.matchDuration;

    // Keep shadow frustum & floodlight pools covering the full active pitch
    if (this.keyLight) {
      const sc = this.keyLight.shadow.camera;
      sc.left = -(this.halfW + 10);
      sc.right = this.halfW + 10;
      sc.top = this.halfH + 10;
      sc.bottom = -(this.halfH + 10);
      sc.far = Math.max(96, this.halfW * 3.8);
      sc.updateProjectionMatrix();
    }
    if (this.floodPoolLeft && this.floodPoolRight) {
      this.floodPoolLeft.position.set(-(this.halfW + 2), 13.5, -(this.halfH + 2));
      this.floodPoolRight.position.set(this.halfW + 2, 13.5, -(this.halfH + 2));
      this.floodPoolLeft.distance = this.halfW * 2.8;
      this.floodPoolRight.distance = this.halfW * 2.8;
    }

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
      role: PlayerRole,
      laneBias: number,
      isHero: boolean,
      homeX: number,
      homeZ: number,
      jerseyNumber: number,
      idx: number,
      appearance?: {
        skinTone?: string;
        hairColor?: string;
        bootColor?: string;
        playStyle?: string;
      },
    ) => {
      const rig = createPlayerRig({
        primaryHex: team === 'home' ? homePrimary : awayPrimary,
        secondaryHex: team === 'home' ? homeSecondary : awaySecondary,
        skinTone:
          appearance?.skinTone ||
          (isHero ? config.profile.skinTone : randSkin(idx + (team === 'away' ? 2 : 0))),
        hairColor: appearance?.hairColor || (isHero ? config.profile.hairColor : '#141210'),
        bootColor:
          appearance?.bootColor ||
          (isHero ? config.profile.bootColor : team === 'home' ? '#f2b72c' : '#e5e7eb'),
        jerseyNumber,
        isUserHero: isHero,
        isKeeper: role === 'keeper',
        contactShadowTex: this.contactShadowTex,
      });
      rig.root.position.set(homeX, 0, homeZ);
      this.scene.add(rig.root);

      const activeStyle = appearance?.playStyle || config.profile.playStyle;
      const styleBonus =
        isHero && activeStyle === 'Speed Finisher' ? 1.07 : isHero ? 1.03 : 1.0;

      this.players.push({
        id,
        name,
        team,
        role,
        laneBias,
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
        slideCooldown: 0,
        isSlideTackle: false,
        tackleRecoveryTimer: 0,
        tackleMadeContact: false,
        prevX: homeX,
        prevZ: homeZ,
        stunTimer: 0,
        kickAnim: 0,
        kickDuration: 0.26,
        kickType: 'none',
        kickStrength: 0.5,
        kickSide: 1,
        prevFacing: team === 'home' ? Math.PI / 2 : -Math.PI / 2,
        prevSpeed: 0,
        walkPhase: Math.random() * Math.PI * 2,
        firstTouchTimer: 0,
        firstTouchDuration: 0,
        touchOffX: 0,
        touchOffZ: 0,
        cutBackTimer: 0,
        diveTimer: 0,
        diveDuration: 0,
        diveDir: 0,
        diveHeight: 0,
        gkRecoveryTimer: 0,
        gkRecoveryDuration: 0,
        gkDiveType: 'none',
        keeperHoldTimer: 0,
        lastEvalShotId: -1,
        receiverState: 'normal',
        receiveAssistTimer: 0,
        receiveAssistDuration: 0,
        balance: 1,
        contactCooldown: 0,
        contactTimer: 0,
        contactSide: 0,
        shieldIntensity: 0,
        shieldTimer: 0,
        rig,
        speedMult: styleBonus,
      });
    };

    const homeMates = config.homeClub.teammates;
    const awayMates = config.awayClub.teammates;

    // Resolve optional user-selected squad cleanly onto existing formation slots
    const squadPool = config.selectedSquad && config.selectedSquad.length > 0
      ? config.selectedSquad.slice(0, is5v5 ? 5 : 3)
      : null;

    const assignedHero = squadPool
      ? squadPool.find((p) => p.id === config.selectedHeroId) || squadPool[squadPool.length - 1]
      : null;

    // Ensure a dedicated AI keeper stays in goal so the goal is always defended
    const assignedKeeper = squadPool
      ? squadPool.find((p) => p.position === 'GK' && p.id !== assignedHero?.id) ||
        squadPool.find((p) => p.id !== assignedHero?.id) ||
        assignedHero
      : null;

    const remainingOutfield = squadPool
      ? squadPool.filter((p) => p.id !== assignedHero?.id && p.id !== assignedKeeper?.id)
      : [];

    const toApp = (p?: RosterPlayer | null) =>
      p
        ? {
            skinTone: p.skinTone,
            hairColor: p.hairColor,
            bootColor: p.bootColor,
            playStyle: p.playStyle,
          }
        : undefined;

    if (is5v5) {
      // 5v5 diamond formation: 1 GK, 1 DF, 2 Wing Midfielders, 1 ST (Hero)
      const hGk = assignedKeeper;
      const hDf = remainingOutfield[0];
      const hLm = remainingOutfield[1];
      const hRm = remainingOutfield[2];
      const hHero = assignedHero;

      addPlayer('h-gk', hGk?.displayName || homeMates[0] || 'Keeper', 'home', 'keeper', 0, false, -(this.halfW - 1.4), 0, hGk?.jerseyNumber ?? 1, 0, toApp(hGk));
      addPlayer('h-df', hDf?.displayName || homeMates[1] || 'Defender', 'home', 'defender', 0, false, -this.halfW * 0.50, 0, hDf?.jerseyNumber ?? 4, 1, toApp(hDf));
      addPlayer('h-lm', hLm?.displayName || homeMates[2] || 'Left Wing', 'home', 'midfielder', -1, false, -this.halfW * 0.24, -this.halfH * 0.48, hLm?.jerseyNumber ?? 8, 2, toApp(hLm));
      addPlayer('h-rm', hRm?.displayName || homeMates[3] || 'Right Wing', 'home', 'midfielder', 1, false, -this.halfW * 0.24, this.halfH * 0.48, hRm?.jerseyNumber ?? 7, 3, toApp(hRm));
      addPlayer(
        hHero?.id || 'h-hero',
        hHero?.displayName || config.profile.name || 'You',
        'home',
        'striker',
        0,
        true,
        -this.halfW * 0.11,
        0.5,
        hHero?.jerseyNumber ?? (config.profile.jerseyNumber || 10),
        4,
        toApp(hHero),
      );

      addPlayer('a-gk', awayMates[0] || 'Rival GK', 'away', 'keeper', 0, false, this.halfW - 1.4, 0, 1, 5);
      addPlayer('a-df', awayMates[1] || 'Rival Def', 'away', 'defender', 0, false, this.halfW * 0.50, 0, 5, 6);
      addPlayer('a-lm', awayMates[2] || 'Rival LW', 'away', 'midfielder', -1, false, this.halfW * 0.24, -this.halfH * 0.48, 6, 7);
      addPlayer('a-rm', awayMates[3] || 'Rival RW', 'away', 'midfielder', 1, false, this.halfW * 0.24, this.halfH * 0.48, 11, 8);
      addPlayer('a-st', awayMates[4] || 'Rival ST', 'away', 'striker', 0, false, this.halfW * 0.11, -0.5, 9, 9);
    } else {
      // 3v3 formation: 1 GK, 1 DF, 1 ST (Hero)
      const hGk = assignedKeeper;
      const hDf = remainingOutfield[0];
      const hHero = assignedHero;

      addPlayer('h-gk', hGk?.displayName || homeMates[0] || 'Keeper', 'home', 'keeper', 0, false, -(this.halfW - 1.35), 0, hGk?.jerseyNumber ?? 1, 0, toApp(hGk));
      addPlayer('h-df', hDf?.displayName || homeMates[1] || 'Mate', 'home', 'defender', -0.4, false, -this.halfW * 0.36, -this.halfH * 0.30, hDf?.jerseyNumber ?? 8, 1, toApp(hDf));
      addPlayer(
        hHero?.id || 'h-hero',
        hHero?.displayName || config.profile.name || 'You',
        'home',
        'striker',
        0,
        true,
        -this.halfW * 0.14,
        this.halfH * 0.14,
        hHero?.jerseyNumber ?? (config.profile.jerseyNumber || 10),
        2,
        toApp(hHero),
      );

      addPlayer('a-gk', awayMates[0] || 'Rival GK', 'away', 'keeper', 0, false, this.halfW - 1.35, 0, 1, 3);
      addPlayer('a-df', awayMates[1] || 'Rival Def', 'away', 'defender', 0.4, false, this.halfW * 0.36, this.halfH * 0.30, 4, 4);
      addPlayer('a-st', awayMates[2] || 'Rival ST', 'away', 'striker', 0, false, this.halfW * 0.14, -this.halfH * 0.14, 9, 5);
    }

    this.localVersus = normalizeLocalVersusConfig(config.localVersus);
    if (this.localVersus.enabled) {
      _localVersusCameraSettings.mode = normalizeLocalVersusCameraMode(
        this.localVersus.cameraMode,
        'broadcast',
      );
    }
    this.controlledIdx = Math.max(0, this.players.findIndex((p) => p.isHero));
    const awayOutfieldIdx = this.players.findIndex((p) => p.team === 'away' && p.role === 'striker');
    this.awayControlledIdx = awayOutfieldIdx >= 0
      ? awayOutfieldIdx
      : Math.max(0, this.players.findIndex((p) => p.team === 'away' && p.role !== 'keeper'));
    this.scoreHome = 0;
    this.scoreAway = 0;
    this.timeRemaining = this.matchDuration;
    this.playerGoals = 0;
    this.playerAssists = 0;
    this.playerTricks = 0;
    this.playerTackles = 0;
    this.shotsOnTarget = 0;
    this.pendingHomeShot = null;
    this.homePossessionTicks = 0;
    this.totalActiveTicks = 0;
    this.trickStreak = 0;
    this.lastGoalMinute = 0;
    this.shotCharge = 0;
    this.wasShootHeld = false;
    this.awayShotCharge = 0;
    this.awayWasShootHeld = false;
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

  private clearEdgeInputs() {
    this.touchInput.passPressed = false;
    this.touchInput.switchPressed = false;
    this.touchInput.skillPressed = false;
    this.touchInput.tacklePressed = false;
    this.touchInput.slidePressed = false;
    clearInputEdges(this.gpRaw);
    clearInputEdges(this.kbRaw);
  }

  public togglePause(): boolean {
    this.paused = !this.paused;
    this.clearEdgeInputs();
    if (!this.paused) {
      this.shotCharge = 0;
      this.awayShotCharge = 0;
      if (this.localVersus.enabled) {
        this.wasShootHeld = this.getDeviceInputSnapshot(getDeviceForTeam(this.localVersus, 'home'), 'home', this.homeCtxInput).shootHeld;
        this.awayWasShootHeld = this.getDeviceInputSnapshot(getDeviceForTeam(this.localVersus, 'away'), 'away', this.awayCtxInput).shootHeld;
      } else {
        this.wasShootHeld = this.getMoveVector().shootHeld;
        this.awayWasShootHeld = false;
      }
    }
    this.pushHUD();
    return this.paused;
  }

  public setMuted(m: boolean) {
    soundEngine.setMuted(m);
    this.pushHUD();
  }

  public setCameraSettings(settings: CameraSettings) {
    this.cameraSettings = normalizeCameraSettings(settings);
  }

  public setLocalVersusCameraMode(mode: CameraSettings['mode']) {
    const resolved = normalizeLocalVersusCameraMode(mode, 'broadcast');
    _localVersusCameraSettings.mode = resolved;
    this.localVersus = { ...this.localVersus, cameraMode: resolved };
  }

  public setPerformanceDiagnosticsEnabled(enabled: boolean) {
    this.performanceDiagnostics.setEnabled(enabled, performance.now());
  }

  private clearInputsAfterSuspend() {
    clearInputForResume(this.touchInput);
    resetInputState(this.gpRaw);
    resetInputState(this.kbRaw);
    resetInputState(this.homeCtxInput);
    resetInputState(this.awayCtxInput);
    this.keys.clear();
    this.gpMoveX = 0;
    this.gpMoveZ = 0;
    this.gpSprint = false;
    this.gpPressHeld = false;
    this.gpShootHeld = false;
    this.gpPrevButtons.fill(false);
    this.shotCharge = 0;
    this.wasShootHeld = false;
    this.awayShotCharge = 0;
    this.awayWasShootHeld = false;
    this.clearEdgeInputs();
  }

  public triggerTouchAction(action: 'pass' | 'switch' | 'skill' | 'tackle' | 'slide') {
    soundEngine.unlock();
    if (this.phase !== 'playing' || this.paused) return;
    if (action === 'pass') this.touchInput.passPressed = true;
    if (action === 'switch') this.touchInput.switchPressed = true;
    if (action === 'skill') this.touchInput.skillPressed = true;
    if (action === 'tackle') this.touchInput.tacklePressed = true;
    if (action === 'slide') this.touchInput.slidePressed = true;
  }

  private resetKickoff(kickoffTeam: 'home' | 'away') {
    this.bx = 0;
    this.by = this.ballRadius;
    this.bz = 0;
    this.prevBx = 0;
    this.prevBy = this.ballRadius;
    this.prevBz = 0;
    this.activeShotId = 0;
    this.bvx = 0;
    this.bvy = 0;
    this.bvz = 0;
    this.bSpinY = 0;
    this.owner = null;
    this.lastTouchPlayer = null;
    this.assistCandidate = null;
    this.kickLockout = 0.2;
    this.lastKicker = null;
    this.lastKickerIgnore = 0;
    this.interceptIgnorePlayer = null;
    this.interceptIgnoreTimer = 0;
    this.clearPassState();
    this.pendingHomeShot = null;
    this.autoSwitchHoldTimer = 0;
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
        p.x = p.team === 'home' ? (kickoffTeam === 'home' ? -1.45 : -2.8) : (kickoffTeam === 'away' ? 1.45 : 2.8);
        p.z = p.team === 'home' ? 0.35 : -0.35;
      }
      p.vx = 0;
      p.vz = 0;
      p.stunTimer = 0;
      p.tackleTimer = 0;
      p.tackleCooldown = 0;
      p.slideCooldown = 0;
      p.isSlideTackle = false;
      p.tackleRecoveryTimer = 0;
      p.tackleMadeContact = false;
      p.prevX = p.x;
      p.prevZ = p.z;
      p.skillTimer = 0;
      p.firstTouchTimer = 0;
      p.firstTouchDuration = 0;
      p.touchOffX = 0;
      p.touchOffZ = 0;
      p.cutBackTimer = 0;
      p.diveTimer = 0;
      p.diveDuration = 0;
      p.diveDir = 0;
      p.diveHeight = 0;
      p.gkRecoveryTimer = 0;
      p.gkRecoveryDuration = 0;
      p.gkDiveType = 'none';
      p.keeperHoldTimer = 0;
      p.lastEvalShotId = -1;
      p.receiverState = 'normal';
      p.receiveAssistTimer = 0;
      p.receiveAssistDuration = 0;
      p.kickAnim = 0;
      p.kickType = 'none';
      p.prevSpeed = 0;
      p.balance = 1;
      p.contactCooldown = 0;
      p.contactTimer = 0;
      p.contactSide = 0;
      p.shieldIntensity = 0;
      p.shieldTimer = 0;
      p.facing = p.team === 'home' ? Math.PI / 2 : -Math.PI / 2;
      p.prevFacing = p.facing;
      p.rig.root.position.set(p.x, 0, p.z);
    });
    const heroIdx = this.players.findIndex((p) => p.isHero);
    this.controlledIdx = heroIdx >= 0 ? heroIdx : Math.min(2, this.players.length - 1);
    const awayStrikerIdx = this.players.findIndex((p) => p.team === 'away' && p.role === 'striker');
    this.awayControlledIdx = awayStrikerIdx >= 0
      ? awayStrikerIdx
      : Math.max(0, this.players.findIndex((p) => p.team === 'away' && p.role !== 'keeper'));
    this.shotCharge = 0;
    this.wasShootHeld = false;
    this.awayShotCharge = 0;
    this.awayWasShootHeld = false;
    this.cameraFollowYaw = Math.PI / 2;
  }

  private handleResize() {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.graphicsConfig.maxDpr));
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
      if (this.phase === 'playing' && !this.paused) {
        const kbTarget = this.localVersus.enabled ? this.kbRaw : this.touchInput;
        const kbTeam: 'home' | 'away' = this.localVersus.enabled
          ? (this.localVersus.awayInput === 'keyboard' ? 'away' : 'home')
          : 'home';
        const kbPlayer = this.players[kbTeam === 'away' ? this.awayControlledIdx : this.controlledIdx];
        if (code === 'KeyJ' || code === 'KeyZ' || code === 'KeyE') {
          kbTarget.passPressed = true;
        }
        if (code === 'KeyL' || code === 'KeyC' || code === 'KeyQ') {
          kbTarget.skillPressed = true;
        }
        if (code === 'KeyX') {
          if (!kbPlayer || this.owner !== kbPlayer) {
            kbTarget.slidePressed = true;
          }
        }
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
    if (this.disposed || this.loopRunning || document.hidden) return;
    this.loopRunning = true;
    this.prevTime = performance.now();
    const tick = () => {
      if (this.disposed || !this.loopRunning) return;
      const now = performance.now();
      const rawDt = (now - this.prevTime) / 1000;
      this.prevTime = now;
      const dt = clampFrameDelta(rawDt);

      this.update(dt);
      this.renderer.render(this.scene, this.camera);
      if (this.performanceDiagnostics.enabled) {
        const memory = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory;
        this.performanceMetadata.graphicsProfile = this.graphicsConfig.profile;
        this.performanceMetadata.devicePixelRatio = window.devicePixelRatio || 1;
        this.performanceMetadata.rendererWidth = this.renderer.domElement.clientWidth;
        this.performanceMetadata.rendererHeight = this.renderer.domElement.clientHeight;
        this.performanceMetadata.heapUsedMb = typeof memory?.usedJSHeapSize === 'number'
          ? memory.usedJSHeapSize / (1024 * 1024)
          : null;
        const snapshot = this.performanceDiagnostics.recordFrame(rawDt * 1000, 1, dt, now, this.performanceMetadata);
        if (snapshot) this.callbacks.onPerformanceUpdate(snapshot);
      }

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
    this.loopRunning = false;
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
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);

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
      const pt = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % this.maxParticles;
      const angle = Math.random() * Math.PI * 2;
      const spd = (0.35 + Math.random() * 0.85) * speed;
      pt.x = x;
      pt.y = y;
      pt.z = z;
      pt.vx = Math.cos(angle) * spd;
      pt.vy = 1.8 + Math.random() * speed * 0.7;
      pt.vz = Math.sin(angle) * spd;
      pt.life = life * (0.7 + Math.random() * 0.5);
      pt.maxLife = life;
      pt.color.copy(color);
      pt.size = 0.7 + Math.random() * 1.1;
    }
    this.particlesNeedFlush = true;
  }

  private update(dt: number) {
    this.elapsedTotal += dt;

    // Decay net bulge & camera shake
    this.netBulgeLeft = THREE.MathUtils.damp(this.netBulgeLeft, 0, 5, dt);
    this.netBulgeRight = THREE.MathUtils.damp(this.netBulgeRight, 0, 5, dt);
    if (this.arena) {
      this.arena.leftNet.position.x = -this.halfW - this.goalDepth - this.netBulgeLeft;
      this.arena.rightNet.position.x = this.halfW + this.goalDepth + this.netBulgeRight;
    }
    this.shakeIntensity = THREE.MathUtils.damp(this.shakeIntensity, 0, 8, dt);

    // Keep full stadium visible for presentation states; hide outer scenery during active play
    this.syncArenaPresentation();

    // Attract mode cinematic stadium orbit
    if (this.phase === 'attract') {
      this.clearEdgeInputs();
      this.updateRain(dt);
      this.updateParticles(dt);
      this.updateAttract(dt);
      this.updateCrowd(dt, false);
      return;
    }

    // Poll Xbox / standard gamepad (safe in restricted iframes & offline WebView)
    this.pollGamepad();

    if (this.paused) {
      this.clearEdgeInputs();
      this.updateCamera(dt);
      return;
    }

    this.updateRain(dt);
    this.updateParticles(dt);

    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      return;
    }

    // Phase timers
    if (this.phase === 'kickoff') {
      this.clearEdgeInputs();
      this.phaseTimer -= dt;
      this.updateCrowd(dt, false);
      this.updateVisuals(dt);
      this.updateCamera(dt);
      if (this.phaseTimer <= 0) {
        this.phase = 'playing';
        if (this.localVersus.enabled) {
          this.wasShootHeld = this.getDeviceInputSnapshot(getDeviceForTeam(this.localVersus, 'home'), 'home', this.homeCtxInput).shootHeld;
          this.awayWasShootHeld = this.getDeviceInputSnapshot(getDeviceForTeam(this.localVersus, 'away'), 'away', this.awayCtxInput).shootHeld;
        } else {
          this.wasShootHeld = this.getMoveVector().shootHeld;
          this.awayWasShootHeld = false;
        }
        this.pushHUD();
      }
      return;
    }

    if (this.phase === 'goal') {
      this.clearEdgeInputs();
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
      this.clearEdgeInputs();
      this.updateCrowd(dt, this.scoreHome > this.scoreAway);
      this.updateVisuals(dt);
      this.updateCamera(dt);
      return;
    }

    // ACTIVE PLAYING PHASE
    this.timeRemaining = Math.max(0, this.timeRemaining - dt);
    this.kickLockout = Math.max(0, this.kickLockout - dt);
    if (this.lastKickerIgnore > 0) {
      this.lastKickerIgnore = Math.max(0, this.lastKickerIgnore - dt);
      if (this.lastKickerIgnore === 0) this.lastKicker = null;
    }
    if (this.interceptIgnoreTimer > 0) {
      this.interceptIgnoreTimer = Math.max(0, this.interceptIgnoreTimer - dt);
      if (this.interceptIgnoreTimer === 0) this.interceptIgnorePlayer = null;
    }
    if (this.activePass) {
      this.activePass.timeRemaining -= dt;
      if (this.activePass.timeRemaining <= 0) this.clearPassState();
    }
    if (this.pendingHomeShot) {
      this.pendingHomeShot.timeRemaining -= dt;
      if (this.pendingHomeShot.timeRemaining <= 0) this.pendingHomeShot = null;
    }
    this.autoSwitchHoldTimer = Math.max(0, this.autoSwitchHoldTimer - dt);
    this.awayAutoSwitchHoldTimer = Math.max(0, this.awayAutoSwitchHoldTimer - dt);
    this.totalActiveTicks++;
    if (this.owner?.team === 'home') this.homePossessionTicks++;

    if (this.localVersus.enabled) {
      const homeIn = this.getDeviceInputSnapshot(getDeviceForTeam(this.localVersus, 'home'), 'home', this.homeCtxInput);
      const awayIn = this.getDeviceInputSnapshot(getDeviceForTeam(this.localVersus, 'away'), 'away', this.awayCtxInput);
      this.updateTeamUserInput(dt, 'home', homeIn);
      this.updateTeamUserInput(dt, 'away', awayIn);
    } else {
      this.updateUserInput(dt);
    }
    this.updateAI(dt);
    this.updatePlayerMovement(dt);
    this.prevBx = this.bx;
    this.prevBy = this.by;
    this.prevBz = this.bz;
    this.updateBallPhysics(dt);
    this.updateBallPossession(dt);
    this.updateCrowd(dt, false);
    this.updateVisuals(dt);
    this.updateCamera(dt);

    // Clear edge-triggered inputs (pass, switch, skill, tackle, slide)
    this.clearEdgeInputs();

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

    // Sweeping dramatic stadium orbit scaled to active pitch size
    const radius = Math.max(22, this.halfW * 1.45);
    this.camera.position.set(
      Math.sin(t * 0.16) * radius,
      9.8 + Math.sin(t * 0.11) * 1.8,
      Math.cos(t * 0.16) * radius * 0.72 + 4.5,
    );
    _v3.set(0, 1.0, -1.2);
    this.camera.lookAt(_v3);
  }

  private pollGamepad() {
    this.gpMoveX = 0;
    this.gpMoveZ = 0;
    this.gpSprint = false;
    this.gpPressHeld = false;
    this.gpShootHeld = false;
    this.gpRaw.moveX = 0;
    this.gpRaw.moveZ = 0;
    this.gpRaw.sprint = false;
    this.gpRaw.pressHeld = false;
    this.gpRaw.shootHeld = false;

    let pad: Gamepad | null = null;
    try {
      const pads = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function'
        ? navigator.getGamepads()
        : null;
      if (pads) {
        for (let i = 0; i < pads.length; i++) {
          const candidate = pads[i];
          if (candidate && candidate.connected) {
            pad = candidate;
            break;
          }
        }
      }
    } catch {
      return;
    }

    if (!pad) {
      if (this.gpPrevButtons.length > 0) this.gpPrevButtons.length = 0;
      clearInputEdges(this.gpRaw);
      return;
    }

    const buttons = pad.buttons;
    const btnLen = buttons.length;
    let anyPressed = false;
    for (let i = 0; i < btnLen; i++) {
      const btn = buttons[i];
      if (btn && (btn.pressed || btn.value > 0.35)) {
        anyPressed = true;
        break;
      }
    }

    // Unlock audio on first controller button interaction
    if (anyPressed) {
      soundEngine.unlock();
    }

    const startBtn = buttons[9];
    const startDown = Boolean(startBtn && (startBtn.pressed || startBtn.value > 0.35));
    // Start / Menu button (9) toggles Pause even while paused
    if (startDown && !this.gpPrevButtons[9] && (this.phase === 'playing' || this.phase === 'kickoff')) {
      this.togglePause();
    }

    // Only read match controls during active play
    if (this.phase === 'playing' && !this.paused) {
      // Left Stick with radial deadzone (0.14)
      let ax = pad.axes[0] ?? 0;
      let az = pad.axes[1] ?? 0;
      const aMag = Math.hypot(ax, az);
      ax = getAnalogInputComponent(ax, aMag);
      az = getAnalogInputComponent(az, aMag);

      // D-Pad override (12=Up, 13=Down, 14=Left, 15=Right)
      let dx = 0;
      let dz = 0;
      const b12 = buttons[12];
      const b13 = buttons[13];
      const b14 = buttons[14];
      const b15 = buttons[15];
      if (b14 && (b14.pressed || b14.value > 0.35)) dx -= 1;
      if (b15 && (b15.pressed || b15.value > 0.35)) dx += 1;
      if (b12 && (b12.pressed || b12.value > 0.35)) dz -= 1;
      if (b13 && (b13.pressed || b13.value > 0.35)) dz += 1;
      this.gpMoveX = dx !== 0 || dz !== 0 ? dx : ax;
      this.gpMoveZ = dx !== 0 || dz !== 0 ? dz : az;
      this.gpRaw.moveX = this.gpMoveX;
      this.gpRaw.moveZ = this.gpMoveZ;

      // Sprint: RT (7) | Jockey / Controlled Press: LT (6)
      const b6 = buttons[6];
      const b7 = buttons[7];
      this.gpPressHeld = Boolean(b6 && (b6.pressed || b6.value > 0.25));
      this.gpSprint = Boolean(b7 && (b7.pressed || b7.value > 0.25));
      this.gpRaw.pressHeld = this.gpPressHeld;
      this.gpRaw.sprint = this.gpSprint;

      // In Local Versus, isolate gamepad edges and possession checks to its assigned team
      const gpTarget = this.localVersus.enabled ? this.gpRaw : this.touchInput;
      const gpTeam: 'home' | 'away' = this.localVersus.enabled
        ? (this.localVersus.awayInput === 'gamepad' ? 'away' : 'home')
        : 'home';
      const hero = this.players[gpTeam === 'away' ? this.awayControlledIdx : this.controlledIdx];
      const hasGpBall = Boolean(hero && this.owner === hero);
      const b1 = buttons[1]; // B
      const b2 = buttons[2]; // X
      const bDown = Boolean(b1 && (b1.pressed || b1.value > 0.35));
      const xDown = Boolean(b2 && (b2.pressed || b2.value > 0.35));
      const bJust = bDown && !this.gpPrevButtons[1];
      const xJust = xDown && !this.gpPrevButtons[2];

      if (hasGpBall) {
        // Attacking: B or X preserves hold-to-charge shooting
        this.gpShootHeld = bDown || xDown;
        this.gpRaw.shootHeld = this.gpShootHeld;
      } else {
        // Defending: B = Standing Tackle, X = Slide Tackle (edge-triggered, no hold carryover)
        this.gpShootHeld = false;
        this.gpRaw.shootHeld = false;
        if (this.localVersus.enabled) {
          if (bJust) this.gpRaw.tacklePressed = true;
          if (xJust) this.gpRaw.slidePressed = true;
        } else {
          if (bJust) this.touchInput.tacklePressed = true;
          if (xJust) this.touchInput.slidePressed = true;
        }
      }

      // Pass / Switch: A (0)
      const b0 = buttons[0];
      const aDown = Boolean(b0 && (b0.pressed || b0.value > 0.35));
      if (aDown && !this.gpPrevButtons[0]) {
        gpTarget.passPressed = true;
      }

      // Skill Move (Roulette burst): Y (3), RB (5), or LB (4)
      const b3 = buttons[3];
      const b4 = buttons[4];
      const b5 = buttons[5];
      const yJust = Boolean(b3 && (b3.pressed || b3.value > 0.35)) && !this.gpPrevButtons[3];
      const lbJust = Boolean(b4 && (b4.pressed || b4.value > 0.35)) && !this.gpPrevButtons[4];
      const rbJust = Boolean(b5 && (b5.pressed || b5.value > 0.35)) && !this.gpPrevButtons[5];
      if (yJust || rbJust || lbJust) {
        gpTarget.skillPressed = true;
      }
    }

    // Update previous button states in place (zero per-frame array allocation)
    this.gpPrevButtons.length = btnLen;
    for (let i = 0; i < btnLen; i++) {
      const btn = buttons[i];
      this.gpPrevButtons[i] = Boolean(btn && (btn.pressed || btn.value > 0.35));
    }
  }

  private getMoveVector(): { mx: number; mz: number; sprint: boolean; pressHeld: boolean; shootHeld: boolean } {
    let mx = this.touchInput.moveX + this.gpMoveX;
    let mz = this.touchInput.moveZ + this.gpMoveZ;

    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mz += 1;

    const mag = Math.hypot(mx, mz);
    mx = getNormalizedMovementComponent(mx, mag);
    mz = getNormalizedMovementComponent(mz, mag);

    // Map joystick direction relative to the camera's horizontal yaw in single-player Third-Person Follow
    if (
      !this.localVersus.enabled &&
      this.cameraSettings.mode === 'follow' &&
      this.phase === 'playing' &&
      (mx !== 0 || mz !== 0)
    ) {
      projectCameraRelativeMovement(_camMoveOut, mx, mz, this.cameraFollowYaw);
      mx = _camMoveOut.mx;
      mz = _camMoveOut.mz;
    }

    const sprint =
      this.touchInput.sprint ||
      this.gpSprint ||
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight');
    const pressHeld =
      this.touchInput.pressHeld ||
      this.gpPressHeld ||
      this.keys.has('KeyF');
    const hero = this.players[this.controlledIdx];
    const hasHomeBall = Boolean(hero && this.owner === hero);
    const shootHeld =
      this.touchInput.shootHeld ||
      this.gpShootHeld ||
      this.keys.has('Space') ||
      this.keys.has('KeyK') ||
      (hasHomeBall && this.keys.has('KeyX'));

    return { mx, mz, sprint, pressHeld, shootHeld };
  }

  /** Builds an isolated per-device InputState snapshot in Local Versus (zero allocations). */
  private getDeviceInputSnapshot(device: LocalInputDevice, team: 'home' | 'away', out: InputState): InputState {
    if (device === 'gamepad') {
      return copyInputState(out, this.gpRaw);
    }
    if (device === 'touch') {
      copyInputState(out, this.touchInput);
      const mag = Math.hypot(out.moveX, out.moveZ);
      out.moveX = getNormalizedMovementComponent(out.moveX, mag);
      out.moveZ = getNormalizedMovementComponent(out.moveZ, mag);
      return out;
    }
    // Keyboard device isolated to its assigned team
    copyInputState(out, this.kbRaw);
    let mx = 0;
    let mz = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mz += 1;
    const mag = Math.hypot(mx, mz);
    out.moveX = getNormalizedMovementComponent(mx, mag);
    out.moveZ = getNormalizedMovementComponent(mz, mag);
    out.sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    out.pressHeld = this.keys.has('KeyF');
    const controlled = this.players[team === 'away' ? this.awayControlledIdx : this.controlledIdx];
    const hasTeamBall = Boolean(controlled && this.owner === controlled);
    out.shootHeld =
      this.keys.has('Space') ||
      this.keys.has('KeyK') ||
      (hasTeamBall && this.keys.has('KeyX'));
    return out;
  }

  private updateTeamUserInput(dt: number, team: 'home' | 'away', input: InputState) {
    const hero = this.players[team === 'away' ? this.awayControlledIdx : this.controlledIdx];
    if (!hero || hero.team !== team) return;

    const { moveX: mx, moveZ: mz, sprint, pressHeld, shootHeld } = input;
    const hasBall = this.owner === hero;

    if (hasBall && hero.receiverState !== 'controlled' && hero.receiverState !== 'normal') {
      hero.receiverState = 'controlled';
      hero.receiveAssistTimer = 0;
      hero.receiveAssistDuration = 0;
    }

    if (hero.stunTimer <= 0 && hero.tackleTimer <= 0) {
      const pass = this.activePass;
      const isActivePassReceiver = Boolean(
        !hasBall && pass && !pass.deflected && !pass.abandoned && pass.receiver === hero,
      );

      let effMx = mx;
      let effMz = mz;
      let receptionSpeedCap = 1.0;
      let isJockeying = false;
      let faceBall = false;

      if (isActivePassReceiver && pass) {
        if (hero.receiveAssistTimer > 0) {
          hero.receiveAssistTimer = Math.max(0, hero.receiveAssistTimer - dt);
        }
        const ballDist = Math.hypot(this.bx - hero.x, this.bz - hero.z);
        const inMag = Math.hypot(mx, mz);

        let deliberateOverride = false;
        if (inMag > 0.75) {
          if (pass.hasPassInput) {
            const passDot = (mx * pass.passInputX + mz * pass.passInputZ) / inMag;
            if (passDot < 0.55) deliberateOverride = true;
          } else {
            const toBallX = (this.bx - hero.x) / (ballDist || 1);
            const toBallZ = (this.bz - hero.z) / (ballDist || 1);
            const ballDot = (mx * toBallX + mz * toBallZ) / inMag;
            if (ballDot < -0.25) deliberateOverride = true;
          }
        }

        if (deliberateOverride) {
          pass.abandoned = true;
          hero.receiverState = 'normal';
          hero.receiveAssistTimer = 0;
          hero.receiveAssistDuration = 0;
        } else {
          hero.receiverState = ballDist < 3.6 ? 'receiving' : 'anticipating';
          const intercept = this.computePassInterceptPoint(hero);
          const ix = intercept.x - hero.x;
          const iz = intercept.z - hero.z;
          const iDist = Math.hypot(ix, iz);
          const ax = iDist > 0.22 ? ix / iDist : 0;
          const az = iDist > 0.22 ? iz / iDist : 0;
          const handoverRatio = hero.receiveAssistDuration > 0.001
            ? hero.receiveAssistTimer / hero.receiveAssistDuration
            : 0;
          const flightWeight = ballDist < 3.6
            ? THREE.MathUtils.lerp(0.92, 0.72, THREE.MathUtils.clamp((ballDist - 0.8) / 2.8, 0, 1))
            : 0.74;
          const assistWeight = Math.max(handoverRatio * 0.90, flightWeight);
          effMx = THREE.MathUtils.lerp(mx, ax, assistWeight);
          effMz = THREE.MathUtils.lerp(mz, az, assistWeight);
          if (iDist <= 0.38 && !pass.isThroughBall) receptionSpeedCap = 0.25;
          else if (intercept.proj > 0.4 && !pass.isThroughBall) receptionSpeedCap = ballDist < 4.5 ? 0.68 : 0.78;
          else if (pass.isThroughBall && iDist <= 0.5 && ballDist > 2.2) receptionSpeedCap = 0.65;
          if (ballDist < 5.0) faceBall = true;
        }
      } else if (!hasBall && hero.receiverState !== 'normal') {
        hero.receiverState = 'normal';
        hero.receiveAssistTimer = 0;
        hero.receiveAssistDuration = 0;
      }

      if (!hasBall && !isActivePassReceiver && pressHeld) {
        isJockeying = true;
        faceBall = true;
        const oppTeam = team === 'away' ? 'home' : 'away';
        const focusX = this.owner && this.owner.team === oppTeam ? this.owner.x : this.bx;
        const focusZ = this.owner && this.owner.team === oppTeam ? this.owner.z : this.bz;
        computeJockeySpot(_jockeySpotOut, team, this.halfW, this.halfH, focusX, focusZ, 1.45);
        const toSpotX = _jockeySpotOut.x - hero.x;
        const toSpotZ = _jockeySpotOut.z - hero.z;
        const spotDist = Math.hypot(toSpotX, toSpotZ);
        const autoX = spotDist > 0.16 ? toSpotX / spotDist : 0;
        const autoZ = spotDist > 0.16 ? toSpotZ / spotDist : 0;
        const inMag = Math.hypot(mx, mz);
        if (spotDist <= 0.42 && inMag <= 0.15) {
          effMx = 0;
          effMz = 0;
        } else {
          const steerWeight = inMag > 0.15 ? 0.55 : 0;
          effMx = THREE.MathUtils.lerp(autoX, mx, steerWeight);
          effMz = THREE.MathUtils.lerp(autoZ, mz, steerWeight);
          receptionSpeedCap = Math.min(receptionSpeedCap, THREE.MathUtils.clamp(spotDist / 0.85, 0.35, 1.0));
          if (inMag > 0.15) receptionSpeedCap = Math.max(receptionSpeedCap, 0.85);
        }
      }

      const baseSpeed = (isJockeying ? 7.75 : 7.35) * hero.speedMult;
      const effMag = Math.hypot(effMx, effMz);
      const isSprinting =
        sprint &&
        !isJockeying &&
        hero.stamina > 6 &&
        receptionSpeedCap >= 0.9 &&
        (Math.abs(effMx) > 0.1 || Math.abs(effMz) > 0.1);
      const recoveryMult = hero.tackleRecoveryTimer > 0 ? 0.78 : 1.0;
      const jockeyMult = isJockeying ? 0.72 : 1.0;
      const turnSeverity = getTurnSeverity(hero.vx, hero.vz, effMx, effMz);
      const speed = getControlledMoveSpeed(
        baseSpeed,
        isSprinting,
        hasBall,
        recoveryMult,
        jockeyMult,
        receptionSpeedCap,
        turnSeverity,
      );

      if (effMag > 0.05) {
        const nx = getNormalizedMovementComponent(effMx, effMag);
        const nz = getNormalizedMovementComponent(effMz, effMag);
        const tx = getMovementVelocityComponent(effMx, effMag, speed);
        const tz = getMovementVelocityComponent(effMz, effMag, speed);
        const dotDir = hero.vx * tx + hero.vz * tz;
        const accelLambda = getMovementAccelerationLambda(
          false,
          isJockeying,
          isActivePassReceiver,
          isSprinting,
          hasBall,
          hero.tackleRecoveryTimer > 0,
          dotDir < 0,
          turnSeverity,
        );
        if (hasBall && turnSeverity > 0.42 && Math.hypot(hero.vx, hero.vz) > 1.8) {
          hero.cutBackTimer = Math.max(hero.cutBackTimer, 0.12);
        }
        hero.vx = dampMovementVelocity(hero.vx, tx, accelLambda, dt);
        hero.vz = dampMovementVelocity(hero.vz, tz, accelLambda, dt);
        const targetFacing = faceBall
          ? Math.atan2(this.bx - hero.x, this.bz - hero.z)
          : Math.atan2(nx, nz);
        const facingLambda = isJockeying || isActivePassReceiver
          ? 18
          : isSprinting
            ? 13.5 - turnSeverity * 2
            : 18 - turnSeverity;
        hero.facing = this.dampAngle(hero.facing, targetFacing, facingLambda, dt);
        hero.stamina = isSprinting
          ? Math.max(0, hero.stamina - 24 * dt)
          : Math.min(100, hero.stamina + 18 * dt);
      } else {
        const stopLambda = getMovementDecelerationLambda(false, isJockeying, isActivePassReceiver, hasBall);
        hero.vx = dampMovementVelocity(hero.vx, 0, stopLambda, dt);
        hero.vz = dampMovementVelocity(hero.vz, 0, stopLambda, dt);
        if (faceBall) {
          hero.facing = this.dampAngle(hero.facing, Math.atan2(this.bx - hero.x, this.bz - hero.z), 18, dt);
        }
        hero.stamina = Math.min(100, hero.stamina + 26 * dt);
      }
    }

    if (input.skillPressed && hero.skillCooldown <= 0 && hero.stunTimer <= 0) {
      const dirX = Math.abs(mx) > 0.1 || Math.abs(mz) > 0.1 ? mx : Math.sin(hero.facing);
      const dirZ = Math.abs(mx) > 0.1 || Math.abs(mz) > 0.1 ? mz : Math.cos(hero.facing);
      hero.vx = dirX * 14.8;
      hero.vz = dirZ * 14.8;
      hero.skillTimer = 0.34;
      hero.skillCooldown = 1.6;
      hero.stamina = Math.max(0, hero.stamina - 15);
      soundEngine.skill();
      this.spawnParticles(hero.x, 0.3, hero.z, 12, _goldColor, 4.2, 0.45);
      if (hasBall && team === 'home') {
        this.playerTricks++;
        this.trickStreak++;
      }
    }

    if (input.switchPressed) {
      this.switchToClosestTeamPlayer(team);
    } else if (input.passPressed) {
      if (hasBall) {
        this.performPass(hero, mx, mz);
      } else {
        this.switchToClosestTeamPlayer(team);
      }
    }

    let charge = team === 'away' ? this.awayShotCharge : this.shotCharge;
    const wasHeld = team === 'away' ? this.awayWasShootHeld : this.wasShootHeld;
    if (hasBall) {
      if (shootHeld) {
        const seed = !wasHeld ? Math.max(charge, 0.021) : charge;
        charge = Math.min(1, seed + dt * 1.45);
      } else if (wasHeld && charge >= 0.02) {
        this.performShot(hero, charge, mx, mz);
        charge = 0;
      }
    } else {
      charge = 0;
      if (input.slidePressed) {
        this.performSlideTackle(hero, mx, mz);
      } else if ((shootHeld && !wasHeld) || input.tacklePressed) {
        this.performTackle(hero, mx, mz);
      }
    }
    if (team === 'away') {
      this.awayShotCharge = charge;
      this.awayWasShootHeld = shootHeld;
    } else {
      this.shotCharge = charge;
      this.wasShootHeld = shootHeld;
    }
  }

  private updateUserInput(dt: number) {
    const hero = this.players[this.controlledIdx];
    if (!hero || hero.team !== 'home') return;

    const { mx, mz, sprint, pressHeld, shootHeld } = this.getMoveVector();
    const hasBall = this.owner === hero;

    // Transition receiver back to full player control as soon as the ball is secured
    if (hasBall && hero.receiverState !== 'controlled' && hero.receiverState !== 'normal') {
      hero.receiverState = 'controlled';
      hero.receiveAssistTimer = 0;
      hero.receiveAssistDuration = 0;
    }

    // Movement acceleration with intelligent pass-reception input handover & defensive jockeying
    if (hero.stunTimer <= 0 && hero.tackleTimer <= 0) {
      const pass = this.activePass;
      const isActivePassReceiver = Boolean(
        !hasBall && pass && !pass.deflected && !pass.abandoned && pass.receiver === hero,
      );

      let effMx = mx;
      let effMz = mz;
      let receptionSpeedCap = 1.0;
      let isJockeying = false;
      let faceBall = false;

      if (isActivePassReceiver && pass) {
        if (hero.receiveAssistTimer > 0) {
          hero.receiveAssistTimer = Math.max(0, hero.receiveAssistTimer - dt);
        }
        const ballDist = Math.hypot(this.bx - hero.x, this.bz - hero.z);
        const inMag = Math.hypot(mx, mz);

        // Allow deliberate strong stick flick away from original pass direction to abandon reception
        let deliberateOverride = false;
        if (inMag > 0.75) {
          if (pass.hasPassInput) {
            const passDot = (mx * pass.passInputX + mz * pass.passInputZ) / inMag;
            if (passDot < 0.55) deliberateOverride = true;
          } else {
            const toBallX = (this.bx - hero.x) / (ballDist || 1);
            const toBallZ = (this.bz - hero.z) / (ballDist || 1);
            const ballDot = (mx * toBallX + mz * toBallZ) / inMag;
            if (ballDot < -0.25) deliberateOverride = true;
          }
        }

        if (deliberateOverride) {
          pass.abandoned = true;
          hero.receiverState = 'normal';
          hero.receiveAssistTimer = 0;
          hero.receiveAssistDuration = 0;
        } else {
          hero.receiverState = ballDist < 3.6 ? 'receiving' : 'anticipating';
          const intercept = this.computePassInterceptPoint(hero);
          const ix = intercept.x - hero.x;
          const iz = intercept.z - hero.z;
          const iDist = Math.hypot(ix, iz);

          const ax = iDist > 0.22 ? ix / iDist : 0;
          const az = iDist > 0.22 ? iz / iDist : 0;

          const handoverRatio =
            hero.receiveAssistDuration > 0.001
              ? hero.receiveAssistTimer / hero.receiveAssistDuration
              : 0;
          const flightWeight = ballDist < 3.6
            ? THREE.MathUtils.lerp(0.92, 0.72, THREE.MathUtils.clamp((ballDist - 0.8) / 2.8, 0, 1))
            : 0.74;
          const assistWeight = Math.max(handoverRatio * 0.90, flightWeight);

          effMx = THREE.MathUtils.lerp(mx, ax, assistWeight);
          effMz = THREE.MathUtils.lerp(mz, az, assistWeight);

          // Prevent overshooting a stationary/arriving pass while checking step into the ball
          if (iDist <= 0.38 && !pass.isThroughBall) {
            receptionSpeedCap = 0.25;
          } else if (intercept.proj > 0.4 && !pass.isThroughBall) {
            receptionSpeedCap = ballDist < 4.5 ? 0.68 : 0.78;
          } else if (pass.isThroughBall && iDist <= 0.5 && ballDist > 2.2) {
            receptionSpeedCap = 0.65;
          }
          if (ballDist < 5.0) {
            faceBall = true;
          }
        }
      } else if (!hasBall && hero.receiverState !== 'normal') {
        hero.receiverState = 'normal';
        hero.receiveAssistTimer = 0;
        hero.receiveAssistDuration = 0;
      }

      // Defensive press & jockeying (LT / PRESS / F) — never interferes with Sprint 3A pass reception
      if (!hasBall && !isActivePassReceiver && pressHeld) {
        isJockeying = true;
        faceBall = true;
        const focusX = this.owner && this.owner.team === 'away' ? this.owner.x : this.bx;
        const focusZ = this.owner && this.owner.team === 'away' ? this.owner.z : this.bz;
        const goalDirX = -this.halfW - focusX;
        const goalDirZ = -focusZ;
        const goalDist = Math.hypot(goalDirX, goalDirZ) || 1;
        const jockeyDist = 1.45;
        const spotX = THREE.MathUtils.clamp(
          focusX + (goalDirX / goalDist) * jockeyDist,
          -this.halfW + 0.7,
          this.halfW - 0.7,
        );
        const spotZ = THREE.MathUtils.clamp(
          focusZ + (goalDirZ / goalDist) * jockeyDist,
          -this.halfH + 0.7,
          this.halfH - 0.7,
        );
        const toSpotX = spotX - hero.x;
        const toSpotZ = spotZ - hero.z;
        const spotDist = Math.hypot(toSpotX, toSpotZ);
        const autoX = spotDist > 0.16 ? toSpotX / spotDist : 0;
        const autoZ = spotDist > 0.16 ? toSpotZ / spotDist : 0;
        const inMag = Math.hypot(mx, mz);

        if (spotDist <= 0.42 && inMag <= 0.15) {
          effMx = 0;
          effMz = 0;
        } else {
          const steerWeight = inMag > 0.15 ? 0.55 : 0;
          effMx = THREE.MathUtils.lerp(autoX, mx, steerWeight);
          effMz = THREE.MathUtils.lerp(autoZ, mz, steerWeight);
          // Smooth arrival damping so jockeying holds stance without overshooting
          receptionSpeedCap = Math.min(receptionSpeedCap, THREE.MathUtils.clamp(spotDist / 0.85, 0.35, 1.0));
          if (inMag > 0.15) {
            receptionSpeedCap = Math.max(receptionSpeedCap, 0.85);
          }
        }
      }

      const baseSpeed = (isJockeying ? 7.75 : 7.35) * hero.speedMult;
      const effMag = Math.hypot(effMx, effMz);
      const isSprinting =
        sprint &&
        !isJockeying &&
        hero.stamina > 6 &&
        receptionSpeedCap >= 0.9 &&
        (Math.abs(effMx) > 0.1 || Math.abs(effMz) > 0.1);
      const recoveryMult = hero.tackleRecoveryTimer > 0 ? 0.78 : 1.0;
      const jockeyMult = isJockeying ? 0.72 : 1.0;
      const turnSeverity = getTurnSeverity(hero.vx, hero.vz, effMx, effMz);
      const speed = getControlledMoveSpeed(
        baseSpeed,
        isSprinting,
        hasBall,
        recoveryMult,
        jockeyMult,
        receptionSpeedCap,
        turnSeverity,
      );

      if (effMag > 0.05) {
        const nx = getNormalizedMovementComponent(effMx, effMag);
        const nz = getNormalizedMovementComponent(effMz, effMag);
        const tx = getMovementVelocityComponent(effMx, effMag, speed);
        const tz = getMovementVelocityComponent(effMz, effMag, speed);
        // Preserve a short cut-back window on sharp turns for controlled ball repositioning.
        const dotDir = (hero.vx * tx + hero.vz * tz);
        const accelLambda = getMovementAccelerationLambda(
          false,
          isJockeying,
          isActivePassReceiver,
          isSprinting,
          hasBall,
          hero.tackleRecoveryTimer > 0,
          dotDir < 0,
          turnSeverity,
        );
        if (hasBall && turnSeverity > 0.42 && Math.hypot(hero.vx, hero.vz) > 1.8) {
          hero.cutBackTimer = Math.max(hero.cutBackTimer, 0.12);
        }
        hero.vx = dampMovementVelocity(hero.vx, tx, accelLambda, dt);
        hero.vz = dampMovementVelocity(hero.vz, tz, accelLambda, dt);
        const targetFacing = faceBall
          ? Math.atan2(this.bx - hero.x, this.bz - hero.z)
          : Math.atan2(nx, nz);
        const facingLambda = isJockeying || isActivePassReceiver
          ? 18
          : isSprinting
            ? 13.5 - turnSeverity * 2
            : 18 - turnSeverity;
        hero.facing = this.dampAngle(hero.facing, targetFacing, facingLambda, dt);

        if (isSprinting) {
          hero.stamina = Math.max(0, hero.stamina - 24 * dt);
        } else {
          hero.stamina = Math.min(100, hero.stamina + 18 * dt);
        }
      } else {
        const stopLambda = getMovementDecelerationLambda(false, isJockeying, isActivePassReceiver, hasBall);
        hero.vx = dampMovementVelocity(hero.vx, 0, stopLambda, dt);
        hero.vz = dampMovementVelocity(hero.vz, 0, stopLambda, dt);
        if (faceBall) {
          hero.facing = this.dampAngle(hero.facing, Math.atan2(this.bx - hero.x, this.bz - hero.z), 18, dt);
        }
        hero.stamina = Math.min(100, hero.stamina + 26 * dt);
      }
    }

    // Skill move (Roulette / Elastico burst!)
    if (this.touchInput.skillPressed && hero.skillCooldown <= 0 && hero.stunTimer <= 0) {
      const dirX = Math.abs(mx) > 0.1 || Math.abs(mz) > 0.1 ? mx : Math.sin(hero.facing);
      const dirZ = Math.abs(mx) > 0.1 || Math.abs(mz) > 0.1 ? mz : Math.cos(hero.facing);
      hero.vx = dirX * 14.8;
      hero.vz = dirZ * 14.8;
      hero.skillTimer = 0.34;
      hero.skillCooldown = 1.6;
      hero.stamina = Math.max(0, hero.stamina - 15);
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
    if (this.touchInput.switchPressed) {
      this.switchToClosestHomePlayer();
    } else if (this.touchInput.passPressed) {
      if (hasBall) {
        this.performPass(hero, mx, mz);
      } else {
        this.switchToClosestHomePlayer();
      }
    }

    // SHOOT (charge while held, fire on release!) OR DEFENSIVE TACKLE / SLIDE
    if (hasBall) {
      if (shootHeld) {
        const seed = !this.wasShootHeld ? Math.max(this.shotCharge, 0.021) : this.shotCharge;
        this.shotCharge = Math.min(1, seed + dt * 1.45);
      } else if (this.wasShootHeld && this.shotCharge >= 0.02) {
        this.performShot(hero, this.shotCharge, mx, mz);
        this.shotCharge = 0;
      }
    } else {
      this.shotCharge = 0;
      if (this.touchInput.slidePressed) {
        this.performSlideTackle(hero, mx, mz);
      } else if ((shootHeld && !this.wasShootHeld) || this.touchInput.tacklePressed) {
        this.performTackle(hero, mx, mz);
      }
    }
    this.wasShootHeld = shootHeld;
  }

  /** Perpendicular distance from point (px, pz) to line segment (ax, az)->(bx, bz) plus clamped parameter t. */
  private pointToSegmentDist(
    px: number,
    pz: number,
    ax: number,
    az: number,
    bx: number,
    bz: number,
  ): { dist: number; t: number } {
    const abx = bx - ax;
    const abz = bz - az;
    const abLenSq = abx * abx + abz * abz;
    if (abLenSq < 1e-6) {
      return { dist: Math.hypot(px - ax, pz - az), t: 0 };
    }
    const t = THREE.MathUtils.clamp(((px - ax) * abx + (pz - az) * abz) / abLenSq, 0, 1);
    const cx = ax + abx * t;
    const cz = az + abz * t;
    return { dist: Math.hypot(px - cx, pz - cz), t };
  }

  private findPassTarget(passer: SimPlayer, mx: number, mz: number): SimPlayer {
    const aimMag = Math.hypot(mx, mz);
    const dirX = aimMag > 0.1 ? mx / aimMag : Math.sin(passer.facing);
    const dirZ = aimMag > 0.1 ? mz / aimMag : Math.cos(passer.facing);
    const players = this.players;
    const pLen = players.length;

    let target: SimPlayer | null = null;
    let fallback: SimPlayer | null = null;
    let bestScore = -999;

    for (let j = 0; j < pLen; j++) {
      const m = players[j];
      if (m.team !== passer.team || m === passer) continue;
      if (m.role === 'keeper') {
        if (!fallback) fallback = m;
        continue;
      }

      const dx = m.x - passer.x;
      const dz = m.z - passer.z;
      const dist = Math.hypot(dx, dz) || 1;

      // Continuous passing-lane obstruction penalty (closer blockers penalize more)
      let lanePenalty = 0;
      for (let i = 0; i < pLen; i++) {
        const opp = players[i];
        if (opp.team === passer.team || opp.role === 'keeper') continue;
        lanePenalty += computeLaneObstructionPenalty(
          opp.x,
          opp.z,
          passer.x,
          passer.z,
          m.x,
          m.z,
        );
      }

      // Blend directional alignment, rhythm, crowd guard, lane clarity, and distance
      const score = computePassCandidateScore({
        dirX,
        dirZ,
        dx,
        dz,
        dist,
        moveVx: m.vx,
        moveVz: m.vz,
        lanePenalty,
      });
      if (score > bestScore) {
        bestScore = score;
        target = m;
      }
    }
    return target || fallback || passer;
  }

  private clearPassState() {
    if (this.activePass) {
      const rec = this.activePass.receiver;
      if (rec.receiverState === 'anticipating' || rec.receiverState === 'receiving') {
        rec.receiverState = 'normal';
      }
      rec.receiveAssistTimer = 0;
      rec.receiveAssistDuration = 0;
    }
    this.activePass = null;
  }

  /** Predicts where the intended receiver should step/run to meet an arriving pass in stride. */
  private computePassInterceptPoint(receiver: SimPlayer): { x: number; z: number; proj: number } {
    const bSpd = Math.hypot(this.bvx, this.bvz);
    if (bSpd < 1.5) {
      return { x: this.bx, z: this.bz, proj: 0 };
    }
    const ux = this.bvx / bSpd;
    const uz = this.bvz / bSpd;
    const rx = receiver.x - this.bx;
    const rz = receiver.z - this.bz;
    const proj = rx * ux + rz * uz;

    // If ball has already gone past receiver, check straight back to the ball
    if (proj <= 0.1) {
      return { x: this.bx, z: this.bz, proj };
    }

    const pass = this.activePass;
    let targetAlong: number;
    if (pass && pass.isThroughBall && !pass.deflected) {
      // Meet a through ball in stride along the ball ray toward the predicted space
      const aimProj = (pass.aimX - this.bx) * ux + (pass.aimZ - this.bz) * uz;
      targetAlong = THREE.MathUtils.clamp(Math.min(proj + 0.45, Math.max(0.5, aimProj)), 0, Math.max(0.5, aimProj));
    } else {
      // Step slightly into a standard pass so receiver meets the ball before accelerating away
      targetAlong = Math.max(0, proj - Math.min(proj * 0.28, 0.85));
    }

    const ix = THREE.MathUtils.clamp(
      this.bx + ux * targetAlong,
      -this.halfW + 0.75,
      this.halfW - 0.75,
    );
    const iz = THREE.MathUtils.clamp(
      this.bz + uz * targetAlong,
      -this.halfH + 0.75,
      this.halfH - 0.75,
    );
    return { x: ix, z: iz, proj };
  }

  private performPass(passer: SimPlayer, mx: number, mz: number) {
    const target = this.findPassTarget(passer, mx, mz);

    // Initial distance & progressive speed estimate to compute travel-time lead
    const rawDx = target.x - this.bx;
    const rawDz = target.z - this.bz;
    const rawDist = Math.hypot(rawDx, rawDz) || 1;
    const estTraj = computePassTrajectory(_passTrajOut, rawDist, this.teamSize);
    const estimatedFlight = rawDist / estTraj.speed;

    // Detect moving through-ball targets so receivers run into open space in stride
    const recSpeed = Math.hypot(target.vx, target.vz);
    const rawDirDot =
      recSpeed > 1.2
        ? (target.vx * (rawDx / rawDist) + target.vz * (rawDz / rawDist)) / recSpeed
        : 0;
    const isThroughBall = recSpeed > 2.8 && rawDirDot > -0.25;
    const leadTime = isThroughBall
      ? Math.min(0.62, estimatedFlight * 0.78)
      : Math.min(0.55, estimatedFlight * 0.65);

    // Clamp predicted target cleanly inside playable pitch boundaries
    const aimX = THREE.MathUtils.clamp(
      target.x + target.vx * leadTime,
      -this.halfW + 0.85,
      this.halfW - 0.85,
    );
    const aimZ = THREE.MathUtils.clamp(
      target.z + target.vz * leadTime,
      -this.halfH + 0.85,
      this.halfH - 0.85,
    );

    const dx = aimX - this.bx;
    const dz = aimZ - this.bz;
    const dist = Math.hypot(dx, dz) || 1;
    const traj = computePassTrajectory(_passTrajOut, dist, this.teamSize);
    const speed = traj.speed;
    const bvy = traj.bvy;

    this.clearPassState();
    this.owner = null;
    this.pendingHomeShot = null;
    this.activeShotId = 0;
    this.assistCandidate = passer;
    this.lastTouchPlayer = passer;
    // Use per-kicker ignore timer on passes so defenders can legitimately intercept immediately
    this.kickLockout = 0;
    this.lastKicker = passer;
    this.lastKickerIgnore = 0.22;
    this.interceptIgnorePlayer = null;
    this.interceptIgnoreTimer = 0;

    const inMag = Math.hypot(mx, mz);
    const hasPassInput = inMag > 0.1;
    const passInputX = hasPassInput ? mx / inMag : 0;
    const passInputZ = hasPassInput ? mz / inMag : 0;
    const assistDuration = THREE.MathUtils.clamp(estimatedFlight * 0.55, 0.15, 0.35);

    this.activePass = {
      passer,
      receiver: target,
      team: passer.team,
      timeRemaining: Math.min(1.6, dist / speed + 0.65),
      deflected: false,
      aimX,
      aimZ,
      isThroughBall,
      estimatedFlight,
      passInputX,
      passInputZ,
      hasPassInput,
      abandoned: false,
    };

    target.receiverState = 'anticipating';
    target.receiveAssistTimer = assistDuration;
    target.receiveAssistDuration = assistDuration;

    this.bvx = (dx / dist) * speed;
    this.bvz = (dz / dist) * speed;
    this.bvy = bvy;
    this.bSpinY = 0;
    passer.kickAnim = 0.26;
    passer.kickDuration = 0.26;
    passer.kickType = 'pass';
    passer.kickStrength = THREE.MathUtils.clamp(dist / 16, 0.25, 1.0);
    passer.facing = Math.atan2(dx, dz);
    const pCosF = Math.cos(passer.facing);
    const pSinF = Math.sin(passer.facing);
    const pLocalBallX = (this.bx - passer.x) * pCosF - (this.bz - passer.z) * pSinF;
    passer.kickSide = pLocalBallX >= -0.02 ? 1 : -1;
    soundEngine.pass();

    if ((passer.team === 'home' || this.localVersus.enabled) && target.role !== 'keeper') {
      this.requestAutoSwitch(target, true);
    }
  }

  /** Fixed-step preview using the exact ball physics constants to check if an unobstructed shot crosses the goal mouth. */
  private predictShotOnTarget(
    startX: number,
    startY: number,
    startZ: number,
    vx0: number,
    vy0: number,
    vz0: number,
    spin0: number,
    targetGoalX: number,
  ): boolean {
    const dt = 1 / 60;
    const turfDrag = this.config.mode === 'street' ? 0.52 : 0.44;
    const mouthZ = this.goalHalfWidth - 0.08;
    const mouthY = this.goalHeight - 0.08;
    const dirSign = targetGoalX >= startX ? 1 : -1;

    let x = startX;
    let y = startY;
    let z = startZ;
    let vx = vx0;
    let vy = vy0;
    let vz = vz0;
    let spin = spin0;

    for (let i = 0; i < 150; i++) {
      if (Math.abs(spin) > 0.05) {
        const spd = Math.hypot(vx, vz);
        if (spd > 2) {
          vx += (-vz / spd) * spin * dt * 2.1;
          vz += (vx / spd) * spin * dt * 2.1;
        }
        spin *= Math.pow(0.45, dt);
      }

      vy -= 17.5 * dt;
      const prevX = x;
      const prevY = y;
      const prevZ = z;
      x += vx * dt;
      y += vy * dt;
      z += vz * dt;

      if (y < this.ballRadius) {
        y = this.ballRadius;
        vy = vy < -1.8 ? -vy * 0.56 : 0;
        vx *= Math.pow(turfDrag, dt);
        vz *= Math.pow(turfDrag, dt);
      } else {
        vx *= Math.pow(0.84, dt);
        vz *= Math.pow(0.84, dt);
      }

      if ((dirSign > 0 && x >= targetGoalX) || (dirSign < 0 && x <= targetGoalX)) {
        const frac = Math.abs(x - prevX) > 1e-6 ? (targetGoalX - prevX) / (x - prevX) : 1;
        const crossY = THREE.MathUtils.lerp(prevY, y, THREE.MathUtils.clamp(frac, 0, 1));
        const crossZ = THREE.MathUtils.lerp(prevZ, z, THREE.MathUtils.clamp(frac, 0, 1));
        return Math.abs(crossZ) < mouthZ && crossY < mouthY;
      }

      if (Math.hypot(vx, vz) < 1.2) return false;
    }
    return false;
  }

  private recordPendingShotOnTarget(requirePredicted: boolean) {
    const shot = this.pendingHomeShot;
    if (!shot || shot.counted) return;
    if (requirePredicted && !shot.predictedOnTarget) return;
    shot.counted = true;
    this.shotsOnTarget++;
  }

  private performShot(shooter: SimPlayer, charge: number, _mx: number, mz: number) {
    const c = clampShotCharge(charge);
    const goalX = shooter.team === 'home' ? this.halfW : -this.halfW;

    let oppKeeperZ = 0;
    let hasKeeper = false;
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      if (p.team !== shooter.team && p.role === 'keeper') {
        oppKeeperZ = p.z;
        hasKeeper = true;
        break;
      }
    }

    // Analog directional aiming with small deadzone and gentle neutral auto-aim opposite keeper
    const targetZ = computeShotTargetZ(mz, this.goalHalfWidth, oppKeeperZ, hasKeeper);

    const dx = goalX - this.bx;
    const dz = targetZ - this.bz;
    const dist = Math.hypot(dx, dz) || 1;
    const baseDirX = dx / dist;
    const baseDirZ = dz / dist;

    // Progressive power curve (3v3 & 5v5), modest running-momentum bonus, and crossbar-safe loft
    computeShotTrajectory(_shotTrajOut, {
      charge: c,
      dist,
      teamSize: this.teamSize,
      goalHeight: this.goalHeight,
      shooterVx: shooter.vx,
      shooterVz: shooter.vz,
      baseDirX,
      baseDirZ,
    });
    const power = _shotTrajOut.power;
    const baseLoft = _shotTrajOut.baseLoft;

    // Modest balance-based accuracy spread (sharp when set & facing goal; mild error off-balance)
    const fx = Math.sin(shooter.facing);
    const fz = Math.cos(shooter.facing);
    const facingDot = fx * baseDirX + fz * baseDirZ;
    const pSpeed = Math.hypot(shooter.vx, shooter.vz);
    const latSpeed = Math.abs(-baseDirZ * shooter.vx + baseDirX * shooter.vz);
    const spreadRad = computeShotSpread({
      charge: c,
      facingDot,
      latSpeed,
      playerSpeed: pSpeed,
      isCutBack: shooter.cutBackTimer > 0,
      baseDirZ,
    });

    const aimOffset = (Math.random() - 0.5) * 2 * spreadRad;
    const cosA = Math.cos(aimOffset);
    const sinA = Math.sin(aimOffset);
    const dirX = baseDirX * cosA - baseDirZ * sinA;
    const dirZ = baseDirX * sinA + baseDirZ * cosA;

    const loftJitter = (Math.random() - 0.5) * 2 * (0.06 + (spreadRad / 0.084) * 0.32);
    const loft = Math.max(0.75, baseLoft + loftJitter);

    // Distinct, restrained Magnus spin profiles: low-driven, medium placed, and powerful curling
    const spinY = computeShotSpin({
      charge: c,
      mz,
      targetZ,
      shooterZ: shooter.z,
      shooterTeam: shooter.team,
    });

    this.owner = null;
    this.clearPassState();
    this.activeShotId = this.nextShotId++;
    this.lastKicker = null;
    this.lastKickerIgnore = 0;
    this.lastTouchPlayer = shooter;
    this.kickLockout = 0.26;
    this.bvx = dirX * power;
    this.bvz = dirZ * power;
    this.bvy = loft;
    this.bSpinY = spinY;
    shooter.kickAnim = 0.34;
    shooter.kickDuration = 0.34;
    shooter.kickType = 'shot';
    shooter.kickStrength = c;
    shooter.facing = Math.atan2(dirX, dirZ);
    const sCosF = Math.cos(shooter.facing);
    const sSinF = Math.sin(shooter.facing);
    const sLocalBallX = (this.bx - shooter.x) * sCosF - (this.bz - shooter.z) * sSinF;
    shooter.kickSide = sLocalBallX >= -0.02 ? 1 : -1;

    if (shooter.team === 'home') {
      this.pendingHomeShot = {
        counted: false,
        predictedOnTarget: this.predictShotOnTarget(
          this.bx,
          this.by,
          this.bz,
          this.bvx,
          this.bvy,
          this.bvz,
          this.bSpinY,
          this.halfW,
        ),
        timeRemaining: 2.6,
      };
    } else {
      this.pendingHomeShot = null;
    }

    soundEngine.kick(0.5 + c * 0.5);
    this.spawnParticles(this.bx, this.by, this.bz, 10, c > 0.65 ? _sparkRed : _goldColor, 4.8, 0.35);
    if (c > 0.65) {
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.28);
    }
  }

  private performTackle(player: SimPlayer, mx: number, mz: number) {
    if (player.tackleTimer > 0 || player.tackleCooldown > 0 || player.tackleRecoveryTimer > 0 || player.stunTimer > 0) return;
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
    player.tackleCooldown = 1.15;
    player.isSlideTackle = false;
    player.tackleMadeContact = false;
    player.stamina = Math.max(0, player.stamina - 14);
    soundEngine.tackle();
    this.spawnParticles(player.x, 0.15, player.z, 8, _turfColor, 3.6, 0.42);
  }

  private performSlideTackle(player: SimPlayer, mx: number, mz: number) {
    if (
      player.tackleTimer > 0 ||
      player.slideCooldown > 0 ||
      player.tackleRecoveryTimer > 0 ||
      player.stunTimer > 0
    ) {
      return;
    }
    let dx = mx;
    let dz = mz;
    if (Math.hypot(dx, dz) < 0.1) {
      dx = this.bx - player.x;
      dz = this.bz - player.z;
    }
    const len = Math.hypot(dx, dz) || 1;
    player.vx = (dx / len) * 12.4;
    player.vz = (dz / len) * 12.4;
    player.facing = Math.atan2(dx, dz);
    player.tackleTimer = 0.44;
    player.slideCooldown = 1.50;
    player.isSlideTackle = true;
    player.tackleMadeContact = false;
    player.stamina = Math.max(0, player.stamina - 20);
    soundEngine.tackle();
    this.spawnParticles(player.x, 0.12, player.z, 12, _turfColor, 4.4, 0.48);
  }

  /** Stabilises automatic switching with a 0.22s hold window and 2.2m distance advantage threshold. */
  private requestAutoSwitch(target: SimPlayer | null, bypassHysteresis = false) {
    if (!target || target.role === 'keeper') return;
    if (target.team === 'away' && !this.localVersus.enabled) return;
    const isAway = target.team === 'away';
    const targetIdx = this.players.indexOf(target);
    if (targetIdx < 0) return;

    const currentIdx = isAway ? this.awayControlledIdx : this.controlledIdx;
    const holdTimer = isAway ? this.awayAutoSwitchHoldTimer : this.autoSwitchHoldTimer;

    if (targetIdx === currentIdx) {
      if (bypassHysteresis) {
        if (isAway) this.awayAutoSwitchHoldTimer = 0.22;
        else this.autoSwitchHoldTimer = 0.22;
      }
      return;
    }

    if (!bypassHysteresis && holdTimer > 0) {
      const current = this.players[currentIdx];
      if (current && current.team === target.team && current.role !== 'keeper' && current.stunTimer <= 0) {
        const currentDist = Math.hypot(current.x - this.bx, current.z - this.bz);
        const candidateDist = Math.hypot(target.x - this.bx, target.z - this.bz);
        if (currentDist - candidateDist < 2.2) {
          return;
        }
      }
    }

    if (isAway) {
      this.awayControlledIdx = targetIdx;
      this.awayAutoSwitchHoldTimer = 0.22;
    } else {
      this.controlledIdx = targetIdx;
      this.autoSwitchHoldTimer = 0.22;
    }
  }

  private switchToClosestTeamPlayer(team: 'home' | 'away') {
    const isAway = team === 'away';
    const currentIdx = isAway ? this.awayControlledIdx : this.controlledIdx;
    let bestIdx = currentIdx;
    let bestScore = Infinity;
    const oppTeam = isAway ? 'home' : 'away';
    const isDefending = !this.owner || this.owner.team === oppTeam;
    this.players.forEach((p, i) => {
      if (p.team === team && p.role !== 'keeper' && i !== currentIdx) {
        const dist = Math.hypot(p.x - this.bx, p.z - this.bz);
        let score = dist;
        if (isDefending) {
          // Prefer goal-side defenders positioned between attacker/ball and own goal
          const goalSide = isAway ? p.x > this.bx + 0.3 : p.x < this.bx - 0.3;
          if (goalSide) score -= 1.35;
          if (p.role === 'defender') score -= 0.25;
          if (p.stunTimer > 0) score += 4.0;
          if (p.tackleRecoveryTimer > 0) score += 1.8;
          if (p.tackleTimer > 0) score += 1.2;
        }
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
    });
    const prev = this.players[currentIdx];
    if (prev && (prev.receiverState === 'anticipating' || prev.receiverState === 'receiving')) {
      prev.receiverState = 'normal';
      prev.receiveAssistTimer = 0;
      prev.receiveAssistDuration = 0;
    }
    if (isAway) {
      this.awayControlledIdx = bestIdx;
      this.awayAutoSwitchHoldTimer = 0.22;
    } else {
      this.controlledIdx = bestIdx;
      this.autoSwitchHoldTimer = 0.22;
    }
  }

  private switchToClosestHomePlayer() {
    this.switchToClosestTeamPlayer('home');
  }

  private findClosestOutfieldToBall(team: 'home' | 'away'): SimPlayer | null {
    let best: SimPlayer | null = null;
    let dBest = Infinity;
    this.players.forEach((p) => {
      if (p.team === team && p.role !== 'keeper' && p.stunTimer <= 0) {
        const d = Math.hypot(p.x - this.bx, p.z - this.bz);
        if (d < dBest) {
          dBest = d;
          best = p;
        }
      }
    });
    return best;
  }

  private updateAI(dt: number) {
    const diffMult =
      this.config.difficulty === 'rookie'
        ? 0.84
        : this.config.difficulty === 'legend'
          ? 1.14
          : 0.98;
    // Keep Legend tackle frequency capped near prior ceiling so faster AI doesn't over-lunge
    const tackleDiffMult = Math.min(diffMult, 1.12);

    // Anti-swarm: designate one active presser per team so 5v5 players keep shape
    const homePresser = this.findClosestOutfieldToBall('home');
    const awayPresser = this.findClosestOutfieldToBall('away');
    const shootRange = this.teamSize === 5 ? 11.8 : 10.5;

    const isVersus = this.localVersus.enabled;
    const effDiffMult = isVersus ? 1.0 : diffMult;

    this.players.forEach((p, i) => {
      if (p.team === 'home' && i === this.controlledIdx) return;
      if (isVersus && p.team === 'away' && i === this.awayControlledIdx) return;
      if (p.stunTimer > 0 || p.tackleTimer > 0) return;

      const attackDir = p.team === 'home' ? 1 : -1;
      const oppGoalX = attackDir * this.halfW;
      const ownGoalX = -attackDir * this.halfW;
      const isPresser = p === (p.team === 'home' ? homePresser : awayPresser);

      let targetX = p.homeX;
      let targetZ = p.homeZ;
      let speed = (p.team === 'away' ? 6.85 * effDiffMult : 6.85) * p.speedMult;

      if (p.role === 'keeper') {
        const isBigPitch = this.halfW > 20;
        const oppHasBall = Boolean(this.owner && this.owner.team !== p.team);
        const gkPos = computeGoalkeeperPositionTarget(_gkPosOut, {
          ownGoalX,
          attackDir,
          goalHalfWidth: this.goalHalfWidth,
          ballX: this.bx,
          ballZ: this.bz,
          ballVx: this.bvx,
          ballVz: this.bvz,
          opponentHasBall: oppHasBall,
          difficulty: this.config.difficulty,
          isLocalVersus: this.localVersus.enabled,
          isBigPitch,
        });
        const maxGkZ = this.goalHalfWidth - 0.42;

        // If keeper holds ball, protect it during the 0.45s hold period before distributing
        if (this.owner === p) {
          targetX = ownGoalX + attackDir * 1.45;
          targetZ = THREE.MathUtils.clamp(p.z, -maxGkZ, maxGkZ);
          p.facing = Math.atan2(attackDir, 0);
          if (p.keeperHoldTimer <= 0) {
            this.performPass(p, attackDir, 0);
            return;
          }
          speed = 3.2;
        } else if (p.diveTimer > 0) {
          // Let active dive impulse carry the keeper laterally without AI steering overrides
          p.vx = THREE.MathUtils.damp(p.vx, 0, 3.6, dt);
          p.vz = THREE.MathUtils.damp(p.vz, 0, 3.6, dt);
          p.facing = this.dampAngle(p.facing, Math.atan2(attackDir, 0), 10, dt);
          return;
        } else {
          targetX = gkPos.targetX;
          targetZ = gkPos.targetZ;
          // Strictly symmetric goalkeeper speed in Local Versus; difficulty-scaled away GK in solo play
          const baseGkSpeed = this.localVersus.enabled
            ? 7.35
            : p.team === 'away'
              ? Math.min(7.2 * effDiffMult, 8.06)
              : 7.5;
          const recoverScale =
            p.gkRecoveryTimer > 0 && p.gkRecoveryDuration > 0.01
              ? THREE.MathUtils.lerp(1.0, 0.38, p.gkRecoveryTimer / p.gkRecoveryDuration)
              : 1.0;
          speed = baseGkSpeed * recoverScale;
        }
      } else if (this.owner === p) {
        // AI player dribbling toward opponent goal
        const distToGoal = Math.hypot(oppGoalX - p.x, 0 - p.z);
        targetX = oppGoalX - attackDir * 2.4;
        targetZ = THREE.MathUtils.clamp(p.z * 0.42, -2.2, 2.2);
        speed *= 0.91;

        // Shoot when in range with an unblocked lane and realistic angle
        if (distToGoal < shootRange && Math.random() < dt * (p.team === 'away' ? 1.5 * effDiffMult : 0.9)) {
          let isBlocked = false;
          let oppKeeperZ = 0;
          for (let i = 0; i < this.players.length; i++) {
            const other = this.players[i];
            if (other.team === p.team) continue;
            if (other.role === 'keeper') {
              oppKeeperZ = other.z;
              continue;
            }
            const seg = this.pointToSegmentDist(other.x, other.z, p.x, p.z, oppGoalX, 0);
            if (seg.t > 0.02 && seg.t < 0.92 && seg.dist < 0.72 && Math.hypot(other.x - p.x, other.z - p.z) < 2.6) {
              isBlocked = true;
              break;
            }
          }
          const decision = evaluateAIShotOpportunity({
            distToGoal,
            shootRange,
            absDxToGoal: Math.abs(oppGoalX - p.x),
            isBlocked,
            oppKeeperZ,
            goalHalfWidth: this.goalHalfWidth,
            difficulty: !isVersus && p.team === 'away' ? this.config.difficulty : 'regular',
            aimNoise: Math.random() * 2 - 1,
          });
          if (decision.allowed) {
            this.performShot(p, decision.charge, attackDir, decision.aimMz);
            return;
          }
        }
        // Pass if pressured
        const nearestOpp = this.findNearestOpponent(p);
        if (nearestOpp && Math.hypot(nearestOpp.x - p.x, nearestOpp.z - p.z) < 2.3 && Math.random() < dt * 2.6) {
          this.performPass(p, attackDir, p.laneBias * 0.4);
          return;
        }
      } else if (
        !this.owner &&
        this.activePass &&
        !this.activePass.deflected &&
        !this.activePass.abandoned &&
        this.activePass.receiver === p
      ) {
        // AI receiver moves to meet the arriving pass instead of running off in formation
        const intercept = this.computePassInterceptPoint(p);
        targetX = intercept.x;
        targetZ = intercept.z;
        const ballDist = Math.hypot(this.bx - p.x, this.bz - p.z);
        p.receiverState = ballDist < 3.6 ? 'receiving' : 'anticipating';
        if (Math.hypot(targetX - p.x, targetZ - p.z) < 0.45) {
          p.facing = this.dampAngle(p.facing, Math.atan2(this.bx - p.x, this.bz - p.z), 16, dt);
        }
      } else if (this.owner?.team === p.team) {
        // Attacking shape: spread wide, create passing triangles, and step clear of blockers
        const isBigPitch = this.halfW > 20;
        if (p.role === 'striker') {
          targetX = THREE.MathUtils.clamp(this.bx + attackDir * (isBigPitch ? 6.8 : 5.2), -this.halfW + 4, this.halfW - 2.6);
          targetZ = THREE.MathUtils.clamp(-this.bz * 0.35, -(isBigPitch ? 4.4 : 3.2), isBigPitch ? 4.4 : 3.2);
        } else if (p.role === 'midfielder') {
          targetX = THREE.MathUtils.clamp(this.bx + attackDir * (isBigPitch ? 3.8 : 2.8), -this.halfW + 4.5, this.halfW - 3.5);
          targetZ = p.laneBias * (this.halfH * (isBigPitch ? 0.62 : 0.56));
        } else {
          // Defender holds resting anchor slightly behind ball for outlet pass
          targetX = THREE.MathUtils.clamp((this.bx + ownGoalX) * 0.42, -this.halfW + 3.5, this.halfW - 3.5);
          targetZ = this.bz * 0.28 + p.laneBias * (isBigPitch ? 2.6 : 2.0);
        }

        // Open-lane & spacing nudge: keep passing triangles open when carrier shifts side or a defender blocks the lane
        const carrier = this.owner;
        if (carrier) {
          const spaced = nudgeSupportTarget(
            _supportTargetOut,
            targetX,
            targetZ,
            carrier.x,
            carrier.z,
            this.halfW,
            this.halfH,
          );
          targetX = spaced.x;
          targetZ = spaced.z;

          for (let j = 0; j < this.players.length; j++) {
            const opp = this.players[j];
            if (opp.team === p.team || opp.role === 'keeper') continue;
            const { dist: laneDist, t } = this.pointToSegmentDist(
              opp.x,
              opp.z,
              carrier.x,
              carrier.z,
              targetX,
              targetZ,
            );
            if (t > 0.15 && t < 0.88 && laneDist < 1.15) {
              const shiftSign = targetZ >= opp.z ? 1 : -1;
              targetZ = THREE.MathUtils.clamp(
                targetZ + shiftSign * 1.45,
                -this.halfH + 1.25,
                this.halfH - 1.25,
              );
              break;
            }
          }
        }
      } else {
        // Defend: only the designated presser chases; teammates hold tactical lanes!
        const distBall = Math.hypot(this.bx - p.x, this.bz - p.z);
        if (p.tackleRecoveryTimer > 0) {
          speed *= 0.76;
        }
        if (isPresser || (p.role === 'striker' && distBall < 4.0)) {
          if (this.owner && this.owner.team !== p.team && !(this.owner.role === 'keeper' && this.owner.keeperHoldTimer > 0)) {
            const carrier = this.owner;
            // Approach slightly goal-side/ball-side instead of lunging straight into the attacker's back
            const gx = ownGoalX - carrier.x;
            const gz = -carrier.z;
            const gLen = Math.hypot(gx, gz) || 1;
            targetX = (this.bx + carrier.x) * 0.5 + (gx / gLen) * 0.55;
            targetZ = (this.bz + carrier.z) * 0.5 + (gz / gLen) * 0.55;

            const carrierSpeed = Math.hypot(carrier.vx, carrier.vz);
            const tackleRange = carrierSpeed > 8.8 ? 2.15 : 1.85;
            const toPX = p.x - carrier.x;
            const toPZ = p.z - carrier.z;
            const toPLen = Math.hypot(toPX, toPZ) || 1;
            const frontAlign = (toPX * Math.sin(carrier.facing) + toPZ * Math.cos(carrier.facing)) / toPLen;

            if (
              p.tackleCooldown <= 0 &&
              p.tackleRecoveryTimer <= 0 &&
              distBall < tackleRange &&
              carrier.skillTimer <= 0.12 &&
              frontAlign >= -0.15 &&
              Math.random() < dt * 1.35 * tackleDiffMult
            ) {
              this.performTackle(p, this.bx - p.x, this.bz - p.z);
              return;
            }
          } else {
            targetX = this.bx;
            targetZ = this.bz;
            // Opportunistic 50/50 lunge on reachable low loose balls
            if (
              !this.owner &&
              this.by <= 0.75 &&
              p.tackleCooldown <= 0 &&
              p.tackleRecoveryTimer <= 0 &&
              distBall < 1.9 &&
              Math.hypot(this.bvx, this.bvz) > 3.5 &&
              Math.random() < dt * 0.85 * tackleDiffMult
            ) {
              this.performTackle(p, this.bx - p.x, this.bz - p.z);
              return;
            }
          }
        } else if (p.role === 'defender') {
          // Hold deep central channel between ball and own goal
          targetX = (this.bx + ownGoalX * 1.35) / 2.35;
          targetZ = THREE.MathUtils.clamp(this.bz * 0.48, -this.halfH * 0.45, this.halfH * 0.45);
        } else if (p.role === 'midfielder') {
          // Tuck inside slightly on own wing to cut passing lanes
          const isBigPitch = this.halfW > 20;
          targetX = THREE.MathUtils.clamp((this.bx + ownGoalX * 0.55) / 1.55, -this.halfW + 4.2, this.halfW - 4.2);
          targetZ = THREE.MathUtils.clamp(this.bz * 0.32 + p.laneBias * (this.halfH * (isBigPitch ? 0.48 : 0.44)), -this.halfH + 1.4, this.halfH - 1.4);
        } else {
          // Striker stays higher ready for counter-attacks
          const isBigPitch = this.halfW > 20;
          targetX = THREE.MathUtils.clamp(this.bx + attackDir * (isBigPitch ? 5.2 : 3.8), -this.halfW + 5, this.halfW - 4);
          targetZ = this.bz * 0.35;
        }
      }

      const dx = targetX - p.x;
      const dz = targetZ - p.z;
      const dist = Math.hypot(dx, dz);
      const isAIReceiving = Boolean(
        this.activePass?.receiver === p &&
        (p.receiverState === 'anticipating' || p.receiverState === 'receiving'),
      );
      if (dist > 0.28) {
        const tvx = (dx / dist) * speed;
        const tvz = (dz / dist) * speed;
        const turnSeverity = getTurnSeverity(p.vx, p.vz, dx, dz);
        if (this.owner === p && turnSeverity > 0.42 && Math.hypot(p.vx, p.vz) > 1.8) {
          p.cutBackTimer = 0.12;
        }
        const steerLambda = getMovementAccelerationLambda(
          true,
          false,
          isAIReceiving,
          false,
          this.owner === p,
          p.tackleRecoveryTimer > 0,
          p.vx * tvx + p.vz * tvz < 0,
          turnSeverity,
        );
        p.vx = dampMovementVelocity(p.vx, tvx, steerLambda, dt);
        p.vz = dampMovementVelocity(p.vz, tvz, steerLambda, dt);
        p.facing = this.dampAngle(p.facing, Math.atan2(dx, dz), 14, dt);
      } else {
        const stopLambda = getMovementDecelerationLambda(true, false, isAIReceiving, this.owner === p);
        p.vx = dampMovementVelocity(p.vx, 0, stopLambda, dt);
        p.vz = dampMovementVelocity(p.vz, 0, stopLambda, dt);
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
    const owner = this.owner;
    const ownerId = owner ? owner.id : '';

    // 1) Update timers, natural shielding check, balance recovery, and integrate velocity
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      p.prevX = p.x;
      p.prevZ = p.z;
      p.skillTimer = Math.max(0, p.skillTimer - dt);
      p.skillCooldown = Math.max(0, p.skillCooldown - dt);
      const wasTackling = p.tackleTimer > 0;
      p.tackleTimer = Math.max(0, p.tackleTimer - dt);
      if (wasTackling && p.tackleTimer === 0) {
        if (!p.tackleMadeContact) {
          p.tackleRecoveryTimer = p.isSlideTackle ? 0.38 : 0.18;
          p.balance = Math.max(0.35, p.balance - (p.isSlideTackle ? 0.16 : 0.08));
        }
        p.isSlideTackle = false;
      }
      p.tackleCooldown = Math.max(0, p.tackleCooldown - dt);
      p.slideCooldown = Math.max(0, p.slideCooldown - dt);
      p.tackleRecoveryTimer = Math.max(0, p.tackleRecoveryTimer - dt);
      p.stunTimer = Math.max(0, p.stunTimer - dt);
      p.kickAnim = Math.max(0, p.kickAnim - dt);
      p.firstTouchTimer = Math.max(0, p.firstTouchTimer - dt);
      p.cutBackTimer = Math.max(0, p.cutBackTimer - dt);
      const wasDiving = p.diveTimer > 0;
      p.diveTimer = Math.max(0, p.diveTimer - dt);
      if (wasDiving && p.diveTimer === 0 && p.role === 'keeper' && this.owner !== p) {
        const recDur = getGoalkeeperRecoveryDuration(p.gkDiveType, 0.65);
        p.gkRecoveryDuration = recDur;
        p.gkRecoveryTimer = recDur;
      }
      if (p.gkRecoveryTimer > 0) {
        p.gkRecoveryTimer = Math.max(0, p.gkRecoveryTimer - dt);
        if (p.gkRecoveryTimer === 0) {
          p.gkDiveType = 'none';
          p.diveDir = 0;
        }
      }
      p.keeperHoldTimer = Math.max(0, p.keeperHoldTimer - dt);

      const isSharpTurn = p.cutBackTimer > 0 || Math.abs(wrapAngleDelta(p.prevFacing, p.facing)) / Math.max(dt, 1e-4) > 3.8;
      stepBalanceAndContactTimers(p, dt, isSharpTurn, p.contactTimer > 0);

      if (p.tackleTimer > 0) {
        const dampLambda = p.isSlideTackle ? 2.8 : 5.5;
        p.vx = THREE.MathUtils.damp(p.vx, 0, dampLambda, dt);
        p.vz = THREE.MathUtils.damp(p.vz, 0, dampLambda, dt);
      }

      p.x += p.vx * dt;
      p.z += p.vz * dt;
    }

    // 2) Natural ball shielding intensity for the active carrier (no extra button needed)
    if (owner && owner.role !== 'keeper' && owner.skillTimer <= 0.08) {
      let bestShield = 0;
      for (let i = 0; i < this.players.length; i++) {
        const opp = this.players[i];
        if (opp.team === owner.team || opp.role === 'keeper') continue;
        const s = computeBallShieldFactor(
          owner.x,
          owner.z,
          owner.vx,
          owner.vz,
          owner.facing,
          owner.balance,
          owner.stamina,
          this.bx,
          this.bz,
          opp.x,
          opp.z,
        );
        if (s > bestShield) bestShield = s;
      }
      if (bestShield > 0.04) {
        owner.shieldIntensity = THREE.MathUtils.lerp(owner.shieldIntensity, bestShield, 1 - Math.exp(-10 * dt));
        owner.shieldTimer = 0.14;
      }
    }

    // 3) Symmetric single-pass pair collisions + shoulder-to-shoulder challenges (Home & Away identical)
    const count = this.players.length;
    const ballDistToOwner = owner ? Math.hypot(this.bx - owner.x, this.bz - owner.z) : 99;
    for (let i = 0; i < count; i++) {
      const a = this.players[i];
      for (let j = i + 1; j < count; j++) {
        const b = this.players[j];
        const collided = resolvePairCollision(_pairContactOut, a, b, dt, ownerId);
        if (!collided || a.team === b.team) continue;

        // Evaluate close shoulder-to-shoulder contest if one player currently owns the ball
        if (this.owner && (a === this.owner || b === this.owner)) {
          const carrier = this.owner;
          const challenger = a === carrier ? b : a;
          const shieldFactor = computeBallShieldFactor(
            carrier.x,
            carrier.z,
            carrier.vx,
            carrier.vz,
            carrier.facing,
            carrier.balance,
            carrier.stamina,
            this.bx,
            this.bz,
            challenger.x,
            challenger.z,
          );
          const challenge = evaluateShoulderChallenge(
            _challengeOut,
            carrier,
            challenger,
            shieldFactor,
            _pairContactOut.type,
            _pairContactOut.closingSpeed,
            ballDistToOwner,
          );

          if (challenge.outcome !== 'none') {
            carrier.contactCooldown = CONTACT_COOLDOWN_SEC;
            challenger.contactCooldown = CONTACT_COOLDOWN_SEC;
            carrier.balance = Math.max(0.35, carrier.balance - challenge.carrierBalanceLoss);
            challenger.balance = Math.max(0.35, challenger.balance - challenge.challengerBalanceLoss);

            const sideC = challenge.pushX * Math.cos(carrier.facing) - challenge.pushZ * Math.sin(carrier.facing) >= 0 ? 1 : -1;
            const sideD = -challenge.pushX * Math.cos(challenger.facing) + challenge.pushZ * Math.sin(challenger.facing) >= 0 ? 1 : -1;
            carrier.contactTimer = Math.max(carrier.contactTimer, 0.22);
            carrier.contactSide = sideC;
            challenger.contactTimer = Math.max(challenger.contactTimer, 0.22);
            challenger.contactSide = sideD;

            // Gentle bounded nudge (never teleports or breaks sprint feel)
            const nudgeScale = challenge.outcome === 'dislodge' ? 1.35 : challenge.outcome === 'jostle' ? 0.85 : 0.45;
            carrier.vx -= challenge.pushX * nudgeScale * (challenge.outcome === 'hold' ? 0.4 : 1.0);
            carrier.vz -= challenge.pushZ * nudgeScale * (challenge.outcome === 'hold' ? 0.4 : 1.0);
            challenger.vx += challenge.pushX * nudgeScale * (challenge.outcome === 'dislodge' ? 0.55 : 1.0);
            challenger.vz += challenge.pushZ * nudgeScale * (challenge.outcome === 'dislodge' ? 0.55 : 1.0);

            if (challenge.outcome === 'dislodge' && this.by <= 1.05 && this.kickLockout <= 0) {
              // Fair loose-ball knock away (no magic ownership flip, zero ping-pong!)
              this.owner = null;
              this.clearPassState();
              this.pendingHomeShot = null;
              this.activeShotId = 0;
              this.assistCandidate = null;
              const knockDirX = -challenge.pushX * 0.45 + (this.bx - carrier.x) * 0.55;
              const knockDirZ = -challenge.pushZ * 0.45 + (this.bz - carrier.z) * 0.55;
              const kLen = Math.hypot(knockDirX, knockDirZ) || 1;
              this.bvx = (knockDirX / kLen) * challenge.knockBallSpeed;
              this.bvz = (knockDirZ / kLen) * challenge.knockBallSpeed;
              this.bvy = 0.55;
              this.bSpinY *= 0.35;
              carrier.stunTimer = Math.max(carrier.stunTimer, 0.16);
              this.lastTouchPlayer = challenger;
              this.lastKicker = carrier;
              this.lastKickerIgnore = 0.24;
              this.interceptIgnorePlayer = challenger;
              this.interceptIgnoreTimer = 0.16;
              this.kickLockout = 0.10;
              this.spawnParticles(this.bx, 0.20, this.bz, 6, _whiteColor, 3.0, 0.28);
              soundEngine.pass();
              if (challenger.team === 'home') {
                this.requestAutoSwitch(challenger, true);
              } else if (carrier.team === 'home') {
                this.trickStreak = 0;
              }
            }
          }
        }
      }
    }

    // 4) Enforce pitch boundaries & tighter goalkeeper box bounds AFTER collision pass
    for (let i = 0; i < count; i++) {
      const p = this.players[i];
      if (p.role === 'keeper') {
        const attackDir = p.team === 'home' ? 1 : -1;
        const ownGoalX = -attackDir * this.halfW;
        const minX = attackDir > 0 ? ownGoalX + 0.55 : ownGoalX - 2.95;
        const maxX = attackDir > 0 ? ownGoalX + 2.95 : ownGoalX - 0.55;
        p.x = THREE.MathUtils.clamp(p.x, minX, maxX);
        p.z = THREE.MathUtils.clamp(p.z, -(this.goalHalfWidth - 0.38), this.goalHalfWidth - 0.38);
      } else {
        p.x = THREE.MathUtils.clamp(p.x, -this.halfW + 0.45, this.halfW - 0.45);
        p.z = THREE.MathUtils.clamp(p.z, -this.halfH + 0.45, this.halfH - 0.45);
      }
    }
  }

  /**
   * Lightweight first-touch reception handler shared by loose pickups and clean interceptions.
   * Returns true if the player takes possession, or false if a >23 m/s rocket deflects away.
   */
  private applyFirstTouch(player: SimPlayer): boolean {
    const inSpeed = Math.hypot(this.bvx, this.bvz);

    // Extremely powerful incoming shots (>23 m/s) deflect off outfielders instead of sticking
    if (inSpeed > 23 && player.role !== 'keeper') {
      const nX = this.bvx / inSpeed;
      const nZ = this.bvz / inSpeed;
      const deflectSpeed = inSpeed * 0.42;
      const scatter = (Math.random() - 0.5) * 0.65;
      const cosS = Math.cos(scatter);
      const sinS = Math.sin(scatter);
      this.bvx = (-nX * cosS + nZ * sinS) * deflectSpeed;
      this.bvz = (-nX * sinS - nZ * cosS) * deflectSpeed;
      this.bvy = Math.max(this.bvy, 1.5);
      this.lastTouchPlayer = player;
      this.interceptIgnorePlayer = player;
      this.interceptIgnoreTimer = 0.24;
      this.clearPassState();
      if (this.pendingHomeShot && !this.pendingHomeShot.counted && this.bvx > 1.5) {
        this.pendingHomeShot.predictedOnTarget = this.predictShotOnTarget(
          this.bx,
          this.by,
          this.bz,
          this.bvx,
          this.bvy,
          this.bvz,
          this.bSpinY,
          this.halfW,
        );
      }
      soundEngine.pass();
      this.spawnParticles(this.bx, Math.max(0.25, this.by), this.bz, 9, _whiteColor, 4.0, 0.34);
      return false;
    }

    // Slow/stationary ball settles cleanly with no extra cushion lag
    if (inSpeed <= 4.2 || player.role === 'keeper') {
      player.firstTouchTimer = 0;
      player.firstTouchDuration = 0;
      player.touchOffX = 0;
      player.touchOffZ = 0;
      return true;
    }

    const touch = computeFirstTouch(
      _firstTouchOut,
      this.bvx,
      this.bvz,
      this.by,
      player.vx,
      player.vz,
      player.facing,
    );

    player.touchOffX = touch.offX;
    player.touchOffZ = touch.offZ;
    player.firstTouchTimer = touch.duration;
    player.firstTouchDuration = touch.duration;

    if (inSpeed > 11) {
      this.spawnParticles(this.bx, Math.max(0.15, this.by * 0.5), this.bz, 4, _turfColor, 2.2, 0.25);
    }
    return true;
  }

  private updateBallPossession(dt: number) {
    // Ball-focused swept tackling (clean wins, loose pokes, and 50/50 loose-ball challenges)
    for (let i = 0; i < this.players.length; i++) {
      const tackler = this.players[i];
      if (tackler.tackleTimer <= 0 || tackler.tackleMadeContact || tackler.role === 'keeper') continue;

      const { dist: ballDist } = this.pointToSegmentDist(
        this.bx,
        this.bz,
        tackler.prevX,
        tackler.prevZ,
        tackler.x,
        tackler.z,
      );

      if (this.owner) {
        const victim = this.owner;
        if (victim.team === tackler.team) continue;
        // Preserve Sprint 2D.1 goalkeeper protected catch-and-hold period
        if (victim.role === 'keeper' && victim.keeperHoldTimer > 0) continue;
        if (this.by > 1.05) continue;

        const bodyDist = Math.hypot(tackler.x - victim.x, tackler.z - victim.z);
        const toTx = (tackler.x - victim.x) / (bodyDist || 1);
        const toTz = (tackler.z - victim.z) / (bodyDist || 1);
        const frontAlign = toTx * Math.sin(victim.facing) + toTz * Math.cos(victim.facing);

        const isSlide = tackler.isSlideTackle;
        // Skill moves evade normal challenges; only dead-on ball-side contact near feet breaks through
        const skillBreakReach = isSlide ? 0.68 : 0.62;
        if (victim.skillTimer > 0.10 && !(ballDist <= skillBreakReach && frontAlign > 0.35)) continue;

        // Ball-side advantage + Sprint 3N natural shielding integration:
        // Front/side tackles stay crisp; rear tackles against planted shielding are tempered
        const fromBehind = frontAlign < -0.20;
        const shieldFactor =
          victim.role === 'keeper'
            ? 0
            : computeBallShieldFactor(
                victim.x,
                victim.z,
                victim.vx,
                victim.vz,
                victim.facing,
                victim.balance,
                victim.stamina,
                this.bx,
                this.bz,
                tackler.x,
                tackler.z,
              );
        const reachMult = getPhysicalTackleReachMultiplier(shieldFactor, fromBehind, isSlide);
        const maxBallReach =
          (isSlide ? (fromBehind ? 1.05 : 1.52) : (fromBehind ? 0.84 : 1.18)) * reachMult;
        const maxBodyDist = isSlide
          ? (fromBehind ? 1.18 : 1.42)
          : (fromBehind ? 0.96 : 1.05);
        const exposedSprint = Math.hypot(victim.vx, victim.vz) > 8.8 && !fromBehind;
        const exposedLimit = isSlide ? 1.62 : 1.24;
        const bodyOk = bodyDist <= (exposedSprint ? exposedLimit : maxBodyDist);

        if (ballDist <= maxBallReach && bodyOk) {
          tackler.tackleMadeContact = true;
          victim.contactCooldown = CONTACT_COOLDOWN_SEC;
          tackler.contactCooldown = CONTACT_COOLDOWN_SEC;
          const isClean = !isSlide && ballDist <= 0.72 && !fromBehind && victim.skillTimer <= 0.10;
          const isCleanSlide = isSlide && ballDist <= 0.85 && !fromBehind && victim.skillTimer <= 0.10;

          if (isClean) {
            victim.stunTimer = 0.50;
            victim.balance = Math.max(0.35, victim.balance - 0.34);
            victim.contactTimer = 0.28;
            victim.contactSide = toTx * Math.cos(victim.facing) - toTz * Math.sin(victim.facing) >= 0 ? 1 : -1;
            victim.firstTouchTimer = 0;
            victim.touchOffX = 0;
            victim.touchOffZ = 0;
            tackler.firstTouchTimer = 0;
            tackler.touchOffX = 0;
            tackler.touchOffZ = 0;
            this.owner = tackler;
            this.clearPassState();
            this.pendingHomeShot = null;
            this.activeShotId = 0;
            this.assistCandidate = null;
            this.lastTouchPlayer = tackler;
            this.kickLockout = 0.30;
            this.hitstopTimer = 0.035;
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.22);
            this.spawnParticles(this.bx, 0.25, this.bz, 14, _goldColor, 5.2, 0.5);
            if (tackler.team === 'home') {
              this.playerTackles++;
              this.requestAutoSwitch(tackler, true);
            } else {
              this.trickStreak = 0;
            }
          } else {
            // Poke / slide knock-away: no automatic possession win on slides — knock ball free for reward/risk!
            const lungeLen = Math.hypot(tackler.vx, tackler.vz) || 1;
            const lx = tackler.vx / lungeLen;
            const lz = tackler.vz / lungeLen;
            const ax = (this.bx - victim.x) / (Math.hypot(this.bx - victim.x, this.bz - victim.z) || 1);
            const az = (this.bz - victim.z) / (Math.hypot(this.bx - victim.x, this.bz - victim.z) || 1);
            const pDirX = lx * 0.70 + ax * 0.30;
            const pDirZ = lz * 0.70 + az * 0.30;
            const pLen = Math.hypot(pDirX, pDirZ) || 1;
            const knockSpeed = isCleanSlide ? 4.6 : (isSlide ? 7.6 : 6.5);

            this.owner = null;
            this.clearPassState();
            this.pendingHomeShot = null;
            this.activeShotId = 0;
            this.assistCandidate = null;
            this.bvx = (pDirX / pLen) * knockSpeed;
            this.bvz = (pDirZ / pLen) * knockSpeed;
            this.bvy = isCleanSlide ? 0.95 : 1.15;
            this.bSpinY *= 0.2;
            victim.stunTimer = isCleanSlide ? 0.48 : (isSlide ? 0.28 : 0.26);
            victim.balance = Math.max(0.35, victim.balance - (isCleanSlide ? 0.30 : 0.20));
            victim.contactTimer = Math.max(victim.contactTimer, isCleanSlide ? 0.28 : 0.20);
            victim.contactSide = toTx * Math.cos(victim.facing) - toTz * Math.sin(victim.facing) >= 0 ? 1 : -1;
            this.lastTouchPlayer = tackler;
            this.lastKicker = victim;
            this.lastKickerIgnore = isCleanSlide ? 0.30 : 0.18;
            this.interceptIgnorePlayer = tackler;
            this.interceptIgnoreTimer = isCleanSlide ? 0.12 : 0.16;
            this.kickLockout = 0.08;
            if (isCleanSlide) {
              this.hitstopTimer = 0.04;
              this.shakeIntensity = Math.max(this.shakeIntensity, 0.26);
              this.spawnParticles(this.bx, 0.25, this.bz, 16, _goldColor, 5.4, 0.48);
              soundEngine.tackle();
            } else {
              soundEngine.pass();
              this.spawnParticles(this.bx, 0.22, this.bz, isSlide ? 12 : 9, _whiteColor, 4.2, 0.36);
            }
            if (tackler.team === 'home') {
              if (isCleanSlide) this.playerTackles++;
              this.requestAutoSwitch(tackler, true);
            } else {
              this.trickStreak = 0;
            }
          }
          break;
        }
      } else {
        // Loose-ball 50/50 challenge (preserve Sprint 2B per-kicker & deflection ignore timers)
        if (this.by > 0.75) continue;
        if (this.kickLockout > 0.14) continue;
        if (tackler === this.lastKicker && this.lastKickerIgnore > 0) continue;
        if (tackler === this.interceptIgnorePlayer && this.interceptIgnoreTimer > 0) continue;

        const isSlide = tackler.isSlideTackle;
        const looseReach = isSlide ? 1.38 : 1.05;
        if (ballDist <= looseReach) {
          tackler.tackleMadeContact = true;
          const prevPassTeam = this.activePass?.team || null;
          const bSpeed = Math.hypot(this.bvx, this.bvz);

          if (!isSlide && ballDist <= 0.68 && bSpeed < 11.5) {
            tackler.firstTouchTimer = 0;
            tackler.touchOffX = 0;
            tackler.touchOffZ = 0;
            this.owner = tackler;
            this.clearPassState();
            this.pendingHomeShot = null;
            this.activeShotId = 0;
            if (this.assistCandidate && this.assistCandidate.team !== tackler.team) {
              this.assistCandidate = null;
            }
            this.lastTouchPlayer = tackler;
            this.kickLockout = 0.18;
            this.spawnParticles(this.bx, 0.22, this.bz, 10, _goldColor, 4.2, 0.36);
            if (tackler.team === 'home') {
              this.playerTackles++;
              this.requestAutoSwitch(tackler, true);
            } else if (prevPassTeam === 'home') {
              this.requestAutoSwitch(this.findClosestOutfieldToBall('home'), false);
            }
          } else {
            const lungeLen = Math.hypot(tackler.vx, tackler.vz) || 1;
            const knockSpeed = isSlide
              ? (bSpeed > 12 ? THREE.MathUtils.clamp(bSpeed * 0.60, 7.0, 12.2) : 7.2)
              : (bSpeed > 12 ? THREE.MathUtils.clamp(bSpeed * 0.55, 6.5, 11.5) : 6.5);
            this.bvx = (tackler.vx / lungeLen) * knockSpeed;
            this.bvz = (tackler.vz / lungeLen) * knockSpeed;
            this.bvy = Math.max(this.bvy, isSlide ? 1.12 : 1.05);
            this.bSpinY *= 0.25;
            this.clearPassState();
            this.activeShotId = 0;
            if (this.assistCandidate && this.assistCandidate.team !== tackler.team) {
              this.assistCandidate = null;
            }
            if (this.pendingHomeShot && !this.pendingHomeShot.counted && this.bvx > 1.5) {
              this.pendingHomeShot.predictedOnTarget = this.predictShotOnTarget(
                this.bx,
                this.by,
                this.bz,
                this.bvx,
                this.bvy,
                this.bvz,
                this.bSpinY,
                this.halfW,
              );
            }
            this.lastTouchPlayer = tackler;
            this.interceptIgnorePlayer = tackler;
            this.interceptIgnoreTimer = 0.22;
            soundEngine.pass();
            this.spawnParticles(this.bx, 0.22, this.bz, 8, _whiteColor, 3.8, 0.32);
            if (tackler.team === 'home') {
              this.requestAutoSwitch(tackler, true);
            } else if (prevPassTeam === 'home') {
              this.requestAutoSwitch(this.findClosestOutfieldToBall('home'), false);
            }
          }
          break;
        }
      }
    }

    // If ball is owned, apply dynamic speed-based dribble tether, stride rhythm, cut-back lag & first-touch cushion
    if (this.owner) {
      const o = this.owner;
      const oSpeed = Math.hypot(o.vx, o.vz);
      const isStreet = this.config.mode === 'street';
      const lead = getDribbleLead(oSpeed, isStreet, o.cutBackTimer > 0);
      let tetherLambda = getDribbleTetherLambda(oSpeed);

      const fwdX = Math.sin(o.facing);
      const fwdZ = Math.cos(o.facing);
      const rightX = Math.cos(o.facing);
      const rightZ = -Math.sin(o.facing);

      // Subtle alternating foot-touch rhythm tied to existing walkPhase
      let fwdTap = 0;
      let latTap = 0;
      if (oSpeed > 0.8 && o.firstTouchTimer <= 0) {
        const cutScale = o.cutBackTimer > 0 ? 0.45 : 1.0;
        fwdTap = Math.max(0, Math.sin(o.walkPhase * 2)) * (0.03 + Math.min(0.08, oSpeed * 0.008)) * cutScale;
        latTap = Math.sin(o.walkPhase) * (0.035 + Math.min(0.035, oSpeed * 0.0035)) * cutScale;
      }

      let tx = o.x + fwdX * (lead + fwdTap) + rightX * latTap;
      let tz = o.z + fwdZ * (lead + fwdTap) + rightZ * latTap;
      let yLambda = 18;

      // Sharp direction-change lag (cut-back λ=10 for 0.12s)
      if (o.cutBackTimer > 0) {
        tetherLambda = Math.min(tetherLambda, 10);
      }

      // First-touch cushion blend easing smoothly back into normal dribble control
      if (o.firstTouchTimer > 0 && o.firstTouchDuration > 0.001) {
        const remain = THREE.MathUtils.clamp(o.firstTouchTimer / o.firstTouchDuration, 0, 1);
        tx = blendFirstTouchTarget(tx, o.x, o.touchOffX, remain);
        tz = blendFirstTouchTarget(tz, o.z, o.touchOffZ, remain);
        tetherLambda = THREE.MathUtils.lerp(tetherLambda, 9, remain);
        yLambda = 10;
      }

      // Keep tethered ball safely inside pitch walls
      tx = THREE.MathUtils.clamp(tx, -this.halfW + this.ballRadius, this.halfW - this.ballRadius);
      tz = THREE.MathUtils.clamp(tz, -this.halfH + this.ballRadius, this.halfH - this.ballRadius);

      // Velocity feed-forward prevents sprint lag behind toes while preserving inertia on turns & first touches
      const feedForward = getDribbleFeedForward(o.cutBackTimer > 0, o.firstTouchTimer > 0);
      const ffX = this.bx + o.vx * dt * feedForward;
      const ffZ = this.bz + o.vz * dt * feedForward;
      this.bx = THREE.MathUtils.clamp(
        THREE.MathUtils.damp(ffX, tx, tetherLambda, dt),
        -this.halfW + this.ballRadius,
        this.halfW - this.ballRadius,
      );
      this.bz = THREE.MathUtils.clamp(
        THREE.MathUtils.damp(ffZ, tz, tetherLambda, dt),
        -this.halfH + this.ballRadius,
        this.halfH - this.ballRadius,
      );
      const targetY = o.role === 'keeper' && o.keeperHoldTimer > 0 ? 0.92 : this.ballRadius;
      this.by = THREE.MathUtils.damp(this.by, targetY, yLambda, dt);
      this.bvx = o.vx;
      this.bvz = o.vz;
      this.bvy = 0;
      this.bSpinY *= Math.pow(0.01, dt);
      return;
    }

    if (this.kickLockout > 0) return;

    const ballSpeed = Math.hypot(this.bvx, this.bvz);

    // Passive defensive interception of moving passes (swept across frame segment, dt-safe)
    if (this.activePass && !this.activePass.deflected && this.by <= 0.95 && ballSpeed > 4.5) {
      const pass = this.activePass;
      let interceptor: SimPlayer | null = null;
      const isStreet3v3 = this.config.mode === 'street' && this.teamSize === 3;
      const baseInterceptRadius = isStreet3v3 ? 0.68 : 0.76;
      let bestInterceptDist = baseInterceptRadius;
      for (let i = 0; i < this.players.length; i++) {
        const p = this.players[i];
        if (p.team === pass.team || p.role === 'keeper' || p.stunTimer > 0) continue;
        if (p === this.lastKicker && this.lastKickerIgnore > 0) continue;
        if (p === this.interceptIgnorePlayer && this.interceptIgnoreTimer > 0) continue;

        const eligibleRadius = getInterceptionEligibilityRadius(
          baseInterceptRadius,
          p.tackleRecoveryTimer,
          ballSpeed,
          this.bvx,
          this.bvz,
          p.facing,
          p.vx,
          p.vz,
        );
        const { dist: sweptDist } = this.pointToSegmentDist(
          p.x,
          p.z,
          this.prevBx,
          this.prevBz,
          this.bx,
          this.bz,
        );
        if (sweptDist < eligibleRadius && sweptDist < bestInterceptDist) {
          bestInterceptDist = sweptDist;
          interceptor = p;
        }
      }

      if (interceptor) {
        this.lastTouchPlayer = interceptor;
        this.interceptIgnorePlayer = interceptor;
        this.interceptIgnoreTimer = 0.24;

        if (ballSpeed <= 16.5) {
          // Clean interception transitions naturally through Sprint 2A first-touch cushion
          const caught = this.applyFirstTouch(interceptor);
          if (caught) {
            this.owner = interceptor;
            this.clearPassState();
            this.assistCandidate = null;
            soundEngine.pass();
            this.spawnParticles(this.bx, Math.max(0.2, this.by), this.bz, 6, _goldColor, 3.0, 0.28);
            if (interceptor.team === 'home' && interceptor.role !== 'keeper') {
              this.requestAutoSwitch(interceptor, true);
            } else if (pass.team === 'home') {
              this.requestAutoSwitch(this.findClosestOutfieldToBall('home'), false);
            }
          }
          return;
        } else {
          // Driven fast pass: realistic boot deflection instead of magnetic swallow
          pass.deflected = true;
          if (pass.receiver.receiverState === 'anticipating' || pass.receiver.receiverState === 'receiving') {
            pass.receiver.receiverState = 'normal';
          }
          pass.receiver.receiveAssistTimer = 0;
          pass.receiver.receiveAssistDuration = 0;
          this.assistCandidate = null;
          const outX = this.bx - pass.passer.x;
          const outZ = this.bz - pass.passer.z;
          const outLen = Math.hypot(outX, outZ) || 1;
          const sideSign = ((interceptor.z - this.bz) * outX - (interceptor.x - this.bx) * outZ) >= 0 ? 1 : -1;
          const deflectSpeed = ballSpeed * 0.42;
          this.bvx = (-this.bvx / ballSpeed * 0.35 + (-outZ / outLen) * sideSign * 0.78) * deflectSpeed;
          this.bvz = (-this.bvz / ballSpeed * 0.35 + (outX / outLen) * sideSign * 0.78) * deflectSpeed;
          this.bvy = Math.max(this.bvy, 1.45);
          soundEngine.pass();
          this.spawnParticles(this.bx, Math.max(0.2, this.by), this.bz, 8, _whiteColor, 3.6, 0.32);
          if (pass.team === 'home') {
            this.requestAutoSwitch(this.findClosestOutfieldToBall('home'), false);
          }
          return;
        }
      }
    }

    // Loose ball pickup (swept for active intended receiver so crisp passes never tunnel past feet)
    let closest: SimPlayer | null = null;
    let bestD = 0.98;
    const activePassRef = this.activePass && !this.activePass.deflected ? this.activePass : null;
    this.players.forEach((p) => {
      if (p.stunTimer > 0) return;
      if (p === this.lastKicker && this.lastKickerIgnore > 0) return;
      if (p === this.interceptIgnorePlayer && this.interceptIgnoreTimer > 0) return;
      if (this.by > 1.35 && p.role !== 'keeper') return;
      const isIntended = Boolean(activePassRef && activePassRef.receiver === p);
      const maxPickup = isIntended ? 0.98 : 0.92;
      const d = isIntended
        ? this.pointToSegmentDist(p.x, p.z, this.prevBx, this.prevBz, this.bx, this.bz).dist
        : Math.hypot(p.x - this.bx, p.z - this.bz);
      if (d < maxPickup && d < bestD) {
        bestD = d;
        closest = p;
      }
    });

    if (closest) {
      const picked = closest as SimPlayer;
      const prevPassTeam = this.activePass?.team || null;
      const caught = this.applyFirstTouch(picked);
      if (caught) {
        this.owner = picked;
        this.lastTouchPlayer = picked;
        this.clearPassState();
        picked.receiverState = 'controlled';
        this.pendingHomeShot = null;
        this.activeShotId = 0;
        if (this.assistCandidate && this.assistCandidate.team !== picked.team) {
          this.assistCandidate = null;
        }
        if (picked.role === 'keeper') {
          picked.keeperHoldTimer = 0.45;
        }
        if ((picked.team === 'home' || this.localVersus.enabled) && picked.role !== 'keeper') {
          this.requestAutoSwitch(picked, true);
        } else if (prevPassTeam === 'home' && picked.team === 'away') {
          // Opponent won a home pass via loose pickup: stabilise switch to nearest home outfielder
          this.requestAutoSwitch(this.findClosestOutfieldToBall('home'), false);
        }
      } else if (prevPassTeam === 'home' && picked.team === 'away') {
        this.requestAutoSwitch(this.findClosestOutfieldToBall('home'), false);
      }
    }
  }

  /** Single-decision swept goalkeeper save evaluation (frame-rate independent across 20-60 FPS). */
  private evaluateGoalkeeperSaves(): boolean {
    if (this.owner || this.phase !== 'playing') return false;
    const ballSpeed = Math.hypot(this.bvx, this.bvz);
    if (ballSpeed < 5.5) return false;

    for (let i = 0; i < this.players.length; i++) {
      const gk = this.players[i];
      if (gk.role !== 'keeper' || gk.stunTimer > 0) continue;

      const attackDir = gk.team === 'home' ? 1 : -1;
      const incoming =
        (gk.team === 'away' && this.bvx > 5.5 && this.bx > this.halfW - 6.8) ||
        (gk.team === 'home' && this.bvx < -5.5 && this.bx < -(this.halfW - 6.8));
      if (!incoming) continue;

      // Swept crossing against goalkeeper glove plane (prevBx -> bx) prevents tunneling at 34 m/s & 50ms dt
      const planeX = gk.x + attackDir * 0.18;
      const dxSeg = this.bx - this.prevBx;
      let crossesPlane = false;
      let isPointBlank = false;
      let frac = 1;
      if (gk.team === 'away') {
        if (this.prevBx <= planeX && this.bx >= planeX && dxSeg > 1e-5) {
          crossesPlane = true;
          frac = THREE.MathUtils.clamp((planeX - this.prevBx) / dxSeg, 0, 1);
        } else if (this.prevBx > planeX && this.prevBx <= this.halfW && this.bvx > 5.5) {
          const prox = this.pointToSegmentDist(gk.x, gk.z, this.prevBx, this.prevBz, this.bx, this.bz);
          if (prox.dist <= 1.25) {
            crossesPlane = true;
            isPointBlank = true;
            frac = prox.t;
          }
        }
      } else {
        if (this.prevBx >= planeX && this.bx <= planeX && dxSeg < -1e-5) {
          crossesPlane = true;
          frac = THREE.MathUtils.clamp((planeX - this.prevBx) / dxSeg, 0, 1);
        } else if (this.prevBx < planeX && this.prevBx >= -this.halfW && this.bvx < -5.5) {
          const prox = this.pointToSegmentDist(gk.x, gk.z, this.prevBx, this.prevBz, this.bx, this.bz);
          if (prox.dist <= 1.25) {
            crossesPlane = true;
            isPointBlank = true;
            frac = prox.t;
          }
        }
      }
      if (!crossesPlane) continue;

      const hitX = THREE.MathUtils.lerp(this.prevBx, this.bx, frac);
      const hitY = THREE.MathUtils.lerp(this.prevBy, this.by, frac);
      const hitZ = THREE.MathUtils.lerp(this.prevBz, this.bz, frac);

      // Ignore balls wildly off target or above outstretched vertical reach
      if (Math.abs(hitZ) > this.goalHalfWidth + 0.22) continue;
      if (hitY < this.ballRadius - 0.1 || hitY > this.goalHeight + 0.08) continue;

      const formatMaxReach = this.teamSize === 5 ? 2.15 : 1.98;
      const maxLatReach = Math.min(formatMaxReach, this.goalHalfWidth * 0.72);
      const latDist = Math.abs(hitZ - gk.z);
      if (latDist > maxLatReach) continue;

      // Ensure every distinct incoming shot/ricochet gets exactly ONE save decision roll
      if (this.activeShotId === 0) {
        this.activeShotId = this.nextShotId++;
      }
      if (!claimGoalkeeperSaveDecision(gk, this.activeShotId)) continue;

      const latRatio = THREE.MathUtils.clamp(latDist / maxLatReach, 0, 1);
      const heightRatio = THREE.MathUtils.clamp((hitY - 0.45) / Math.max(0.5, this.goalHeight - 0.45), 0, 1);
      const shotDistance = this.lastTouchPlayer
        ? Math.hypot(hitX - this.lastTouchPlayer.x, hitZ - this.lastTouchPlayer.z)
        : 12;
      const saveChance = calculateGoalkeeperSaveProbability({
        difficulty: this.localVersus.enabled ? 'regular' : this.config.difficulty,
        keeperTeam: gk.team,
        latRatio,
        heightRatio,
        ballSpeed,
        isPointBlank,
        isLocalVersus: this.localVersus.enabled,
        isRecovering: gk.gkRecoveryTimer > 0.04,
        shotDistance,
      });

      // Determine dive visual direction matched to right-hand-rule local X axis
      const sideDot = (hitZ - gk.z) * -Math.sin(gk.facing) + (hitX - gk.x) * Math.cos(gk.facing);
      const diveDir = Math.abs(sideDot) > 0.28 ? (sideDot > 0 ? -1 : 1) : 0;
      const diveHeight = THREE.MathUtils.clamp((hitY - 0.4) / Math.max(0.5, this.goalHeight - 0.5), 0, 1);
      const diveType = classifyGoalkeeperDive(diveDir, diveHeight, isPointBlank, latRatio);
      const diveDuration = diveType === 'block_stand' ? 0.24 : 0.36 + latRatio * 0.09;

      if (Math.random() < saveChance) {
        if (gk.team === 'away') {
          this.recordPendingShotOnTarget(true);
        }

        const wasRecovering = gk.gkRecoveryTimer > 0.04;
        // Synchronize visible dive motion with actual save contact point
        gk.diveDuration = diveDuration;
        gk.diveTimer = diveDuration;
        gk.diveDir = diveDir;
        gk.diveHeight = diveHeight;
        gk.gkDiveType = diveType;
        gk.gkRecoveryTimer = 0;
        gk.gkRecoveryDuration = getGoalkeeperRecoveryDuration(diveType, latRatio);
        gk.vz = diveType === 'block_stand' ? 0 : THREE.MathUtils.clamp((hitZ - gk.z) * 5.2, -7.2, 7.2);
        gk.vx = 0;

        this.bx = hitX;
        this.by = THREE.MathUtils.clamp(hitY, this.ballRadius, this.goalHeight);
        this.bz = hitZ;
        this.clearPassState();
        this.lastTouchPlayer = gk;

        const isCatch =
          ballSpeed < 16.0 &&
          latRatio < 0.58 &&
          hitY < this.goalHeight * 0.78 &&
          !wasRecovering;

        if (isCatch) {
          this.owner = gk;
          gk.keeperHoldTimer = 0.45;
          this.assistCandidate = null;
          this.pendingHomeShot = null;
          this.activeShotId = 0;
          this.bvx = 0;
          this.bvy = 0;
          this.bvz = 0;
          this.bSpinY = 0;
          soundEngine.save();
          this.spawnParticles(this.bx, this.by, this.bz, 9, _whiteColor, 3.6, 0.36);
          this.fireCommentary('save', gk.name, 'Clean catch under pressure!');
        } else {
          // Physical parry deflection guided by shot power, height & angle away from danger
          const defl = computeSaveDeflection(_gkDeflectOut, {
            attackDir,
            hitZ,
            keeperZ: gk.z,
            diveHeight,
            ballSpeed,
            latRatio,
            isPointBlank,
          });
          this.bvx = defl.vx;
          this.bvz = defl.vz;
          this.bvy = defl.vy;
          this.bSpinY *= 0.25;
          this.kickLockout = 0.24;
          this.interceptIgnorePlayer = gk;
          this.interceptIgnoreTimer = 0.28;
          this.assistCandidate = null;
          this.pendingHomeShot = null;
          this.activeShotId = 0;
          soundEngine.save();
          this.spawnParticles(this.bx, this.by, this.bz, 11, _whiteColor, 4.8, 0.42);
          this.fireCommentary('save', gk.name, diveType === 'block_stand' ? 'Crucial close-range block!' : 'Acrobatic fingertip stop!');
        }
        return true;
      }

      // Late lunge animation when beaten on a reachable shot so keepers never freeze
      if (latRatio > 0.20) {
        gk.diveDuration = 0.35 + latRatio * 0.09;
        gk.diveTimer = gk.diveDuration;
        gk.diveDir = diveDir;
        gk.diveHeight = diveHeight;
        gk.gkDiveType = diveType;
        gk.vz = THREE.MathUtils.clamp((hitZ - gk.z) * 2.8, -4.5, 4.5);
      }
    }
    return false;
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

    // Swept goalkeeper save evaluation BEFORE goal-line check so fast shots cannot tunnel
    if (this.evaluateGoalkeeperSaves()) {
      return;
    }

    // Score detection & goal-plane on-target verification
    if (this.phase === 'playing') {
      if (this.bx > this.halfW - this.ballRadius * 0.2 && insideMouthZ && insideMouthY) {
        this.recordPendingShotOnTarget(false);
      }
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
        this.pendingHomeShot = null;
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
      this.recordPendingShotOnTarget(false);
      this.scoreHome++;
      this.netBulgeRight = 0.55;
      if (this.lastTouchPlayer?.isHero) {
        this.playerGoals++;
      } else if (this.assistCandidate?.isHero && this.assistCandidate.team === 'home') {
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
    this.pendingHomeShot = null;
    this.activeShotId = 0;
    this.assistCandidate = null;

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
      teamSize: this.teamSize,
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
      isLocalVersus: this.localVersus.enabled,
    });
    this.pushHUD();
  }

  private updateVisuals(dt: number) {
    // Update players
    this.players.forEach((p, idx) => {
      p.rig.root.position.set(p.x, 0, p.z);
      p.rig.root.rotation.y = p.facing;

      const speed = Math.hypot(p.vx, p.vz);
      const isHomeControlled = p.team === 'home' && idx === this.controlledIdx && this.phase === 'playing';
      const isAwayControlled = this.localVersus.enabled && p.team === 'away' && idx === this.awayControlledIdx && this.phase === 'playing';
      const isControlled = isHomeControlled || isAwayControlled;
      const activeCharge = isAwayControlled ? this.awayShotCharge : this.shotCharge;
      const activePressHeld = isAwayControlled ? this.awayCtxInput.pressHeld : (this.localVersus.enabled ? this.homeCtxInput.pressHeld : this.touchInput.pressHeld);
      const cosF = Math.cos(p.facing);
      const sinF = Math.sin(p.facing);
      const turnRate = dt > 1e-4 ? wrapAngleDelta(p.prevFacing, p.facing) / dt : 0;
      const latVel = p.vx * cosF - p.vz * sinF;
      const ballDx = this.bx - p.x;
      const ballDz = this.bz - p.z;
      const ballDist = Math.hypot(ballDx, ballDz);
      const ballLocalZ = ballDx * sinF + ballDz * cosF;
      const hasBall = this.owner === p;
      const isDefending = this.owner !== null && this.owner.team !== p.team;

      _animInput.speed = speed;
      _animInput.prevSpeed = p.prevSpeed;
      _animInput.dt = dt;
      _animInput.walkPhase = p.walkPhase;
      _animInput.turnRate = turnRate;
      _animInput.latVel = latVel;
      _animInput.cutBackTimer = p.cutBackTimer;
      _animInput.hasBall = hasBall;
      _animInput.ballDist = ballDist;
      _animInput.ballLocalZ = ballLocalZ;
      _animInput.kickAnim = p.kickAnim;
      _animInput.kickDuration = p.kickDuration;
      _animInput.kickType = p.kickType;
      _animInput.kickStrength = p.kickStrength;
      _animInput.kickSide = p.kickSide;
      _animInput.shotCharge = isControlled ? activeCharge : 0;
      _animInput.tackleTimer = p.tackleTimer;
      _animInput.isSlideTackle = p.isSlideTackle;
      _animInput.tackleRecoveryTimer = p.tackleRecoveryTimer;
      _animInput.diveTimer = p.diveTimer;
      _animInput.diveDuration = p.diveDuration;
      _animInput.diveDir = p.diveDir;
      _animInput.diveHeight = p.diveHeight;
      _animInput.isPressing = isControlled && activePressHeld;
      _animInput.isDefending = isDefending;
      _animInput.skillTimer = p.skillTimer;
      _animInput.shieldIntensity = hasBall ? p.shieldIntensity : 0;
      _animInput.contactTimer = p.contactTimer;
      _animInput.contactSide = p.contactSide;
      _animInput.balance = p.balance;
      _animInput.isKeeper = p.role === 'keeper';
      _animInput.gkRecoveryTimer = p.gkRecoveryTimer;
      _animInput.gkRecoveryDuration = p.gkRecoveryDuration;
      _animInput.gkDiveType = p.gkDiveType;

      if (p.rig.root.visible && !(this.phase === 'goal' && p.team === this.goalTeam)) {
        computeLocomotionPose(_animPoseOut, _animInput);
        p.walkPhase += _animPoseOut.walkPhaseStep;
        p.prevFacing = p.facing;
        p.prevSpeed = speed;
        if (p.kickAnim <= 0 && p.kickType !== 'none') p.kickType = 'none';

        const lam = _animPoseOut.blendLambda;
        if (p.skillTimer > 0) {
          // Dramatic roulette spin preserved
          p.rig.body.rotation.y += dt * 19;
          p.rig.body.position.y = Math.sin((p.skillTimer / 0.34) * Math.PI) * 0.25;
        } else {
          p.rig.body.rotation.y = dampAnimValue(p.rig.body.rotation.y, _animPoseOut.bodyYaw, lam, dt);
          p.rig.body.position.y = dampAnimValue(p.rig.body.position.y, _animPoseOut.bodyY, lam, dt);
        }

        p.rig.body.position.x = dampAnimValue(p.rig.body.position.x, _animPoseOut.bodyX, lam, dt);
        p.rig.body.rotation.x = dampAnimValue(p.rig.body.rotation.x, _animPoseOut.bodyPitch, lam, dt);
        p.rig.body.rotation.z = dampAnimValue(p.rig.body.rotation.z, _animPoseOut.bodyRoll, lam, dt);
        p.rig.leftLegPivot.rotation.x = dampAnimValue(p.rig.leftLegPivot.rotation.x, _animPoseOut.leftLegX, lam, dt);
        p.rig.rightLegPivot.rotation.x = dampAnimValue(p.rig.rightLegPivot.rotation.x, _animPoseOut.rightLegX, lam, dt);
        p.rig.leftArmPivot.rotation.x = dampAnimValue(p.rig.leftArmPivot.rotation.x, _animPoseOut.leftArmX, lam, dt);
        p.rig.rightArmPivot.rotation.x = dampAnimValue(p.rig.rightArmPivot.rotation.x, _animPoseOut.rightArmX, lam, dt);
        p.rig.leftArmPivot.rotation.z = dampAnimValue(p.rig.leftArmPivot.rotation.z, _animPoseOut.leftArmZ, lam, dt);
        p.rig.rightArmPivot.rotation.z = dampAnimValue(p.rig.rightArmPivot.rotation.z, _animPoseOut.rightArmZ, lam, dt);
      }

      p.rig.selectionRing.visible = isControlled;
      const ringMat = p.rig.selectionRing.material as THREE.MeshBasicMaterial;
      ringMat.opacity = isControlled ? 0.85 : 0;
      if (isControlled) {
        ringMat.color.setHex(isAwayControlled ? 0x38bdf8 : 0xf2b72c);
      }

      const showCharge = isControlled && activeCharge >= 0.02;
      p.rig.chargeArc.visible = showCharge;
      if (showCharge) {
        const mat = p.rig.chargeArc.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.85;
        mat.color.setHex(activeCharge > 0.65 ? 0xff4d4d : isAwayControlled ? 0x38bdf8 : 0xf2b72c);
        p.rig.chargeArc.scale.setScalar(0.85 + activeCharge * 0.65);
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

    // Update pass aim line to match the actual aimed pass recipient
    const hero = this.players[this.controlledIdx];
    if (this.phase === 'playing' && hero && this.owner === hero) {
      const { mx, mz } = this.getMoveVector();
      const target = this.findPassTarget(hero, mx, mz);
      if (target && target !== hero) {
        const pos = this.passLine.geometry.attributes.position as THREE.BufferAttribute;
        pos.setXYZ(0, hero.x, 0.06, hero.z);
        pos.setXYZ(1, target.x, 0.06, target.z);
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
    const controlled = this.localVersus.enabled ? undefined : this.players[this.controlledIdx];
    const camSettings = this.localVersus.enabled ? _localVersusCameraSettings : this.cameraSettings;

    // Smoothly align Third-Person Follow yaw to the horizontal attacking-goal sightline
    // (never driven directly by joystick or player facing flips — zero feedback loop)
    let followYaw = Number.NaN;
    if (!this.localVersus.enabled && camSettings.mode === 'follow' && controlled) {
      const attackYaw = Math.PI / 2;
      const goalDx = this.halfW - controlled.x;
      const goalDz = -controlled.z;
      const goalYaw = Math.hypot(goalDx, goalDz) > 0.5 ? Math.atan2(goalDx, goalDz) : attackYaw;
      const clampedGoalYaw = attackYaw + THREE.MathUtils.clamp(wrapAngleDelta(attackYaw, goalYaw), -0.28, 0.28);
      this.cameraFollowYaw += wrapAngleDelta(this.cameraFollowYaw, clampedGoalYaw) * (1 - Math.exp(-1.6 * dt));
      followYaw = this.cameraFollowYaw;
    }

    updateCameraTarget(
      this.cameraTarget,
      camSettings,
      this.teamSize,
      this.config.mode === 'street',
      this.halfW,
      this.halfH,
      this.phase,
      this.bx,
      this.bz,
      controlled?.x ?? Number.NaN,
      controlled?.z ?? Number.NaN,
      this.players,
      followYaw,
    );

    const sx = (Math.random() - 0.5) * this.shakeIntensity;
    const sy = (Math.random() - 0.5) * this.shakeIntensity;
    const smoothing = camSettings.smoothing;
    const target = this.cameraTarget;

    this.camera.position.x = dampCameraValue(this.camera.position.x, target.x, smoothing, dt) + sx;
    this.camera.position.y = dampCameraValue(this.camera.position.y, target.y, smoothing, dt) + sy;
    this.camera.position.z = dampCameraValue(this.camera.position.z, target.z, smoothing, dt);

    this.cameraLook.set(
      dampCameraValue(this.cameraLook.x, target.lookX, smoothing, dt),
      dampCameraValue(this.cameraLook.y, target.lookY, smoothing, dt),
      dampCameraValue(this.cameraLook.z, target.lookZ, smoothing, dt),
    );
    const desiredFov = getTargetCameraFov(camSettings.mode, this.phase);
    const nextFov = dampCameraValue(this.camera.fov, desiredFov, smoothing, dt);
    if (Math.abs(nextFov - this.camera.fov) > 0.01) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.lookAt(this.cameraLook);
  }

  private syncArenaPresentation() {
    if (!this.arena) return;
    const showFull = this.phase !== 'playing';
    if (this.arena.presentationGroup.visible !== showFull) {
      this.arena.presentationGroup.visible = showFull;
    }
  }

  private updateCrowd(dt: number, excited: boolean) {
    if (!this.arena || !this.arena.presentationGroup.visible) return;
    this.crowdAnimTimer += dt * (excited ? 9.5 : 2.1);
    this.crowdUpdateAccum += dt;
    const interval = excited
      ? this.graphicsConfig.crowdExcitedInterval
      : this.graphicsConfig.crowdAmbientInterval;
    if (excited === this.crowdLastExcited && this.crowdUpdateAccum < interval) {
      return;
    }
    this.crowdLastExcited = excited;
    this.crowdUpdateAccum = 0;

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
    this.rainUpdateAccum += dt;
    if (this.rainUpdateAccum < this.graphicsConfig.rainInterval) {
      return;
    }
    const stepDt = this.rainUpdateAccum;
    this.rainUpdateAccum = 0;

    const attr = this.arena.rainPoints.geometry.attributes.position as THREE.BufferAttribute;
    const drop = stepDt * 11.5;
    for (let i = 0; i < attr.count; i++) {
      let y = attr.getY(i) - drop;
      if (y < 0) y = 13.5 + Math.random() * 2;
      attr.setY(i, y);
    }
    attr.needsUpdate = true;
  }

  private updateParticles(dt: number) {
    if (!this.particlesNeedFlush) return;

    let activeCount = 0;
    for (let i = 0; i < this.maxParticles; i++) {
      const pt = this.particles[i];
      if (pt.life > 0) {
        pt.life -= dt;
        if (pt.life > 0) {
          activeCount++;
          pt.vy -= 12 * dt;
          pt.x += pt.vx * dt;
          pt.y = Math.max(0.05, pt.y + pt.vy * dt);
          pt.z += pt.vz * dt;
          const s = (pt.life / pt.maxLife) * pt.size;
          _dummy.position.set(pt.x, pt.y, pt.z);
          _dummy.rotation.set(pt.life * 6, pt.life * 4, 0);
          _dummy.scale.setScalar(s);
          _dummy.updateMatrix();
          this.particleMesh.setMatrixAt(i, _dummy.matrix);
          this.particleMesh.setColorAt(i, pt.color);
          continue;
        }
      }
      _dummy.position.set(0, -30, 0);
      _dummy.scale.setScalar(0.001);
      _dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    this.particlesNeedFlush = activeCount > 0;
  }

  private dampAngle(a: number, b: number, lambda: number, dt: number): number {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * (1 - Math.exp(-lambda * dt));
  }

  private pushHUD() {
    const hero = this.players[this.controlledIdx];
    const awayHero = this.localVersus.enabled ? this.players[this.awayControlledIdx] : undefined;
    const touchTeam: 'home' | 'away' = this.localVersus.enabled
      ? (this.localVersus.awayInput === 'touch' ? 'away' : 'home')
      : 'home';
    const touchPlayer = touchTeam === 'away' ? awayHero : hero;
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
      teamSize: this.teamSize,
      isLocalVersus: this.localVersus.enabled,
      touchHasBall: Boolean(touchPlayer && this.owner === touchPlayer),
      touchTeam,
      awayStamina: awayHero ? Math.round(awayHero.stamina) : 100,
      awayShotCharge: this.awayShotCharge,
    });
  }
}
