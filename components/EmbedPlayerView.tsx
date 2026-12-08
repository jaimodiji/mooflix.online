import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  X,
  Share2,
  Check,
  Server,
  ChevronDown,
} from 'lucide-react';
import { ContentItem } from '../types';
import { fetchContentItemById, fetchImdbId, resolveTmdbId } from '../services/tmdbService';
import { getEmbedUrl, normalizeServerNo, bindFullscreenLandscapeLock, getPreferredServer, savePreferredServer } from '../utils/playerUtils';
import { CustomHlsPlayer } from './CustomHlsPlayer';

interface EmbedPlayerViewProps {
  type?: 'movie' | 'tv';
}

type ServerKey = '1' | '3' | '4';

const SERVERS: { id: ServerKey; name: string; tag: string }[] = [
  { id: '1', name: 'Server 1', tag: 'MooFlix Custom • Ad-Free HD' },
  { id: '3', name: 'Server 2', tag: 'Play4U • Dual Audio' },
  { id: '4', name: 'Server 3', tag: 'Nxsha • Fast HD Mirror' },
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
  const explicitSrvParam = searchParams.get('server');
  const initialSrv = normalizeServerNo(explicitSrvParam || getPreferredServer()) as ServerKey;

  const [season, setSeason] = useState<number>(rawSeason > 0 ? rawSeason : 1);
  const [episode, setEpisode] = useState<number>(rawEpisode > 0 ? rawEpisode : 1);
  const [currentServer, setCurrentServer] = useState<ServerKey>(initialSrv);
  const [loading, setLoading] = useState<boolean>(true);
  const [isResolving, setIsResolving] = useState<boolean>(
    !(initialSrv === '1' && !String(rawId).startsWith('tt'))
  );
  const [iframeKey, setIframeKey] = useState<number>(0);
  const [showShareModal, setShowShareModal] = useState<boolean>(false);
  const [copiedShare, setCopiedShare] = useState<boolean>(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [switchNotice, setSwitchNotice] = useState<string | null>(null);
  const [isServerMenuOpen, setIsServerMenuOpen] = useState<boolean>(false);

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
  const isMountedRef = useRef<boolean>(true);
  const currentServerRef = useRef<ServerKey>(currentServer);
  currentServerRef.current = currentServer;
  const resolvedTmdbRef = useRef<string>(resolvedTmdbId);
  resolvedTmdbRef.current = resolvedTmdbId;
  const resolvedImdbRef = useRef<string | null>(resolvedImdbId);
  resolvedImdbRef.current = resolvedImdbId;
  const failedServersRef = useRef<Set<ServerKey>>(new Set());
  const serverAvailabilityRef = useRef<Record<string, boolean | 'unknown'> | null>(null);
  const failoverBusyRef = useRef<boolean>(false);
  const switchNoticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (switchNoticeTimerRef.current) window.clearTimeout(switchNoticeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (params.season) setSeason(Math.max(1, Number(params.season) || 1));
    if (params.episode) setEpisode(Math.max(1, Number(params.episode) || 1));
  }, [params.season, params.episode]);

  const triggerSwitchNotice = useCallback((msg: string) => {
    setSwitchNotice(msg);
    if (switchNoticeTimerRef.current) window.clearTimeout(switchNoticeTimerRef.current);
    switchNoticeTimerRef.current = window.setTimeout(() => {
      if (isMountedRef.current) setSwitchNotice(null);
    }, 3600);
  }, []);

  const failoverFromServer = useCallback(
    async (failedServer: ServerKey, fallbackError?: string) => {
      if (!isMountedRef.current || currentServerRef.current !== failedServer) return;
      if (failoverBusyRef.current) return;
      failoverBusyRef.current = true;

      try {
        failedServersRef.current.add(failedServer);
        setLoading(false);
        // Never auto-switch servers. Let the user manually pick Server 2 or Server 3.
        if (failedServer !== '1') {
          setServerError(
            fallbackError ||
              `${SERVERS.find((s) => s.id === failedServer)?.name || 'This server'} is unavailable for this title. Please switch to another server.`
          );
        }
      } finally {
        failoverBusyRef.current = false;
      }
    },
    []
  );

  // Resolve IDs and metadata cleanly when title or episode changes
  useEffect(() => {
    let isMounted = true;
    const initialIsImdb = typeof rawId === 'string' && rawId.startsWith('tt');
    failedServersRef.current.clear();
    serverAvailabilityRef.current = null;
    failoverBusyRef.current = false;
    setIsResolving(initialIsImdb || currentServerRef.current !== '1');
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
          if (data.availability && typeof data.availability === 'object') {
            serverAvailabilityRef.current = data.availability;
          }
        }
      } catch {}

      try {
        if (!cleanTmdb && initialIsImdb) {
          const resolved = await resolveTmdbId(rawId, mediaType);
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
        failoverFromServer(currentServerRef.current, 'Stream unavailable on this server.');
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
  }, [failoverFromServer]);

  useEffect(() => {
    return bindFullscreenLandscapeLock();
  }, []);

  const handleSelectServer = (srvId: ServerKey) => {
    savePreferredServer(srvId);
    setIsServerMenuOpen(false);
    setServerError(null);
    setSwitchNotice(null);
    failedServersRef.current.clear();
    failoverBusyRef.current = false;
    setCurrentServer(srvId);
    setLoading(true);
    setIframeKey((k) => k + 1);
  };

  const routePrefix =
    typeof window !== 'undefined' && window.location.pathname.includes('/embed/series') ? 'series' : 'tv';

  const hasImmediateId = Boolean(resolvedTmdbId || !String(rawId).startsWith('tt'));
  const embedUrl =
    !isResolving || (currentServer === '1' && hasImmediateId)
      ? getEmbedUrl(
          currentServer,
          {
            ...item,
            type: mediaType === 'tv' ? 'series' : 'movie',
            tmdbId: resolvedTmdbId || rawId,
            id: resolvedTmdbId || rawId,
          },
          season,
          episode,
          resolvedImdbId
        )
      : '';
  const activeServerInfo = SERVERS.find((s) => s.id === currentServer) || SERVERS[0];

  useEffect(() => {
    if (!isResolving && !embedUrl) {
      if (currentServer === '1' && !(resolvedTmdbId || rawId)) {
        failoverFromServer('1');
      } else if (currentServer !== '1') {
        failoverFromServer(currentServer, `${activeServerInfo.name} is unavailable for this title.`);
      } else {
        setLoading(false);
      }
    }
  }, [isResolving, embedUrl, currentServer, resolvedTmdbId, rawId, activeServerInfo.name, failoverFromServer]);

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
      className="fixed inset-0 w-full bg-black overflow-hidden flex flex-col select-none"
      style={{
        backgroundColor: '#000000',
        color: '#ffffff',
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
      }}
    >
      {/* Upper Player Viewport */}
      <div className="relative flex-1 min-h-0 w-full bg-black overflow-hidden flex items-center justify-center">
        {/* Floating Embed Share Button at Far Top-Right (iOS 27 Liquid Glass) */}
        <button
          type="button"
          onClick={() => setShowShareModal(true)}
          style={{
            top: 'max(10px, env(safe-area-inset-top, 10px))',
            right: 'max(10px, env(safe-area-inset-right, 10px))',
          }}
          className="absolute z-40 w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-white/[0.11] hover:bg-white/[0.2] active:scale-95 text-white border border-white/20 shadow-[0_8px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.22)] flex items-center justify-center transition-all cursor-pointer backdrop-blur-2xl"
          title="Embed Code"
          aria-label="Embed Code"
        >
          <Share2 size={15} />
        </button>

        {/* Top-Right Server Selector when external iframe servers (Server 2 / Server 3) are active */}
        {(isResolving || currentServer !== '1') && (
          <div
            className="absolute z-50"
            style={{
              top: 'max(10px, env(safe-area-inset-top, 10px))',
              right: 'max(58px, calc(env(safe-area-inset-right, 10px) + 50px))',
            }}
          >
            <button
              type="button"
              onClick={() => setIsServerMenuOpen((prev) => !prev)}
              aria-label="Select Server"
              className="min-h-[40px] sm:min-h-[44px] px-3 sm:px-4 rounded-2xl bg-white/[0.11] hover:bg-white/[0.2] border border-white/20 shadow-[0_8px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.22)] text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 backdrop-blur-2xl transition cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Server size={14} />
              <span>{activeServerInfo.name}</span>
              <ChevronDown size={14} className={`transition-transform ${isServerMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {isServerMenuOpen && (
              <div className="absolute top-[calc(100%+8px)] right-0 w-60 max-w-[calc(100vw-24px)] rounded-2xl bg-[#0c0c12]/90 backdrop-blur-3xl border border-white/20 p-1.5 shadow-[0_24px_64px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.16)] z-50">
                <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/60 border-b border-white/10 mb-1">
                  Servers
                </div>
                {SERVERS.map((srv) => {
                  const isSelected = currentServer === srv.id;
                  return (
                    <button
                      key={srv.id}
                      type="button"
                      data-server={srv.id}
                      onClick={() => handleSelectServer(srv.id)}
                      className={`w-full min-h-[40px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                        isSelected ? 'bg-white text-black font-semibold' : 'text-white hover:bg-white/15'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-semibold truncate">{srv.name}</div>
                        <div className={`text-[10px] truncate ${isSelected ? 'text-black/70' : 'text-white/55'}`}>
                          {srv.tag}
                        </div>
                      </div>
                      {isSelected && <Check size={14} className="shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Auto-switch info toast or server notice banner */}
        {(switchNotice || (serverError && currentServer !== '1')) && (
          <div
            className={`absolute left-1/2 -translate-x-1/2 z-40 bg-black/90 text-white px-4 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold shadow-xl pointer-events-none whitespace-nowrap max-w-[calc(100vw-24px)] truncate ${
              serverError ? 'border border-red-500/50' : 'border border-white/25'
            }`}
            style={{ top: 'max(58px, calc(env(safe-area-inset-top, 10px) + 48px))' }}
          >
            {serverError || switchNotice}
          </div>
        )}

        {/* Video Frame */}
        <div className="relative w-full h-full flex items-center justify-center bg-black">
          {((isResolving && !(currentServer === '1' && hasImmediateId)) || (currentServer !== '1' && loading)) && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black gap-3 text-white pointer-events-none">
              <div className="w-10 h-10 sm:w-12 sm:h-12 border-3 border-white/20 border-t-white rounded-full animate-spin" />
              <div className="text-xs sm:text-sm font-semibold tracking-wide text-neutral-300">
                {isResolving ? `Connecting ${activeServerInfo.name}...` : `Loading ${activeServerInfo.name}`}
              </div>
            </div>
          )}

          {currentServer === '1' && hasImmediateId ? (
            <CustomHlsPlayer
              key={`${mediaType}-${String(resolvedTmdbId || rawId)}`}
              tmdbId={String(resolvedTmdbId || rawId)}
              imdbId={resolvedImdbId || undefined}
              title={item.title}
              mediaType={mediaType}
              season={season}
              episode={episode}
              leftClearanceClass="pl-3 sm:pl-5"
              rightClearanceClass="pr-[56px] sm:pr-[62px]"
              serverOptions={SERVERS}
              activeServerId={currentServer}
              onServerSelect={(srvId) => handleSelectServer(srvId as ServerKey)}
              onEpisodeSelect={(nextS, nextE) => {
                failedServersRef.current.clear();
                serverAvailabilityRef.current = null;
                failoverBusyRef.current = false;
                setSeason(nextS);
                setEpisode(nextE);
              }}
              onStreamReady={() => {
                setLoading(false);
                setServerError(null);
              }}
              onStreamUnavailable={(msg) => {
                failoverFromServer('1', msg);
              }}
            />
          ) : !serverError && !isResolving && embedUrl ? (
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
              {...(currentServer === '4'
                ? { sandbox: 'allow-scripts allow-same-origin allow-forms allow-presentation' }
                : {})}
              allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
              allowFullScreen
              referrerPolicy="no-referrer-when-downgrade"
              onLoad={() => setLoading(false)}
              onError={() => {
                failoverFromServer(
                  currentServer,
                  `Could not load ${activeServerInfo.name}. Please switch to another server.`
                );
              }}
            />
          ) : !isResolving ? (
            <div className="flex flex-col items-center justify-center h-full text-neutral-300 gap-4 p-6 text-center">
              <div className="max-w-md space-y-1.5 rounded-3xl bg-white/[0.08] border border-white/20 p-5 sm:p-6 backdrop-blur-2xl shadow-[0_20px_60px_rgba(0,0,0,0.75),inset_0_1px_1px_rgba(255,255,255,0.16)]">
                <p className="text-base sm:text-lg font-semibold text-white">
                  {serverError || `${activeServerInfo.name} is unavailable for this title`}
                </p>
                <p className="text-xs sm:text-sm text-white/70">
                  Please switch to Server 1, Server 2, or Server 3 to continue watching.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-3">
                  {SERVERS.filter((s) => s.id !== currentServer).map((srv) => (
                    <button
                      key={srv.id}
                      type="button"
                      onClick={() => handleSelectServer(srv.id)}
                      className="min-h-[42px] px-4 py-2 rounded-2xl bg-white/[0.14] hover:bg-white/[0.24] border border-white/25 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 backdrop-blur-2xl transition cursor-pointer active:scale-95"
                    >
                      <Server size={14} />
                      <span>Switch to {srv.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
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
