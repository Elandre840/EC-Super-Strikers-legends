import { RosterPlayer, SquadSelectionState, TeamSize } from '../types';

/**
 * Configurable EC Super Strikers squad roster.
 * All portraits are locally cropped/compressed from the supplied photos
 * and bundled inside public/assets/portraits/ so they work 100% offline.
 *
 * Designed for future expansion (custom/uploaded players can be appended
 * with `source: 'custom'` without altering the football engine).
 *
 * Note: Default positions, jersey numbers, and preferred feet below are
 * balanced starting assignments for 3v3 & 5v5 formations and can be updated
 * here in one place anytime. No career stats are invented here.
 */
export const DEFAULT_SQUAD_ROSTER: RosterPlayer[] = [
  {
    id: 'elandre-booth',
    displayName: 'Elandré Booth',
    nickname: 'Golden Boot',
    jerseyNumber: 10,
    position: 'ST',
    portraitUrl: '/assets/portraits/elandre-booth.jpg',
    clubId: 'qonce-city',
    preferredFoot: 'Right',
    playStyle: 'Speed Finisher',
    skinTone: '#b47b52',
    hairColor: '#1a1412',
    bootColor: '#f2b72c',
    source: 'built-in',
    isDefaultHero: true,
  },
  {
    id: 'aickin-delange',
    displayName: 'Aickin Delange',
    nickname: '',
    jerseyNumber: 9,
    position: 'ST',
    portraitUrl: '/assets/portraits/aickin-delange.jpg',
    clubId: 'qonce-city',
    preferredFoot: 'Right',
    playStyle: 'Clinical Striker',
    skinTone: '#8c5a37',
    hairColor: '#141210',
    bootColor: '#f5f5f5',
    source: 'built-in',
  },
  {
    id: 'bevin-booth',
    displayName: 'Bevin Booth',
    nickname: '',
    jerseyNumber: 7,
    position: 'MF',
    portraitUrl: '/assets/portraits/bevin-booth.jpg',
    clubId: 'qonce-city',
    preferredFoot: 'Right',
    playStyle: 'Street Trickster',
    skinTone: '#b47b52',
    hairColor: '#141210',
    bootColor: '#38bdf8',
    source: 'built-in',
  },
  {
    id: 'letisha-tommy',
    displayName: 'Letisha Tommy',
    nickname: '',
    jerseyNumber: 8,
    position: 'MF',
    portraitUrl: '/assets/portraits/letisha-tommy.jpg',
    clubId: 'qonce-city',
    preferredFoot: 'Right',
    playStyle: 'Box-to-Box',
    skinTone: '#b47b52',
    hairColor: '#261a14',
    bootColor: '#f2b72c',
    source: 'built-in',
  },
  {
    id: 'ronique-mapoe',
    displayName: 'Ronique Mapoe',
    nickname: '',
    jerseyNumber: 11,
    position: 'MF',
    portraitUrl: '/assets/portraits/ronique-mapoe.jpg',
    clubId: 'qonce-city',
    preferredFoot: 'Right',
    playStyle: 'Street Trickster',
    skinTone: '#d2a27d',
    hairColor: '#1d1411',
    bootColor: '#e04f3e',
    source: 'built-in',
  },
  {
    id: 'reshane-mapoe',
    displayName: 'Reshane Mapoe',
    nickname: '',
    jerseyNumber: 1,
    position: 'GK',
    portraitUrl: '/assets/portraits/reshane-mapoe.jpg',
    clubId: 'qonce-city',
    preferredFoot: 'Right',
    playStyle: 'Box-to-Box',
    skinTone: '#6b442a',
    hairColor: '#121010',
    bootColor: '#f5f5f5',
    source: 'built-in',
  },
  {
    id: 'reshane-junior-mapoe',
    displayName: 'Reshane Junior Mapoe',
    nickname: '',
    jerseyNumber: 12,
    position: 'GK',
    portraitUrl: '/assets/portraits/reshane-junior-mapoe.jpg',
    clubId: 'qonce-city',
    preferredFoot: 'Right',
    playStyle: 'Box-to-Box',
    skinTone: '#a5724e',
    hairColor: '#141210',
    bootColor: '#22c55e',
    source: 'built-in',
  },
  {
    id: 'diego-tommy',
    displayName: 'Diego Tommy',
    nickname: '',
    jerseyNumber: 4,
    position: 'DF',
    portraitUrl: '/assets/portraits/diego-tommy.jpg',
    clubId: 'qonce-city',
    preferredFoot: 'Right',
    playStyle: 'Box-to-Box',
    skinTone: '#b47b52',
    hairColor: '#141210',
    bootColor: '#f2b72c',
    source: 'built-in',
  },
  {
    id: 'chesnique-tommy',
    displayName: 'Chesnique Tommy',
    nickname: '',
    jerseyNumber: 5,
    position: 'DF',
    portraitUrl: '/assets/portraits/chesnique-tommy.jpg',
    clubId: 'qonce-city',
    preferredFoot: 'Right',
    playStyle: 'Box-to-Box',
    skinTone: '#9e6b46',
    hairColor: '#141210',
    bootColor: '#38bdf8',
    source: 'built-in',
  },
  {
    id: 'roche-mapoe',
    displayName: 'Roche Mapoe',
    nickname: '',
    jerseyNumber: 2,
    position: 'DF',
    portraitUrl: '/assets/portraits/roche-mapoe.jpg',
    clubId: 'qonce-city',
    preferredFoot: 'Right',
    playStyle: 'Speed Finisher',
    skinTone: '#b47b52',
    hairColor: '#141210',
    bootColor: '#f2b72c',
    source: 'built-in',
  },
];

