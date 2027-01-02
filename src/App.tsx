import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Crown,
  Gamepad2,
  Pause,
  Play,
  RotateCcw,
  Shield,
  Trophy,
  User,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  CareerStats,
  CameraSettings,
  Club,
  CommentaryLine,
  Difficulty,
  GameMode,
  HometownWorld,
  LiveHUDState,
  LocalInputDevice,
  LocalVersusConfig,
  MatchSummary,
  PerformanceDiagnosticsSnapshot,
  PlayerProfile,
  RANK_LADDER,
  ScoutingReport,
  SquadSelectionState,
  TeamSize,
  TournamentState,
  getRankForRespect,
} from './types';
import {
  DEFAULT_LOCAL_VERSUS_CONFIG,
  LOCAL_INPUT_DEVICES,
  getDeviceLabel,
  normalizeLocalVersusConfig,
} from './game/localVersus.mjs';
import {
  MATCH_DURATION_PRESETS,
  formatMatchDurationLabel,
} from './game/specialShots.mjs';
import {
  DEFAULT_SQUAD_ROSTER,
  findRosterPlayer,
  getActiveSquadPlayers,
  normalizeSquadIds,
} from './data/roster';
import {
  MatchPreferences,
  loadMatchPreferences,
  loadProfile,
  loadCameraSettings,
  loadScoutReport,
  loadSquadSelection,
  loadStats,
  loadTournament,
  loadWorld,
  saveMatchPreferences,
  saveProfile,
  saveCameraSettings,
  saveScoutReport,
  saveSquadSelection,
  saveStats,
  saveTournament,
  saveWorld,
} from './game/storage';
import { StreetFootballEngine } from './game/engine';
import { ClubBadge } from './components/ClubBadge';
import { StrikerCard } from './components/StrikerCard';
import { PlayerBuilderPanel } from './components/PlayerBuilderPanel';
import { SquadSelectorModal } from './components/SquadSelectorModal';
import { TouchControls } from './components/TouchControls';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineBanner } from './components/OfflineBanner';
import { isAIOfflineOrStandalone } from './utils/platform';

type HubTab = 'play' | 'world' | 'card' | 'ranks';

const INITIAL_HUD: LiveHUDState = {
  phase: 'attract',
  scoreHome: 0,
  scoreAway: 0,
  timeRemaining: 90,
  matchDuration: 90,
  stamina: 100,
  shotCharge: 0,
  skillCooldown: 0,
  hasBall: false,
  canSwitch: false,
  goalScorer: '',
  goalTeam: null,
  goalDetail: '',
  trickStreak: 0,
  muted: false,
  paused: false,
  teamSize: 3,
};

function formatClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<StreetFootballEngine | null>(null);

  const [profile, setProfile] = useState<PlayerProfile>(() => loadProfile());
  const [stats, setStats] = useState<CareerStats>(() => loadStats());
  const [world, setWorld] = useState<HometownWorld>(() => loadWorld());
  const [scoutReport, setScoutReport] = useState<ScoutingReport | null>(() => loadScoutReport());
  const [tournament, setTournament] = useState<TournamentState | null>(() => loadTournament());
  const [squadSelection, setSquadSelection] = useState<SquadSelectionState>(() => loadSquadSelection());
  const [cameraSettings, setCameraSettingsState] = useState<CameraSettings>(() => loadCameraSettings());
  const [matchPrefs, setMatchPrefs] = useState<MatchPreferences>(() => loadMatchPreferences());
  const [performanceDiagnosticsEnabled, setPerformanceDiagnosticsEnabled] = useState(false);
  const [performanceSnapshot, setPerformanceSnapshot] = useState<PerformanceDiagnosticsSnapshot | null>(null);
  const [squadModalOpen, setSquadModalOpen] = useState(false);
  const [localVersusModalOpen, setLocalVersusModalOpen] = useState(false);
  const [localVersusConfig, setLocalVersusConfig] = useState<LocalVersusConfig>(DEFAULT_LOCAL_VERSUS_CONFIG);
  const [activeLocalVersus, setActiveLocalVersus] = useState<LocalVersusConfig>(DEFAULT_LOCAL_VERSUS_CONFIG);

  const [activeTab, setActiveTab] = useState<HubTab>('play');
  const [inMatchView, setInMatchView] = useState(false);
  const [mode, setMode] = useState<GameMode>('quick');
  const [difficulty, setDifficulty] = useState<Difficulty>('regular');
  const [teamSize, setTeamSize] = useState<TeamSize>(() => {
    try {
      return localStorage.getItem('ecss_team_size') === '5' ? 5 : 3;
    } catch {
      return 3;
    }
  });
  const [selectedOpponentId, setSelectedOpponentId] = useState<string>(() => {
    const w = loadWorld();
    const p = loadProfile();
    return w.clubs.find((c) => c.id !== p.favoriteClubId)?.id || w.clubs[1]?.id || w.clubs[0].id;
  });

  const [hud, setHud] = useState<LiveHUDState>(INITIAL_HUD);
  const [summary, setSummary] = useState<MatchSummary | null>(null);
  const [commentary, setCommentary] = useState<CommentaryLine | null>(null);
  const [commentaryEnabled, setCommentaryEnabled] = useState(true);
  const [aiError, setAiError] = useState<string | null>(null);
  const [showTouchPad, setShowTouchPad] = useState(false);
  const commentarySeqRef = useRef(0);
  const lastCommentaryAtRef = useRef(0);
  const commentaryPausedUntilRef = useRef(0);

  // Derived active clubs
  const homeClub: Club = useMemo(() => {
    return world.clubs.find((c) => c.id === profile.favoriteClubId) || world.clubs[0];
  }, [world, profile.favoriteClubId]);

  const awayClub: Club = useMemo(() => {
    if (mode === 'tournament' && tournament && tournament.round !== 'champion') {
      const id = tournament.round === 'semi' ? tournament.semiOpponentId : tournament.finalOpponentId;
      const found = world.clubs.find((c) => c.id === id);
      if (found) return found;
    }
    const found = world.clubs.find((c) => c.id === selectedOpponentId && c.id !== homeClub.id);
    return found || world.clubs.find((c) => c.id !== homeClub.id) || world.clubs[0];
  }, [world, selectedOpponentId, homeClub.id, mode, tournament]);

  const rankInfo = useMemo(() => getRankForRespect(stats.respect), [stats.respect]);

  // Derived configurable roster selections (always valid, zero hardcoded indices)
  const roster = DEFAULT_SQUAD_ROSTER;
  const activeHeroPlayer = useMemo(
    () => findRosterPlayer(roster, squadSelection.heroId) || roster[0],
    [roster, squadSelection.heroId],
  );
  const activeSquadPlayers = useMemo(
    () => getActiveSquadPlayers(roster, squadSelection, teamSize),
    [roster, squadSelection, teamSize],
  );
  const viewedCardPlayer = useMemo(
    () => findRosterPlayer(roster, squadSelection.viewedCardPlayerId) || activeHeroPlayer,
    [roster, squadSelection.viewedCardPlayerId, activeHeroPlayer],
  );
  const isCareerOwnerCard = Boolean(viewedCardPlayer.isDefaultHero);

  const handleUpdateSquadSelection = useCallback((next: SquadSelectionState) => {
    setSquadSelection(next);
    saveSquadSelection(next);
  }, []);

  const handleChangeTeamSize = useCallback(
    (sz: TeamSize) => {
      setTeamSize(sz);
      try {
        localStorage.setItem('ecss_team_size', String(sz));
      } catch {
        // ignore storage failure
      }
      setSquadSelection((prev) => {
        const next: SquadSelectionState = {
          ...prev,
          squad3v3Ids: normalizeSquadIds(roster, prev.squad3v3Ids, prev.heroId, 3),
          squad5v5Ids: normalizeSquadIds(roster, prev.squad5v5Ids, prev.heroId, 5),
        };
        saveSquadSelection(next);
        return next;
      });
    },
    [roster],
  );

  const handleOpenPlayerCard = useCallback(
    (playerId: string) => {
      handleUpdateSquadSelection({
        ...squadSelection,
        viewedCardPlayerId: playerId,
      });
      setSquadModalOpen(false);
      setActiveTab('card');
    },
    [handleUpdateSquadSelection, squadSelection],
  );

  // Keep refs updated for engine callbacks without re-mounting WebGL!
  const latestRef = useRef({ profile, world, homeClub, awayClub, commentaryEnabled, mode, tournament });
  useEffect(() => {
    latestRef.current = { profile, world, homeClub, awayClub, commentaryEnabled, mode, tournament };
  }, [profile, world, homeClub, awayClub, commentaryEnabled, mode, tournament]);

  const requestAICommentary = useCallback(
    async (evt: {
      eventType: string;
      playerName: string;
      detail?: string;
      scoreHome: number;
      scoreAway: number;
      minute: number;
    }) => {
      const ctx = latestRef.current;
      if (!ctx.commentaryEnabled) return;
      if (evt.eventType === 'goal') {
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate([40, 30, 80]);
          }
        } catch {
          // ignore
        }
      }
      // Skip live AI network calls cleanly when offline or running as a standalone APK
      if (isAIOfflineOrStandalone()) return;

      // Only request live AI commentary on high-impact moments to stay well within API quotas
      const isMajor = evt.eventType === 'goal' || evt.eventType === 'kickoff' || evt.eventType === 'fulltime';
      if (!isMajor) return;

      const now = Date.now();
      if (now < commentaryPausedUntilRef.current) return;
      if (evt.eventType !== 'goal' && evt.eventType !== 'fulltime' && now - lastCommentaryAtRef.current < 12000) {
        return;
      }

      lastCommentaryAtRef.current = now;
      const seq = ++commentarySeqRef.current;
      try {
        const res = await fetch('/api/commentary', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            eventType: evt.eventType,
            playerName: evt.playerName,
            nickname: ctx.profile.nickname,
            playerTeam: ctx.homeClub.name,
            opponentTeam: ctx.awayClub.name,
            scoreHome: evt.scoreHome,
            scoreAway: evt.scoreAway,
            town: ctx.world.town,
            language: ctx.profile.commentaryLang,
            minute: evt.minute,
            detail: evt.detail,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 429) {
            const waitSec = Math.max(60, Number(data?.retryAfterSec) || 300);
            commentaryPausedUntilRef.current = Date.now() + waitSec * 1000;
          }
          throw new Error(data?.error || 'Commentary unavailable');
        }
        if (seq === commentarySeqRef.current && data?.line) {
          setAiError(null);
          setCommentary({
            id: seq,
            line: data.line,
            crowdTag: data.crowdTag || 'Stadium Roars',
            hypeLevel: data.hypeLevel || 90,
            minute: evt.minute,
            isAI: true,
          });
        }
      } catch (err) {
        if (seq === commentarySeqRef.current) {
          setAiError(err instanceof Error ? err.message : 'Live commentary unavailable');
        }
      }
    },
    [],
  );

  const handleMatchEnd = useCallback((result: MatchSummary) => {
    setSummary(result);
    if (result.isLocalVersus) {
      // Friendly couch-versus matches never mutate career stats or tournament bracket.
      return;
    }
    setStats((prev) => {
      const nextStreak = result.won ? prev.currentStreak + 1 : 0;
      const updated: CareerStats = {
        respect: prev.respect + result.respectEarned,
        matches: prev.matches + 1,
        wins: prev.wins + (result.won ? 1 : 0),
        draws: prev.draws + (result.draw ? 1 : 0),
        losses: prev.losses + (!result.won && !result.draw ? 1 : 0),
        goals: prev.goals + result.playerGoals,
        assists: prev.assists + result.playerAssists,
        tricks: prev.tricks + result.playerTricks,
        tackles: prev.tackles + result.playerTackles,
        trophies: prev.trophies + (result.wonCup ? 1 : 0),
        rivalryWins: prev.rivalryWins + (result.won ? 1 : 0),
        potm: prev.potm + (result.won && result.playerGoals >= 1 ? 1 : 0),
        currentStreak: nextStreak,
        bestStreak: Math.max(prev.bestStreak, nextStreak),
      };
      saveStats(updated);
      return updated;
    });

    // Update tournament bracket if playing Community Cup
    const curMode = latestRef.current.mode;
    const curCup = latestRef.current.tournament;
    if (curMode === 'tournament' && curCup) {
      if (curCup.round === 'semi' && result.won) {
        const nextCup: TournamentState = {
          ...curCup,
          round: 'final',
          semiScore: [result.scoreHome, result.scoreAway],
        };
        setTournament(nextCup);
        saveTournament(nextCup);
      } else if (curCup.round === 'final' && result.won) {
        const nextCup: TournamentState = {
          ...curCup,
          round: 'champion',
          finalScore: [result.scoreHome, result.scoreAway],
        };
        setTournament(nextCup);
        saveTournament(nextCup);
      }
    }
  }, []);

  // Mount Three.js engine once
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;
    const engine = new StreetFootballEngine(
      mount,
      {
        mode,
        difficulty,
        teamSize,
        homeClub,
        awayClub,
        profile,
        world,
        selectedSquad: activeSquadPlayers,
        selectedHeroId: activeHeroPlayer.id,
        matchDurationSec: matchPrefs.matchDurationSec,
        superShotsEnabled: matchPrefs.superShotsEnabled,
      },
      {
        onHUDUpdate: (nextHud) => setHud(nextHud),
        onCommentaryEvent: requestAICommentary,
        onMatchEnd: handleMatchEnd,
        onPerformanceUpdate: setPerformanceSnapshot,
      },
    );
    engine.setCameraSettings(cameraSettings);
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
    // Intentionally mounted once for stable WebGL lifecycle
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persistence helpers
  const handleSaveProfile = (next: PlayerProfile) => {
    setProfile(next);
    saveProfile(next);
  };

  const handleCameraSettingsChange = <K extends keyof CameraSettings,>(key: K, value: CameraSettings[K]) => {
    const next = saveCameraSettings({ ...cameraSettings, [key]: value });
    setCameraSettingsState(next);
    engineRef.current?.setCameraSettings(next);
  };

  const handleMatchPrefsChange = <K extends keyof MatchPreferences,>(key: K, value: MatchPreferences[K]) => {
    const next = saveMatchPreferences({ ...matchPrefs, [key]: value });
    setMatchPrefs(next);
  };

  const handlePerformanceDiagnosticsChange = (enabled: boolean) => {
    setPerformanceDiagnosticsEnabled(enabled);
    setPerformanceSnapshot(null);
    engineRef.current?.setPerformanceDiagnosticsEnabled(enabled);
  };

  const handleSaveWorld = (next: HometownWorld) => {
    setWorld(next);
    saveWorld(next);
    const nextOpp = next.clubs.find((c) => c.id !== next.clubs[0]?.id) || next.clubs[0];
    if (nextOpp) setSelectedOpponentId(nextOpp.id);
    setTournament(null);
    saveTournament(null);
  };

  const handleSaveScout = (report: ScoutingReport) => {
    setScoutReport(report);
    saveScoutReport(report);
  };

  const ensureTournamentBracket = (): TournamentState => {
    if (tournament && tournament.round !== 'champion' && tournament.playerClubId === homeClub.id) {
      return tournament;
    }
    const others = world.clubs.filter((c) => c.id !== homeClub.id);
    const semiOpp = others[0] || homeClub;
    const finalOpp = others[1] || others[0] || homeClub;
    const created: TournamentState = {
      round: 'semi',
      playerClubId: homeClub.id,
      semiOpponentId: semiOpp.id,
      finalOpponentId: finalOpp.id,
    };
    setTournament(created);
    saveTournament(created);
    return created;
  };

  const handleKickOff = (overrideMode?: GameMode) => {
    const activeMode = overrideMode || mode;
    if (overrideMode) setMode(overrideMode);
    let opp = awayClub;
    let isCupFinal = false;

    if (activeMode === 'tournament') {
      const bracket = ensureTournamentBracket();
      const targetId = bracket.round === 'final' ? bracket.finalOpponentId : bracket.semiOpponentId;
      opp = world.clubs.find((c) => c.id === targetId) || awayClub;
      isCupFinal = bracket.round === 'final';
    }

    setSummary(null);
    setCommentary(null);
    setAiError(null);
    setActiveLocalVersus(DEFAULT_LOCAL_VERSUS_CONFIG);
    setInMatchView(true);
    engineRef.current?.startMatch({
      mode: activeMode,
      difficulty,
      teamSize,
      homeClub,
      awayClub: opp,
      profile,
      world,
      isTournamentFinal: isCupFinal,
      selectedSquad: activeSquadPlayers,
      selectedHeroId: activeHeroPlayer.id,
      localVersus: DEFAULT_LOCAL_VERSUS_CONFIG,
      matchDurationSec: matchPrefs.matchDurationSec,
      superShotsEnabled: matchPrefs.superShotsEnabled,
    });
  };

  const handleUpdateLocalVersusDevice = (team: 'home' | 'away', device: LocalInputDevice) => {
    setLocalVersusConfig((prev) => {
      if (team === 'home') {
        const nextAway = prev.awayInput === device ? prev.homeInput : prev.awayInput;
        return normalizeLocalVersusConfig({ ...prev, homeInput: device, awayInput: nextAway });
      }
      const nextHome = prev.homeInput === device ? prev.awayInput : prev.homeInput;
      return normalizeLocalVersusConfig({ ...prev, homeInput: nextHome, awayInput: device });
    });
  };

  const handleSwapLocalVersusInputs = () => {
    setLocalVersusConfig((prev) =>
      normalizeLocalVersusConfig({
        ...prev,
        homeInput: prev.awayInput,
        awayInput: prev.homeInput,
      }),
    );
  };

  const handleStartLocalVersus = (overrideConfig?: LocalVersusConfig) => {
    const normalized = normalizeLocalVersusConfig({
      ...(overrideConfig || localVersusConfig),
      enabled: true,
    });
    const lvTeamSize: TeamSize = normalized.teamSize === 3 ? 3 : 5;
    const lvAwayClub =
      world.clubs.find((c) => c.id === selectedOpponentId && c.id !== homeClub.id) ||
      world.clubs.find((c) => c.id !== homeClub.id) ||
      world.clubs[0];

    setLocalVersusConfig(normalized);
    setActiveLocalVersus(normalized);
    setLocalVersusModalOpen(false);
    setSummary(null);
    setCommentary(null);
    setAiError(null);
    setInMatchView(true);
    engineRef.current?.startMatch({
      mode: 'quick',
      difficulty: 'regular',
      teamSize: lvTeamSize,
      homeClub,
      awayClub: lvAwayClub,
      profile,
      world,
      selectedSquad: getActiveSquadPlayers(roster, squadSelection, lvTeamSize),
      selectedHeroId: activeHeroPlayer.id,
      localVersus: normalized,
      matchDurationSec: matchPrefs.matchDurationSec,
      superShotsEnabled: matchPrefs.superShotsEnabled,
    });
  };

  const handleExitToHub = () => {
    setInMatchView(false);
    setSummary(null);
    setActiveLocalVersus(DEFAULT_LOCAL_VERSUS_CONFIG);
    engineRef.current?.returnToAttract();
  };

  const handleResetCup = () => {
    setTournament(null);
    saveTournament(null);
    setTimeout(() => {
      const others = world.clubs.filter((c) => c.id !== homeClub.id);
      const created: TournamentState = {
        round: 'semi',
        playerClubId: homeClub.id,
        semiOpponentId: (others[0] || homeClub).id,
        finalOpponentId: (others[1] || others[0] || homeClub).id,
      };
      setTournament(created);
      saveTournament(created);
    }, 0);
  };

  const toggleMute = () => {
    engineRef.current?.setMuted(!hud.muted);
  };

  const togglePause = () => {
    engineRef.current?.togglePause();
  };

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden bg-[#090b0f] text-[#f6f4ee]">
      {/* Dedicated WebGL Mount Container (never unmounts!) */}
      <div ref={canvasMountRef} className="absolute inset-0 z-0" />

      {/* Subtle directional scrim ONLY in Hub mode for crisp text contrast */}
      {!inMatchView && (
        <div
          className={`pointer-events-none absolute inset-0 z-10 transition-colors duration-300 ${
            activeTab === 'play'
              ? 'bg-gradient-to-r from-[#090b0f]/92 via-[#090b0f]/58 to-[#090b0f]/25'
              : 'bg-[#090b0f]/86'
          }`}
        />
      )}

      {/* =======================================================
          HUB MODE (Top Bar + Active Section)
         ======================================================= */}
      {!inMatchView && (
        <div className="relative z-20 flex flex-col h-full">
          {/* Strict 3-Zone Top Bar Contract */}
          <header className="flex items-center justify-between gap-4 md:gap-8 px-5 md:px-10 h-14 md:h-16 pt-safe border-b border-white/10 bg-[#090b0f]/82 shrink-0">
            {/* Zone 1: Single-line Brand Wordmark */}
            <button
              onClick={() => setActiveTab('play')}
              className="font-display font-extrabold text-xl md:text-2xl tracking-wide text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              EC <span className="gold-gradient-text">Super Strikers</span>
            </button>

            {/* Zone 2: Clean single-line nav links (desktop/tablet) */}
            <nav className="hidden sm:flex items-center gap-7 text-sm font-medium">
              {(
                [
                  ['play', 'Play'],
                  ['world', 'World'],
                  ['card', 'Striker Card'],
                  ['ranks', 'Ranks'],
                ] as Array<[HubTab, string]>
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === tab
                      ? 'border-[#f2b72c] text-white'
                      : 'border-transparent text-[#a8adba] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </nav>

            {/* Zone 3: Single Primary Action */}
            <button
              onClick={() => handleKickOff()}
              className="gold-button min-h-[40px] px-4 md:px-5 py-2 rounded-lg text-sm font-bold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Kick Off
            </button>
          </header>

          {/* Main Hub Body (extra bottom padding on mobile for thumb tab bar) */}
          <main className="flex-1 overflow-y-auto px-5 md:px-10 py-6 md:py-10 pb-24 sm:pb-10">
            {activeTab === 'play' && (
              <div className="max-w-6xl mx-auto min-h-full flex flex-col justify-center py-1 sm:py-2">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 lg:gap-6 items-center">
                  {/* Left Column: Black & Gold Branding, Modes, Matchup & CTA */}
                  <div className="md:col-span-7 space-y-3.5 sm:space-y-4 min-w-0">
                    <OfflineBanner />
                    <div className="space-y-1.5 sm:space-y-2">
                      <p className="text-[11px] sm:text-xs font-bold text-[#f2b72c] tracking-widest uppercase">
                        {world.stadiumName} · {world.town}, {world.province}
                      </p>
                      <h1
                        className="font-display font-extrabold text-white leading-[0.92] tracking-tight uppercase"
                        style={{ fontSize: 'clamp(2.25rem, 5vw, 4.4rem)', textWrap: 'balance' }}
                      >
                        EC Super{' '}
                        <span className="gold-gradient-text">Strikers</span>
                      </h1>
                      <p className="text-xs sm:text-sm text-[#c3c8d4] max-w-xl leading-snug">
                        Play as yourself. Play for your town. Lead your custom {teamSize}v{teamSize} squad under the floodlights with real ball curve physics and earned Respect.
                      </p>
                    </div>

                    {/* Mode Segmented Selector */}
                    <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
                      {(
                        [
                          ['quick', 'Quick Match', `${teamSize}v${teamSize} · 90s`],
                          ['street', 'Street Kings', 'Cage · +50%'],
                          ['tournament', 'Community Cup', 'Semi → Final'],
                        ] as Array<[GameMode, string, string]>
                      ).map(([m, title, sub]) => (
                        <button
                          key={m}
                          onClick={() => setMode(m)}
                          className={`p-2.5 sm:p-3 rounded-xl border text-left transition-all cursor-pointer min-w-0 ${
                            mode === m
                              ? 'bg-[#f2b72c]/18 border-[#f2b72c] text-white shadow-[0_0_20px_rgba(242,183,44,0.14)]'
                              : 'bg-[#0f1218]/92 border-white/12 text-[#a8adba] hover:border-white/30'
                          }`}
                        >
                          <div className="font-display font-extrabold text-sm sm:text-lg leading-tight text-white truncate">
                            {title}
                          </div>
                          <div className="text-[10px] sm:text-[11px] text-[#f2b72c]/90 mt-0.5 truncate">{sub}</div>
                        </button>
                      ))}
                    </div>

                    {/* Matchup Strip */}
                    <div className="bg-[#0e1117]/94 border border-[#f2b72c]/28 rounded-xl p-3 sm:p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2 sm:gap-4">
                        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                          <ClubBadge
                            shortName={homeClub.shortName}
                            primaryHex={homeClub.primaryHex}
                            secondaryHex={homeClub.secondaryHex}
                            size={38}
                          />
                          <div className="min-w-0">
                            <div className="text-[10px] text-[#707787] uppercase tracking-wider">Your Club</div>
                            <div className="font-display font-bold text-base sm:text-lg text-white truncate">
                              {homeClub.name}
                            </div>
                          </div>
                        </div>

                        <div className="font-display font-extrabold text-base sm:text-lg text-[#f2b72c] shrink-0">
                          VS
                        </div>

                        <div className="flex items-center gap-2 sm:gap-3 min-w-0 justify-end text-right">
                          <div className="min-w-0">
                            <div className="text-[10px] text-[#707787] uppercase tracking-wider">
                              {mode === 'tournament'
                                ? tournament?.round === 'final'
                                  ? 'Cup Final'
                                  : 'Semi-Final'
                                : 'Opponent'}
                            </div>
                            {mode === 'tournament' ? (
                              <div className="font-display font-bold text-base sm:text-lg text-white truncate">
                                {awayClub.name}
                              </div>
                            ) : (
                              <select
                                value={awayClub.id}
                                onChange={(e) => setSelectedOpponentId(e.target.value)}
                                className="bg-transparent font-display font-bold text-base sm:text-lg text-white focus:outline-none cursor-pointer text-right max-w-full"
                              >
                                {world.clubs
                                  .filter((c) => c.id !== homeClub.id)
                                  .map((c) => (
                                    <option key={c.id} value={c.id} className="bg-[#12151c] text-white">
                                      {c.name}
                                    </option>
                                  ))}
                              </select>
                            )}
                          </div>
                          <ClubBadge
                            shortName={awayClub.shortName}
                            primaryHex={awayClub.primaryHex}
                            secondaryHex={awayClub.secondaryHex}
                            size={38}
                          />
                        </div>
                      </div>

                      {/* Difficulty, Team Size (3v3 / 5v5) & Commentary quick toggles */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-white/10 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#090b0f]">
                            {(['rookie', 'regular', 'legend'] as Difficulty[]).map((d) => (
                              <button
                                key={d}
                                onClick={() => setDifficulty(d)}
                                className={`px-2.5 py-1 rounded-md capitalize font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                                  difficulty === d
                                    ? 'bg-[#f2b72c] text-[#090b0f]'
                                    : 'text-[#a8adba] hover:text-white'
                                }`}
                              >
                                {d}
                              </button>
                            ))}
                          </div>
                          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#090b0f]" role="group" aria-label="Team size">
                            {([3, 5] as TeamSize[]).map((sz) => (
                              <button
                                key={sz}
                                onClick={() => handleChangeTeamSize(sz)}
                                className={`px-2.5 py-1 rounded-md font-bold cursor-pointer whitespace-nowrap transition-colors ${
                                  teamSize === sz
                                    ? 'bg-[#2f80ed] text-white'
                                    : 'text-[#a8adba] hover:text-white'
                                }`}
                              >
                                {sz}v{sz}
                              </button>
                            ))}
                          </div>
                        </div>
                        <button
                          onClick={() => setCommentaryEnabled((v) => !v)}
                          className={`text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                            commentaryEnabled ? 'text-[#f2b72c]' : 'text-[#707787]'
                          }`}
                        >
                          Commentary: {commentaryEnabled ? profile.commentaryLang : 'Off'}
                        </button>
                      </div>

                      {/* Match Duration & Super Striker Shots setup row */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-white/10 text-xs">
                        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#090b0f]" role="group" aria-label="Match duration">
                          {MATCH_DURATION_PRESETS.map((sec) => (
                            <button
                              key={sec}
                              type="button"
                              onClick={() => handleMatchPrefsChange('matchDurationSec', sec)}
                              className={`px-2 py-1 rounded-md font-bold cursor-pointer whitespace-nowrap transition-colors ${
                                matchPrefs.matchDurationSec === sec
                                  ? 'bg-[#f2b72c] text-[#090b0f]'
                                  : 'text-[#a8adba] hover:text-white'
                              }`}
                            >
                              {formatMatchDurationLabel(sec)}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleMatchPrefsChange('superShotsEnabled', !matchPrefs.superShotsEnabled)}
                          className={`px-2.5 py-1.5 rounded-lg border font-bold text-[11px] tracking-wide cursor-pointer whitespace-nowrap transition-colors ${
                            matchPrefs.superShotsEnabled
                              ? 'bg-[#ff6a00]/20 border-[#ff6a00]/70 text-[#ffd60a]'
                              : 'bg-[#090b0f] border-white/15 text-[#707787]'
                          }`}
                        >
                          Super Striker: {matchPrefs.superShotsEnabled ? 'ON' : 'OFF'}
                        </button>
                      </div>
                    </div>

                    {/* Primary Actions: Kick Off + Select Squad + Install */}
                    <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                      <button
                        onClick={() => handleKickOff()}
                        className="gold-button min-h-[44px] sm:min-h-[48px] px-6 sm:px-7 py-2.5 sm:py-3 rounded-xl font-display font-extrabold text-lg sm:text-xl tracking-wide flex items-center gap-2 cursor-pointer"
                      >
                        <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-current" />
                        Kick Off
                      </button>
                      <button
                        type="button"
                        onClick={() => setLocalVersusModalOpen(true)}
                        className="min-h-[44px] sm:min-h-[48px] px-4 sm:px-5 py-2.5 rounded-xl bg-[#0e2030] hover:bg-[#142c42] border border-[#38bdf8]/55 text-[#bae6fd] font-display font-bold text-base sm:text-lg tracking-wide flex items-center gap-2 cursor-pointer transition-colors"
                      >
                        <Gamepad2 className="w-4 h-4 text-[#38bdf8]" />
                        Local Versus
                      </button>
                      <button
                        type="button"
                        onClick={() => setSquadModalOpen(true)}
                        className="min-h-[44px] sm:min-h-[48px] px-4 sm:px-5 py-2.5 rounded-xl bg-[#12161f] hover:bg-[#1a202c] border border-[#f2b72c]/55 text-[#ffe08a] font-display font-bold text-base sm:text-lg tracking-wide flex items-center gap-2 cursor-pointer transition-colors"
                      >
                        <Users className="w-4 h-4" />
                        Select Squad ({activeSquadPlayers.length}/{teamSize})
                      </button>
                      <PWAInstallButton />
                    </div>

                    {/* Compact Career Strip */}
                    <div className="flex flex-wrap items-center gap-4 text-xs pt-0.5">
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-[#707787]">Captain</div>
                        <div className="text-white font-semibold mt-0.5">{activeHeroPlayer.displayName}</div>
                      </div>
                      <div className="h-6 w-px bg-white/12" />
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-[#707787]">Rank</div>
                        <div className="text-white font-semibold mt-0.5">{rankInfo.current.title}</div>
                      </div>
                      <div className="h-6 w-px bg-white/12" />
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-[#707787]">Respect</div>
                        <div className="text-[#f2b72c] font-mono-num font-bold mt-0.5">
                          {stats.respect.toLocaleString()}
                        </div>
                      </div>
                      <div className="h-6 w-px bg-white/12" />
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-[#707787]">Record</div>
                        <div className="text-white font-mono-num font-semibold mt-0.5">
                          {stats.wins}W · {stats.draws}D · {stats.losses}L
                        </div>
                      </div>
                    </div>

                    {mode === 'tournament' && tournament?.round === 'champion' && (
                      <div className="inline-flex items-center gap-3 px-4 py-2 rounded-lg bg-[#f2b72c]/15 border border-[#f2b72c]/50 text-xs">
                        <Trophy className="w-4 h-4 text-[#f2b72c]" />
                        <span className="text-white font-semibold">
                          Reigning {world.town} Community Cup Champion!
                        </span>
                        <button
                          onClick={handleResetCup}
                          className="text-[#f2b72c] underline font-semibold cursor-pointer"
                        >
                          New Cup
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Right Column: Hero Portrait Showcase + Active Squad Strip */}
                  <div className="md:col-span-5 space-y-3 min-w-0">
                    {/* Selected Captain / Hero Card Spotlight */}
                    <button
                      type="button"
                      onClick={() => handleOpenPlayerCard(activeHeroPlayer.id)}
                      className="group card-foil-sweep w-full text-left relative rounded-2xl overflow-hidden border-2 border-[#f2b72c]/70 bg-[#0d1016] shadow-[0_12px_36px_rgba(0,0,0,0.65)] transition-transform duration-200 hover:-translate-y-0.5 active:scale-[0.985] cursor-pointer"
                    >
                      <div
                        className="card-stadium-glow pointer-events-none absolute -top-10 -left-10 w-44 h-44 rounded-full"
                        style={{
                          background:
                            'radial-gradient(circle, rgba(242,183,44,0.34) 0%, rgba(242,183,44,0) 72%)',
                        }}
                      />
                      <div className="relative z-[1] grid grid-cols-12 items-stretch">
                        <div className="col-span-5 relative aspect-[3/4] bg-[#090b0f] overflow-hidden">
                          <img
                            src={activeHeroPlayer.portraitUrl}
                            alt={activeHeroPlayer.displayName}
                            className="w-full h-full object-cover object-top portrait-alive"
                          />
                          <div className="absolute inset-0 bg-gradient-to-r from-transparent to-[#0d1016]/75" />
                        </div>
                        <div className="col-span-7 p-3.5 sm:p-4 flex flex-col justify-between bg-gradient-to-br from-[#12161e] to-[#090b0f]">
                          <div className="flex items-start justify-between gap-2">
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#f2b72c]">
                              <Crown className="w-3 h-3" /> Controlled Hero
                            </span>
                            <span className="font-display font-extrabold text-xl text-[#ffe08a] leading-none">
                              #{activeHeroPlayer.jerseyNumber}
                            </span>
                          </div>
                          <div className="my-1.5 min-w-0">
                            <div className="font-display font-extrabold text-2xl sm:text-3xl text-white leading-tight truncate">
                              {activeHeroPlayer.displayName}
                            </div>
                            <div className="text-[11px] text-[#f2b72c] font-semibold mt-0.5">
                              {activeHeroPlayer.position} · {activeHeroPlayer.playStyle}
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-[10px] pt-2 border-t border-[#f2b72c]/25 text-[#a8adba]">
                            <span>{homeClub.shortName} · {world.town}</span>
                            <span className="text-[#ffe08a] font-semibold group-hover:underline">
                              View Card →
                            </span>
                          </div>
                        </div>
                      </div>
                    </button>

                    {/* Active Starting Squad Lineup Row */}
                    <div className="bg-[#0e1117]/94 border border-white/12 rounded-xl p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-[#f2b72c]">
                          Your Squad · Starting {teamSize}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSquadModalOpen(true)}
                          className="text-[11px] font-semibold text-white/85 hover:text-[#ffe08a] cursor-pointer"
                        >
                          Edit Squad
                        </button>
                      </div>
                      <div
                        className={`grid gap-2 ${
                          teamSize === 5 ? 'grid-cols-5' : 'grid-cols-3'
                        }`}
                      >
                        {activeSquadPlayers.map((p, idx) => {
                          const isHero = p.id === activeHeroPlayer.id;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => handleOpenPlayerCard(p.id)}
                              title={`Open ${p.displayName}'s Striker Card`}
                              className={`rounded-lg overflow-hidden border text-left transition-transform duration-200 hover:-translate-y-0.5 active:scale-95 cursor-pointer bg-[#090b0f] ${
                                isHero
                                  ? 'card-foil-sweep border-[#f2b72c] shadow-[0_0_12px_rgba(242,183,44,0.35)]'
                                  : 'border-white/15 hover:border-[#f2b72c]/60'
                              }`}
                              style={
                                isHero
                                  ? ({ '--foil-delay': '1.6s' } as React.CSSProperties)
                                  : undefined
                              }
                            >
                              <div className="relative aspect-[3/4] w-full overflow-hidden">
                                <img
                                  src={p.portraitUrl}
                                  alt={p.displayName}
                                  className="w-full h-full object-cover object-top portrait-alive-subtle"
                                  style={{ animationDelay: `${idx * -1.4}s` }}
                                />
                                <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-transparent to-black/25" />
                                <span className="absolute top-1 left-1 px-1 rounded bg-black/80 text-[8px] font-bold text-[#ffe08a] leading-tight">
                                  {p.position}
                                </span>
                                {isHero && (
                                  <Crown className="absolute top-1 right-1 w-2.5 h-2.5 text-[#f2b72c]" />
                                )}
                                <div className="absolute inset-x-1 bottom-1">
                                  <div className="text-[9px] font-bold text-white truncate leading-tight">
                                    {p.displayName.split(' ')[0]}
                                  </div>
                                  <div className="text-[8px] text-[#f2b72c] font-mono-num leading-none">
                                    #{p.jerseyNumber}
                                  </div>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'world' && (
              <PlayerBuilderPanel
                profile={profile}
                world={world}
                onSaveProfile={handleSaveProfile}
                onSaveWorld={handleSaveWorld}
              />
            )}

            {activeTab === 'card' && (
              <StrikerCard
                profile={profile}
                stats={stats}
                world={world}
                club={homeClub}
                scoutReport={scoutReport}
                onUpdateScoutReport={handleSaveScout}
                roster={roster}
                selectedPlayer={viewedCardPlayer}
                activeHeroId={activeHeroPlayer.id}
                onSelectPlayer={(playerId) =>
                  handleUpdateSquadSelection({
                    ...squadSelection,
                    viewedCardPlayerId: playerId,
                  })
                }
                isCareerOwner={isCareerOwnerCard}
              />
            )}

            {activeTab === 'ranks' && (
              <div className="max-w-4xl mx-auto space-y-6">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <p className="text-xs font-semibold text-[#f2b72c]">From Street Kid to Football Immortal</p>
                    <h2 className="font-display font-extrabold text-4xl text-white mt-1">
                      The Respect Ladder
                    </h2>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-[#707787]">Current Respect</div>
                    <div className="font-display font-extrabold text-3xl gold-gradient-text font-mono-num">
                      {stats.respect.toLocaleString()}
                    </div>
                  </div>
                </div>

                <div className="hairline-panel rounded-xl divide-y divide-white/8 overflow-hidden">
                  {RANK_LADDER.map((tier) => {
                    const unlocked = stats.respect >= tier.minRespect;
                    const isCurrent = rankInfo.current.level === tier.level;
                    return (
                      <div
                        key={tier.level}
                        className={`flex items-center justify-between px-6 py-4 transition-colors ${
                          isCurrent ? 'bg-[#f2b72c]/12' : ''
                        }`}
                      >
                        <div className="flex items-center gap-4">
                          <div
                            className={`w-9 h-9 rounded-full flex items-center justify-center font-display font-bold text-lg font-mono-num ${
                              unlocked
                                ? 'bg-[#f2b72c] text-[#090b0f]'
                                : 'bg-white/8 text-[#707787]'
                            }`}
                          >
                            {tier.level}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className={`font-display font-bold text-xl ${unlocked ? 'text-white' : 'text-[#707787]'}`}>
                                {tier.title}
                              </span>
                              {isCurrent && (
                                <span className="text-xs text-[#f2b72c] font-semibold">· Current Rank</span>
                              )}
                            </div>
                            <div className="text-xs text-[#707787]">
                              Base {tier.ovrBase} OVR Striker Card
                            </div>
                          </div>
                        </div>
                        <div className="font-mono-num text-sm font-semibold text-[#a8adba]">
                          {tier.minRespect.toLocaleString()} Respect
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </main>

          {/* Mobile Fixed Bottom Thumb Navigation Bar */}
          <nav
            aria-label="Mobile navigation"
            className="sm:hidden fixed bottom-0 inset-x-0 z-30 pb-safe bg-[#090b0f]/95 border-t border-white/12 grid grid-cols-4 h-16"
          >
            {(
              [
                ['play', 'Play', Play],
                ['world', 'World', User],
                ['card', 'Card', Shield],
                ['ranks', 'Ranks', Trophy],
              ] as const
            ).map(([tab, label, Icon]) => {
              const active = activeTab === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`flex flex-col items-center justify-center gap-1 min-h-[48px] transition-colors cursor-pointer ${
                    active ? 'text-[#f2b72c]' : 'text-[#8b92a3]'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="text-[11px] font-medium leading-none">{label}</span>
                </button>
              );
            })}
          </nav>

          {/* 10-Player Squad Selection Modal */}
          {squadModalOpen && (
            <SquadSelectorModal
              roster={roster}
              selection={squadSelection}
              teamSize={teamSize}
              onChangeTeamSize={handleChangeTeamSize}
              onUpdateSelection={handleUpdateSquadSelection}
              onOpenPlayerCard={handleOpenPlayerCard}
              onClose={() => setSquadModalOpen(false)}
            />
          )}

          {/* Local Versus (Couch Multiplayer) Setup Modal */}
          {localVersusModalOpen && (
            <div className="pointer-events-auto fixed inset-0 z-50 bg-[#090b0f]/86 flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
              <div className="hairline-panel rounded-2xl p-5 sm:p-6 w-full max-w-lg my-auto space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display font-extrabold text-3xl text-white tracking-wide leading-none">
                      LOCAL VERSUS
                    </h2>
                    <p className="text-xs text-[#a8adba] mt-1">
                      {(localVersusConfig.teamSize ?? 5) === 5
                        ? '5v5 (4+GK) · 50×31 m Pitch · Offline'
                        : '3v3 (2+GK) · 32×20 m Pitch · Offline'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLocalVersusModalOpen(false)}
                    aria-label="Close Local Versus setup"
                    className="w-9 h-9 rounded-lg bg-white/5 hover:bg-white/12 border border-white/12 flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Format & Camera Selection */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <span className="block text-[11px] text-[#a8adba] mb-1">Match Format</span>
                    <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Local Versus format">
                      {([5, 3] as TeamSize[]).map((sz) => {
                        const active = (localVersusConfig.teamSize ?? 5) === sz;
                        return (
                          <button
                            key={sz}
                            type="button"
                            onClick={() =>
                              setLocalVersusConfig((prev) =>
                                normalizeLocalVersusConfig({ ...prev, teamSize: sz }),
                              )
                            }
                            className={`min-h-10 rounded-lg border text-xs font-bold tracking-wide cursor-pointer transition-colors ${
                              active
                                ? 'bg-[#f2b72c] border-[#f2b72c] text-[#090b0f]'
                                : 'bg-[#090b0f] border-white/15 text-white/80 hover:text-white'
                            }`}
                          >
                            {sz === 5 ? '5v5 (4+GK)' : '3v3 (2+GK)'}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <label className="block text-[11px] text-[#a8adba]">
                    <span className="block mb-1">Match Camera</span>
                    <select
                      aria-label="Local Versus camera mode"
                      value={localVersusConfig.cameraMode ?? 'broadcast'}
                      onChange={(e) =>
                        setLocalVersusConfig((prev) =>
                          normalizeLocalVersusConfig({
                            ...prev,
                            cameraMode: e.target.value as CameraSettings['mode'],
                          }),
                        )
                      }
                      className="w-full min-h-10 rounded-lg bg-[#090b0f] border border-white/15 px-2.5 text-sm text-white"
                    >
                      <option value="broadcast">Broadcast / Tele (Default)</option>
                      <option value="global">Global</option>
                      <option value="side">Side</option>
                    </select>
                  </label>
                </div>

                {/* Shared Match Duration & Super Striker Shots toggle in Local Versus */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#090b0f] border border-white/10" role="group" aria-label="Local Versus match duration">
                    {MATCH_DURATION_PRESETS.map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => handleMatchPrefsChange('matchDurationSec', sec)}
                        className={`px-2 py-1 rounded-md font-bold cursor-pointer whitespace-nowrap transition-colors ${
                          matchPrefs.matchDurationSec === sec
                            ? 'bg-[#f2b72c] text-[#090b0f]'
                            : 'text-[#a8adba] hover:text-white'
                        }`}
                      >
                        {formatMatchDurationLabel(sec)}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleMatchPrefsChange('superShotsEnabled', !matchPrefs.superShotsEnabled)}
                    className={`px-2.5 py-1.5 rounded-lg border font-bold text-[11px] tracking-wide cursor-pointer whitespace-nowrap transition-colors ${
                      matchPrefs.superShotsEnabled
                        ? 'bg-[#ff6a00]/20 border-[#ff6a00]/70 text-[#ffd60a]'
                        : 'bg-[#090b0f] border-white/15 text-[#707787]'
                    }`}
                  >
                    Super Striker: {matchPrefs.superShotsEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Home Team Card (Gold / P1) */}
                  <div className="rounded-xl bg-[#0e121a] border border-[#f2b72c]/45 p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold tracking-wider uppercase text-[#f2b72c]">
                        Home · P1
                      </span>
                      <span className="w-2.5 h-2.5 rounded-full bg-[#f2b72c]" />
                    </div>
                    <div className="flex items-center gap-2.5">
                      <ClubBadge
                        shortName={homeClub.shortName}
                        primaryHex={homeClub.primaryHex}
                        secondaryHex={homeClub.secondaryHex}
                        size={36}
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white truncate">{homeClub.name}</div>
                        <div className="text-[11px] text-[#8b92a3]">Attacks Right →</div>
                      </div>
                    </div>
                    <label className="block text-[11px] text-[#a8adba]">
                      <span className="block mb-1">Control Input</span>
                      <select
                        aria-label="Home team input device"
                        value={localVersusConfig.homeInput}
                        onChange={(e) =>
                          handleUpdateLocalVersusDevice('home', e.target.value as LocalInputDevice)
                        }
                        className="w-full min-h-10 rounded-lg bg-[#090b0f] border border-white/15 px-2.5 text-sm text-white"
                      >
                        {LOCAL_INPUT_DEVICES.map((dev) => (
                          <option key={dev} value={dev}>
                            {getDeviceLabel(dev)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Away Team Card (Cyan / P2) */}
                  <div className="rounded-xl bg-[#0e121a] border border-[#38bdf8]/45 p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold tracking-wider uppercase text-[#38bdf8]">
                        Away · P2
                      </span>
                      <span className="w-2.5 h-2.5 rounded-full bg-[#38bdf8]" />
                    </div>
                    <div className="flex items-center gap-2.5">
                      <ClubBadge
                        shortName={awayClub.shortName}
                        primaryHex={awayClub.primaryHex}
                        secondaryHex={awayClub.secondaryHex}
                        size={36}
                      />
                      <div className="min-w-0 flex-1">
                        <select
                          aria-label="Away opponent club"
                          value={awayClub.id}
                          onChange={(e) => setSelectedOpponentId(e.target.value)}
                          className="w-full rounded bg-[#090b0f] border border-white/12 px-2 py-1 text-xs font-semibold text-white"
                        >
                          {world.clubs
                            .filter((c) => c.id !== homeClub.id)
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                        </select>
                        <div className="text-[11px] text-[#8b92a3] mt-0.5">← Attacks Left</div>
                      </div>
                    </div>
                    <label className="block text-[11px] text-[#a8adba]">
                      <span className="block mb-1">Control Input</span>
                      <select
                        aria-label="Away team input device"
                        value={localVersusConfig.awayInput}
                        onChange={(e) =>
                          handleUpdateLocalVersusDevice('away', e.target.value as LocalInputDevice)
                        }
                        className="w-full min-h-10 rounded-lg bg-[#090b0f] border border-white/15 px-2.5 text-sm text-white"
                      >
                        {LOCAL_INPUT_DEVICES.map((dev) => (
                          <option key={dev} value={dev}>
                            {getDeviceLabel(dev)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#a8adba] rounded-lg bg-[#090b0f]/70 border border-white/10 px-3 py-2">
                  <span>
                    <strong className="text-white">Xbox Classic (FC 26):</strong> LS Move · RS Skill/Dir Switch · A Pass/Contain · B Shoot/Tackle (B+B Fast) · X Cross/Slide · Y Through/GK Rush · LB Run/Switch · RB Ctrl Sprint/2nd Press · LT Shield/Jockey · RT Sprint · RB+A Driven · LB+A Pass+Go · LB+Y Lob Thru · LB+B Chip · RB+B Finesse · LB+RB+B Power / Super (at 100%)
                  </span>
                  <button
                    type="button"
                    onClick={handleSwapLocalVersusInputs}
                    className="text-[#38bdf8] hover:text-[#bae6fd] font-semibold cursor-pointer"
                  >
                    Swap Controls
                  </button>
                  <span className="w-full text-[#8b92a3]">
                    <strong className="text-white">Touch:</strong> Hold PASS/THRU/CROSS/SHOOT to charge · Double-tap SHOOT Fast · SUPER at 100% &nbsp;·&nbsp; <strong className="text-white">Keyboard:</strong> WASD/Arrows · J/Z/E Pass · U Thru · I Cross · Space/K Shoot (x2 Fast) · V Super · Tab Lob/Switch · X Slide · F Shield/Jockey · Shift Sprint · L Skill
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleStartLocalVersus()}
                    className="gold-button min-h-[46px] rounded-xl font-display font-extrabold text-lg tracking-wide flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    START MATCH
                  </button>
                  <button
                    type="button"
                    onClick={() => setLocalVersusModalOpen(false)}
                    className="min-h-[46px] rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-semibold text-sm cursor-pointer"
                  >
                    Back to Menu
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =======================================================
          ACTIVE 3D MATCH HUD (No backdrop-blur over WebGL!)
         ======================================================= */}
      {inMatchView && (
        <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between">
          {/* Top Scoreboard Bar */}
          <div className="flex items-start justify-between px-4 md:px-6 pt-4">
            <div className="text-xs text-white/70 hidden sm:block bg-[#090b0f]/80 border border-white/10 px-3 py-1.5 rounded-lg">
              {hud.isLocalVersus
                ? `${hud.teamSize}v${hud.teamSize} · Local Versus · ${world.town}`
                : `${hud.teamSize}v${hud.teamSize} · ${mode === 'street' ? 'Street Kings Cage' : mode === 'tournament' ? 'Community Cup' : 'Quick Match'} · ${world.town}`}
            </div>

            {/* Center Broadcast Scoreboard */}
            <div className="mx-auto sm:mx-0 flex items-center bg-[#090b0f]/90 border border-white/15 rounded-xl overflow-hidden shadow-xl">
              <div className="flex items-center gap-2 px-3 py-2">
                <span
                  className="w-2.5 h-6 rounded-sm shrink-0"
                  style={{ backgroundColor: homeClub.primaryHex }}
                />
                <span className="font-display font-bold text-lg tracking-wide text-white">
                  {homeClub.shortName}
                </span>
                {hud.isLocalVersus && (
                  <span className="text-[10px] font-bold text-[#f2b72c] tracking-wider">P1</span>
                )}
              </div>

              <div className="px-4 py-1.5 bg-[#151923] flex items-center gap-2.5 border-x border-white/10">
                <span className="font-display font-extrabold text-2xl text-[#ffe08a] font-mono-num leading-none">
                  {hud.scoreHome}
                </span>
                <span className="text-white/35 text-sm">–</span>
                <span className={`font-display font-extrabold text-2xl font-mono-num leading-none ${hud.isLocalVersus ? 'text-[#7dd3fc]' : 'text-white'}`}>
                  {hud.scoreAway}
                </span>
              </div>

              <div className="flex items-center gap-2 px-3 py-2">
                {hud.isLocalVersus && (
                  <span className="text-[10px] font-bold text-[#38bdf8] tracking-wider">P2</span>
                )}
                <span className="font-display font-bold text-lg tracking-wide text-white">
                  {awayClub.shortName}
                </span>
                <span
                  className="w-2.5 h-6 rounded-sm shrink-0"
                  style={{ backgroundColor: awayClub.primaryHex }}
                />
              </div>

              <div className="px-3 py-2 border-l border-white/10 bg-[#0d1017] font-mono-num text-sm font-bold text-white/90 min-w-[64px] text-center">
                {formatClock(hud.timeRemaining)}
              </div>
            </div>

            {/* Right Controls */}
            <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2">
              <div className="hidden sm:block">
                <OfflineBanner compact />
              </div>
              <button
                onClick={() => setShowTouchPad((v) => !v)}
                aria-label="Toggle touch controls"
                title="Toggle on-screen mobile controls"
                className={`hidden lg:flex w-10 h-10 rounded-lg border items-center justify-center cursor-pointer ${
                  showTouchPad
                    ? 'bg-[#f2b72c]/20 border-[#f2b72c] text-[#ffe08a]'
                    : 'bg-[#090b0f]/82 border-white/15 text-white/85 hover:text-white'
                }`}
              >
                <Gamepad2 className="w-4 h-4" />
              </button>
              <button
                onClick={toggleMute}
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                className="w-10 h-10 min-w-[44px] min-h-[44px] lg:min-w-[40px] lg:min-h-[40px] rounded-lg bg-[#090b0f]/82 border border-white/15 flex items-center justify-center text-white/85 hover:text-white cursor-pointer"
              >
                {hud.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                onClick={togglePause}
                aria-label={hud.paused ? 'Resume match' : 'Pause match'}
                className="w-10 h-10 min-w-[44px] min-h-[44px] lg:min-w-[40px] lg:min-h-[40px] rounded-lg bg-[#090b0f]/82 border border-white/15 flex items-center justify-center text-white/85 hover:text-white cursor-pointer"
              >
                {hud.paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>
              <button
                onClick={handleExitToHub}
                aria-label="Exit to hub"
                className="w-10 h-10 min-w-[44px] min-h-[44px] lg:min-w-[40px] lg:min-h-[40px] rounded-lg bg-[#090b0f]/82 border border-white/15 flex items-center justify-center text-white/85 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Super Striker Energy Meters (compact, zero backdrop-blur, mobile-friendly) */}
          {hud.superShotsEnabled !== false &&
            hud.phase !== 'attract' &&
            hud.phase !== 'fulltime' && (
            <div className="pointer-events-none flex items-center justify-center gap-3 px-4 mt-1.5">
              <div
                className={`flex items-center gap-2 rounded-full bg-[#090b0f]/86 border px-2.5 py-1 ${
                  hud.homeSuperReady ? 'border-[#ffd60a]' : 'border-[#f2b72c]/35'
                }`}
              >
                <span className="font-display font-bold text-[10px] tracking-wider text-[#f2b72c] uppercase">
                  {hud.isLocalVersus ? 'P1' : 'SUPER'}
                </span>
                <div className="w-20 sm:w-24 h-1.5 rounded-full bg-white/15 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-150 ${
                      hud.homeSuperReady
                        ? 'bg-gradient-to-r from-[#ff6a00] to-[#ffd60a]'
                        : 'bg-[#f2b72c]'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, hud.homeSuperEnergy ?? 0))}%` }}
                  />
                </div>
                <span className="font-mono-num text-[10px] font-bold text-[#ffe08a] min-w-[28px] text-right">
                  {hud.homeSuperReady ? 'FULL' : `${hud.homeSuperEnergy ?? 0}%`}
                </span>
              </div>
              {hud.isLocalVersus && (
                <div
                  className={`flex items-center gap-2 rounded-full bg-[#090b0f]/86 border px-2.5 py-1 ${
                    hud.awaySuperReady ? 'border-[#ffd60a]' : 'border-[#38bdf8]/35'
                  }`}
                >
                  <span className="font-display font-bold text-[10px] tracking-wider text-[#38bdf8] uppercase">
                    P2
                  </span>
                  <div className="w-20 sm:w-24 h-1.5 rounded-full bg-white/15 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-150 ${
                        hud.awaySuperReady
                          ? 'bg-gradient-to-r from-[#38bdf8] to-[#ffd60a]'
                          : 'bg-[#38bdf8]'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, hud.awaySuperEnergy ?? 0))}%` }}
                    />
                  </div>
                  <span className="font-mono-num text-[10px] font-bold text-[#bae6fd] min-w-[28px] text-right">
                    {hud.awaySuperReady ? 'FULL' : `${hud.awaySuperEnergy ?? 0}%`}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Center Goal Celebration Banner */}
          {hud.phase === 'goal' && (
            <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-center animate-goal-banner">
              <div
                className={`font-display font-extrabold text-7xl md:text-8xl tracking-tight drop-shadow-2xl leading-none ${
                  hud.isLocalVersus && hud.goalTeam === 'away'
                    ? 'text-[#38bdf8]'
                    : 'gold-gradient-text'
                }`}
              >
                {hud.isLocalVersus
                  ? hud.goalTeam === 'home'
                    ? 'P1 GOAL!'
                    : 'P2 GOAL!'
                  : hud.goalTeam === 'home'
                    ? 'GOAL!'
                    : 'CONCEDED'}
              </div>
              <div
                className={`mt-2 inline-block px-5 py-1.5 rounded-lg bg-[#090b0f]/90 border text-white font-display font-bold text-2xl tracking-wide ${
                  hud.isLocalVersus && hud.goalTeam === 'away'
                    ? 'border-[#38bdf8]/60'
                    : 'border-[#f2b72c]/50'
                }`}
              >
                {hud.goalScorer} · {hud.goalDetail}
              </div>
            </div>
          )}

          {/* Kickoff Indicator */}
          {hud.phase === 'kickoff' && !hud.paused && (
            <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-center">
              <div className="font-display font-extrabold text-6xl text-white tracking-wider drop-shadow-xl">
                KICK OFF
              </div>
              <div className="text-xs text-[#f2b72c] font-semibold mt-1">
                {hud.isLocalVersus
                  ? `P1 (${getDeviceLabel(activeLocalVersus.homeInput)}) → · ← P2 (${getDeviceLabel(activeLocalVersus.awayInput)})`
                  : 'Attack right → · Score under the floodlights'}
              </div>
            </div>
          )}

          {/* Bottom AI Commentary & Controls Strip */}
          <div className="px-4 md:px-6 pb-4 flex flex-col items-center gap-2">
            {/* Live AI Commentary Ribbon */}
            {commentary && hud.phase !== 'fulltime' && (
              <div
                key={commentary.id}
                className="animate-commentary max-w-2xl w-full bg-[#090b0f]/90 border border-[#f2b72c]/35 rounded-xl px-4 py-2.5 flex items-center gap-3 shadow-lg"
              >
                <span className="font-mono-num text-xs font-bold text-[#f2b72c] shrink-0">
                  {commentary.minute}&rsquo;
                </span>
                <p className="text-xs sm:text-sm text-white font-medium flex-1 leading-snug">
                  “{commentary.line}”
                </p>
                <span className="hidden sm:inline text-[11px] text-[#a8adba] whitespace-nowrap">
                  {commentary.crowdTag}
                </span>
              </div>
            )}
            {aiError && !commentary && hud.phase !== 'fulltime' && (
              <div className="text-[11px] text-[#f2b72c] bg-[#090b0f]/85 px-3 py-1 rounded border border-white/10">
                {aiError}
              </div>
            )}

            {/* Desktop Stamina + Key Hints Bar */}
            <div className={`${showTouchPad ? 'hidden' : 'hidden lg:flex'} items-center gap-5 bg-[#090b0f]/86 border border-white/12 rounded-xl px-4 py-2 text-xs`}>
              <div className="flex items-center gap-2 min-w-[110px]">
                <span className={hud.isLocalVersus ? 'text-[#f2b72c] font-bold' : 'text-[#707787] font-medium'}>
                  {hud.isLocalVersus ? 'P1' : 'Stamina'}
                </span>
                <div className="flex-1 h-2 bg-white/12 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#f2b72c] transition-all duration-100"
                    style={{ width: `${hud.stamina}%` }}
                  />
                </div>
              </div>
              {hud.isLocalVersus && (
                <div className="flex items-center gap-2 min-w-[96px]">
                  <span className="text-[#38bdf8] font-bold">P2</span>
                  <div className="flex-1 h-2 bg-white/12 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#38bdf8] transition-all duration-100"
                      style={{ width: `${hud.awayStamina ?? 100}%` }}
                    />
                  </div>
                </div>
              )}
              <div className="h-4 w-px bg-white/12" />
              <div className="flex items-center gap-3.5 text-[#a8adba]">
                <span><strong className="text-white">WASD</strong> Move</span>
                <span><strong className="text-white">Space</strong> {hud.hasBall || hud.isReceivingPass ? 'Shoot' : 'Tackle'}</span>
                <span><strong className="text-white">J</strong> {hud.hasBall || hud.isReceivingPass ? 'Pass' : 'Switch'}</span>
                {hud.hasBall || hud.isReceivingPass ? (
                  <>
                    <span><strong className="text-white">U</strong> Thru</span>
                    <span><strong className="text-white">I</strong> Cross</span>
                    <span><strong className="text-white">Tab</strong> Lob</span>
                    <span><strong className="text-white">L</strong> Skill</span>
                    {hud.homeSuperReady && (
                      <span className="text-[#ffd60a] font-bold"><strong className="text-[#ff6a00]">V</strong> SUPER</span>
                    )}
                  </>
                ) : (
                  <>
                    <span><strong className="text-white">X</strong> Slide</span>
                    <span><strong className="text-white">F</strong> Press</span>
                  </>
                )}
                <span><strong className="text-white">Shift</strong> Sprint</span>
              </div>
              {hud.trickStreak > 0 && !hud.isLocalVersus && (
                <>
                  <div className="h-4 w-px bg-white/12" />
                  <span className="text-[#f2b72c] font-bold font-mono-num">
                    Skill x{hud.trickStreak}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Lightweight Action Power Indicator (zero backdrop-blur, shown only while charging) */}
          {!hud.paused &&
            hud.phase === 'playing' &&
            ((hud.chargeValue ?? 0) > 0.01 || (hud.awayChargeValue ?? 0) > 0.01) && (
            <div className="pointer-events-none fixed inset-x-0 bottom-16 z-30 flex items-center justify-center gap-2.5 px-4">
              {(hud.chargeValue ?? 0) > 0.01 && (
                <div className="flex items-center gap-2 rounded-full bg-[#090b0f]/90 border border-[#f2b72c]/50 px-3 py-1 shadow-md">
                  <span className="font-display font-bold text-[10px] tracking-wider text-[#f2b72c] uppercase min-w-[44px]">
                    {hud.chargeAction || 'POWER'}
                  </span>
                  <div className="w-24 h-2 rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="h-full bg-[#f2b72c] transition-none"
                      style={{ width: `${Math.round(Math.min(1, hud.chargeValue ?? 0) * 100)}%` }}
                    />
                  </div>
                </div>
              )}
              {hud.isLocalVersus && (hud.awayChargeValue ?? 0) > 0.01 && (
                <div className="flex items-center gap-2 rounded-full bg-[#090b0f]/90 border border-[#38bdf8]/50 px-3 py-1 shadow-md">
                  <span className="font-display font-bold text-[10px] tracking-wider text-[#38bdf8] uppercase min-w-[44px]">
                    {hud.awayChargeAction || 'POWER'}
                  </span>
                  <div className="w-24 h-2 rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="h-full bg-[#38bdf8] transition-none"
                      style={{ width: `${Math.round(Math.min(1, hud.awayChargeValue ?? 0) * 100)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Mobile Touch Controls (in Local Versus, show only when Touch is assigned or manually toggled) */}
          {!hud.paused &&
            hud.phase !== 'fulltime' &&
            (!hud.isLocalVersus ||
              activeLocalVersus.homeInput === 'touch' ||
              activeLocalVersus.awayInput === 'touch' ||
              showTouchPad) && (
            <TouchControls
              hasBall={hud.isLocalVersus ? Boolean(hud.touchHasBall) : hud.hasBall}
              isReceivingPass={hud.isLocalVersus ? Boolean(hud.touchIsReceiving) : Boolean(hud.isReceivingPass)}
              forceVisible={
                showTouchPad ||
                (Boolean(hud.isLocalVersus) &&
                  (activeLocalVersus.homeInput === 'touch' ||
                    activeLocalVersus.awayInput === 'touch'))
              }
              accent={hud.isLocalVersus && hud.touchTeam === 'away' ? 'cyan' : 'gold'}
              onMoveChange={(mx, mz) => {
                if (engineRef.current) {
                  engineRef.current.touchInput.moveX = mx;
                  engineRef.current.touchInput.moveZ = mz;
                }
              }}
              onShootHold={(held) => {
                if (engineRef.current) {
                  engineRef.current.touchInput.shootHeld = held;
                }
              }}
              onPass={() => engineRef.current?.triggerTouchAction('pass')}
              onPassHold={(held) => engineRef.current?.setTouchActionHold('pass', held)}
              onThrough={() => engineRef.current?.triggerTouchAction('through')}
              onThroughHold={(held) => engineRef.current?.setTouchActionHold('through', held)}
              onLobPass={() => engineRef.current?.triggerTouchAction('lobPass')}
              onLobPassHold={(held) => engineRef.current?.setTouchActionHold('lobPass', held)}
              onLobThrough={() => engineRef.current?.triggerTouchAction('lobThrough')}
              onLobHold={(held) => {
                if (engineRef.current) {
                  engineRef.current.touchInput.lobModifierHeld = held;
                }
              }}
              onSwitch={() => engineRef.current?.triggerTouchAction('switch')}
              onSkill={() => engineRef.current?.triggerTouchAction('skill')}
              onSprint={(held) => {
                if (engineRef.current) {
                  engineRef.current.touchInput.sprint = held;
                }
              }}
              onPressHold={(held) => {
                if (engineRef.current) {
                  engineRef.current.touchInput.pressHeld = held;
                }
              }}
              onTackle={() => engineRef.current?.triggerTouchAction('tackle')}
              onSlide={() => engineRef.current?.triggerTouchAction('slide')}
              superShotReady={
                hud.superShotsEnabled !== false &&
                (hud.isLocalVersus && hud.touchTeam === 'away'
                  ? Boolean(hud.awaySuperReady)
                  : Boolean(hud.homeSuperReady))
              }
              onSuperShot={() => engineRef.current?.triggerTouchAction('superShot')}
            />
          )}

      {inMatchView && performanceDiagnosticsEnabled && !hud.paused && hud.phase !== 'fulltime' && (
        <aside aria-label="Performance diagnostics" className="pointer-events-none fixed z-30 left-2 top-16 sm:left-4 sm:top-20 max-w-[min(21rem,calc(100vw-1rem))] rounded-lg border border-white/15 bg-[#090b0f]/90 px-2.5 py-2 font-mono text-[10px] leading-relaxed text-white/90 shadow-lg">
          <div className="font-bold text-[#ffe08a]">Performance · {performanceSnapshot?.graphicsProfile?.toUpperCase() ?? 'sampling'}</div>
          {performanceSnapshot ? <>
            <div>FPS {performanceSnapshot.currentFps.toFixed(0)} · rolling {performanceSnapshot.rollingFps.toFixed(1)}</div>
            <div>Frame avg {performanceSnapshot.averageFrameMs.toFixed(1)} ms · max {performanceSnapshot.maxFrameMs.toFixed(1)} ms</div>
            <div>Spikes &gt;33 ms {performanceSnapshot.frameSpikes} / {performanceSnapshot.sampleCount} · sim {performanceSnapshot.simulationUpdatesPerSecond.toFixed(1)} updates/s</div>
            <div>Simulation Δ {performanceSnapshot.simulationDeltaMs.toFixed(1)} ms · DPR {performanceSnapshot.devicePixelRatio.toFixed(2)}</div>
            <div>Renderer {performanceSnapshot.rendererWidth}×{performanceSnapshot.rendererHeight} · JS heap {performanceSnapshot.heapUsedMb === null ? 'unsupported' : `${performanceSnapshot.heapUsedMb.toFixed(1)} MB`}</div>
          </> : <div>Collecting frame samples…</div>}
        </aside>
      )}

          {/* Pause Overlay */}
          {hud.paused && (
            <div className="pointer-events-auto fixed inset-0 z-40 bg-[#090b0f]/82 flex items-center justify-center p-3 sm:p-6">
              <div className="hairline-panel rounded-2xl p-5 sm:p-7 w-full max-w-md max-h-[calc(100dvh-1.5rem)] overflow-y-auto text-center space-y-4">
                <h2 className="font-display font-extrabold text-4xl text-white">Match Paused</h2>
                <div className="space-y-2.5">
                  <button
                    onClick={togglePause}
                    className="gold-button w-full py-3 rounded-xl font-bold text-sm cursor-pointer"
                  >
                    Resume Match
                  </button>
                  <button
                    onClick={() =>
                      activeLocalVersus.enabled ? handleStartLocalVersus(activeLocalVersus) : handleKickOff()
                    }
                    className="w-full py-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/12 text-white font-semibold text-sm cursor-pointer"
                  >
                    Restart Match
                  </button>
                  <button
                    onClick={handleExitToHub}
                    className="w-full py-3 rounded-xl text-[#a8adba] hover:text-white text-sm font-medium cursor-pointer"
                  >
                    Return to Hub
                  </button>
                </div>
                <section aria-labelledby="camera-settings-title" className="text-left border-t border-white/10 pt-4 space-y-3">
                  <h3 id="camera-settings-title" className="font-display font-bold text-xl text-white">Camera Settings</h3>
                  <label className="block text-xs text-[#a8adba]">
                    <span className="block mb-1">
                      Mode{hud.isLocalVersus ? ' (This Local Versus match)' : ''}
                    </span>
                    <select
                      value={hud.isLocalVersus ? (activeLocalVersus.cameraMode ?? 'broadcast') : cameraSettings.mode}
                      onChange={(event) => {
                        const nextMode = event.target.value as CameraSettings['mode'];
                        if (hud.isLocalVersus) {
                          setActiveLocalVersus((prev) => ({ ...prev, cameraMode: nextMode }));
                          engineRef.current?.setLocalVersusCameraMode(nextMode);
                        } else {
                          handleCameraSettingsChange('mode', nextMode);
                        }
                      }}
                      className="w-full min-h-11 rounded-lg bg-[#090b0f] border border-white/15 px-3 text-sm text-white"
                    >
                      <option value="broadcast">Broadcast / Tele</option>
                      <option value="follow">Third-Person Follow</option>
                      <option value="global">Global</option>
                      <option value="side">Side</option>
                    </select>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
                    <label className="block text-xs text-[#a8adba]">
                      <span className="flex justify-between mb-1"><span>Zoom</span><output>{cameraSettings.zoom.toFixed(2)}</output></span>
                      <input aria-label="Camera zoom" type="range" min="0.85" max="1.20" step="0.01" value={cameraSettings.zoom}
                        onChange={(event) => handleCameraSettingsChange('zoom', Number(event.target.value))}
                        className="w-full accent-[#f2b72c]" />
                    </label>
                    <label className="block text-xs text-[#a8adba]">
                      <span className="flex justify-between mb-1"><span>Height</span><output>{cameraSettings.height.toFixed(1)}</output></span>
                      <input aria-label="Camera height" type="range" min="-2" max="4" step="0.1" value={cameraSettings.height}
                        onChange={(event) => handleCameraSettingsChange('height', Number(event.target.value))}
                        className="w-full accent-[#f2b72c]" />
                    </label>
                    <label className="block text-xs text-[#a8adba] sm:col-span-2">
                      <span className="flex justify-between mb-1"><span>Smoothing</span><output>{cameraSettings.smoothing.toFixed(1)}</output></span>
                      <input aria-label="Camera smoothing" type="range" min="2.5" max="8" step="0.1" value={cameraSettings.smoothing}
                        onChange={(event) => handleCameraSettingsChange('smoothing', Number(event.target.value))}
                        className="w-full accent-[#f2b72c]" />
                    </label>
                  </div>
                </section>
                <label className="flex items-center gap-3 border-t border-white/10 pt-4 text-left text-sm text-white">
                  <input
                    type="checkbox"
                    checked={performanceDiagnosticsEnabled}
                    onChange={(event) => handlePerformanceDiagnosticsChange(event.target.checked)}
                    className="h-4 w-4 accent-[#f2b72c]"
                  />
                  <span><span className="block font-semibold">Performance diagnostics</span><span className="text-xs text-[#a8adba]">Show frame timing while playing</span></span>
                </label>
              </div>
            </div>
          )}

          {/* Full-Time Results Overlay */}
          {summary && hud.phase === 'fulltime' && (
            <div className="pointer-events-auto fixed inset-0 z-40 bg-[#090b0f]/88 flex items-center justify-center p-4 overflow-y-auto">
              <div className="hairline-panel rounded-2xl p-6 md:p-8 w-full max-w-lg space-y-6 my-auto">
                <div className="text-center space-y-2">
                  <p className="text-xs font-semibold text-[#f2b72c] tracking-wide">
                    {summary.isLocalVersus
                      ? summary.draw
                        ? 'Local Versus · Draw'
                        : summary.scoreHome > summary.scoreAway
                          ? 'Local Versus · Home (P1) Wins'
                          : 'Local Versus · Away (P2) Wins'
                      : summary.wonCup
                        ? 'Community Cup Champions'
                        : summary.mode === 'tournament' && summary.draw
                          ? summary.isTournamentFinal
                            ? 'Cup Final Draw · Replay Required'
                            : 'Semi-Final Draw · Replay Required'
                          : summary.won
                            ? 'Full-Time Victory'
                            : summary.draw
                              ? 'Full-Time Draw'
                              : 'Full-Time'}
                  </p>
                  <div className="flex items-center justify-center gap-6 py-2">
                    <div className="flex flex-col items-center gap-1.5 w-24">
                      <ClubBadge
                        shortName={summary.homeClub.shortName}
                        primaryHex={summary.homeClub.primaryHex}
                        secondaryHex={summary.homeClub.secondaryHex}
                        size={48}
                      />
                      <span className="text-xs text-white font-semibold truncate max-w-full">
                        {summary.homeClub.shortName}
                      </span>
                    </div>
                    <div className="font-display font-extrabold text-6xl text-white font-mono-num leading-none">
                      <span className="gold-gradient-text">{summary.scoreHome}</span>
                      <span className="text-white/30 mx-2">-</span>
                      <span>{summary.scoreAway}</span>
                    </div>
                    <div className="flex flex-col items-center gap-1.5 w-24">
                      <ClubBadge
                        shortName={summary.awayClub.shortName}
                        primaryHex={summary.awayClub.primaryHex}
                        secondaryHex={summary.awayClub.secondaryHex}
                        size={48}
                      />
                      <span className="text-xs text-white font-semibold truncate max-w-full">
                        {summary.awayClub.shortName}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Match Stats Row */}
                <div className="grid grid-cols-4 gap-3 py-4 border-y border-white/10 text-center">
                  <div>
                    <div className="font-display font-bold text-2xl text-white font-mono-num">
                      {summary.playerGoals}
                    </div>
                    <div className="text-[11px] text-[#707787]">Goals</div>
                  </div>
                  <div>
                    <div className="font-display font-bold text-2xl text-white font-mono-num">
                      {summary.playerTricks}
                    </div>
                    <div className="text-[11px] text-[#707787]">Skills</div>
                  </div>
                  <div>
                    <div className="font-display font-bold text-2xl text-white font-mono-num">
                      {summary.playerTackles}
                    </div>
                    <div className="text-[11px] text-[#707787]">Tackles</div>
                  </div>
                  <div>
                    <div className="font-display font-bold text-2xl text-white font-mono-num">
                      {summary.possessionPct}%
                    </div>
                    <div className="text-[11px] text-[#707787]">Possession</div>
                  </div>
                </div>

                {/* Respect Earned Breakdown (hidden for friendly Local Versus) */}
                {summary.isLocalVersus ? (
                  <div className="rounded-xl bg-[#0e121a] border border-white/10 px-4 py-3 text-center text-xs text-[#a8adba]">
                    Friendly Local Versus match · Career stats &amp; Community Cup unchanged
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span className="flex items-center gap-1.5 text-[#f2b72c]">
                        <Award className="w-4 h-4" />
                        Respect Earned
                      </span>
                      <span className="font-mono-num text-[#ffe08a] text-base">
                        +{summary.respectEarned}
                      </span>
                    </div>
                    <div className="space-y-1 text-xs text-[#a8adba]">
                      {summary.respectBreakdown.map((item) => (
                        <div key={item.label} className="flex items-center justify-between">
                          <span>{item.label}</span>
                          <span className="font-mono-num text-white">+{item.points}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Result Actions */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {summary.isLocalVersus ? (
                    <button
                      onClick={() => handleStartLocalVersus(activeLocalVersus)}
                      className="gold-button py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                      Play Again
                    </button>
                  ) : summary.mode === 'tournament' && summary.won && !summary.isTournamentFinal ? (
                    <button
                      onClick={() => handleKickOff('tournament')}
                      className="gold-button py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Trophy className="w-4 h-4" />
                      Play Cup Final
                    </button>
                  ) : summary.mode === 'tournament' && summary.draw ? (
                    <button
                      onClick={() => handleKickOff('tournament')}
                      className="gold-button py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                      {summary.isTournamentFinal ? 'Replay Cup Final' : 'Replay Semi-Final'}
                    </button>
                  ) : (
                    <button
                      onClick={() => handleKickOff()}
                      className="gold-button py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                      Play Again
                    </button>
                  )}
                  <button
                    onClick={() => {
                      handleExitToHub();
                      setActiveTab('card');
                    }}
                    className="py-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Shield className="w-4 h-4 text-[#f2b72c]" />
                    View Striker Card
                  </button>
                </div>
                <button
                  onClick={handleExitToHub}
                  className="w-full text-center text-xs text-[#707787] hover:text-white cursor-pointer"
                >
                  Back to Home Hub
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
