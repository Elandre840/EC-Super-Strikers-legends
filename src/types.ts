export type GameMode = 'quick' | 'street' | 'tournament';
export type Difficulty = 'rookie' | 'regular' | 'legend';
export type TeamSize = 3 | 5;
export type CommentaryLang = 'English' | 'isiXhosa' | 'Afrikaans';
export type CameraMode = 'broadcast' | 'follow' | 'global' | 'side';
export type LocalInputDevice = 'gamepad' | 'touch' | 'keyboard';
export interface LocalVersusConfig {
  enabled: boolean;
  homeInput: LocalInputDevice;
  awayInput: LocalInputDevice;
  teamSize?: TeamSize;
  cameraMode?: CameraMode;
}
export interface CameraSettings {
  mode: CameraMode;
  zoom: number;
  height: number;
  smoothing: number;
}
export type Position = 'ST' | 'CAM' | 'LW' | 'CM' | 'RB';
export type PlayStyle = 'Speed Finisher' | 'Street Trickster' | 'Clinical Striker' | 'Box-to-Box';
export type PlayingArchetype = 'SPEEDSTER' | 'PLAYMAKER' | 'FINISHER' | 'BALL_WINNER' | 'ALL_ROUNDER';

export interface PlayerAttributes {
  pace: number;
  acceleration: number;
  agility: number;
  ballControl: number;
  passing: number;
  shooting: number;
  strength: number;
  balance: number;
  stamina: number;
  tacticalAwareness: number;
}

export interface PlayerProfile {
  name: string;
  nickname: string;
  jerseyNumber: number;
  position: Position;
  preferredFoot: 'Right' | 'Left' | 'Both';
  playStyle: PlayStyle;
  skinTone: string;
  hairColor: string;
  bootColor: string;
  commentaryLang: CommentaryLang;
  hometown: string;
  province: string;
  favoriteClubId: string;
  attributes?: Partial<PlayerAttributes>;
}

export type RosterPosition = 'GK' | 'DF' | 'MF' | 'ST';

export interface RosterPlayer {
  id: string;
  displayName: string;
  nickname: string;
  jerseyNumber: number;
  position: RosterPosition;
  portraitUrl: string;
  clubId: string;
  preferredFoot: 'Right' | 'Left' | 'Both';
  playStyle: PlayStyle;
  skinTone: string;
  hairColor: string;
  bootColor: string;
  source: 'built-in' | 'custom';
  isDefaultHero?: boolean;
  attributes?: Partial<PlayerAttributes>;
}

export interface SquadSelectionState {
  version: number;
  heroId: string;
  squad3v3Ids: string[];
  squad5v5Ids: string[];
  viewedCardPlayerId: string;
}

export interface Club {
  id: string;
  name: string;
  shortName: string;
  identity: string;
  rivalryHook: string;
  playStyle: 'Technical' | 'Counter' | 'Physical' | 'Balanced';
  primaryHex: string;
  secondaryHex: string;
  rating: number;
  teammates: string[];
}

export interface HometownWorld {
  town: string;
  province: string;
  country: string;
  worldTitle: string;
  stadiumName: string;
  derbyName: string;
  vibe: string;
  crowdChants: string[];
  clubs: Club[];
  isCustomAI: boolean;
}

export interface RankTier {
  level: number;
  title: string;
  minRespect: number;
  ovrBase: number;
}

export const RANK_LADDER: RankTier[] = [
  { level: 1, title: 'Street Kid', minRespect: 0, ovrBase: 64 },
  { level: 2, title: 'Local Talent', minRespect: 350, ovrBase: 68 },
  { level: 3, title: 'Rising Star', minRespect: 850, ovrBase: 72 },
  { level: 4, title: 'Club Hero', minRespect: 1600, ovrBase: 76 },
  { level: 5, title: 'Town Legend', minRespect: 2700, ovrBase: 80 },
  { level: 6, title: 'Provincial Star', minRespect: 4100, ovrBase: 84 },
  { level: 7, title: 'National Hero', minRespect: 5900, ovrBase: 87 },
  { level: 8, title: 'International Star', minRespect: 8000, ovrBase: 90 },
  { level: 9, title: 'Super Striker', minRespect: 10800, ovrBase: 93 },
  { level: 10, title: 'Football Immortal', minRespect: 14500, ovrBase: 96 },
];

