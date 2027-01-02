import {
  CareerStats,
  CameraSettings,
  DEFAULT_QONCE_WORLD,
  HometownWorld,
  PlayerProfile,
  ScoutingReport,
  SquadSelectionState,
  TournamentState,
} from '../types';
import {
  DEFAULT_SQUAD_ROSTER,
  DEFAULT_SQUAD_SELECTION,
  normalizeSquadIds,
} from '../data/roster';
import {
  DEFAULT_CAMERA_SETTINGS,
  loadCameraSettings as readCameraSettings,
  saveCameraSettings as writeCameraSettings,
} from './cameraSettings.mjs';
import {
  DEFAULT_MATCH_DURATION_SEC,
  normalizeMatchDuration,
} from './specialShots.mjs';

const KEYS = {
  profile: 'ecss_profile_v1',
  stats: 'ecss_stats_v1',
  world: 'ecss_world_v1',
  scout: 'ecss_scout_v1',
  tournament: 'ecss_tournament_v1',
  squadSelection: 'ecss_squad_selection_v1',
  matchPrefs: 'ecss_match_prefs_v1',
};

export interface MatchPreferences {
  matchDurationSec: number;
  arcadeModeEnabled: boolean;
}

export const DEFAULT_MATCH_PREFERENCES: MatchPreferences = {
  matchDurationSec: DEFAULT_MATCH_DURATION_SEC,
  arcadeModeEnabled: true,
};

export function loadMatchPreferences(): MatchPreferences {
  try {
    const raw = localStorage.getItem(KEYS.matchPrefs);
    if (!raw) return { ...DEFAULT_MATCH_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<MatchPreferences> & { superShotsEnabled?: boolean };
    return {
      matchDurationSec: normalizeMatchDuration(parsed.matchDurationSec, DEFAULT_MATCH_DURATION_SEC),
      // Read the previous field so existing offline preferences keep their choice.
      arcadeModeEnabled: typeof parsed.arcadeModeEnabled === 'boolean'
        ? parsed.arcadeModeEnabled
        : typeof parsed.superShotsEnabled === 'boolean' ? parsed.superShotsEnabled : true,
    };
  } catch {
    return { ...DEFAULT_MATCH_PREFERENCES };
  }
}

export function saveMatchPreferences(prefs: MatchPreferences): MatchPreferences {
  const normalized: MatchPreferences = {
    matchDurationSec: normalizeMatchDuration(prefs.matchDurationSec, DEFAULT_MATCH_DURATION_SEC),
    arcadeModeEnabled: Boolean(prefs.arcadeModeEnabled),
  };
  try {
    localStorage.setItem(KEYS.matchPrefs, JSON.stringify(normalized));
  } catch {
    // ignore storage quota errors
  }
  return normalized;
}

export { DEFAULT_CAMERA_SETTINGS };

export function loadCameraSettings(): CameraSettings {
  return readCameraSettings();
}

export function saveCameraSettings(settings: CameraSettings): CameraSettings {
  return writeCameraSettings(settings);
}

export const DEFAULT_PROFILE: PlayerProfile = {
  name: 'Elandré Booth',
  nickname: 'Golden Boot',
  jerseyNumber: 10,
  position: 'ST',
  preferredFoot: 'Right',
  playStyle: 'Speed Finisher',
  skinTone: '#8c5a37',
  hairColor: '#141210',
  bootColor: '#f2b72c',
  commentaryLang: 'isiXhosa',
  hometown: 'Qonce',
  province: 'Eastern Cape',
  favoriteClubId: 'qonce-city',
};

export const DEFAULT_STATS: CareerStats = {
  respect: 150,
  matches: 0,
  wins: 0,
  draws: 0,
  losses: 0,
  goals: 0,
  assists: 0,
  tricks: 0,
  tackles: 0,
  trophies: 0,
  rivalryWins: 0,
  potm: 0,
  bestStreak: 0,
  currentStreak: 0,
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...JSON.parse(raw) } as T;
  } catch {
    return fallback;
  }
}

