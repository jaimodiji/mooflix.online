import React from 'react';
import { Play, Clock, Layers } from 'lucide-react';
import { 
  APIMatch, 
  formatMatchTime, 
  getSportPosterUrl,
  getTeamBadgeUrl,
  handleSportImageError,
  unescapeImgUrl,
} from '../services/sportsService';

interface SportMatchCardProps {
  match: APIMatch;
  onSelect: (match: APIMatch) => void;
}

const CATEGORY_EMOJIS: Record<string, string> = {
  'football': '⚽',
  'soccer': '⚽',
  'basketball': '🏀',
  'american-football': '🏈',
  'cricket': '🏏',
  'ice-hockey': '🏒',
  'hockey': '🏒',
  'wrestling': '🤼',
  'fight': '🥊',
  'combat': '🥊',
  'golf': '⛳',
  'rugby': '🏉',
  'australian-football': '🏉',
  '24-7-streams': '📺',
  '24-7': '📺',
  'default': '🏆'
};

export const SportMatchCard: React.FC<SportMatchCardProps> = ({ match, onSelect }) => {
  const ppv = match.rawPpvStream;
  const timeInfo = formatMatchTime(match.date, ppv?.starts_at);
  const isLive = timeInfo.status === 'live';

  const catKey = (match.category || 'default').toLowerCase().replace(/[^a-z0-9]/g, '-');
  const catEmoji = CATEGORY_EMOJIS[catKey] || CATEGORY_EMOJIS.default;
  const posterUrl = getSportPosterUrl(match.poster, match.category);
  const homeBadgeUrl = getTeamBadgeUrl(match.teams?.home?.badge);
  const awayBadgeUrl = getTeamBadgeUrl(match.teams?.away?.badge);

  const hasSubstreams = Boolean(ppv?.substreams && ppv.substreams.length > 0);
  const substreamCount = (ppv?.substreams?.length || 0) + 1;

  // Viewers formatting
  const viewers = Number(match.viewers) || 0;
  const formattedViewers = viewers >= 1000 ? `${(viewers / 1000).toFixed(1)}k` : `${viewers}`;

  const handleClick = () => {
    onSelect(match);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleClick();
        }
      }}
      className="perf-card group relative rounded-2xl sm:rounded-3xl bg-[#10121c] hover:bg-[#171a28] border border-white/10 hover:border-white/25 transition-colors duration-200 cursor-pointer touch-manipulation shadow-lg active:scale-[0.985] flex flex-col justify-between overflow-hidden select-none"
    >
      {/* 1. TOP 16:9 POSTER WITH OVERLAYS */}
      <div className="relative w-full aspect-[16/9] overflow-hidden bg-black/60">
        <img
          src={posterUrl}
          alt={match.title}
          referrerPolicy="no-referrer"
          decoding="async"
          className="w-full h-full object-cover transition-transform duration-500 ease-out md:group-hover:scale-105"
          loading="lazy"
          onError={(e) => handleSportImageError(e, match.poster, match.category)}
        />

        {/* Top & Bottom Gradients */}
        <div className="absolute inset-0 bg-gradient-to-t from-[#10121c] via-transparent to-black/65 pointer-events-none" />

        {/* Top Badges */}
        <div className="absolute top-2 sm:top-3 left-2 sm:left-3 right-2 sm:right-3 flex items-center justify-between gap-1 sm:gap-2 z-10 pointer-events-none">
          {/* League / Category Pill */}
          <span className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full bg-black/75 border border-white/15 text-white text-[9px] sm:text-[11px] font-bold tracking-tight">
            <span>{catEmoji}</span>
            <span className="truncate max-w-[70px] sm:max-w-[120px]">{match.league || match.category}</span>
          </span>

          {/* Live indicator vs Start Time */}
          {isLive ? (
            <span className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full bg-red-600 border border-red-400/70 text-white text-[9px] sm:text-[10px] font-black tracking-wider">
              <span className="w-1.5 h-1.5 rounded-full bg-white inline-block" />
              LIVE
            </span>
          ) : (
            <span className="flex items-center gap-1 px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-full bg-black/75 border border-white/15 text-amber-300 text-[9px] sm:text-[10px] font-bold">
              <Clock size={10} className="text-amber-400" />
              <span className="truncate max-w-[60px] sm:max-w-none">{timeInfo.countdown}</span>
            </span>
          )}
        </div>

        {/* Bottom Poster Tag (Broadcaster & Multi-Feed info) */}
        <div className="absolute bottom-1.5 sm:bottom-2.5 left-2 sm:left-3 right-2 sm:right-3 flex items-center justify-between pointer-events-none">
          {ppv?.source_tag && (
            <span className="px-1.5 sm:px-2 py-0.5 rounded-md bg-black/75 text-[9px] sm:text-[10px] font-bold text-neutral-200 border border-white/15 truncate max-w-[100px] sm:max-w-[150px]">
              📺 {ppv.source_tag}
            </span>
          )}

          {hasSubstreams && (
            <span className="flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-blue-600/40 text-blue-200 border border-blue-400/40 text-[9px] sm:text-[10px] font-bold">
              <Layers size={10} />
              <span>{substreamCount} Feeds</span>
            </span>
          )}
        </div>

        {/* Center Play Button on Desktop Card Hover */}
        <div className="hidden md:flex absolute inset-0 items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none">
          <div className="w-12 h-12 rounded-full bg-white/95 text-black flex items-center justify-center shadow-xl">
            <Play size={18} className="fill-black translate-x-0.5" />
          </div>
        </div>
      </div>

      {/* 2. CARD CONTENT & METADATA */}
      <div className="p-2.5 sm:p-3.5 md:p-4 flex flex-col gap-2 sm:gap-2.5 flex-1 justify-between">
        <div>
          {match.teams?.home && match.teams?.away ? (
            <div className="flex items-center gap-2 mb-1.5">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                {homeBadgeUrl ? (
                  <img
                    src={homeBadgeUrl}
                    alt={match.teams.home.name}
                    referrerPolicy="no-referrer"
                    className="w-5 h-5 object-contain shrink-0"
                    loading="lazy"
                    onError={(e) => {
                      const img = e.currentTarget;
                      const orig = unescapeImgUrl(match.teams?.home?.badge);
                      if (!img.dataset.proxyTried && orig && !img.src.includes('/api/image-proxy')) {
                        img.dataset.proxyTried = '1';
                        img.src = `/api/image-proxy?url=${encodeURIComponent(orig)}`;
                      } else {
                        img.style.display = 'none';
                      }
                    }}
                  />
                ) : null}
                <span className="text-white text-xs sm:text-sm font-bold truncate">
                  {match.teams.home.name}
                </span>
              </div>
              <span className="text-[10px] font-black text-neutral-500 uppercase px-1 bg-white/5 rounded border border-white/5 shrink-0">
                vs
              </span>
              <div className="flex items-center gap-1.5 min-w-0 flex-1 justify-end">
                <span className="text-white text-xs sm:text-sm font-bold truncate text-right">
                  {match.teams.away.name}
                </span>
                {awayBadgeUrl ? (
                  <img
                    src={awayBadgeUrl}
                    alt={match.teams.away.name}
                    referrerPolicy="no-referrer"
                    className="w-5 h-5 object-contain shrink-0"
                    loading="lazy"
                    onError={(e) => {
                      const img = e.currentTarget;
                      const orig = unescapeImgUrl(match.teams?.away?.badge);
                      if (!img.dataset.proxyTried && orig && !img.src.includes('/api/image-proxy')) {
                        img.dataset.proxyTried = '1';
                        img.src = `/api/image-proxy?url=${encodeURIComponent(orig)}`;
                      } else {
                        img.style.display = 'none';
                      }
                    }}
                  />
                ) : null}
              </div>
            </div>
          ) : (
            <h3 className="text-white text-xs sm:text-sm md:text-base font-bold line-clamp-2 leading-snug group-hover:text-red-400 transition-colors">
              {match.title}
            </h3>
          )}

          {/* Timing details: Local Date + IST */}
          <div className="flex items-center gap-1 sm:gap-2 mt-1 sm:mt-1.5 text-[10px] sm:text-[11px] text-neutral-400 flex-wrap">
            <span>{timeInfo.formattedDate}</span>
            <span>•</span>
            <span className="text-neutral-300">{timeInfo.formattedTime}</span>
            <span className="px-1 sm:px-1.5 py-0.2 rounded bg-white/10 text-neutral-300 text-[9px] sm:text-[10px] font-mono border border-white/10">
              {timeInfo.istTime}
            </span>
          </div>
        </div>

        {/* 3. CARD FOOTER: Viewers + Watch Action */}
        <div className="pt-1.5 sm:pt-2 border-t border-white/[0.08] flex items-center justify-between gap-1 sm:gap-2">
          <div className="flex items-center gap-1 sm:gap-1.5 text-[10px] sm:text-[11px] text-neutral-400">
            {isLive ? (
              <span className="flex items-center gap-1 text-emerald-400 font-semibold truncate">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                <span>{formattedViewers}</span>
              </span>
            ) : (
              <span className="flex items-center gap-1 text-neutral-400 truncate">
                <Clock size={11} className="shrink-0" />
                <span>Upcoming</span>
              </span>
            )}
          </div>

          <div className="px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full bg-white/10 group-hover:bg-red-600 text-white font-bold text-[11px] sm:text-xs flex items-center gap-1 sm:gap-1.5 transition-colors duration-200 border border-white/15 group-hover:border-red-500 shrink-0">
            <Play size={10} className="fill-white" />
            <span>Watch</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SportMatchCard;
