import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  X,
  Share2,
  Check,
  Cloud,
} from 'lucide-react';
import { ContentItem } from '../types';
import { fetchContentItemById, fetchImdbId, resolveTmdbId } from '../services/tmdbService';
import { getEmbedUrl, normalizeServerNo } from '../utils/playerUtils';

interface EmbedPlayerViewProps {
  type?: 'movie' | 'tv';
}

type ServerKey = '1' | '3' | '4';

const SERVERS: { id: ServerKey; name: string; tag: string }[] = [
  { id: '1', name: 'Server 1', tag: 'VidBolt • Fast HD' },
  { id: '3', name: 'Backup 1', tag: 'Play4U • Dual Audio' },
  { id: '4', name: 'Backup 2', tag: 'Nxsha • Fast HD Mirror' },
];

export const EmbedPlayerView: React.FC<EmbedPlayerViewProps> = ({ type: propType }) => {
  const params = useParams<{ id?: string; season?: string; episode?: string }>();
  const [searchParams] = useSearchParams();

  const queryType = searchParams.get('type');
  const isTvInitial = propType === 'tv' || queryType === 'tv' || queryType === 'series' || Boolean(params.season);
  const mediaType: 'movie' | 'tv' = isTvInitial ? 'tv' : 'movie';

  const defaultDemoId = mediaType === 'tv' ? '66732' : '969681';
  const rawId = params.id || searchParams.get('id') || searchParams.get('tmdb') || searchParams.get('tmdbId') || defaultDemoId;

  const rawSeason = Number(params.season || searchParams.get('s') || searchParams.get('season') || 1);
  const rawEpisode = Number(params.episode || searchParams.get('e') || searchParams.get('episode') || 1);
  const initialSrv = normalizeServerNo(searchParams.get('server') || '1') as ServerKey;

  const [season, setSeason] = useState<number>(rawSeason > 0 ? rawSeason : 1);
  const [episode, setEpisode] = useState<number>(rawEpisode > 0 ? rawEpisode : 1);
  const [currentServer, setCurrentServer] = useState<ServerKey>(initialSrv);
  const [loading, setLoading] = useState<boolean>(true);
  const [isResolving, setIsResolving] = useState<boolean>(true);
  const [iframeKey, setIframeKey] = useState<number>(0);
  const [showShareModal, setShowShareModal] = useState<boolean>(false);
  const [copiedShare, setCopiedShare] = useState<boolean>(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const [item, setItem] = useState<ContentItem>({
    id: rawId,
    title: mediaType === 'tv' ? 'TV Series' : 'Movie',
    type: mediaType === 'tv' ? 'series' : 'movie',
    thumbnail: '',
    backdrop: '',
    rating: 8.0,
    year: new Date().getFullYear(),
    description: '',
  });

  const [resolvedTmdbId, setResolvedTmdbId] = useState<string>(() =>
    String(rawId).startsWith('tt') ? '' : String(rawId)
  );
  const [resolvedImdbId, setResolvedImdbId] = useState<string | null>(() =>
    String(rawId).startsWith('tt') ? String(rawId) : null
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (params.season) setSeason(Math.max(1, Number(params.season) || 1));
    if (params.episode) setEpisode(Math.max(1, Number(params.episode) || 1));
  }, [params.season, params.episode]);

  // Resolve IDs and metadata without ever switching the user's selected server automatically
  useEffect(() => {
    let isMounted = true;
    setIsResolving(true);
    setLoading(true);
    setServerError(null);

    async function loadMetaAndIds() {
      const initialIsImdb = typeof rawId === 'string' && rawId.startsWith('tt');
      let cleanTmdb = initialIsImdb ? '' : String(rawId);
      let cleanImdb = initialIsImdb ? String(rawId) : '';

      try {
        const resolveParams = new URLSearchParams({
          type: mediaType,
          tmdbId: cleanTmdb,
          imdbId: cleanImdb,
          season: String(season),
          episode: String(episode),
        });
        const res = await fetch(`/api/player/resolve?${resolveParams.toString()}`);
        if (res.ok) {
          const data = await res.json();
          if (!isMounted) return;
          if (data.resolvedTmdbId) cleanTmdb = String(data.resolvedTmdbId);
          if (data.resolvedImdbId) cleanImdb = String(data.resolvedImdbId);
        }
      } catch {}

      try {
        if (!cleanTmdb && initialIsImdb) {
          const resolved = await resolveTmdbId(rawId);
          if (resolved) cleanTmdb = String(resolved);
        }
        if (!cleanImdb && cleanTmdb) {
          const imdb = await fetchImdbId(cleanTmdb, mediaType);
          if (imdb) cleanImdb = imdb;
        }
        if (cleanTmdb) {
          const meta = await fetchContentItemById(cleanTmdb, mediaType);
          if (isMounted && meta) setItem(meta);
        }
      } catch {}

      if (isMounted) {
        if (cleanTmdb) setResolvedTmdbId(cleanTmdb);
        if (cleanImdb) setResolvedImdbId(cleanImdb);
        setIsResolving(false);
      }
    }

    loadMetaAndIds();
    return () => {
      isMounted = false;
    };
  }, [rawId, mediaType, season, episode]);

  // Clear loading spinner after 6s fallback without switching server
  useEffect(() => {
    if (!loading) return;
    const t = setTimeout(() => setLoading(false), 6000);
    return () => clearTimeout(t);
  }, [loading, currentServer, iframeKey, season, episode, rawId]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data) return;
      if (data.type === 'MOOFLIX_PLAYER_NOT_FOUND') {
        setLoading(false);
        setServerError('Stream unavailable on this server. Select another server below if needed.');
        return;
      }
      if (
        (data.event === 'videoTimeUpdate' && (Number(data.duration) > 0 || Number(data.currentTime) > 0 || data.paused === false)) ||
        data.event === 'playing' ||
        data.event === 'play' ||
        data.event === 'ready' ||
        data.type === 'ready' ||
        data.type === 'play' ||
        data.type === 'playing' ||
        data.type === 'timeupdate' ||
        data.type === 'PLAYER_EVENT' ||
        data.type === 'MEDIA_DATA'
      ) {
        setServerError(null);
        setLoading(false);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  // Ads Shield: Block unwanted popups / window.open
  useEffect(() => {
    const originalOpen = window.open;
    const blockedOpen = function () {
      return {
        close: () => {},
        closed: true,
        focus: () => {},
        blur: () => {},
        postMessage: () => {},
        location: { href: 'about:blank' },
      } as any;
    };
    window.open = blockedOpen as any;
    return () => {
      window.open = originalOpen;
    };
  }, []);

  const handleSelectServer = (srvId: ServerKey) => {
    setServerError(null);
    setCurrentServer(srvId);
    setLoading(true);
    setIframeKey((k) => k + 1);
  };

  const routePrefix =
    typeof window !== 'undefined' && window.location.pathname.includes('/embed/series') ? 'series' : 'tv';

  const embedUrl = isResolving
    ? ''
    : getEmbedUrl(
        currentServer,
        {
          ...item,
          type: mediaType === 'tv' ? 'series' : 'movie',
          tmdbId: resolvedTmdbId,
          id: resolvedTmdbId || rawId,
        },
        season,
        episode,
        resolvedImdbId
      );
  const activeServerInfo = SERVERS.find((s) => s.id === currentServer) || SERVERS[0];

  useEffect(() => {
    if (!isResolving && !embedUrl) {
      setLoading(false);
    }
  }, [isResolving, embedUrl]);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://mooflix.online';
  const idForEndpoint = resolvedTmdbId || rawId;
  const playerEndpoint =
    mediaType === 'tv'
      ? `${origin}/embed/${routePrefix}/${idForEndpoint}/${season}/${episode}`
      : `${origin}/embed/movie/${idForEndpoint}`;
  const iframeSnippet = `<iframe src="${playerEndpoint}" width="100%" height="100%" frameborder="0" allowfullscreen allow="autoplay; encrypted-media; fullscreen; picture-in-picture"></iframe>`;

  const copyIframe = () => {
    navigator.clipboard.writeText(iframeSnippet);
    setCopiedShare(true);
    setTimeout(() => setCopiedShare(false), 2500);
  };

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 w-screen h-screen bg-black overflow-hidden flex flex-col select-none"
      style={{
        backgroundColor: '#000000',
        color: '#ffffff',
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
      }}
    >
      {/* Upper Player Viewport */}
      <div className="relative flex-1 min-h-0 w-full bg-black overflow-hidden flex items-center justify-center">
        {/* Top Floating Control Bar */}
        <div
          className="absolute top-0 left-0 right-0 z-40 flex items-center justify-between pointer-events-none transition-all duration-200"
          style={{
            padding: 'max(8px, env(safe-area-inset-top, 8px)) max(10px, env(safe-area-inset-right, 10px)) 12px max(10px, env(safe-area-inset-left, 10px))',
            background: 'linear-gradient(180deg, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.55) 60%, rgba(0,0,0,0) 100%)',
          }}
        >
          <div className="flex items-center gap-2 pointer-events-auto min-w-0">
            <div className="flex items-center gap-2 text-xs text-neutral-300 font-medium truncate">
              <span className="truncate max-w-[160px] lg:max-w-[280px] text-white font-semibold">
                {item.title}
              </span>
              {mediaType === 'tv' && (
                <span className="text-neutral-300 font-mono font-bold text-[11px] shrink-0">
                  S{season}:E{episode}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 pointer-events-auto shrink-0">
            <button
              type="button"
              onClick={() => setShowShareModal(true)}
              className="w-9 h-9 rounded-lg bg-black/65 hover:bg-white/20 active:scale-95 text-neutral-300 hover:text-white border border-white/15 flex items-center justify-center transition-all cursor-pointer backdrop-blur-md"
              title="Embed Code"
            >
              <Share2 size={15} />
            </button>
          </div>
        </div>

        {/* Server notice banner */}
        {serverError && (
          <div
            className="absolute left-1/2 -translate-x-1/2 z-40 bg-black/90 border border-red-500/50 text-white px-4 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold shadow-xl pointer-events-none whitespace-nowrap"
            style={{ top: 'max(56px, calc(env(safe-area-inset-top, 8px) + 48px))' }}
          >
            {serverError}
          </div>
        )}

        {/* Video Frame */}
        <div className="relative w-full h-full flex items-center justify-center bg-black">
          {(loading || isResolving) && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black gap-3 text-white pointer-events-none">
              <div className="w-10 h-10 sm:w-12 sm:h-12 border-3 border-white/20 border-t-[#e50914] rounded-full animate-spin" />
              <div className="text-xs sm:text-sm font-semibold tracking-wide text-neutral-300">
                {isResolving ? `Connecting ${activeServerInfo.name}...` : `Loading ${activeServerInfo.name}`}
              </div>
            </div>
          )}

          {!isResolving && embedUrl ? (
            <iframe
              ref={iframeRef}
              key={`stream-${resolvedTmdbId}-${resolvedImdbId}-${season}-${episode}-${currentServer}-${iframeKey}`}
              src={embedUrl}
              title={`${item.title} - ${activeServerInfo.name}`}
              className="w-full h-full border-0 block bg-black"
              style={{
                width: '100%',
                height: '100%',
                border: 0,
                outline: 'none',
                display: 'block',
              }}
              sandbox={
                currentServer === '4'
                  ? 'allow-scripts allow-same-origin allow-forms allow-presentation'
                  : undefined
              }
              allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
              allowFullScreen
              referrerPolicy="no-referrer-when-downgrade"
              onLoad={() => setLoading(false)}
              onError={() => {
                setLoading(false);
                setServerError(`Could not load ${activeServerInfo.name}. Select another server below if needed.`);
              }}
            />
          ) : !isResolving && !embedUrl ? (
            <div className="flex flex-col items-center justify-center h-full text-neutral-300 gap-2 p-6 text-center">
              <p className="text-sm sm:text-base font-bold text-white">
                {activeServerInfo.name} is unavailable for this title.
              </p>
              <p className="text-xs text-neutral-400">
                Please select another server below manually.
              </p>
            </div>
          ) : null}
        </div>
      </div>

      {/* Bottom Server Bar */}
      <div
        className="shrink-0 w-full bg-[#050507] border-t border-white/10 z-40"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="w-full max-w-5xl mx-auto px-2 sm:px-6 grid grid-cols-3 gap-2 sm:gap-4">
          {SERVERS.map((srv) => {
            const isSelected = currentServer === srv.id;
            return (
              <button
                key={srv.id}
                type="button"
                data-server={srv.id}
                onClick={() => handleSelectServer(srv.id)}
                title={srv.tag}
                className={`relative min-h-[46px] sm:min-h-[50px] px-2 sm:px-4 flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap border-b-2 ${
                  isSelected
                    ? 'text-white border-[#e50914] bg-white/[0.04]'
                    : 'text-neutral-300 border-white/15 hover:text-white hover:border-white/35'
                }`}
              >
                <Cloud
                  size={15}
                  className={`shrink-0 ${isSelected ? 'text-white fill-white' : 'text-neutral-300 fill-neutral-300'}`}
                />
                <span className="truncate">{srv.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Share / Embed Code Modal */}
      {showShareModal && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setShowShareModal(false)}
        >
          <div
            className="w-full max-w-lg bg-[#141419] border border-white/20 rounded-2xl p-6 shadow-2xl text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-white/10 mb-4">
              <div className="flex items-center gap-2">
                <Share2 size={16} className="text-[#e50914]" />
                <h3 className="text-base font-bold text-white">Embed MooFlix Player</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowShareModal(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
              >
                <X size={14} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="text-xs font-semibold text-neutral-400 uppercase tracking-wider block mb-1.5">
                  Direct Embed URL
                </label>
                <input
                  type="text"
                  readOnly
                  value={playerEndpoint}
                  className="w-full px-3 py-2 bg-black/60 border border-white/15 rounded-lg text-xs font-mono text-neutral-200 select-all"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-neutral-400 uppercase tracking-wider block mb-1.5">
                  Ready-to-use HTML Iframe Code
                </label>
                <textarea
                  rows={3}
                  readOnly
                  value={iframeSnippet}
                  className="w-full px-3 py-2 bg-black/60 border border-white/15 rounded-lg text-xs font-mono text-neutral-200 resize-none select-all"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowShareModal(false)}
                  className="px-4 py-2 rounded-lg text-xs font-bold text-neutral-400 hover:text-white"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={copyIframe}
                  className="px-5 py-2.5 rounded-lg bg-[#e50914] hover:bg-[#f40612] text-white text-xs font-bold flex items-center gap-2 shadow-lg shadow-red-950/50 cursor-pointer active:scale-95"
                >
                  {copiedShare ? <Check size={14} /> : <Share2 size={14} />}
                  <span>{copiedShare ? 'Copied Code!' : 'Copy Iframe Code'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EmbedPlayerView;