export function loadProfile(): PlayerProfile {
  return safeRead<PlayerProfile>(KEYS.profile, DEFAULT_PROFILE);
}

export function saveProfile(profile: PlayerProfile): void {
  try {
    localStorage.setItem(KEYS.profile, JSON.stringify(profile));
  } catch {
    // ignore storage quota errors
  }
}

export function loadStats(): CareerStats {
  return safeRead<CareerStats>(KEYS.stats, DEFAULT_STATS);
}

export function saveStats(stats: CareerStats): void {
  try {
    localStorage.setItem(KEYS.stats, JSON.stringify(stats));
  } catch {
    // ignore
  }
}

export function loadWorld(): HometownWorld {
  try {
    const raw = localStorage.getItem(KEYS.world);
    if (!raw) return DEFAULT_QONCE_WORLD;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.clubs) || parsed.clubs.length < 2) {
      return DEFAULT_QONCE_WORLD;
    }
    return parsed as HometownWorld;
  } catch {
    return DEFAULT_QONCE_WORLD;
  }
}

export function saveWorld(world: HometownWorld): void {
  try {
    localStorage.setItem(KEYS.world, JSON.stringify(world));
  } catch {
    // ignore
  }
}

export function loadScoutReport(): ScoutingReport | null {
  try {
    const raw = localStorage.getItem(KEYS.scout);
    return raw ? (JSON.parse(raw) as ScoutingReport) : null;
  } catch {
    return null;
  }
}

export function saveScoutReport(report: ScoutingReport): void {
  try {
    localStorage.setItem(KEYS.scout, JSON.stringify(report));
  } catch {
    // ignore
  }
}

export function loadTournament(): TournamentState | null {
  try {
    const raw = localStorage.getItem(KEYS.tournament);
    return raw ? (JSON.parse(raw) as TournamentState) : null;
  } catch {
    return null;
  }
}

export function saveTournament(state: TournamentState | null): void {
  try {
    if (!state) localStorage.removeItem(KEYS.tournament);
    else localStorage.setItem(KEYS.tournament, JSON.stringify(state));
  } catch {
    // ignore
  }
}

export function loadSquadSelection(): SquadSelectionState {
  try {
    const raw = localStorage.getItem(KEYS.squadSelection);
    if (!raw) return DEFAULT_SQUAD_SELECTION;
    const parsed = JSON.parse(raw) as Partial<SquadSelectionState>;
    const validIds = new Set(DEFAULT_SQUAD_ROSTER.map((p) => p.id));
    const heroId = parsed.heroId && validIds.has(parsed.heroId)
      ? parsed.heroId
      : DEFAULT_SQUAD_SELECTION.heroId;
    const viewedCardPlayerId = parsed.viewedCardPlayerId && validIds.has(parsed.viewedCardPlayerId)
      ? parsed.viewedCardPlayerId
      : heroId;
    return {
      version: 1,
      heroId,
      squad3v3Ids: normalizeSquadIds(
        DEFAULT_SQUAD_ROSTER,
        Array.isArray(parsed.squad3v3Ids) ? parsed.squad3v3Ids : DEFAULT_SQUAD_SELECTION.squad3v3Ids,
        heroId,
        3,
      ),
      squad5v5Ids: normalizeSquadIds(
        DEFAULT_SQUAD_ROSTER,
        Array.isArray(parsed.squad5v5Ids) ? parsed.squad5v5Ids : DEFAULT_SQUAD_SELECTION.squad5v5Ids,
        heroId,
        5,
      ),
      viewedCardPlayerId,
    };
  } catch {
    return DEFAULT_SQUAD_SELECTION;
  }
}

export function saveSquadSelection(state: SquadSelectionState): void {
  try {
    localStorage.setItem(KEYS.squadSelection, JSON.stringify({ ...state, version: 1 }));
  } catch {
    // ignore storage quota errors
  }
}
