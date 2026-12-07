import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Server,
  ChevronDown,
  Check,
} from 'lucide-react';
import { ContentItem } from '../types';
import { resolveTmdbId, fetchImdbId } from '../services/tmdbService';
import { getEmbedUrl, normalizeServerNo, bindFullscreenLandscapeLock, getPreferredServer, savePreferredServer } from '../utils/playerUtils';
import { CustomHlsPlayer } from './CustomHlsPlayer';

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
  { id: '1', name: 'Server 1', tag: 'MooFlix Custom • Ad-Free HD' },
  { id: '3', name: 'Server 2', tag: 'Play4U • Dual Audio' },
  { id: '4', name: 'Server 3', tag: 'Nxsha • Fast HD Mirror' },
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
  initialServer,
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
  const [currentServer, setCurrentServer] = useState<ServerKey>(normalizeServerNo(initialServer || getPreferredServer()));
  const [season, setSeason] = useState<number>(safeInitialSeason);
  const [episode, setEpisode] = useState<number>(safeInitialEpisode);
  const [loading, setLoading] = useState<boolean>(true);
  const [isResolving, setIsResolving] = useState<boolean>(true);
  const [iframeKey, setIframeKey] = useState<number>(0);
  const [serverError, setServerError] = useState<string | null>(null);
  const [switchNotice, setSwitchNotice] = useState<string | null>(null);
  const [isServerMenuOpen, setIsServerMenuOpen] = useState<boolean>(false);

  const [resolvedTmdbId, setResolvedTmdbId] = useState<string>(() => extractInitialTmdb(initialItem));
  const [resolvedImdbId, setResolvedImdbId] = useState<string>(() => extractInitialImdb(initialItem, initialImdbId));

  const isMountedRef = useRef<boolean>(true);
  const currentServerRef = useRef<ServerKey>(currentServer);
  currentServerRef.current = currentServer;
  const resolvedTmdbRef = useRef<string>(resolvedTmdbId);
  resolvedTmdbRef.current = resolvedTmdbId;
  const resolvedImdbRef = useRef<string>(resolvedImdbId);
  resolvedImdbRef.current = resolvedImdbId;
  const failedServersRef = useRef<Set<ServerKey>>(new Set());
  const serverAvailabilityRef = useRef<Record<string, boolean | 'unknown'> | null>(null);
  const resolvePromiseRef = useRef<Promise<void> | null>(null);
  const failoverBusyRef = useRef<boolean>(false);
  const switchNoticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (switchNoticeTimerRef.current) window.clearTimeout(switchNoticeTimerRef.current);
    };
  }, []);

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
    const nextServer = normalizeServerNo(initialServer || getPreferredServer());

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
    failedServersRef.current.clear();
    serverAvailabilityRef.current = null;
    failoverBusyRef.current = false;
    setCurrentServer(nextServer);
    setServerError(null);
    setSwitchNotice(null);
  }, [initialItem, initialImdbId, initialSeason, initialEpisode, initialServer]);

  const isTv = activeItem.type === 'tv' || activeItem.type === 'series' || activeItem.type === 'anime';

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
        const tmdbVal = resolvedTmdbRef.current || (!String(activeItem.id).startsWith('tt') ? String(activeItem.id) : '');
        let imdbVal = resolvedImdbRef.current || (String(activeItem.id).startsWith('tt') ? String(activeItem.id) : '');

        if (failedServer === '1') {
          if (!serverAvailabilityRef.current && resolvePromiseRef.current) {
            try {
              await Promise.race([
                resolvePromiseRef.current,
                new Promise<void>((resolve) => setTimeout(resolve, 1500)),
              ]);
            } catch {}
          }

          imdbVal = resolvedImdbRef.current || imdbVal;
          if ((!imdbVal || !imdbVal.startsWith('tt')) && tmdbVal && !failedServersRef.current.has('3')) {
            try {
              const lookup = await Promise.race([
                fetchImdbId(tmdbVal, isTv ? 'series' : 'movie'),
                new Promise<string | null>((resolve) => setTimeout(() => resolve(null), 1200)),
              ]);
              if (lookup && String(lookup).startsWith('tt')) {
                imdbVal = String(lookup).trim();
                if (isMountedRef.current) setResolvedImdbId(imdbVal);
              }
            } catch {}
          }

          if (!isMountedRef.current || currentServerRef.current !== '1') return;

          const play4uBlocked = serverAvailabilityRef.current?.['3'] === false;
          if (!play4uBlocked && imdbVal && imdbVal.startsWith('tt') && !failedServersRef.current.has('3')) {
            setServerError(null);
            setIsServerMenuOpen(false);
            setCurrentServer('3');
            setLoading(true);
            setIframeKey((k) => k + 1);
            triggerSwitchNotice('Server 1 unavailable — switched to Server 2');
            return;
          }

          if (tmdbVal && !failedServersRef.current.has('4')) {
            setServerError(null);
            setIsServerMenuOpen(false);
            setCurrentServer('4');
            setLoading(true);
            setIframeKey((k) => k + 1);
            triggerSwitchNotice('Server 1 unavailable — switched to Server 3');
            return;
          }
        } else if (failedServer === '3') {
          if (tmdbVal && !failedServersRef.current.has('4')) {
            setServerError(null);
            setIsServerMenuOpen(false);
            setCurrentServer('4');
            setLoading(true);
            setIframeKey((k) => k + 1);
            triggerSwitchNotice('Server 2 unavailable — switched to Server 3');
            return;
          }
        }

        setLoading(false);
        if (failedServer !== '1') {
          setServerError(fallbackError || 'Unable to load stream. Please choose another server.');
        }
      } finally {
        failoverBusyRef.current = false;
      }
    },
    [activeItem.id, isTv, triggerSwitchNotice]
  );

  // Mark player active state while video modal is open
  useEffect(() => {
    document.body.classList.add('player-active');
    return () => {
      document.body.classList.remove('player-active');
    };
  }, []);

  // Resolve TMDB / IMDb IDs without blocking Server 1 when TMDB ID is already present
  useEffect(() => {
    let isMounted = true;
    const expectedItemId = String(activeItem.id);
    const tmdbQuery = extractInitialTmdb(activeItem) || (!String(activeItem.id).startsWith('tt') ? String(activeItem.id) : '');
    const imdbQuery = extractInitialImdb(activeItem, initialImdbId);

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
          if (!isMounted || String(activeItem.id) !== expectedItemId) return;

          if (data.resolvedTmdbId) {
            setResolvedTmdbId(String(data.resolvedTmdbId));
          }
          if (data.resolvedImdbId) {
            setResolvedImdbId(String(data.resolvedImdbId));
          }
          if (data.availability && typeof data.availability === 'object') {
            serverAvailabilityRef.current = data.availability;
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
          const tId = await resolveTmdbId(imdbQuery, isTv ? 'series' : 'movie');
          if (tId) finalTmdb = String(tId);
        }
        if (isMounted && String(activeItem.id) === expectedItemId && finalTmdb) {
          setResolvedTmdbId(finalTmdb);
        }
        if (!imdbQuery && finalTmdb) {
          const imdb = await fetchImdbId(finalTmdb, isTv ? 'series' : 'movie');
          if (isMounted && String(activeItem.id) === expectedItemId && imdb) setResolvedImdbId(imdb);
        }
      } catch {}

      if (isMounted && String(activeItem.id) === expectedItemId) setIsResolving(false);
    }

    if (!tmdbQuery || !imdbQuery || !serverAvailabilityRef.current) {
      const p = resolveStreamAndIds();
      resolvePromiseRef.current = p;
    } else {
      setIsResolving(false);
    }
    return () => {
      isMounted = false;
    };
  }, [activeItem.id, activeItem.type, isTv, season, episode, currentServer, initialImdbId]);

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
          failoverFromServer(currentServerRef.current, 'Stream unavailable on this server.');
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
  }, [isTv, onEpisodeChange, onProgressUpdate, failoverFromServer]);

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
    savePreferredServer(serverNo);
    setIsServerMenuOpen(false);
    setServerError(null);
    setSwitchNotice(null);
    failedServersRef.current.clear();
    failoverBusyRef.current = false;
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
      if (currentServer === '1' && !(resolvedTmdbId || activeItem.id)) {
        failoverFromServer('1');
      } else if (currentServer !== '1') {
        failoverFromServer(currentServer, `${activeServerInfo.name} is unavailable for this title.`);
      } else {
        setLoading(false);
      }
    }
  }, [isResolving, embedUrl, currentServer, resolvedTmdbId, activeItem.id, activeServerInfo.name, failoverFromServer]);

  const modalContent = (
    <div
      ref={containerRef}
      data-mooflix-player="true"
      className="fixed inset-0 z-[999999] w-full bg-black overflow-hidden flex flex-col select-none"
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
          className="absolute z-40 w-9 h-[38px] sm:h-[42px] sm:w-auto sm:px-3.5 rounded-lg bg-black/65 hover:bg-white/20 active:scale-95 text-white border border-white/20 flex items-center justify-center gap-1.5 text-xs font-bold transition-all cursor-pointer backdrop-blur-md shrink-0 whitespace-nowrap"
        >
          <ArrowLeft size={16} />
          <span className="hidden sm:inline">Back</span>
        </button>

        {/* Top-Right Server Selector when external iframe servers (Server 2 / Server 3) are active */}
        {(isResolving || currentServer !== '1') && (
          <div
            className="absolute z-50"
            style={{
              top: 'max(10px, env(safe-area-inset-top, 10px))',
              right: 'max(12px, env(safe-area-inset-right, 12px))',
            }}
          >
            <button
              type="button"
              onClick={() => setIsServerMenuOpen((prev) => !prev)}
              aria-label="Select Server"
              className="min-h-[38px] sm:min-h-[42px] px-2.5 sm:px-3.5 rounded-lg bg-black/75 hover:bg-white/20 border border-white/25 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 backdrop-blur-md transition cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Server size={14} />
              <span>{activeServerInfo.name}</span>
              <ChevronDown size={14} className={`transition-transform ${isServerMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {isServerMenuOpen && (
              <div className="absolute top-[calc(100%+8px)] right-0 w-60 max-w-[calc(100vw-24px)] rounded-xl bg-black/95 backdrop-blur-xl border border-white/20 p-1.5 shadow-2xl z-50">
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
                      className={`w-full min-h-[40px] px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left transition cursor-pointer ${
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

        {/* Auto-switch info toast or error banner (only for external backup servers) */}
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

        {/* Video Viewport */}
        <div id="videoWrapper" className="absolute inset-0 w-full h-full z-10 bg-black flex items-center justify-center overflow-hidden">
          {(isResolving || (currentServer !== '1' && loading)) && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black gap-3 text-white pointer-events-none">
              <div className="w-10 h-10 sm:w-12 sm:h-12 border-3 border-white/20 border-t-white rounded-full animate-spin" />
              <div className="text-xs sm:text-sm font-semibold tracking-wide text-neutral-300">
                {isResolving
                  ? `Connecting ${activeServerInfo.name}...`
                  : `Loading ${activeServerInfo.name}`}
              </div>
            </div>
          )}

          {!isResolving && currentServer === '1' && (resolvedTmdbId || activeItem.id) ? (
            <CustomHlsPlayer
              key={`${isTv ? 'tv' : 'movie'}-${String(resolvedTmdbId || activeItem.id)}`}
              tmdbId={String(resolvedTmdbId || activeItem.id)}
              imdbId={resolvedImdbId || undefined}
              title={activeItem.title}
              mediaType={isTv ? 'tv' : 'movie'}
              season={season}
              episode={episode}
              leftClearanceClass="pl-[56px] sm:pl-[108px]"
              rightClearanceClass="pr-3 sm:pr-5"
              serverOptions={SERVERS}
              activeServerId={currentServer}
              onServerSelect={(srvId) => handleSelectServer(srvId as ServerKey)}
              onEpisodeSelect={(nextS, nextE) => {
                failedServersRef.current.clear();
                serverAvailabilityRef.current = null;
                failoverBusyRef.current = false;
                syncedPositionRef.current = { season: nextS, episode: nextE };
                reportedFromPlayerRef.current = { season: nextS, episode: nextE };
                setSeason(nextS);
                setEpisode(nextE);
                onEpisodeChange?.(nextS, nextE, 1);
              }}
              onProgressUpdate={(targetS, targetE, progress) => {
                syncedPositionRef.current = { season: targetS, episode: targetE };
                onProgressUpdate?.(targetS, targetE, progress);
              }}
              onStreamReady={() => {
                setLoading(false);
                setServerError(null);
              }}
              onStreamUnavailable={(msg) => {
                failoverFromServer('1', msg);
              }}
            />
          ) : !isResolving && embedUrl ? (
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
                failoverFromServer(
                  currentServer,
                  `Could not load ${activeServerInfo.name}. Select another server in the top-right.`
                );
              }}
              allowFullScreen
              scrolling="no"
              referrerPolicy="no-referrer-when-downgrade"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share"
            />
          ) : !isResolving ? (
            <div className="flex flex-col items-center justify-center h-full text-neutral-300 gap-2 p-6 text-center">
              <p className="text-sm sm:text-base font-bold text-white">
                {activeServerInfo.name} is unavailable for this title.
              </p>
              <p className="text-xs text-neutral-400">
                Please select another server from the top-right corner.
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};

export default VideoPlayerModal;
