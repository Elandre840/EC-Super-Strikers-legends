import React, { useState } from 'react';
import { Globe, Loader2, MapPin, Sparkles, User } from 'lucide-react';
import {
  BOOT_COLORS,
  CommentaryLang,
  DEFAULT_QONCE_WORLD,
  HometownWorld,
  PlayerProfile,
  PlayStyle,
  Position,
  SKIN_TONES,
} from '../types';
import { ClubBadge } from './ClubBadge';
import { isAIOfflineOrStandalone } from '../utils/platform';

interface PlayerBuilderPanelProps {
  profile: PlayerProfile;
  world: HometownWorld;
  onSaveProfile: (profile: PlayerProfile) => void;
  onSaveWorld: (world: HometownWorld) => void;
}

const POSITIONS: Position[] = ['ST', 'CAM', 'LW', 'CM', 'RB'];
const PLAY_STYLES: PlayStyle[] = ['Speed Finisher', 'Street Trickster', 'Clinical Striker', 'Box-to-Box'];
const LANGUAGES: CommentaryLang[] = ['isiXhosa', 'English', 'Afrikaans'];

export const PlayerBuilderPanel: React.FC<PlayerBuilderPanelProps> = ({
  profile,
  world,
  onSaveProfile,
  onSaveWorld,
}) => {
  const [townInput, setTownInput] = useState(world.town);
  const [provinceInput, setProvinceInput] = useState(world.province);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleGenerateWorld = async (e: React.FormEvent) => {
    e.preventDefault();
    const town = townInput.trim();
    if (!town) return;
    if (isAIOfflineOrStandalone()) {
      setError('AI hometown generation needs an internet connection and live server. You can play offline with the Qonce league and customize your player anytime.');
      setSuccessMsg(null);
      return;
    }
    setGenerating(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch('/api/world/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          town,
          province: provinceInput.trim(),
          country: 'South Africa',
          language: profile.commentaryLang,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Could not generate hometown world.');
      }
      const nextWorld: HometownWorld = {
        ...data,
        isCustomAI: true,
      };
      onSaveWorld(nextWorld);
      onSaveProfile({
        ...profile,
        hometown: nextWorld.town,
        province: nextWorld.province,
        favoriteClubId: nextWorld.clubs[0]?.id || profile.favoriteClubId,
      });
      setSuccessMsg(`Generated ${nextWorld.worldTitle} at ${nextWorld.stadiumName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI world generator.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 max-w-6xl mx-auto">
      {/* Left: Player Identity Builder */}
      <div className="lg:col-span-6 hairline-panel rounded-xl p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <User className="w-5 h-5 text-[#f2b72c]" />
          <div>
            <h2 className="font-display font-bold text-2xl text-white leading-none">Your Player Identity</h2>
            <p className="text-xs text-[#707787] mt-1">Updates your 3D striker on the pitch & your Striker Card immediately</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="space-y-1.5 text-xs">
            <span className="text-[#a8adba] font-medium">Display Name</span>
            <input
              type="text"
              maxLength={26}
              value={profile.name}
              onChange={(e) => onSaveProfile({ ...profile, name: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0a0d12] border border-white/12 text-white text-sm focus:outline-none focus:border-[#f2b72c]"
            />
          </label>
          <label className="space-y-1.5 text-xs">
            <span className="text-[#a8adba] font-medium">Street Nickname</span>
            <input
              type="text"
              maxLength={22}
              value={profile.nickname}
              onChange={(e) => onSaveProfile({ ...profile, nickname: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0a0d12] border border-white/12 text-white text-sm focus:outline-none focus:border-[#f2b72c]"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          <label className="space-y-1.5 text-xs">
            <span className="text-[#a8adba] font-medium">Jersey #</span>
            <input
              type="number"
              min={1}
              max={99}
              value={profile.jerseyNumber}
              onChange={(e) =>
                onSaveProfile({ ...profile, jerseyNumber: Math.max(1, Math.min(99, Number(e.target.value) || 10)) })
              }
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0a0d12] border border-white/12 text-white text-sm font-mono-num focus:outline-none focus:border-[#f2b72c]"
            />
          </label>
          <label className="space-y-1.5 text-xs">
            <span className="text-[#a8adba] font-medium">Position</span>
            <select
              value={profile.position}
              onChange={(e) => onSaveProfile({ ...profile, position: e.target.value as Position })}
              className="w-full px-3 py-2.5 rounded-lg bg-[#0a0d12] border border-white/12 text-white text-sm focus:outline-none focus:border-[#f2b72c]"
            >
              {POSITIONS.map((pos) => (
                <option key={pos} value={pos}>{pos}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1.5 text-xs col-span-2 sm:col-span-1">
            <span className="text-[#a8adba] font-medium">Commentary</span>
            <select
              value={profile.commentaryLang}
              onChange={(e) => onSaveProfile({ ...profile, commentaryLang: e.target.value as CommentaryLang })}
              className="w-full px-3 py-2.5 rounded-lg bg-[#0a0d12] border border-white/12 text-white text-sm focus:outline-none focus:border-[#f2b72c]"
            >
              {LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>{lang}</option>
              ))}
            </select>
          </label>
        </div>

        {/* Play Style segmented buttons */}
        <div className="space-y-2">
          <span className="text-xs text-[#a8adba] font-medium">Play Style</span>
          <div className="grid grid-cols-2 gap-2">
            {PLAY_STYLES.map((style) => (
              <button
                key={style}
                type="button"
                onClick={() => onSaveProfile({ ...profile, playStyle: style })}
                className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  profile.playStyle === style
                    ? 'bg-[#f2b72c]/18 border-[#f2b72c] text-[#ffe08a]'
                    : 'bg-[#0a0d12] border-white/10 text-[#a8adba] hover:text-white'
                }`}
              >
                {style}
              </button>
            ))}
          </div>
        </div>

        {/* Appearance swatches */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-white/10">
          <div className="space-y-2">
            <span className="text-xs text-[#a8adba] font-medium">Skin Tone</span>
            <div className="flex items-center gap-2.5">
              {SKIN_TONES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => onSaveProfile({ ...profile, skinTone: hex })}
                  aria-label={`Select skin tone ${hex}`}
                  className={`w-7 h-7 rounded-full border-2 cursor-pointer transition-transform ${
                    profile.skinTone === hex ? 'border-[#f2b72c] scale-110' : 'border-white/15'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <span className="text-xs text-[#a8adba] font-medium">Boot Color</span>
            <div className="flex items-center gap-2.5">
              {BOOT_COLORS.map((b) => (
                <button
                  key={b.hex}
                  type="button"
                  title={b.name}
                  onClick={() => onSaveProfile({ ...profile, bootColor: b.hex })}
                  aria-label={`Select boot color ${b.name}`}
                  className={`w-7 h-7 rounded-full border-2 cursor-pointer transition-transform ${
                    profile.bootColor === b.hex ? 'border-[#f2b72c] scale-110' : 'border-white/15'
                  }`}
                  style={{ backgroundColor: b.hex }}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Right: AI Hometown World Generator */}
      <div className="lg:col-span-6 hairline-panel rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Globe className="w-5 h-5 text-[#f2b72c]" />
            <div>
              <h2 className="font-display font-bold text-2xl text-white leading-none">Hometown World Generator</h2>
              <p className="text-xs text-[#707787] mt-1">Turn any town on earth into your street football league</p>
            </div>
          </div>
          {world.isCustomAI && (
            <button
              type="button"
              onClick={() => {
                onSaveWorld(DEFAULT_QONCE_WORLD);
                setTownInput('Qonce');
                setProvinceInput('Eastern Cape');
                setSuccessMsg('Returned to the Qonce Community League.');
              }}
              className="text-xs text-[#a8adba] hover:text-white underline cursor-pointer whitespace-nowrap"
            >
              Reset Qonce
            </button>
          )}
        </div>

        <form onSubmit={handleGenerateWorld} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="text-[#a8adba] font-medium">Town / City</span>
              <input
                type="text"
                maxLength={50}
                placeholder="e.g. Qonce, Soweto, Gqeberha, Lagos"
                value={townInput}
                onChange={(e) => setTownInput(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0a0d12] border border-white/12 text-white text-sm focus:outline-none focus:border-[#f2b72c]"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-[#a8adba] font-medium">Province / Region</span>
              <input
                type="text"
                maxLength={50}
                placeholder="e.g. Eastern Cape"
                value={provinceInput}
                onChange={(e) => setProvinceInput(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0a0d12] border border-white/12 text-white text-sm focus:outline-none focus:border-[#f2b72c]"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={generating || !townInput.trim()}
            className="gold-button w-full py-2.5 rounded-lg text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {generating ? 'Building Your Local League…' : 'Generate Hometown World with AI'}
          </button>
          {error && <p className="text-xs text-[#e05252]">{error}</p>}
          {successMsg && <p className="text-xs text-[#2eb872]">{successMsg}</p>}
        </form>

        {/* Active World Preview */}
        <div className="pt-4 border-t border-white/10 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-xs text-[#f2b72c] font-semibold">
                <MapPin className="w-3.5 h-3.5" />
                {world.stadiumName} · {world.town}
              </div>
              <h3 className="font-display font-bold text-xl text-white mt-0.5">{world.worldTitle}</h3>
            </div>
            <span className="text-xs text-[#707787] whitespace-nowrap">{world.derbyName}</span>
          </div>
          <p className="text-xs text-[#a8adba] leading-relaxed">{world.vibe}</p>

          {/* Select Your Home Club */}
          <div className="space-y-2 pt-1">
            <div className="text-xs text-[#707787] font-medium">Choose Your Home Club</div>
            <div className="grid grid-cols-1 gap-2">
              {world.clubs.map((club) => {
                const selected = club.id === profile.favoriteClubId;
                return (
                  <button
                    key={club.id}
                    type="button"
                    onClick={() => onSaveProfile({ ...profile, favoriteClubId: club.id })}
                    className={`flex items-center gap-3 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#f2b72c]/12 border-[#f2b72c]/80'
                        : 'bg-[#0a0d12] border-white/8 hover:border-white/25'
                    }`}
                  >
                    <ClubBadge
                      shortName={club.shortName}
                      primaryHex={club.primaryHex}
                      secondaryHex={club.secondaryHex}
                      size={38}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-white truncate">{club.name}</span>
                        <span className="text-xs font-mono-num text-[#f2b72c] shrink-0">
                          {club.rating} OVR
                        </span>
                      </div>
                      <div className="text-xs text-[#707787] truncate">{club.identity}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
