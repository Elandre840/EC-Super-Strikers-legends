import React, { useState } from 'react';
import { Check, Crown, Shield, UserCheck, X } from 'lucide-react';
import { RosterPlayer, SquadSelectionState, TeamSize } from '../types';
import { findRosterPlayer, normalizeSquadIds } from '../data/roster';

interface SquadSelectorModalProps {
  roster: RosterPlayer[];
  selection: SquadSelectionState;
  teamSize: TeamSize;
  onChangeTeamSize: (sz: TeamSize) => void;
  onUpdateSelection: (next: SquadSelectionState) => void;
  onOpenPlayerCard: (playerId: string) => void;
  onClose: () => void;
}

export const SquadSelectorModal: React.FC<SquadSelectorModalProps> = ({
  roster,
  selection,
  teamSize,
  onChangeTeamSize,
  onUpdateSelection,
  onOpenPlayerCard,
  onClose,
}) => {
  const [notice, setNotice] = useState<string | null>(null);

  const activeIds = teamSize === 5 ? selection.squad5v5Ids : selection.squad3v3Ids;
  const activeSet = new Set(activeIds);
  const gkCount = activeIds.filter((id) => findRosterPlayer(roster, id)?.position === 'GK').length;

  const commitSquadIds = (nextIds: string[], nextHeroId = selection.heroId) => {
    const normalized = normalizeSquadIds(roster, nextIds, nextHeroId, teamSize);
    const updated: SquadSelectionState =
      teamSize === 5
        ? { ...selection, heroId: nextHeroId, squad5v5Ids: normalized }
        : { ...selection, heroId: nextHeroId, squad3v3Ids: normalized };
    onUpdateSelection(updated);
  };

  const handleSetHero = (player: RosterPlayer) => {
    const nextIds = activeIds.includes(player.id)
      ? activeIds
      : [player.id, ...activeIds.filter((id) => id !== selection.heroId)];
    const otherGK = activeIds.some((id) => id !== player.id && findRosterPlayer(roster, id)?.position === 'GK');
    if (player.position === 'GK' && !otherGK) {
      setNotice(`${player.displayName} set as your controlled player (GK).`);
    } else {
      setNotice(`${player.displayName} (#${player.jerseyNumber}) is now your controlled captain.`);
    }
    const normalized = normalizeSquadIds(roster, nextIds, player.id, teamSize);
    // Keep hero included in both 3v3 and 5v5 squads so switching formats never drops your captain
    const updated: SquadSelectionState = {
      ...selection,
      heroId: player.id,
      squad3v3Ids: normalizeSquadIds(roster, selection.squad3v3Ids, player.id, 3),
      squad5v5Ids: normalizeSquadIds(roster, selection.squad5v5Ids, player.id, 5),
      ...(teamSize === 5 ? { squad5v5Ids: normalized } : { squad3v3Ids: normalized }),
    };
    onUpdateSelection(updated);
  };

  const handleToggleStarter = (player: RosterPlayer) => {
    const isHero = player.id === selection.heroId;
    const isStarting = activeSet.has(player.id);

    if (isStarting) {
      if (isHero) {
        setNotice('Choose another controlled player first before benching your captain.');
        return;
      }
      if (player.position === 'GK' && gkCount <= 1) {
        setNotice('Your active squad must keep at least one GK. Add another GK first to swap.');
        return;
      }
      // Replace removed starter with the first available bench player to keep exact teamSize
      const replacement = roster.find((p) => !activeSet.has(p.id) && p.id !== player.id);
      if (!replacement) return;
      const nextIds = activeIds.filter((id) => id !== player.id);
      nextIds.push(replacement.id);
      commitSquadIds(nextIds);
      setNotice(`Swapped out ${player.displayName} for ${replacement.displayName}.`);
      return;
    }

    // Add bench player into active squad by swapping out the last non-hero, non-sole-GK starter
    let replaceIdx = -1;
    for (let i = activeIds.length - 1; i >= 0; i--) {
      const id = activeIds[i];
      if (id === selection.heroId) continue;
      const p = findRosterPlayer(roster, id);
      const isSoleGK = p?.position === 'GK' && gkCount <= 1;
      if (!isSoleGK) {
        replaceIdx = i;
        break;
      }
    }
    if (replaceIdx < 0) {
      setNotice('Could not replace a locked slot. Pick another captain first.');
      return;
    }
    const swappedOut = findRosterPlayer(roster, activeIds[replaceIdx]);
    const nextIds = [...activeIds];
    nextIds[replaceIdx] = player.id;
    commitSquadIds(nextIds);
    setNotice(
      swappedOut
        ? `Added ${player.displayName} (#${player.jerseyNumber}) in place of ${swappedOut.displayName}.`
        : `Added ${player.displayName} to your starting ${teamSize}.`,
    );
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 bg-[#05070a]/92 flex items-center justify-center p-2 sm:p-4 pt-safe pb-safe"
      role="dialog"
      aria-modal="true"
      aria-label="Squad selection"
    >
      <div className="w-full max-w-5xl max-h-[94dvh] flex flex-col rounded-2xl bg-[#0d1016] border border-[#f2b72c]/40 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-white/10 bg-[#090b0f] shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-[#f2b72c] tracking-wide">
              YOUR SQUAD. YOUR STORY.
            </p>
            <h2 className="font-display font-extrabold text-2xl sm:text-3xl text-white leading-none mt-0.5">
              Select Starting {teamSize} ({activeIds.length}/{teamSize})
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#12151c] border border-white/10">
              {([3, 5] as TeamSize[]).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => onChangeTeamSize(sz)}
                  className={`px-3 py-1 rounded-md text-xs font-bold cursor-pointer transition-colors ${
                    teamSize === sz
                      ? 'bg-[#f2b72c] text-[#090b0f]'
                      : 'text-[#a8adba] hover:text-white'
                  }`}
                >
                  {sz}v{sz}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close squad selector"
              className="w-10 h-10 rounded-lg bg-white/8 hover:bg-white/15 border border-white/15 flex items-center justify-center text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Status Legend Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-2 border-b border-white/8 bg-[#10131a] text-[11px] text-[#a8adba] shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-[#ffe08a] font-semibold">
              <Crown className="w-3.5 h-3.5" /> Controlled Captain
            </span>
            <span className="inline-flex items-center gap-1.5 text-[#38bdf8] font-semibold">
              <Check className="w-3.5 h-3.5" /> Starting {teamSize}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[#707787]">
              <Shield className="w-3.5 h-3.5" /> GK Locked: {gkCount >= 1 ? 'Valid' : 'Needed'}
            </span>
          </div>
          <span className="text-[#f2b72c] font-medium">
            {notice || 'Tap Control to play as any player, or swap starting teammates.'}
          </span>
        </div>

        {/* Scrollable 10-Player Portrait Grid */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5 sm:gap-3.5">
            {roster.map((player, idx) => {
              const isHero = player.id === selection.heroId;
              const isStarting = activeSet.has(player.id);
              const cardBorder = isHero
                ? 'border-[#f2b72c] bg-[#f2b72c]/12 shadow-[0_0_20px_rgba(242,183,44,0.2)]'
                : isStarting
                  ? 'border-[#38bdf8]/80 bg-[#38bdf8]/8'
                  : 'border-white/12 bg-[#12151c]';

              return (
                <div
                  key={player.id}
                  className={`group rounded-xl border overflow-hidden flex flex-col transition-all duration-200 hover:-translate-y-0.5 ${cardBorder}`}
                >
                  {/* 3:4 Portrait */}
                  <div
                    className={`relative aspect-[3/4] w-full bg-[#090b0f] overflow-hidden ${
                      isHero ? 'card-foil-sweep' : ''
                    }`}
                  >
                    <img
                      src={player.portraitUrl}
                      alt={player.displayName}
                      className={`w-full h-full object-cover object-top transition-transform duration-300 group-hover:scale-105 ${
                        isHero ? 'portrait-alive' : 'portrait-alive-subtle'
                      }`}
                      style={isHero ? undefined : { animationDelay: `${idx * -0.9}s` }}
                      loading="lazy"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#090b0f] via-transparent to-black/35" />

                    {/* Top Left Position & Jersey */}
                    <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-[#090b0f]/88 border border-white/15 font-display font-bold text-xs text-white leading-none">
                      {player.position} · #{player.jerseyNumber}
                    </div>

                    {/* Top Right Status Icon */}
                    {isHero ? (
                      <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-[#f2b72c] text-[#090b0f] font-bold text-[10px] flex items-center gap-0.5 leading-none">
                        <Crown className="w-2.5 h-2.5" /> HERO
                      </div>
                    ) : isStarting ? (
                      <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-[#2f80ed] text-white font-bold text-[10px] leading-none">
                        XI
                      </div>
                    ) : null}

                    {/* Bottom Name Overlay */}
                    <div className="absolute inset-x-2 bottom-2">
                      <div className="font-display font-extrabold text-base text-white leading-tight truncate">
                        {player.displayName}
                      </div>
                      <div className="text-[10px] text-[#c3c8d4] truncate">
                        {player.playStyle}
                      </div>
                    </div>
                  </div>

                  {/* Compact Touch-Friendly Action Buttons */}
                  <div className="p-2 flex flex-col gap-1.5">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSetHero(player)}
                        disabled={isHero}
                        className={`min-h-[32px] px-1.5 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                          isHero
                            ? 'bg-[#f2b72c]/20 text-[#ffe08a] border border-[#f2b72c]/40 cursor-default'
                            : 'bg-[#f2b72c] text-[#090b0f] hover:brightness-110'
                        }`}
                      >
                        <UserCheck className="w-3 h-3" />
                        {isHero ? 'Active' : 'Control'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleStarter(player)}
                        className={`min-h-[32px] px-1.5 rounded-lg text-[10px] font-bold border cursor-pointer transition-colors ${
                          isStarting
                            ? 'bg-white/10 border-white/20 text-white hover:bg-white/18'
                            : 'bg-[#090b0f] border-[#38bdf8]/50 text-[#38bdf8] hover:bg-[#38bdf8]/15'
                        }`}
                      >
                        {isHero ? 'Locked' : isStarting ? 'Bench' : 'Start'}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenPlayerCard(player.id)}
                      className="min-h-[28px] rounded-lg text-[10px] font-semibold text-[#ffe08a] hover:bg-white/8 border border-white/10 cursor-pointer"
                    >
                      Open Striker Card
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer Save Bar */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-t border-white/10 bg-[#090b0f] shrink-0">
          <div className="text-xs text-[#a8adba]">
            Squad saved automatically on this device. Works 100% offline.
          </div>
          <button
            type="button"
            onClick={onClose}
            className="gold-button min-h-[40px] px-6 py-2 rounded-lg text-sm font-extrabold cursor-pointer whitespace-nowrap"
          >
            Done · Ready for Kick Off
          </button>
        </div>
      </div>
    </div>
  );
};
