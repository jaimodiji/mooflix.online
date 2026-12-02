import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  ArrowLeft,
  Cloud,
} from 'lucide-react';
import { ContentItem } from '../types';
import { resolveTmdbId, fetchImdbId } from '../services/tmdbService';
import { getEmbedUrl, normalizeServerNo, bindFullscreenLandscapeLock } from '../utils/playerUtils';

interface VideoPlayerModalProps {
  item: ContentItem;
  initialServer?: string;
  initialSeason?: number;
  initialEpisode?: number;
  initialImdbId?: string | null;
  onClose: () => void;
  onItemClick?: (item: ContentItem) => void;
  onDownload?: (config: { item: ContentItem; season?: number; episode?: number; imdbId?: string | null }) => void;
  onEpisodeChange?: (season: number, episode: number, progress?: number) => void;
  onProgressUpdate?: (season: number, episode: number, progress: number) => void;
}

type ServerKey = '1' | '3' | '4';

const SERVERS: { id: ServerKey; name: string; tag: string }[] = [
  { id: '1', name: 'Server 1', tag: 'Vidly • Multi-Audio HD' },
  { id: '3', name: 'Backup 1', tag: 'Play4U • Dual Audio' },
  { id: '4', name: 'Backup 2', tag: 'Nxsha • Fast HD Mirror' },
];

function extractInitialTmdb(item: ContentItem): string {
  const raw =
    (item as any).tmdbId ||
    (typeof item.id === 'number'
      ? String(item.id)
      : typeof item.id === 'string' && !item.id.startsWith('tt')
        ? item.id
        : '');
  return String(raw || '').trim();
}

