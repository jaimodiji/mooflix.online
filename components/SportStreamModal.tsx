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
  customSources?: StreamSourceOption[];
}

const PROXIED_SPORTS_HOSTS = [
  'ondemand.st',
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
    !String(match.id).startsWith('vod-') &&
    !String(match.id).startsWith('iptv-')
  ) {
    return String(match.id).trim();
  }
  return '';
}

function isCustomPlayableUrl(url: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  const lower = trimmed.toLowerCase();
  let decoded = lower;
  try {
    decoded = decodeURIComponent(lower);
  } catch {}
  if (lower.includes('messi.damitv.st/c/') || decoded.includes('messi.damitv.st/c/')) {
    return false;
  }
  if (lower.startsWith('/api/stream-proxy')) return true;
  try {
    const parsed = new URL(trimmed, 'https://mooflix.online');
    const path = parsed.pathname.toLowerCase();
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
      let hlsFallbackEmbedUrl = '';

      const alreadyHasDirectFeeds = (baseSources || []).some((s) =>
        isCustomPlayableUrl((s.embedUrl || '').trim())
      );
      const candidateEmbeds = Array.from(
        new Set(
          (baseSources || [])
            .map((s) => (s.embedUrl || '').trim())
            .filter((u) => /^https?:\/\//i.test(u) && !isCustomPlayableUrl(u))
        )
      ).slice(0, 6);
      const channelHints = Array.from(
        new Set(
          (baseSources || [])
            .map((s) => (s.serverName || '').trim())
            .filter((name) => Boolean(name) && !/^server\s*\d+$/i.test(name))
        )
      ).slice(0, 6);
      const isChannelEntry =
        String(match.id || '').startsWith('channel-') ||
        Boolean(match.rawOnDemandStream?.always_live) ||
        String(match.league || '').toLowerCase().includes('24/7');

      if (!alreadyHasDirectFeeds && (ondemandId || candidateEmbeds.length > 0 || isChannelEntry)) {
        try {
          const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const timer = controller ? setTimeout(() => controller.abort(), 5800) : null;
          const params = new URLSearchParams();
          if (ondemandId) params.set('id', ondemandId);
          if (match.title) params.set('title', match.title);
          if (isChannelEntry) params.set('isChannel', '1');
          if (candidateEmbeds.length > 0) params.set('embeds', JSON.stringify(candidateEmbeds));
          if (channelHints.length > 0) params.set('channels', JSON.stringify(channelHints));

          const res = await fetch(`/api/sports-hls?${params.toString()}`, {
            signal: controller?.signal,
          });
          if (timer) clearTimeout(timer);
          if (res.ok) {
            const data = await res.json();
            if (typeof data?.fallbackEmbedUrl === 'string' && data.fallbackEmbedUrl.trim().startsWith('http')) {
              hlsFallbackEmbedUrl = data.fallbackEmbedUrl.trim();
            }
            if (Array.isArray(data?.streams) && data.streams.length > 0) {
              hlsServers = data.streams.map((hs: any, i: number) => ({
                id: hs.id || `sports-hls-${i + 1}`,
                streamNo: i + 1,
                language: 'English',
                hd: hs.hd !== false,
                embedUrl: String(hs.url || ''),
                source: 'Server 1',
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

      if (
        hlsFallbackEmbedUrl &&
        !isCustomPlayableUrl(hlsFallbackEmbedUrl) &&
        !iframeBaseServers.some((s) => (s.embedUrl || '').trim() === hlsFallbackEmbedUrl)
      ) {
        iframeBaseServers.push({
          id: `hls-fallback-embed-${iframeBaseServers.length + 1}`,
          streamNo: iframeBaseServers.length + 1,
          language: 'English',
          hd: true,
          embedUrl: hlsFallbackEmbedUrl,
          source: 'Backup Embed',
          serverName: 'Backup Embed Player',
          isDirectHls: false,
        });
      }

      // Collect all deduplicated custom-playable feeds into ONE Server 1 (Custom Player)
      const seenDirectUrls = new Set<string>();
      const allDirectFeeds: StreamSourceOption[] = [];
      [...hlsServers, ...directBaseServers].forEach((entry, idx) => {
        const key = (entry.embedUrl || '').trim();
        if (!key || seenDirectUrls.has(key)) return;
        seenDirectUrls.add(key);
        allDirectFeeds.push({
          id: entry.id || `sport-custom-${idx + 1}`,
          label: entry.serverName || `Live HD ${idx + 1}`,
          quality: entry.hd ? '1080p' : '720p',
          streamType: inferCustomStreamType(key),
          url: key,
        });
      });

      const merged: UnifiedSportServer[] = [];
      if (allDirectFeeds.length > 0) {
        merged.push({
          id: 'custom-server-1',
          streamNo: 1,
          language: 'English',
          hd: true,
          embedUrl: allDirectFeeds[0].url,
          source: 'Server 1',
          serverName: 'Custom Player',
          isDirectHls: true,
          customSources: allDirectFeeds,
        });
      }

      const seenEmbedUrls = new Set<string>();
      iframeBaseServers.forEach((entry) => {
        const key = (entry.embedUrl || '').trim();
        if (!key || seenEmbedUrls.has(key)) return;
        seenEmbedUrls.add(key);
        const serverNum = (allDirectFeeds.length > 0 ? merged.length : merged.length + 1) + 1;
        const cleanLabel =
          entry.serverName && !/^server\s*\d+$/i.test(entry.serverName.trim())
            ? entry.serverName.trim()
            : 'External Player';
        merged.push({
          ...entry,
          streamNo: serverNum,
          source: `Server ${serverNum}`,
          serverName: cleanLabel,
          isDirectHls: false,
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

  // Watchdog only for external iframe backup servers (more patient on slow networks)
  useEffect(() => {
    if (!loading || isDirectHls || resolvingList || streams.length === 0) return;
    const conn = (navigator as any)?.connection || (navigator as any)?.mozConnection || (navigator as any)?.webkitConnection;
    const et = String(conn?.effectiveType || '').toLowerCase();
    const dl = Number(conn?.downlink || 0);
    const rt = Number(conn?.rtt || 0);
    const isSlowNet =
      Boolean(conn?.saveData) ||
      et === 'slow-2g' ||
      et === '2g' ||
      et === '3g' ||
      (dl > 0 && dl < 1.8) ||
      rt >= 250;
    const timeoutId = setTimeout(() => {
      advanceToNextServer();
    }, isSlowNet ? 24000 : 14000);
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
        name: s.source || `Server ${s.streamNo || idx + 1}`,
        tag: s.isDirectHls
          ? `${s.hd ? '1080p HD' : '720p HD'} • Custom Player`
          : `${s.hd ? 'HD' : 'SD'} • ${s.serverName || 'External Player'}`,
      })),
    [streams]
  );

  const customPreResolvedSources = useMemo<StreamSourceOption[]>(() => {
    if (!isDirectHls || !currentStream?.embedUrl) return [];
    if (Array.isArray(currentStream.customSources) && currentStream.customSources.length > 0) {
      return currentStream.customSources;
    }
    return [
      {
        id: currentStream.id || `sport-${selectedStreamIndex + 1}`,
        label: currentStream.serverName || currentStream.source || `Server ${selectedStreamIndex + 1}`,
        quality: currentStream.hd ? '1080p' : '720p',
        streamType: inferCustomStreamType(currentStream.embedUrl),
        url: currentStream.embedUrl,
      },
    ];
  }, [isDirectHls, currentStream, selectedStreamIndex]);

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
        {/* Floating Compact Borderless Back Button */}
        <button
          type="button"
          onClick={handleClose}
          aria-label="Back to Sports & Live TV"
          title="Back"
          style={{
            top: 'max(8px, env(safe-area-inset-top, 8px))',
            left: 'max(8px, env(safe-area-inset-left, 8px))',
          }}
          className="absolute z-50 w-8 h-8 sm:h-8 sm:w-auto sm:px-2.5 rounded-lg bg-transparent hover:bg-white/15 active:scale-95 text-white flex items-center justify-center gap-1.5 text-[11px] sm:text-xs font-medium transition cursor-pointer shrink-0 whitespace-nowrap drop-shadow"
        >
          <ArrowLeft size={16} />
          <span className="hidden sm:inline">Back</span>
        </button>

        {/* Top-Right Server Selector ONLY when external iframe backup server is active */}
        {!resolvingList && !isDirectHls && streams.length > 0 && (
          <div
            className="absolute z-50"
            style={{
              top: 'max(8px, env(safe-area-inset-top, 8px))',
              right: 'max(10px, env(safe-area-inset-right, 10px))',
            }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsFeedMenuOpen((prev) => !prev);
              }}
              aria-label="Select Server"
              className="h-8 px-2.5 rounded-lg bg-black/40 hover:bg-white/15 text-white text-[11px] sm:text-xs font-medium flex items-center gap-1 backdrop-blur-md transition cursor-pointer shrink-0 whitespace-nowrap active:scale-95 drop-shadow"
            >
              <Server size={13} />
              <span>{currentStream?.source || `Server ${selectedStreamIndex + 1}`}</span>
              <ChevronDown
                size={12}
                className={`transition-transform ${isFeedMenuOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {isFeedMenuOpen && (
              <div
                className="absolute top-[calc(100%+6px)] right-0 w-56 max-w-[calc(100vw-24px)] max-h-[65vh] overflow-y-auto no-scrollbar rounded-xl bg-[#0d0d14]/92 backdrop-blur-2xl border border-white/10 p-1.5 shadow-2xl z-50"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/55 mb-1">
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
                      className={`w-full min-h-[34px] px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                        isSelected ? 'bg-white text-black font-semibold' : 'text-white hover:bg-white/15'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">
                          {s.source || `Server ${idx + 1}`}
                        </div>
                        <div className={`text-[10px] truncate ${isSelected ? 'text-black/70' : 'text-white/55'}`}>
                          {s.isDirectHls
                            ? `${s.hd ? '1080p HD' : '720p HD'} • Custom Player`
                            : `${s.hd ? 'HD' : 'SD'} • ${s.serverName || 'External Player'}`}
                        </div>
                      </div>
                      {isSelected && <Check size={13} className="shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Resolving initial sports streams list */}
        {resolvingList ? (
          <div className="w-full h-full flex flex-col items-center justify-center bg-black gap-2.5 text-white p-4">
            <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full border-[2.5px] border-white/25 border-t-white animate-spin" />
            <span className="text-xs font-medium text-white/80 tracking-wide">
              Loading live stream...
            </span>
          </div>
        ) : isDirectHls ? (
          <CustomHlsPlayer
            key={`sport-custom-${selectedStreamIndex}-${currentStream?.id || ''}`}
            tmdbId={`sport-${match.id}`}
            title={match.title}
            mediaType="movie"
            preResolvedSources={customPreResolvedSources}
            isLiveStream={!isVodMatch}
            leftClearanceClass="pl-[46px] sm:pl-[82px]"
            rightClearanceClass="pr-3 sm:pr-5"
            serverOptions={playerServerOptions}
            activeServerId={String(selectedStreamIndex + 1)}
            onServerSelect={handleSelectServerById}
            onStreamReady={() => {
              setLoading(false);
              setStreamTimedOut(false);
            }}
            onStreamUnavailable={() => {
              advanceToNextServer();
            }}
          />
        ) : (
          <div className="relative w-full h-full bg-black flex items-center justify-center">
            {loading && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/90 gap-2.5 text-white pointer-events-none p-4">
                <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full border-[2.5px] border-white/25 border-t-white animate-spin" />
                <span className="text-xs font-medium text-white/80 tracking-wide text-center">
                  Connecting {currentStream?.source || `Server ${selectedStreamIndex + 1}`}...
                </span>
              </div>
            )}

            {streamTimedOut && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/90 backdrop-blur-xl gap-4 text-white p-6 text-center">
                <div className="max-w-md rounded-2xl bg-[#101018]/90 p-5 sm:p-6 space-y-4 shadow-2xl">
                  <p className="text-sm sm:text-base font-semibold text-white">
                    {currentStream?.source || `Server ${selectedStreamIndex + 1}`} did not respond in time
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        failedIndicesRef.current = new Set();
                        setStreamTimedOut(false);
                        setLoading(true);
                        setIframeKey((k) => k + 1);
                      }}
                      className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-white text-black hover:bg-white/90 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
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
                      className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-white/12 hover:bg-white/22 text-white text-xs font-semibold cursor-pointer"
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
                  try {
                    const iframe = iframeRef.current;
                    const doc = iframe?.contentDocument;
                    const href = iframe?.contentWindow?.location?.href || '';
                    if (doc && href && href !== 'about:blank') {
                      const title = (doc.title || '').toLowerCase();
                      const isHomeFallback = Boolean(
                        doc.querySelector('[data-mooflix-player="true"]') ||
                        (doc.getElementById('root') &&
                          (title.includes('mooflix') ||
                            doc.querySelector(
                              'meta[name="application-name"][content*="mooflix" i], meta[property="og:site_name"][content*="mooflix" i], script[src*="/assets/index-"]'
                            )))
                      );
                      if (isHomeFallback) {
                        if (shouldCleanProxy && !bypassProxy) {
                          setBypassProxy(true);
                          setLoading(true);
                          setStreamTimedOut(false);
                          setIframeKey((k) => k + 1);
                          return;
                        }
                        advanceToNextServer();
                        return;
                      }
                    }
                  } catch {
                    // Cross-origin iframe means an external player loaded normally
                  }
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