export interface CareerStats {
  respect: number;
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  goals: number;
  assists: number;
  tricks: number;
  tackles: number;
  trophies: number;
  rivalryWins: number;
  potm: number;
  bestStreak: number;
  currentStreak: number;
}

export interface ScoutingReport {
  tagline: string;
  scoutNote: string;
  signatureMove: string;
  nextChallenge: string;
}

export interface MatchSummary {
  mode: GameMode;
  teamSize?: TeamSize;
  homeClub: Club;
  awayClub: Club;
  scoreHome: number;
  scoreAway: number;
  playerGoals: number;
  playerAssists: number;
  playerTricks: number;
  playerTackles: number;
  shotsOnTarget: number;
  possessionPct: number;
  respectEarned: number;
  respectBreakdown: { label: string; points: number }[];
  won: boolean;
  draw: boolean;
  isTournamentFinal?: boolean;
  wonCup?: boolean;
  lastGoalMinute?: number;
  isLocalVersus?: boolean;
}

export interface LiveHUDState {
  phase: 'attract' | 'kickoff' | 'playing' | 'goal' | 'halftime' | 'fulltime';
  scoreHome: number;
  scoreAway: number;
  timeRemaining: number;
  matchDuration: number;
  stamina: number;
  shotCharge: number;
  skillCooldown: number;
  hasBall: boolean;
  canSwitch: boolean;
  goalScorer: string;
  goalTeam: 'home' | 'away' | null;
  goalDetail: string;
  trickStreak: number;
  muted: boolean;
  paused: boolean;
  teamSize: TeamSize;
  isLocalVersus?: boolean;
  touchHasBall?: boolean;
  touchTeam?: 'home' | 'away';
  isReceivingPass?: boolean;
  touchIsReceiving?: boolean;
  chargeAction?: string;
  chargeValue?: number;
  awayChargeAction?: string;
  awayChargeValue?: number;
  awayStamina?: number;
  awayShotCharge?: number;
  arcadeModeEnabled?: boolean;
  homeSuperEnergy?: number;
  awaySuperEnergy?: number;
  homeSuperReady?: boolean;
  awaySuperReady?: boolean;
  superShotActive?: boolean;
}

export interface PerformanceDiagnosticsSnapshot {
  currentFps: number;
  rollingFps: number;
  averageFrameMs: number;
  maxFrameMs: number;
  frameSpikes: number;
  simulationUpdatesPerSecond: number;
  simulationDeltaMs: number;
  sampleCount: number;
  graphicsProfile: 'high' | 'balanced' | 'low';
  devicePixelRatio: number;
  rendererWidth: number;
  rendererHeight: number;
  heapUsedMb: number | null;
}

export interface CommentaryLine {
  id: number;
  line: string;
  crowdTag: string;
  hypeLevel: number;
  minute: number;
  isAI?: boolean;
}

export interface TournamentState {
  round: 'semi' | 'final' | 'champion';
  playerClubId: string;
  semiOpponentId: string;
  finalOpponentId: string;
  semiScore?: [number, number];
  finalScore?: [number, number];
}