export const DEFAULT_HERO_PLAYER: RosterPlayer =
  DEFAULT_SQUAD_ROSTER.find((p) => p.isDefaultHero) || DEFAULT_SQUAD_ROSTER[0];

export const DEFAULT_SQUAD_SELECTION: SquadSelectionState = {
  version: 1,
  heroId: DEFAULT_HERO_PLAYER.id,
  squad3v3Ids: ['reshane-mapoe', 'diego-tommy', DEFAULT_HERO_PLAYER.id],
  squad5v5Ids: ['reshane-mapoe', 'diego-tommy', 'letisha-tommy', 'bevin-booth', DEFAULT_HERO_PLAYER.id],
  viewedCardPlayerId: DEFAULT_HERO_PLAYER.id,
};

export function findRosterPlayer(roster: RosterPlayer[], id: string): RosterPlayer | undefined {
  return roster.find((p) => p.id === id);
}

/**
 * Ensures no duplicates, valid IDs, controlled hero is always included,
 * a goalkeeper slot exists whenever a GK is in the roster, and exact count matches teamSize.
 */
export function normalizeSquadIds(
  roster: RosterPlayer[],
  candidateIds: string[],
  heroId: string,
  teamSize: TeamSize,
): string[] {
  const validSet = new Set(roster.map((p) => p.id));
  const unique: string[] = [];

  for (const id of candidateIds) {
    if (validSet.has(id) && !unique.includes(id)) {
      unique.push(id);
    }
  }

  const resolvedHeroId = validSet.has(heroId) ? heroId : roster[0]?.id;
  if (resolvedHeroId && !unique.includes(resolvedHeroId)) {
    unique.unshift(resolvedHeroId);
  }

  // Guarantee at least one goalkeeper when a GK exists in the roster
  const hasGK = unique.some((id) => findRosterPlayer(roster, id)?.position === 'GK');
  if (!hasGK) {
    const gk = roster.find((p) => p.position === 'GK' && !unique.includes(p.id));
    if (gk) {
      if (unique.length >= teamSize) {
        const replaceIdx = unique.findIndex((id) => id !== resolvedHeroId);
        if (replaceIdx >= 0) unique[replaceIdx] = gk.id;
        else unique.push(gk.id);
      } else {
        unique.push(gk.id);
      }
    }
  }

  // Fill remaining slots from roster without duplicates
  for (const player of roster) {
    if (unique.length >= teamSize) break;
    if (!unique.includes(player.id)) {
      unique.push(player.id);
    }
  }

  // Trim if over limit (never drop hero or the sole GK)
  while (unique.length > teamSize) {
    const gkCount = unique.filter((id) => findRosterPlayer(roster, id)?.position === 'GK').length;
    let removeIdx = -1;
    for (let i = unique.length - 1; i >= 0; i--) {
      const id = unique[i];
      if (id === resolvedHeroId) continue;
      const isOnlyGK = findRosterPlayer(roster, id)?.position === 'GK' && gkCount <= 1;
      if (!isOnlyGK) {
        removeIdx = i;
        break;
      }
    }
    if (removeIdx < 0) removeIdx = unique.length - 1;
    unique.splice(removeIdx, 1);
  }

  return unique;
}

export function getActiveSquadPlayers(
  roster: RosterPlayer[],
  selection: SquadSelectionState,
  teamSize: TeamSize,
): RosterPlayer[] {
  const ids = normalizeSquadIds(
    roster,
    teamSize === 5 ? selection.squad5v5Ids : selection.squad3v3Ids,
    selection.heroId,
    teamSize,
  );
  return ids
    .map((id) => findRosterPlayer(roster, id))
    .filter((p): p is RosterPlayer => Boolean(p));
}
