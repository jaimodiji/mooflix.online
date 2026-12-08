import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Server,
  ChevronDown,
  Check,
  RefreshCw,
} from 'lucide-react';
import {
  APIMatch,
  StreamSource,
  fetchAllStreamsForMatch,
  formatMatchTime,
} from '../services/sportsService';
import { bindFullscreenLandscapeLock } from '../utils/playerUtils';
import {
  CustomHlsPlayer,
  PlayerServerOption,
  StreamSourceOption,
} from './CustomHlsPlayer';

interface SportStreamModalProps {
  match: APIMatch;
  allMatches?: APIMatch[];
  onSelectMatch?: (match: APIMatch) => void;
  onClose: () => void;
}

interface UnifiedSportServer extends StreamSource {
  isDirectHls?: boolean;
}

const PROXIED_SPORTS_HOSTS = [
  'bintv-sources',
  'taifood-blog',
  'modiplay',
  'damitv.st',
  'ppv.st',
  'ehgembxe.cfd',
  'shoewiki.click',
  'streamed.pk',
];

function extractOndemandStreamId(match: APIMatch, sources: StreamSource[]): string {
  for (const s of sources) {
    const raw = s.embedUrl || '';
    const m = raw.match(/(?:ondemand|damitv)\.st\/embed\/\?[^#]*\bid=([^&#]+)/i);
    if (m && m[1]) {
      try {
        return decodeURIComponent(m[1]).trim();
      } catch {
        return m[1].trim();
      }
    }
  }
  if (match.rawOnDemandStream?.id) return String(match.rawOnDemandStream.id).trim();
  if (
    match.id &&
    !String(match.id).startsWith('channel-') &&
    !String(match.id).startsWith('vod-')
  ) {
    return String(match.id).trim();
  }
  return '';
}

function isCustomPlayableUrl(url: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  const lower = trimmed.toLowerCase();
  if (lower.includes('messi.damitv.st/c/')) return false;
  if (lower.startsWith('/api/stream-proxy')) return true;
  try {
    const parsed = new URL(trimmed, 'https://mooflix.online');
    const inner = parsed.searchParams.get('url') || trimmed;
    const path = new URL(inner, 'https://mooflix.online').pathname.toLowerCase();
    return /\.(m3u8|mp4|m4v|webm)$/i.test(path);
  } catch {
    return /\.(m3u8|mp4|m4v|webm)(\?|$)/i.test(lower);
  }
}

function toCustomPlayerUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith('/api/stream-proxy')) return trimmed;
  try {
    const parsed = new URL(trimmed, 'https://mooflix.online');
    if (
      parsed.pathname.toLowerCase().endsWith('.m3u8') &&
      /^https?:\/\//i.test(trimmed)
    ) {
      return `/api/stream-proxy?url=${encodeURIComponent(trimmed)}`;
    }
  } catch {}
  return trimmed;
}

function inferCustomStreamType(url: string): 'hls' | 'mp4' {
  try {
    const u = new URL(url, 'https://mooflix.online');
    const inner = u.searchParams.get('url') || url;
    const path = new URL(inner, 'https://mooflix.online').pathname.toLowerCase();
    if (/\.(mp4|m4v|webm)$/i.test(path)) return 'mp4';
  } catch {}
  return 'hls';
}

