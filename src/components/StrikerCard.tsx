import React, { useState } from 'react';
import { Download, Loader2, Sparkles } from 'lucide-react';
import {
  CareerStats,
  Club,
  HometownWorld,
  PlayerProfile,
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
}

export const StrikerCard: React.FC<StrikerCardProps> = ({
  profile,
  stats,
  world,
  club,
  scoutReport,
  onUpdateScoutReport,
}) => {
  const [loadingScout, setLoadingScout] = useState(false);
  const [scoutError, setScoutError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const rankInfo = getRankForRespect(stats.respect);

  const handleGenerateScout = async () => {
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
          name: profile.name,
          nickname: profile.nickname,
          hometown: world.town,
          position: profile.position,
          playStyle: profile.playStyle,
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

      // Background
      ctx.fillStyle = '#090b0f';
      ctx.fillRect(0, 0, 720, 960);

      try {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.src = CARD_BG_URL;
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject();
        });
        ctx.drawImage(img, 0, 0, 720, 960);
      } catch {
        // Styled fallback border if image unavailable
        ctx.strokeStyle = '#f2b72c';
        ctx.lineWidth = 10;
        ctx.strokeRect(32, 32, 656, 896);
      }

      // Soft dark inner scrim for crisp contrast
      const grad = ctx.createLinearGradient(0, 80, 0, 880);
      grad.addColorStop(0, 'rgba(9,11,15,0.45)');
      grad.addColorStop(0.5, 'rgba(9,11,15,0.68)');
      grad.addColorStop(1, 'rgba(9,11,15,0.92)');
      ctx.fillStyle = grad;
      ctx.fillRect(72, 72, 576, 816);

      // Brand kicker
      ctx.fillStyle = '#f2b72c';
      ctx.font = '700 22px "Barlow Condensed", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('EC SUPER STRIKERS', 610, 128);

      // OVR + Position
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffe08a';
      ctx.font = '800 112px "Barlow Condensed", sans-serif';
      ctx.fillText(String(rankInfo.ovr), 112, 200);
      ctx.fillStyle = '#f6f4ee';
      ctx.font = '700 30px "Barlow Condensed", sans-serif';
      ctx.fillText(`${profile.position} · #${profile.jerseyNumber}`, 116, 238);

      // Stylized Striker Silhouette Emblem
      ctx.save();
      ctx.beginPath();
      ctx.arc(360, 410, 108, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(242, 183, 44, 0.14)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(242, 183, 44, 0.72)';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Jersey icon inside circle
      ctx.fillStyle = club.primaryHex;
      ctx.beginPath();
      ctx.moveTo(312, 360);
      ctx.lineTo(360, 344);
      ctx.lineTo(408, 360);
      ctx.lineTo(432, 396);
      ctx.lineTo(402, 414);
      ctx.lineTo(392, 394);
      ctx.lineTo(392, 476);
      ctx.lineTo(328, 476);
      ctx.lineTo(328, 394);
      ctx.lineTo(318, 414);
      ctx.lineTo(288, 396);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#090b0f';
      ctx.font = '800 62px "Barlow Condensed", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(profile.jerseyNumber), 360, 442);
      ctx.restore();

      // Player Name & Town
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f6f4ee';
      ctx.font = '800 58px "Barlow Condensed", sans-serif';
      ctx.fillText(profile.name.toUpperCase(), 360, 588);

      ctx.fillStyle = '#f2b72c';
      ctx.font = '600 24px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`${club.name}  ·  ${world.town}`, 360, 628);

      // Rank & Respect
      ctx.fillStyle = '#a8adba';
      ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`${rankInfo.current.title.toUpperCase()}`, 360, 672);

      // Stats strip
      ctx.strokeStyle = 'rgba(242, 183, 44, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(120, 704);
      ctx.lineTo(600, 704);
      ctx.stroke();

      const items = [
        ['RESPECT', stats.respect.toLocaleString()],
        ['GOALS', String(stats.goals)],
        ['WINS', String(stats.wins)],
        ['TROPHIES', String(stats.trophies)],
      ];
      items.forEach(([label, value], i) => {
        const cx = 175 + i * 123;
        ctx.fillStyle = '#ffe08a';
        ctx.font = '800 44px "Barlow Condensed", sans-serif';
        ctx.fillText(value, cx, 758);
        ctx.fillStyle = '#8b92a3';
        ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(label, cx, 784);
      });

      // Tagline footer
      ctx.fillStyle = '#d4d8e2';
      ctx.font = '500 18px "Plus Jakarta Sans", sans-serif';
      const footText = scoutReport?.tagline || 'Respect cannot be bought. It must be earned.';
      ctx.fillText(`"${footText}"`, 360, 848);

      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `${profile.name.toLowerCase().replace(/\s+/g, '-')}-striker-card.png`;
      a.click();
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start max-w-5xl mx-auto">
      {/* Left: Visual Gold Striker Card */}
      <div className="lg:col-span-5 flex justify-center">
        <div className="relative w-full max-w-[360px] aspect-[3/4] rounded-xl overflow-hidden shadow-2xl bg-[#0d1016] border border-[#f2b72c]/40">
          <img
            src={CARD_BG_URL}
            alt="Obsidian and gold Striker Card background"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/55 to-black/92" />

          <div className="relative h-full flex flex-col justify-between p-9 text-white">
            {/* Top row: OVR & Crest */}
            <div className="flex items-start justify-between">
              <div>
                <div className="font-display font-extrabold text-6xl leading-none gold-gradient-text font-mono-num">
                  {rankInfo.ovr}
                </div>
                <div className="text-xs font-semibold tracking-wider text-white/85 mt-1">
                  {profile.position} · #{profile.jerseyNumber}
                </div>
              </div>
              <ClubBadge
                shortName={club.shortName}
                primaryHex={club.primaryHex}
                secondaryHex={club.secondaryHex}
                size={52}
              />
            </div>

            {/* Center emblem: Custom Jersey Avatar */}
            <div className="flex flex-col items-center my-2">
              <div className="w-28 h-28 rounded-full border border-[#f2b72c]/60 bg-[#f2b72c]/10 flex items-center justify-center relative">
                <svg width="72" height="72" viewBox="0 0 80 80" fill="none">
                  <path
                    d="M16 20L40 12L64 20L74 36L60 44L56 35V70H24V35L20 44L6 36L16 20Z"
                    fill={club.primaryHex}
                    stroke="#f6f4ee"
                    strokeOpacity="0.4"
                    strokeWidth="2"
                  />
                  <text
                    x="40"
                    y="54"
                    textAnchor="middle"
                    fill={club.secondaryHex === '#f6f4ee' ? '#111827' : '#090b0f'}
                    fontFamily="Barlow Condensed, sans-serif"
                    fontWeight="800"
                    fontSize="28"
                  >
                    {profile.jerseyNumber}
                  </text>
                </svg>
              </div>
              <div className="mt-4 text-center">
                <h3 className="font-display font-extrabold text-3xl tracking-wide leading-tight text-white">
                  {profile.name}
                </h3>
                {profile.nickname && (
                  <div className="text-xs text-[#f2b72c] font-semibold mt-0.5">
                    “{profile.nickname}”
                  </div>
                )}
                <div className="text-xs text-white/70 mt-1">
                  {club.name} · {world.town}
                </div>
              </div>
            </div>

            {/* Bottom stats strip */}
            <div>
              <div className="text-center text-[11px] font-semibold tracking-wider text-[#f2b72c] mb-3">
                {rankInfo.current.title}
              </div>
              <div className="grid grid-cols-4 gap-2 pt-3 border-t border-[#f2b72c]/30 text-center">
                <div>
                  <div className="font-display font-bold text-xl leading-none text-[#ffe08a] font-mono-num">
                    {stats.respect.toLocaleString()}
                  </div>
                  <div className="text-[10px] text-white/60 mt-1">Respect</div>
                </div>
                <div>
                  <div className="font-display font-bold text-xl leading-none text-white font-mono-num">
                    {stats.goals}
                  </div>
                  <div className="text-[10px] text-white/60 mt-1">Goals</div>
                </div>
                <div>
                  <div className="font-display font-bold text-xl leading-none text-white font-mono-num">
                    {stats.wins}
                  </div>
                  <div className="text-[10px] text-white/60 mt-1">Wins</div>
                </div>
                <div>
                  <div className="font-display font-bold text-xl leading-none text-white font-mono-num">
                    {stats.trophies}
                  </div>
                  <div className="text-[10px] text-white/60 mt-1">Cups</div>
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
            <p className="text-xs text-[#f2b72c] font-semibold">Shareable Striker Card</p>
            <h2 className="font-display font-bold text-3xl text-white mt-1">
              {profile.name}’s Journey
            </h2>
            <p className="text-sm text-[#a8adba] mt-1">
              Respect cannot be bought — every number here is earned on the pitch. Download your card to share on WhatsApp, TikTok, or Instagram.
            </p>
          </div>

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
            <button
              onClick={handleGenerateScout}
              disabled={loadingScout}
              className="px-5 py-2.5 rounded-lg text-sm font-semibold text-white bg-white/10 hover:bg-white/15 border border-white/15 flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              {loadingScout ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4 text-[#f2b72c]" />}
              {scoutReport ? 'Refresh AI Scout Report' : 'Generate AI Scout Report'}
            </button>
          </div>
          {scoutError && (
            <p className="text-xs text-[#e05252]">{scoutError}</p>
          )}
        </div>

        {/* AI Scout Report Card */}
        {scoutReport && (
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
  );
};