export const DEFAULT_QONCE_WORLD: HometownWorld = {
  town: 'Qonce',
  province: 'Eastern Cape',
  country: 'South Africa',
  worldTitle: 'Qonce Community League',
  stadiumName: 'Buffalo Floodlight Arena',
  derbyName: 'The Qonce Night Derby',
  vibe: 'Mist rolls over the Eastern Cape hills as floodlights snap on over wet emerald grass and the whole town gathers along the fence.',
  crowdChants: [
    'Qonce! Qonce! Respect is earned!',
    'Laduma! Light up the night!',
    'One town, one pitch, one dream!',
  ],
  isCustomAI: false,
  clubs: [
    {
      id: 'qonce-city',
      name: 'Qonce City FC',
      shortName: 'QCF',
      identity: 'Balanced starter club and Community Cup favorites.',
      rivalryHook: 'Historic derby rivalry with Breidbach United.',
      playStyle: 'Balanced',
      primaryHex: '#f2b72c',
      secondaryHex: '#15181f',
      rating: 79,
      teammates: ['Lundi M.', 'Diego T.', 'Chesnique T.', 'Letisha T.', 'Elsandre T.'],
    },
    {
      id: 'breidbach-utd',
      name: 'Breidbach United',
      shortName: 'BBU',
      identity: 'Technical passing side with crisp midfield triangles.',
      rivalryHook: 'Relentless rivals of Qonce City FC.',
      playStyle: 'Technical',
      primaryHex: '#2f80ed',
      secondaryHex: '#f6f4ee',
      rating: 78,
      teammates: ['Siyabonga K.', 'Kamo P.', 'Brandon V.', 'Devon A.', 'Liam J.'],
    },
    {
      id: 'zwelitsha-arrows',
      name: 'Zwelitsha Arrows',
      shortName: 'ZWA',
      identity: 'Electric counter-attacking wingers who break fast.',
      rivalryHook: 'High-intensity clash against Zone 14 FC.',
      playStyle: 'Counter',
      primaryHex: '#22c55e',
      secondaryHex: '#111827',
      rating: 80,
      teammates: ['Thabo N.', 'Anathi S.', 'Lukhanyo D.', 'Sanele M.', 'Bonga K.'],
    },
    {
      id: 'zone-14',
      name: 'Zone 14 FC',
      shortName: 'Z14',
      identity: 'Physical street-style unit built for dramatic moments.',
      rivalryHook: 'Born for packed fences and last-minute winners.',
      playStyle: 'Physical',
      primaryHex: '#e04f3e',
      secondaryHex: '#16161a',
      rating: 82,
      teammates: ['Mpho R.', 'Buhle G.', 'Sipho Z.', 'Ayanda N.', 'Tshepo L.'],
    },
    {
      id: 'buffalo-rangers',
      name: 'Buffalo Rangers',
      shortName: 'BFR',
      identity: 'Tough defensive unit and beloved cup underdogs.',
      rivalryHook: 'Knockout specialists with fearless loyal fans.',
      playStyle: 'Balanced',
      primaryHex: '#e5e7eb',
      secondaryHex: '#1d4ed8',
      rating: 76,
      teammates: ['Yanga M.', 'Tiaan B.', 'Rethabile M.', 'Kobus V.', 'Xola P.'],
    },
  ],
};

export const SKIN_TONES = [
  '#4a2e1e',
  '#6b442a',
  '#8c5a37',
  '#b47b52',
  '#d2a27d',
  '#ecc8ab',
];

export const BOOT_COLORS = [
  { name: 'Floodlight Gold', hex: '#f2b72c' },
  { name: 'Chalk White', hex: '#f5f5f5' },
  { name: 'Derby Crimson', hex: '#e04f3e' },
  { name: 'Emerald Strike', hex: '#22c55e' },
  { name: 'Midnight Cyan', hex: '#38bdf8' },
];

export function getRankForRespect(respect: number): {
  current: RankTier;
  next: RankTier | null;
  progressPct: number;
  ovr: number;
} {
  let current = RANK_LADDER[0];
  let next: RankTier | null = RANK_LADDER[1];
  for (let i = 0; i < RANK_LADDER.length; i++) {
    if (respect >= RANK_LADDER[i].minRespect) {
      current = RANK_LADDER[i];
      next = RANK_LADDER[i + 1] ?? null;
    }
  }
  const progressPct = next
    ? Math.min(100, Math.round(((respect - current.minRespect) / (next.minRespect - current.minRespect)) * 100))
    : 100;
  const ovrBonus = next ? Math.floor((progressPct / 100) * 3) : 3;
  return {
    current,
    next,
    progressPct,
    ovr: Math.min(99, current.ovrBase + ovrBonus),
  };
}