export const SportStreamModal: React.FC<SportStreamModalProps> = ({
  match,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const [streams, setStreams] = useState<UnifiedSportServer[]>([]);
  const [selectedStreamIndex, setSelectedStreamIndex] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [resolvingList, setResolvingList] = useState<boolean>(true);
  const [iframeKey, setIframeKey] = useState<number>(0);
  const [isFeedMenuOpen, setIsFeedMenuOpen] = useState<boolean>(false);
  const [bypassProxy, setBypassProxy] = useState<boolean>(false);
  const [streamTimedOut, setStreamTimedOut] = useState<boolean>(false);

  const failedIndicesRef = useRef<Set<number>>(new Set());

  const ppv = match.rawPpvStream;
  const timeInfo = formatMatchTime(match.date, ppv?.starts_at);
  const isVodMatch = String(match.id || '').startsWith('vod-');

  useEffect(() => {
    document.body.classList.add('player-active');
    return () => {
      document.body.classList.remove('player-active');
    };
  }, []);

  // Load all sources and promote custom-playable HLS/MP4 feeds ahead of iframe embeds
  useEffect(() => {
    let isMounted = true;
    setResolvingList(true);
    setLoading(true);
    setStreamTimedOut(false);
    setBypassProxy(false);
    setIsFeedMenuOpen(false);
    failedIndicesRef.current = new Set();

    async function loadStreams() {
      const baseSources = await fetchAllStreamsForMatch(match);
      if (!isMounted) return;

      const ondemandId = extractOndemandStreamId(match, baseSources);
      let hlsServers: UnifiedSportServer[] = [];

      if (ondemandId) {
        try {
          const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const timer = controller ? setTimeout(() => controller.abort(), 5500) : null;
          const res = await fetch(`/api/sports-hls?id=${encodeURIComponent(ondemandId)}`, {
            signal: controller?.signal,
          });
          if (timer) clearTimeout(timer);
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data?.streams) && data.streams.length > 0) {
              hlsServers = data.streams.map((hs: any, i: number) => ({
                id: hs.id || `sports-hls-${i + 1}`,
                streamNo: i + 1,
                language: 'English',
                hd: hs.hd !== false,
                embedUrl: String(hs.url || ''),
                source: `Server ${i + 1}`,
                serverName: hs.label || `Live HD ${i + 1}`,
                isDirectHls: true,
              }));
            }
          }
        } catch {}
      }

      if (!isMounted) return;

      const directBaseServers: UnifiedSportServer[] = [];
      const iframeBaseServers: UnifiedSportServer[] = [];

      (baseSources || []).forEach((s) => {
        const rawUrl = (s.embedUrl || '').trim();
        if (!rawUrl) return;
        if (isCustomPlayableUrl(rawUrl)) {
          directBaseServers.push({
            ...s,
            embedUrl: toCustomPlayerUrl(rawUrl),
            isDirectHls: true,
          });
        } else {
          iframeBaseServers.push({
            ...s,
            embedUrl: rawUrl,
            isDirectHls: false,
          });
        }
      });

      const seenUrls = new Set<string>();
      const merged: UnifiedSportServer[] = [];
      [...hlsServers, ...directBaseServers, ...iframeBaseServers].forEach((entry) => {
        const key = (entry.embedUrl || '').trim();
        if (!key || seenUrls.has(key)) return;
        seenUrls.add(key);
        const idx = merged.length + 1;
        merged.push({
          ...entry,
          streamNo: idx,
          source: `Server ${idx}`,
          serverName: entry.serverName || (entry.isDirectHls ? `Live HD ${idx}` : `Server ${idx}`),
        });
      });

      setStreams(merged);
      setSelectedStreamIndex(0);
      setResolvingList(false);
      if (merged.length === 0 || merged[0]?.isDirectHls) {
        setLoading(false);
      }
    }

    loadStreams();

    return () => {
      isMounted = false;
    };
  }, [match]);

  const currentStream = streams[selectedStreamIndex] || streams[0];
  const isDirectHls = Boolean(currentStream?.isDirectHls && currentStream?.embedUrl);

  const advanceToNextServer = useCallback(() => {
    if (streams.length === 0) {
      setLoading(false);
      setStreamTimedOut(true);
      return;
    }

    failedIndicesRef.current.add(selectedStreamIndex);
    const nextIdx = streams.findIndex((_, idx) => !failedIndicesRef.current.has(idx));

    if (nextIdx !== -1) {
      setSelectedStreamIndex(nextIdx);
      setLoading(!streams[nextIdx]?.isDirectHls);
      setStreamTimedOut(false);
      setIframeKey((k) => k + 1);
      return;
    }

    setLoading(false);
    setStreamTimedOut(true);
  }, [streams, selectedStreamIndex]);

  // Watchdog only for external iframe backup servers (CustomHlsPlayer handles its own playback & recovery)
  useEffect(() => {
    if (!loading || isDirectHls || resolvingList || streams.length === 0) return;
    const timeoutId = setTimeout(() => {
      advanceToNextServer();
    }, 14000);
    return () => clearTimeout(timeoutId);
  }, [loading, isDirectHls, resolvingList, streams.length, selectedStreamIndex, iframeKey, bypassProxy, advanceToNextServer]);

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
    if (typeof window !== 'undefined') {
      window.history.replaceState({ root: 'moflix_app', tab: 'sports' }, '', '/sports');
    }
  }, [onClose]);

  useEffect(() => {
    return bindFullscreenLandscapeLock();
  }, []);

  // Listen for clean-stream proxy failover messages from iframe servers
  useEffect(() => {
    const handleStreamMessage = (event: MessageEvent) => {
      if (isDirectHls) return;
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (data && data.type === 'MOOFLIX_SPORTS_ERROR') {
          advanceToNextServer();
        }
      } catch {}
    };
    window.addEventListener('message', handleStreamMessage);
    return () => window.removeEventListener('message', handleStreamMessage);
  }, [advanceToNextServer, isDirectHls]);

  useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      if (iframeRef.current) {
        try {
          iframeRef.current.src = 'about:blank';
        } catch {}
      }
    };
  }, [handleClose]);

  let rawEmbedUrl = !isDirectHls ? currentStream?.embedUrl || '' : '';
  if (rawEmbedUrl.includes('/player/jw/?')) {
    rawEmbedUrl = rawEmbedUrl.replace('/player/jw/?', '/player/hls/?v=542&');
  }

  const shouldCleanProxy = (() => {
    if (bypassProxy || isDirectHls || !rawEmbedUrl || !rawEmbedUrl.startsWith('http')) return false;
    try {
      const host = new URL(rawEmbedUrl).hostname.toLowerCase();
      if (host.includes('ondemand.st')) return false;
      return PROXIED_SPORTS_HOSTS.some((h) => host.includes(h));
    } catch {
      return false;
    }
  })();

  const cleanEmbedUrl = rawEmbedUrl
    ? shouldCleanProxy
      ? `/api/clean-stream?url=${encodeURIComponent(rawEmbedUrl)}`
      : rawEmbedUrl
    : '';

  const playerServerOptions = useMemo<PlayerServerOption[]>(
    () =>
      streams.map((s, idx) => ({
        id: String(idx + 1),
        name: `Server ${idx + 1}`,
        tag: s.isDirectHls
          ? `${s.hd ? '1080p HD' : '720p HD'} • Custom Player`
          : `${s.hd ? 'HD' : 'SD'} • Backup Player`,
      })),
    [streams]
  );

  const customPreResolvedSources = useMemo<StreamSourceOption[]>(() => {
    if (!isDirectHls || !currentStream?.embedUrl) return [];
    return [
      {
        id: currentStream.id || `sport-${selectedStreamIndex + 1}`,
        label: currentStream.serverName || `Server ${selectedStreamIndex + 1}`,
        quality: currentStream.hd ? '1080p' : '720p',
        streamType: inferCustomStreamType(currentStream.embedUrl),
        url: currentStream.embedUrl,
      },
    ];
  }, [isDirectHls, currentStream?.id, currentStream?.serverName, currentStream?.hd, currentStream?.embedUrl, selectedStreamIndex]);

  const handleSelectServerById = useCallback(
    (serverId: string) => {
      const idx = Number(serverId) - 1;
      if (!Number.isFinite(idx) || idx < 0 || idx >= streams.length) return;
      failedIndicesRef.current.delete(idx);
      setSelectedStreamIndex(idx);
      setIsFeedMenuOpen(false);
      setStreamTimedOut(false);
      setLoading(!streams[idx]?.isDirectHls);
      setIframeKey((k) => k + 1);
    },
    [streams]
  );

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
      onClick={() => setIsFeedMenuOpen(false)}
    >
      <div className="relative flex-1 min-h-0 w-full bg-black overflow-hidden flex items-center justify-center">
        {/* Floating iOS 27 Liquid Glass Back Button */}
        <button
          type="button"
          onClick={handleClose}
          aria-label="Back to Sports"
          title="Back"
          style={{
            top: 'max(10px, env(safe-area-inset-top, 10px))',
            left: 'max(10px, env(safe-area-inset-left, 10px))',
          }}
          className="absolute z-50 w-10 h-10 sm:h-11 sm:w-auto sm:px-4 rounded-2xl bg-white/[0.11] hover:bg-white/[0.2] active:scale-95 text-white border border-white/20 shadow-[0_8px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.22)] flex items-center justify-center gap-1.5 text-xs font-semibold transition-all cursor-pointer backdrop-blur-2xl shrink-0 whitespace-nowrap"
        >
          <ArrowLeft size={16} />
          <span className="hidden sm:inline">Back</span>
        </button>

        {/* Top-Right Server Selector ONLY when external iframe backup server is active */}
        {!resolvingList && !isDirectHls && streams.length > 0 && (
          <div
            className="absolute z-50"
            style={{
              top: 'max(10px, env(safe-area-inset-top, 10px))',
              right: 'max(12px, env(safe-area-inset-right, 12px))',
            }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsFeedMenuOpen((prev) => !prev);
              }}
              aria-label="Select Server"
              className="min-h-[40px] sm:min-h-[44px] px-3 sm:px-4 rounded-2xl bg-white/[0.11] hover:bg-white/[0.2] border border-white/20 shadow-[0_8px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.22)] text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 backdrop-blur-2xl transition cursor-pointer shrink-0 whitespace-nowrap active:scale-95"
            >
              <Server size={14} />
              <span>Server {selectedStreamIndex + 1}</span>
              <ChevronDown
                size={14}
                className={`transition-transform ${isFeedMenuOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {isFeedMenuOpen && (
              <div
                className="absolute top-[calc(100%+8px)] right-0 w-64 max-w-[calc(100vw-24px)] max-h-[70vh] overflow-y-auto no-scrollbar rounded-2xl bg-[#0c0c12]/90 backdrop-blur-3xl border border-white/20 p-1.5 shadow-[0_24px_64px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.16)] z-50"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/60 border-b border-white/10 mb-1">
                  Servers ({streams.length})
                </div>
                {streams.map((s, idx) => {
                  const isSelected = selectedStreamIndex === idx;
                  return (
                    <button
                      key={s.id || idx}
                      type="button"
                      data-server={String(idx + 1)}
                      onClick={() => handleSelectServerById(String(idx + 1))}
                      className={`w-full min-h-[40px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                        isSelected ? 'bg-white text-black font-semibold' : 'text-white hover:bg-white/15'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-semibold truncate">
                          Server {idx + 1}
                        </div>
                        <div className={`text-[10px] truncate ${isSelected ? 'text-black/70' : 'text-white/55'}`}>
                          {s.isDirectHls
                            ? `${s.hd ? '1080p HD' : '720p HD'} • Custom Player`
                            : `${s.hd ? 'HD' : 'SD'} • Backup Player`}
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

        {/* Resolving initial sports streams list */}
        {resolvingList ? (
          <div className="w-full h-full flex flex-col items-center justify-center bg-black gap-3 text-white p-4">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-white/[0.12] backdrop-blur-2xl border border-white/25 shadow-[0_14px_40px_rgba(0,0,0,0.65),inset_0_1px_1px_rgba(255,255,255,0.28)] flex items-center justify-center">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border-[2.5px] border-white/25 border-t-white animate-spin" />
            </div>
            <span className="text-xs sm:text-sm font-medium text-white/80 tracking-wide">
              Loading live stream...
            </span>
          </div>
        ) : isDirectHls ? (
          <CustomHlsPlayer
            tmdbId={`sport-${match.id}`}
            title={match.title}
            mediaType="movie"
            preResolvedSources={customPreResolvedSources}
            isLiveStream={!isVodMatch}
            leftClearanceClass="pl-[62px] sm:pl-[104px]"
            rightClearanceClass="pr-3 sm:pr-5"
            serverOptions={playerServerOptions}
            activeServerId={String(selectedStreamIndex + 1)}
            onServerSelect={handleSelectServerById}
            onStreamReady={() => {
              setLoading(false);
              setStreamTimedOut(false);
            }}
          />
        ) : (
          <div className="relative w-full h-full bg-black flex items-center justify-center">
            {loading && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/90 gap-3 text-white pointer-events-none p-4">
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-white/[0.12] backdrop-blur-2xl border border-white/25 shadow-[0_14px_40px_rgba(0,0,0,0.65),inset_0_1px_1px_rgba(255,255,255,0.28)] flex items-center justify-center">
                  <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border-[2.5px] border-white/25 border-t-white animate-spin" />
                </div>
                <span className="text-xs sm:text-sm font-medium text-white/80 tracking-wide text-center">
                  Connecting Server {selectedStreamIndex + 1}...
                </span>
              </div>
            )}

            {streamTimedOut && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/90 backdrop-blur-2xl gap-4 text-white p-6 text-center">
                <div className="max-w-md rounded-3xl bg-[#0e0e16]/85 border border-white/20 p-6 space-y-4">
                  <p className="text-sm sm:text-base font-semibold text-white">
                    Server {selectedStreamIndex + 1} did not respond in time
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        failedIndicesRef.current = new Set();
                        setStreamTimedOut(false);
                        setLoading(true);
                        setIframeKey((k) => k + 1);
                      }}
                      className="min-h-[40px] px-4 py-2 rounded-2xl bg-white text-black hover:bg-white/90 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw size={13} />
                      <span>Retry Server</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        failedIndicesRef.current = new Set();
                        setBypassProxy((prev) => !prev);
                        setStreamTimedOut(false);
                        setLoading(true);
                        setIframeKey((k) => k + 1);
                      }}
                      className="min-h-[40px] px-4 py-2 rounded-2xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold cursor-pointer border border-white/20"
                    >
                      {bypassProxy ? 'Use Proxy Mode' : 'Try Direct Mode'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {cleanEmbedUrl ? (
              <iframe
                ref={iframeRef}
                key={`sports-player-${selectedStreamIndex}-${iframeKey}-${bypassProxy ? 'direct' : 'proxy'}`}
                src={cleanEmbedUrl}
                title={`${match.title} - Server ${selectedStreamIndex + 1}`}
                className="w-full h-full border-0 block bg-black"
                style={{
                  width: '100%',
                  height: '100%',
                  border: 0,
                  outline: 'none',
                  display: 'block',
                }}
                onLoad={() => {
                  setLoading(false);
                  setStreamTimedOut(false);
                }}
                onError={() => advanceToNextServer()}
                allowFullScreen
                scrolling="no"
                referrerPolicy="no-referrer-when-downgrade"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share"
              />
            ) : (
              <div className="flex flex-col items-center justify-center h-full text-neutral-400 gap-2 p-6 text-center">
                <p className="text-base font-bold text-white">Stream is preparing to broadcast live.</p>
                <p className="text-xs text-neutral-500">{timeInfo.countdown}</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};

export default SportStreamModal;
