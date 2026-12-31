import React, { useState } from 'react';
import { Crown, Download, Loader2, Sparkles } from 'lucide-react';
import {
  CareerStats,
  Club,
  HometownWorld,
  PlayerProfile,
  RosterPlayer,
  ScoutingReport,
  getRankForRespect,
} from '../types';
import { ClubBadge } from './ClubBadge';
import { isAIOfflineOrStandalone } from '../utils/platform';

const CARD_BG_URL = '/src/assets/images/striker_card_crest_1798662985835.jpg';

interface StrikerCardProps {
  profile: PlayerProfile;
  stats: CareerStats;
  world: HometownWorld;
  club: Club;
  scoutReport: ScoutingReport | null;
  onUpdateScoutReport: (report: ScoutingReport) => void;
  roster?: RosterPlayer[];
  selectedPlayer?: RosterPlayer;
  activeHeroId?: string;
  onSelectPlayer?: (playerId: string) => void;
  isCareerOwner?: boolean;
}

export const StrikerCard: React.FC<StrikerCardProps> = ({
  profile,
  stats,
  world,
  club,
  scoutReport,
  onUpdateScoutReport,
  roster,
  selectedPlayer,
  activeHeroId,
  onSelectPlayer,
  isCareerOwner = true,
}) => {
  const [loadingScout, setLoadingScout] = useState(false);
  const [scoutError, setScoutError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [tilt, setTilt] = useState<{ rx: number; ry: number; gx: number; gy: number; active: boolean }>({
    rx: 0,
    ry: 0,
    gx: 50,
    gy: 35,
    active: false,
  });

  const handleCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    setTilt({
      rx: (0.5 - py) * 9,
      ry: (px - 0.5) * 11,
      gx: px * 100,
      gy: py * 100,
      active: true,
    });
  };

  const handleCardPointerLeave = () => {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 35, active: false });
  };

  const rankInfo = getRankForRespect(stats.respect);

  // Use selected roster player's identity if provided; fall back to profile
  const displayName = selectedPlayer?.displayName || profile.name;
  const nickname = selectedPlayer ? selectedPlayer.nickname : profile.nickname;
  const position = selectedPlayer?.position || profile.position;
  const jerseyNumber = selectedPlayer?.jerseyNumber ?? profile.jerseyNumber;
  const preferredFoot = selectedPlayer?.preferredFoot || profile.preferredFoot;
  const playStyle = selectedPlayer?.playStyle || profile.playStyle;
  const portraitUrl = selectedPlayer?.portraitUrl || null;
  const showRealStats = isCareerOwner;

  const ovrLabel = showRealStats ? String(rankInfo.ovr) : '—';
  const rankTitle = showRealStats ? rankInfo.current.title : 'Squad Roster Player';

  const handleGenerateScout = async () => {
    if (!showRealStats) {
      setScoutError('AI scout reports are linked to your main career profile. Play matches to earn Respect and track stats.');
      return;
    }
    if (isAIOfflineOrStandalone()) {
      setScoutError('AI scout reports need an internet connection and live server. You can still download your Striker Card PNG offline.');
      return;
    }
    setLoadingScout(true);
    setScoutError(null);
    try {
      const res = await fetch('/api/scouting-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: displayName,
          nickname,
          hometown: world.town,
          position,
          playStyle,
          rank: rankInfo.current.title,
          goals: stats.goals,
          wins: stats.wins,
          respect: stats.respect,
          language: profile.commentaryLang,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Could not generate scouting report.');
      }
      onUpdateScoutReport(data as ScoutingReport);
    } catch (err) {
      setScoutError(err instanceof Error ? err.message : 'Unable to reach AI scout.');
    } finally {
      setLoadingScout(false);
    }
  };

  const handleDownloadPNG = async () => {
    setDownloading(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 960;
      const ctx = canvas.getContext('2d')!;

      // Background obsidian base
      ctx.fillStyle = '#090b0f';
      ctx.fillRect(0, 0, 720, 960);

      try {
        const bgImg = new Image();
        bgImg.crossOrigin = 'anonymous';
        bgImg.src = CARD_BG_URL;
        await new Promise<void>((resolve, reject) => {
          bgImg.onload = () => resolve();
          bgImg.onerror = () => reject();
        });
        ctx.drawImage(bgImg, 0, 0, 720, 960);
      } catch {
        ctx.strokeStyle = '#f2b72c';
        ctx.lineWidth = 10;
        ctx.strokeRect(32, 32, 656, 896);
      }

      // Draw actual player portrait if available (100% local offline asset)
      if (portraitUrl) {
        try {
          const pImg = new Image();
          pImg.crossOrigin = 'anonymous';
          pImg.src = portraitUrl;
          await new Promise<void>((resolve, reject) => {
            pImg.onload = () => resolve();
            pImg.onerror = () => reject();
          });

          // Cover-crop portrait inside the inner gold card frame
          const fx = 52;
          const fy = 52;
          const fw = 616;
          const fh = 856;
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(fx, fy, fw, fh, 26);
          ctx.clip();

          const imgRatio = pImg.width / Math.max(1, pImg.height);
          const boxRatio = fw / fh;
          let drawW = fw;
          let drawH = fh;
          let ox = fx;
          let oy = fy;
          if (imgRatio > boxRatio) {
            drawH = fh;
            drawW = drawH * imgRatio;
            ox = fx + (fw - drawW) / 2;
            oy = fy;
          } else {
            drawW = fw;
            drawH = drawW / imgRatio;
            ox = fx;
            oy = fy;
          }
          ctx.drawImage(pImg, ox, oy, drawW, drawH);

          // Metallic obsidian-gold fade keeping face & EC chest crest crisp
          const overlay = ctx.createLinearGradient(0, fy, 0, fy + fh);
          overlay.addColorStop(0, 'rgba(9,11,15,0.52)');
          overlay.addColorStop(0.24, 'rgba(9,11,15,0.04)');
          overlay.addColorStop(0.58, 'rgba(9,11,15,0.08)');
          overlay.addColorStop(0.70, 'rgba(9,11,15,0.72)');
          overlay.addColorStop(0.82, 'rgba(9,11,15,0.94)');
          overlay.addColorStop(1, 'rgba(9,11,15,0.98)');
          ctx.fillStyle = overlay;
          ctx.fillRect(fx, fy, fw, fh);
          ctx.restore();

          // Gold frame border
          ctx.strokeStyle = '#f2b72c';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.roundRect(fx, fy, fw, fh, 26);
          ctx.stroke();
        } catch {
          // Fallback to dark scrim if portrait fails to decode
        }
      } else {
        const grad = ctx.createLinearGradient(0, 80, 0, 880);
        grad.addColorStop(0, 'rgba(9,11,15,0.45)');
        grad.addColorStop(0.5, 'rgba(9,11,15,0.68)');
        grad.addColorStop(1, 'rgba(9,11,15,0.92)');
        ctx.fillStyle = grad;
        ctx.fillRect(72, 72, 576, 816);
      }

      // Brand kicker
      ctx.fillStyle = '#f2b72c';
      ctx.font = '800 24px "Barlow Condensed", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('EC SUPER STRIKERS', 632, 118);

      // OVR + Position + Jersey
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffe08a';
      ctx.font = '800 104px "Barlow Condensed", sans-serif';
      ctx.fillText(ovrLabel, 88, 178);
      ctx.fillStyle = '#f6f4ee';
      ctx.font = '700 28px "Barlow Condensed", sans-serif';
      ctx.fillText(`${position} · #${jerseyNumber}`, 92, 214);

      if (!portraitUrl) {
        // Fallback jersey silhouette only when no portrait exists
        ctx.save();
        ctx.beginPath();
        ctx.arc(360, 410, 108, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(242, 183, 44, 0.14)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(242, 183, 44, 0.72)';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fillStyle = club.primaryHex;
        ctx.font = '800 72px "Barlow Condensed", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(String(jerseyNumber), 360, 434);
        ctx.restore();
      }

      // Player Name & Club
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f6f4ee';
      ctx.font = '800 56px "Barlow Condensed", sans-serif';
      ctx.fillText(displayName.toUpperCase(), 360, 682);

      ctx.fillStyle = '#f2b72c';
      ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`${club.name}  ·  ${world.town}`, 360, 720);

      ctx.fillStyle = '#d4d8e2';
      ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        `${rankTitle.toUpperCase()}  ·  ${preferredFoot.toUpperCase()} FOOT`,
        360,
        750,
      );

      // Stats strip (real stats for career owner; neutral placeholders otherwise)
      ctx.strokeStyle = 'rgba(242, 183, 44, 0.4)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(96, 774);
      ctx.lineTo(624, 774);
      ctx.stroke();

      const items = showRealStats
        ? [
            ['RESPECT', stats.respect.toLocaleString()],
            ['GOALS', String(stats.goals)],
            ['WINS', String(stats.wins)],
            ['CUPS', String(stats.trophies)],
          ]
        : [
            ['RESPECT', '—'],
            ['GOALS', '—'],
            ['WINS', '—'],
            ['CUPS', '—'],
          ];

      items.forEach(([label, value], i) => {
        const cx = 162 + i * 132;
        ctx.fillStyle = '#ffe08a';
        ctx.font = '800 42px "Barlow Condensed", sans-serif';
        ctx.fillText(value, cx, 822);
        ctx.fillStyle = '#a8adba';
        ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(label, cx, 848);
      });

      ctx.fillStyle = '#a8adba';
      ctx.font = '500 16px "Plus Jakarta Sans", sans-serif';
      const footText = showRealStats && scoutReport?.tagline
        ? `"${scoutReport.tagline}"`
        : 'Respect cannot be bought. It must be earned.';
      ctx.fillText(footText, 360, 888);

      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `${displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-striker-card.png`;
      a.click();
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      {/* Compact 10-Player Portrait Strip */}
      {roster && roster.length > 0 && onSelectPlayer && (
        <div className="hairline-panel rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] font-semibold text-[#f2b72c] tracking-wide">
              SQUAD STRIKER CARDS · {roster.length} PLAYERS
            </span>
            <span className="text-[11px] text-[#707787]">
              Tap any player to view & download their card
            </span>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {roster.map((p) => {
              const active = selectedPlayer?.id === p.id;
              const isHero = activeHeroId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectPlayer(p.id)}
                  className={`shrink-0 w-[68px] rounded-lg border overflow-hidden text-left transition-all cursor-pointer ${
                    active
                      ? 'border-[#f2b72c] bg-[#f2b72c]/15 scale-[1.03]'
                      : 'border-white/10 bg-[#090b0f] hover:border-white/30'
                  }`}
                >
                  <div className="relative aspect-[3/4] w-full bg-[#090b0f]">
                    <img
                      src={p.portraitUrl}
                      alt={p.displayName}
                      className={`w-full h-full object-cover object-top transition-transform duration-200 ${
                        active ? 'portrait-alive-subtle' : ''
                      }`}
                      loading="lazy"
                    />
                    {isHero && (
                      <Crown className="absolute top-1 right-1 w-3 h-3 text-[#f2b72c] drop-shadow" />
                    )}
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 to-transparent px-1 pb-0.5 pt-2">
                      <div className="text-[9px] font-bold text-white truncate leading-tight">
                        {p.displayName.split(' ')[0]}
                      </div>
                      <div className="text-[8px] text-[#f2b72c] font-semibold leading-none">
                        {p.position} · #{p.jerseyNumber}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Visual Gold Striker Card with Living Portrait */}
        <div className="lg:col-span-5 flex justify-center">
          <div className="relative w-full max-w-[360px]">
            {/* Pulsing golden stadium halo behind card */}
            <div
              className="card-stadium-glow pointer-events-none absolute -inset-3 rounded-2xl -z-0"
              style={{
                background:
                  'radial-gradient(circle at 50% 35%, rgba(242,183,44,0.34) 0%, rgba(242,183,44,0.08) 48%, rgba(242,183,44,0) 76%)',
              }}
            />
            <div
              key={selectedPlayer?.id || 'career'}
              onPointerMove={handleCardPointerMove}
              onPointerLeave={handleCardPointerLeave}
              onPointerCancel={handleCardPointerLeave}
              style={{
                transform: `perspective(900px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
                transition: tilt.active
                  ? 'transform 90ms ease-out'
                  : 'transform 420ms cubic-bezier(0.16, 1, 0.3, 1)',
              }}
              className="card-enter card-foil-sweep relative z-[1] w-full aspect-[3/4] rounded-xl overflow-hidden shadow-2xl bg-[#0d1016] border-2 border-[#f2b72c]/70 select-none"
            >
              {portraitUrl ? (
                <>
                  <img
                    src={portraitUrl}
                    alt={displayName}
                    className="absolute inset-0 w-full h-full object-cover object-top portrait-alive"
                  />
                  {/* Dynamic light glint on hover/touch drag */}
                  <div
                    className="pointer-events-none absolute inset-0 transition-opacity duration-200"
                    style={{
                      opacity: tilt.active ? 0.55 : 0,
                      background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,235,170,0.28) 0%, rgba(255,224,138,0) 56%)`,
                    }}
                  />
                  <div
                    className="absolute inset-0"
                    style={{
                      background:
                        'linear-gradient(180deg, rgba(9,11,15,0.52) 0%, rgba(9,11,15,0.04) 24%, rgba(9,11,15,0.08) 58%, rgba(9,11,15,0.72) 70%, rgba(9,11,15,0.94) 82%, rgba(9,11,15,0.98) 100%)',
                    }}
                  />
                </>
              ) : (
              <>
                <img
                  src={CARD_BG_URL}
                  alt="Obsidian and gold Striker Card background"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/55 to-black/92" />
              </>
            )}

            <div className="relative h-full flex flex-col justify-between p-6 text-white">
              {/* Top row: OVR & Club Crest */}
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-display font-extrabold text-6xl leading-none gold-gradient-text font-mono-num drop-shadow">
                    {ovrLabel}
                  </div>
                  <div className="text-[11px] font-bold tracking-wider text-white mt-1 drop-shadow">
                    {position} · #{jerseyNumber}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <ClubBadge
                    shortName={club.shortName}
                    primaryHex={club.primaryHex}
                    secondaryHex={club.secondaryHex}
                    size={48}
                  />
                  <span className="text-[9px] font-extrabold tracking-widest text-[#f2b72c] drop-shadow">
                    EC SUPER STRIKERS
                  </span>
                </div>
              </div>

              {/* Bottom identity + stats strip */}
              <div className="space-y-2.5">
                <div className="text-center">
                  <h3 className="font-display font-extrabold text-3xl tracking-wide leading-tight text-white drop-shadow">
                    {displayName}
                  </h3>
                  {nickname && (
                    <div className="text-xs text-[#f2b72c] font-semibold mt-0.5">
                      “{nickname}”
                    </div>
                  )}
                  <div className="text-[11px] text-white/80 mt-0.5">
                    {club.name} · {world.town} · {preferredFoot} Foot
                  </div>
                </div>

                <div className="text-center text-[11px] font-semibold tracking-wider text-[#f2b72c]">
                  {rankTitle}
                </div>

                <div className="grid grid-cols-4 gap-2 pt-2.5 border-t border-[#f2b72c]/40 text-center">
                  <div>
                    <div className="font-display font-bold text-xl leading-none text-[#ffe08a] font-mono-num">
                      {showRealStats ? stats.respect.toLocaleString() : '—'}
                    </div>
                    <div className="text-[10px] text-white/65 mt-1">Respect</div>
                  </div>
                  <div>
                    <div className="font-display font-bold text-xl leading-none text-white font-mono-num">
                      {showRealStats ? stats.goals : '—'}
                    </div>
                    <div className="text-[10px] text-white/65 mt-1">Goals</div>
                  </div>
                  <div>
                    <div className="font-display font-bold text-xl leading-none text-white font-mono-num">
                      {showRealStats ? stats.wins : '—'}
                    </div>
                    <div className="text-[10px] text-white/65 mt-1">Wins</div>
                  </div>
                  <div>
                    <div className="font-display font-bold text-xl leading-none text-white font-mono-num">
                      {showRealStats ? stats.trophies : '—'}
                    </div>
                    <div className="text-[10px] text-white/65 mt-1">Cups</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        </div>

        {/* Right: Actions, Rank Progress & AI Scouting Report */}
        <div className="lg:col-span-7 space-y-6">
          <div className="hairline-panel rounded-xl p-6 space-y-5">
            <div>
              <p className="text-xs text-[#f2b72c] font-semibold">
                {showRealStats ? 'Shareable Career Striker Card' : 'Personalised Roster Card'}
              </p>
              <h2 className="font-display font-bold text-3xl text-white mt-1">
                {displayName}
              </h2>
              <p className="text-sm text-[#a8adba] mt-1">
                {showRealStats
                  ? 'Respect cannot be bought — every number here is earned on the pitch. Download your card to share offline or on social media.'
                  : `${position} · #${jerseyNumber} · ${playStyle} · ${preferredFoot} Foot. Individual match stats will appear once per-player stat tracking is added — no stats are invented.`}
              </p>
            </div>

            {showRealStats ? (
              <>
                {/* Rank Progress Bar */}
                <div className="space-y-2 pt-2 border-t border-white/10">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">{rankInfo.current.title}</span>
                    <span className="text-[#a8adba] font-mono-num">
                      {rankInfo.next
                        ? `${stats.respect.toLocaleString()} / ${rankInfo.next.minRespect.toLocaleString()} → ${rankInfo.next.title}`
                        : 'Maximum Rank Reached'}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#d4961a] to-[#ffe08a] transition-all duration-300"
                      style={{ width: `${rankInfo.progressPct}%` }}
                    />
                  </div>
                </div>

                {/* Detailed stats grid */}
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-4 pt-3 border-t border-white/10">
                  {[
                    ['Matches', stats.matches],
                    ['Assists', stats.assists],
                    ['Skills', stats.tricks],
                    ['Tackles', stats.tackles],
                    ['Streak', stats.bestStreak],
                    ['Draws', stats.draws],
                  ].map(([label, val]) => (
                    <div key={String(label)}>
                      <div className="font-display font-bold text-2xl text-white font-mono-num leading-none">
                        {val}
                      </div>
                      <div className="text-xs text-[#707787] mt-1">{label}</div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-white/10 text-xs">
                <div>
                  <div className="text-[#707787]">Position</div>
                  <div className="font-display font-bold text-xl text-white mt-0.5">{position}</div>
                </div>
                <div>
                  <div className="text-[#707787]">Jersey</div>
                  <div className="font-display font-bold text-xl text-[#ffe08a] mt-0.5">#{jerseyNumber}</div>
                </div>
                <div>
                  <div className="text-[#707787]">Play Style</div>
                  <div className="text-sm font-semibold text-white mt-1">{playStyle}</div>
                </div>
                <div>
                  <div className="text-[#707787]">Career Stats</div>
                  <div className="text-sm font-semibold text-[#a8adba] mt-1">—</div>
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                onClick={handleDownloadPNG}
                disabled={downloading}
                className="gold-button px-5 py-2.5 rounded-lg text-sm font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                Download PNG Card
              </button>
              {showRealStats && (
                <button
                  onClick={handleGenerateScout}
                  disabled={loadingScout}
                  className="px-5 py-2.5 rounded-lg text-sm font-semibold text-white bg-white/10 hover:bg-white/15 border border-white/15 flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {loadingScout ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4 text-[#f2b72c]" />}
                  {scoutReport ? 'Refresh AI Scout Report' : 'Generate AI Scout Report'}
                </button>
              )}
            </div>
            {scoutError && (
              <p className="text-xs text-[#e05252]">{scoutError}</p>
            )}
          </div>

          {/* AI Scout Report Card */}
          {showRealStats && scoutReport && (
            <div className="hairline-panel rounded-xl p-6 space-y-3">
              <div className="text-xs text-[#f2b72c] font-semibold">AI Chief Scout Report</div>
              <p className="font-display font-bold text-2xl text-white leading-snug">
                “{scoutReport.tagline}”
              </p>
              <p className="text-sm text-[#a8adba] leading-relaxed">{scoutReport.scoutNote}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-white/10 text-xs">
                <div>
                  <div className="text-[#707787]">Signature Move</div>
                  <div className="text-white font-semibold mt-0.5">{scoutReport.signatureMove}</div>
                </div>
                <div>
                  <div className="text-[#707787]">Next Challenge</div>
                  <div className="text-white font-semibold mt-0.5">{scoutReport.nextChallenge}</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