function extractInitialImdb(item: ContentItem, initialImdbId?: string | null): string {
  if (initialImdbId && String(initialImdbId).startsWith('tt')) return String(initialImdbId).trim();
  if (item.imdbId && String(item.imdbId).startsWith('tt')) return String(item.imdbId).trim();
  if (typeof item.id === 'string' && item.id.startsWith('tt')) return item.id.trim();
  return '';
}

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  item: initialItem,
  initialServer = '1',
  initialSeason = 1,
  initialEpisode = 1,
  initialImdbId,
  onClose,
  onEpisodeChange,
  onProgressUpdate,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const safeInitialSeason = Math.max(1, initialSeason || 1);
  const safeInitialEpisode = Math.max(1, initialEpisode || 1);

  const [activeItem, setActiveItem] = useState<ContentItem>(initialItem);
  const [currentServer, setCurrentServer] = useState<ServerKey>(normalizeServerNo(initialServer));
  const [season, setSeason] = useState<number>(safeInitialSeason);
  const [episode, setEpisode] = useState<number>(safeInitialEpisode);
  const [loading, setLoading] = useState<boolean>(true);
  const [isResolving, setIsResolving] = useState<boolean>(true);
  const [iframeKey, setIframeKey] = useState<number>(0);
  const [serverError, setServerError] = useState<string | null>(null);

  const [resolvedTmdbId, setResolvedTmdbId] = useState<string>(() => extractInitialTmdb(initialItem));
  const [resolvedImdbId, setResolvedImdbId] = useState<string>(() => extractInitialImdb(initialItem, initialImdbId));

  // Track live synced S/E inside the iframe separately so in-player switches never reload the iframe
  const syncedPositionRef = useRef<{ season: number; episode: number }>({
    season: safeInitialSeason,
    episode: safeInitialEpisode,
  });
  const reportedFromPlayerRef = useRef<{ season: number; episode: number } | null>(null);
  const lastProgressSyncRef = useRef<{ time: number; progress: number; season: number; episode: number }>({
    time: 0,
    progress: -1,
    season: safeInitialSeason,
    episode: safeInitialEpisode,
  });

  // Sync only when external navigation/props change (ignore echoes from in-player episode switches)
  useEffect(() => {
    const nextSeason = Math.max(1, initialSeason || 1);
    const nextEpisode = Math.max(1, initialEpisode || 1);
    const nextServer = normalizeServerNo(initialServer);

    const isEchoFromPlayer =
      activeItem.id === initialItem.id &&
      reportedFromPlayerRef.current &&
      reportedFromPlayerRef.current.season === nextSeason &&
      reportedFromPlayerRef.current.episode === nextEpisode &&
      currentServer === nextServer;

    if (isEchoFromPlayer) {
      reportedFromPlayerRef.current = null;
      return;
    }

    setActiveItem(initialItem);
    setResolvedTmdbId(extractInitialTmdb(initialItem));
    setResolvedImdbId(extractInitialImdb(initialItem, initialImdbId));
    setSeason(nextSeason);
    setEpisode(nextEpisode);
    syncedPositionRef.current = { season: nextSeason, episode: nextEpisode };
    lastProgressSyncRef.current = { time: 0, progress: -1, season: nextSeason, episode: nextEpisode };
    setCurrentServer(nextServer);
    setServerError(null);
  }, [initialItem, initialImdbId, initialSeason, initialEpisode, initialServer]);

  const isTv = activeItem.type === 'tv' || activeItem.type === 'series';

  // Disarm popups & redirects inside player view
  useEffect(() => {
    document.body.classList.add('player-active');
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
    try {
      if (window.top && window.top !== window) (window.top as any).open = blockedOpen;
      if (window.parent && window.parent !== window) (window.parent as any).open = blockedOpen;
    } catch {}

    return () => {
      document.body.classList.remove('player-active');
      window.open = originalOpen;
      try {
        if (window.top && window.top !== window) (window.top as any).open = originalOpen;
        if (window.parent && window.parent !== window) (window.parent as any).open = originalOpen;
      } catch {}
    };
  }, []);

  // Resolve TMDB / IMDb IDs without blocking Server 1 when TMDB ID is already present
  useEffect(() => {
    let isMounted = true;
    const tmdbQuery = resolvedTmdbId || (!String(activeItem.id).startsWith('tt') ? String(activeItem.id) : '');
    const imdbQuery = resolvedImdbId || (String(activeItem.id).startsWith('tt') ? String(activeItem.id) : '');

    const hasImmediateId = currentServer === '3' ? Boolean(imdbQuery) : Boolean(tmdbQuery);
    setIsResolving(!hasImmediateId);
    setLoading(true);
    setServerError(null);

    async function resolveStreamAndIds() {
      try {
        const params = new URLSearchParams({
          type: isTv ? 'tv' : 'movie',
          tmdbId: tmdbQuery,
          imdbId: imdbQuery,
          season: String(season),
          episode: String(episode),
        });
        const res = await fetch(`/api/player/resolve?${params.toString()}`);
        if (res.ok) {
          const data = await res.json();
          if (!isMounted) return;

          if (data.resolvedTmdbId && data.resolvedTmdbId !== resolvedTmdbId) {
            setResolvedTmdbId(String(data.resolvedTmdbId));
          }
          if (data.resolvedImdbId && data.resolvedImdbId !== resolvedImdbId) {
            setResolvedImdbId(String(data.resolvedImdbId));
          }
          setIsResolving(false);
          return;
        }
      } catch {
        // Fallback to direct TMDB resolution
      }

      try {
        let finalTmdb = tmdbQuery;
        if (!finalTmdb && imdbQuery.startsWith('tt')) {
          const tId = await resolveTmdbId(imdbQuery);
          if (tId) finalTmdb = String(tId);
        }
        if (isMounted && finalTmdb && finalTmdb !== resolvedTmdbId) {
          setResolvedTmdbId(finalTmdb);
        }
        if (!imdbQuery && finalTmdb) {
          const imdb = await fetchImdbId(finalTmdb, isTv ? 'series' : 'movie');
          if (isMounted && imdb) setResolvedImdbId(imdb);
        }
      } catch {}

      if (isMounted) setIsResolving(false);
    }

    if (!tmdbQuery || !imdbQuery) {
      resolveStreamAndIds();
    } else {
      setIsResolving(false);
    }
    return () => {
      isMounted = false;
    };
  }, [activeItem.id, isTv, season, episode, currentServer]);

  // Clear loading spinner if iframe doesn't trigger onLoad quickly (without switching server)
  useEffect(() => {
    if (!loading) return;
    const t = setTimeout(() => setLoading(false), 6000);
    return () => clearTimeout(t);
  }, [loading, currentServer, iframeKey, season, episode, activeItem.id]);

  // Listen for iframe postMessages (playback confirmation, real watch progress & silent episode sync without reloading iframe)
  useEffect(() => {
    const handlePostMessage = (event: MessageEvent) => {
      try {
        let data = event.data;
        if (!data) return;
        if (typeof data === 'string') {
          try {
            data = JSON.parse(data);
          } catch {
            return;
          }
        }
        if (!data || typeof data !== 'object') return;

        if (data.type === 'MOOFLIX_PLAYER_NOT_FOUND') {
          setLoading(false);
          setServerError('Stream unavailable on this server. You can manually select Backup 1 or Backup 2 below.');
          return;
        }

        const payload = data.data && typeof data.data === 'object' ? data.data : data;
        const eventName = String(payload.event || data.event || '').toLowerCase();
        const messageType = String(data.type || '').toUpperCase();

        const rawTime = Number(payload.currentTime ?? payload.watched ?? payload.time ?? data.currentTime ?? data.watched);
        const rawDuration = Number(payload.duration ?? data.duration);
        const hasValidProgress = Number.isFinite(rawDuration) && rawDuration > 0 && Number.isFinite(rawTime) && rawTime >= 0;
        const computedProgress = hasValidProgress
          ? Math.min(100, Math.max(1, Math.round((rawTime / rawDuration) * 100)))
          : undefined;

        if (
          messageType === 'VIDLY_PLAYER_EVENT' ||
          messageType === 'SYNC_HISTORY' ||
          messageType === 'PLAYER_EVENT' ||
          messageType === 'MEDIA_DATA' ||
          (eventName === 'videotimeupdate' && (rawDuration > 0 || rawTime > 0 || payload.paused === false)) ||
          eventName === 'playing' ||
          eventName === 'play' ||
          eventName === 'ready' ||
          eventName === 'timeupdate' ||
          messageType === 'READY' ||
          messageType === 'PLAY' ||
          messageType === 'PLAYING' ||
          messageType === 'TIMEUPDATE'
        ) {
          setServerError(null);
          setLoading(false);
        }

        // Check for Season / Episode info from Vidly or backup players
        const parsedS = Number(payload.season ?? data.season);
        const parsedE = Number(payload.episode ?? payload.episode_number ?? data.episode ?? data.episode_number);
        const hasEpisodePayload = Number.isFinite(parsedE) && parsedE >= 1;

        const currentSyncedS = syncedPositionRef.current.season;
        const currentSyncedE = syncedPositionRef.current.episode;

        if (isTv && hasEpisodePayload) {
          const targetS = Number.isFinite(parsedS) && parsedS >= 1 ? Math.floor(parsedS) : currentSyncedS;
          const targetE = Math.floor(parsedE);

          if (targetS !== currentSyncedS || targetE !== currentSyncedE) {
            syncedPositionRef.current = { season: targetS, episode: targetE };
            reportedFromPlayerRef.current = { season: targetS, episode: targetE };
            lastProgressSyncRef.current = {
              time: Date.now(),
              progress: computedProgress ?? 1,
              season: targetS,
              episode: targetE,
            };
            // Notify parent silently without changing iframe season/episode state (keeps Vidly playing smoothly)
            onEpisodeChange?.(targetS, targetE, computedProgress);
            return;
          }
        }

        // Sync real watch progress periodically (or immediately on pause / ended / >= 2% delta)
        if (computedProgress !== undefined && onProgressUpdate) {
          const now = Date.now();
          const last = lastProgressSyncRef.current;
          const isImmediateEvent = eventName === 'pause' || eventName === 'ended' || messageType === 'SYNC_HISTORY';
          const episodeMatchesLast = last.season === currentSyncedS && last.episode === currentSyncedE;
          const progressChangedEnough = !episodeMatchesLast || Math.abs(computedProgress - last.progress) >= 2;
          const intervalElapsed = now - last.time >= 5000;

          if ((isImmediateEvent && computedProgress !== last.progress) || (progressChangedEnough && intervalElapsed) || last.progress === -1) {
            lastProgressSyncRef.current = {
              time: now,
              progress: computedProgress,
              season: currentSyncedS,
              episode: currentSyncedE,
            };
            onProgressUpdate(currentSyncedS, currentSyncedE, computedProgress);
          }
        }
      } catch {}
    };

    window.addEventListener('message', handlePostMessage);
    return () => window.removeEventListener('message', handlePostMessage);
  }, [isTv, onEpisodeChange, onProgressUpdate]);

  const handleClose = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
    if (iframeRef.current) {
      try {
        iframeRef.current.src = 'about:blank';
      } catch {}
    }
    onClose();
  }, [onClose]);

  useEffect(() => {
    return bindFullscreenLandscapeLock();
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleClose]);

  const handleSelectServer = (serverNo: ServerKey) => {
    setServerError(null);
    setSeason(syncedPositionRef.current.season);
    setEpisode(syncedPositionRef.current.episode);
    setCurrentServer(serverNo);
    setLoading(true);
    setIframeKey((k) => k + 1);
  };

  const effectiveItem: ContentItem = {
    ...activeItem,
    tmdbId: resolvedTmdbId || activeItem.tmdbId,
    imdbId: resolvedImdbId || activeItem.imdbId,
  };

  const embedUrl = isResolving
    ? ''
    : getEmbedUrl(currentServer, effectiveItem, season, episode, resolvedImdbId);
  const activeServerInfo = SERVERS.find((s) => s.id === currentServer) || SERVERS[0];

  useEffect(() => {
    if (!isResolving && !embedUrl) {
      setLoading(false);
    }
  }, [isResolving, embedUrl]);

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-[999999] w-screen h-screen bg-black overflow-hidden flex flex-col select-none"
      style={{
        backgroundColor: '#000000',
        color: '#ffffff',
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
      }}
    >
      {/* Upper Player Section */}
      <div className="relative flex-1 min-h-0 w-full bg-black overflow-hidden flex items-center justify-center">
        {/* Floating Back Button Only */}
        <button
          type="button"
          onClick={handleClose}
          aria-label="Back"
          title="Back"
          style={{
            top: 'max(10px, env(safe-area-inset-top, 10px))',
            left: 'max(10px, env(safe-area-inset-left, 10px))',
          }}
          className="absolute z-40 w-9 h-9 sm:w-auto sm:px-3.5 sm:py-1.5 rounded-lg bg-black/65 hover:bg-white/20 active:scale-95 text-white border border-white/15 flex items-center justify-center gap-1.5 text-xs font-bold transition-all cursor-pointer backdrop-blur-md shrink-0 whitespace-nowrap"
        >
          <ArrowLeft size={16} />
          <span className="hidden sm:inline">Back</span>
        </button>

        {/* Server notice banner (only if current server reports unavailable) */}
        {serverError && (
          <div
            className="absolute left-1/2 -translate-x-1/2 z-40 bg-black/90 border border-red-500/50 text-white px-4 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold shadow-xl pointer-events-none whitespace-nowrap"
            style={{ top: 'max(56px, calc(env(safe-area-inset-top, 8px) + 48px))' }}
          >
            {serverError}
          </div>
        )}

        {/* Video Viewport */}
        <div id="videoWrapper" className="absolute inset-0 w-full h-full z-10 bg-black flex items-center justify-center overflow-hidden">
          {(loading || isResolving) && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black gap-3 text-white pointer-events-none">
              <div className="w-10 h-10 sm:w-12 sm:h-12 border-3 border-white/20 border-t-[#e50914] rounded-full animate-spin" />
              <div className="text-xs sm:text-sm font-semibold tracking-wide text-neutral-300">
                {isResolving
                  ? `Connecting ${activeServerInfo.name}...`
                  : `Loading ${activeServerInfo.name}`}
              </div>
            </div>
          )}

          {!isResolving && embedUrl ? (
            <iframe
              ref={iframeRef}
              key={`stream-${activeItem.id}-${season}-${episode}-${currentServer}-${resolvedTmdbId}-${resolvedImdbId}-${iframeKey}`}
              src={embedUrl}
              title={`${activeItem.title} - ${activeServerInfo.name}`}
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
              onLoad={() => setLoading(false)}
              onError={() => {
                setLoading(false);
                setServerError(`Could not load ${activeServerInfo.name}. Select another server below if needed.`);
              }}
              allowFullScreen
              scrolling="no"
              referrerPolicy="no-referrer-when-downgrade"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share"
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
        style={{
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}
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
    </div>
  );
};

export default VideoPlayerModal;
