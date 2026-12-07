import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import Hls from 'hls.js';
import {
  ArrowLeft,
  Tv,
  RefreshCw,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
} from 'lucide-react';
import {
  APIMatch,
  StreamSource,
  fetchAllStreamsForMatch,
  formatMatchTime,
} from '../services/sportsService';
import { bindFullscreenLandscapeLock } from '../utils/playerUtils';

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
  if (match.id && !String(match.id).startsWith('channel-') && !String(match.id).startsWith('vod-')) {
    return String(match.id).trim();
  }
  return '';
}

export const SportStreamModal: React.FC<SportStreamModalProps> = ({
  match,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [streams, setStreams] = useState<UnifiedSportServer[]>([]);
  const [selectedStreamIndex, setSelectedStreamIndex] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [iframeKey, setIframeKey] = useState<number>(0);
  const [isFeedMenuOpen, setIsFeedMenuOpen] = useState<boolean>(false);
  const [bypassProxy, setBypassProxy] = useState<boolean>(false);
  const [streamTimedOut, setStreamTimedOut] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [needsUnmuteTap, setNeedsUnmuteTap] = useState<boolean>(false);

  const failedIndicesRef = useRef<Set<number>>(new Set());
  const hadHlsPlaybackRef = useRef<boolean>(false);

  const ppv = match.rawPpvStream;
  const timeInfo = formatMatchTime(match.date, ppv?.starts_at);

  useEffect(() => {
    document.body.classList.add('player-active');
    return () => {
      document.body.classList.remove('player-active');
    };
  }, []);

  // Load iframe sources + direct HLS extraction in parallel
  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setStreamTimedOut(false);
    setBypassProxy(false);
    failedIndicesRef.current = new Set();
    hadHlsPlaybackRef.current = false;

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
                serverName: hs.label || `Server ${i + 1}`,
                isDirectHls: true,
              }));
            }
          }
        } catch {}
      }

      if (!isMounted) return;

      const combined: UnifiedSportServer[] = [
        ...hlsServers,
        ...(baseSources as UnifiedSportServer[]),
      ].map((s, idx) => ({
        ...s,
        streamNo: idx + 1,
        source: `Server ${idx + 1}`,
        serverName: s.isDirectHls ? `Server ${idx + 1} • Live HD` : `Server ${idx + 1}`,
      }));

      setStreams(combined);
      setSelectedStreamIndex(0);
      if (combined.length === 0) {
        setLoading(false);
      }
    }

    loadStreams();

    return () => {
      isMounted = false;
    };
  }, [match]);

  const advanceToNextServer = useCallback(() => {
    if (streams.length === 0) {
      setLoading(false);
      setStreamTimedOut(true);
      return;
    }

    failedIndicesRef.current.add(selectedStreamIndex);
    const nextIdx = streams.findIndex((_, idx) => !failedIndicesRef.current.has(idx));

    if (nextIdx !== -1) {
      hadHlsPlaybackRef.current = false;
      setSelectedStreamIndex(nextIdx);
      setLoading(true);
      setStreamTimedOut(false);
      setIframeKey((k) => k + 1);
      return;
    }

    setLoading(false);
    setStreamTimedOut(true);
  }, [streams, selectedStreamIndex]);

  const currentStream = streams[selectedStreamIndex] || streams[0];
  const isDirectHls = Boolean(currentStream?.isDirectHls && currentStream?.embedUrl);

  // Attach native HLS player for direct sports streams
  useEffect(() => {
    if (!isDirectHls || !currentStream?.embedUrl) {
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {}
        hlsRef.current = null;
      }
      return;
    }

    const videoEl = videoRef.current;
    if (!videoEl) return;

    let cancelled = false;
    hadHlsPlaybackRef.current = false;
    setLoading(true);
    setStreamTimedOut(false);
    setNeedsUnmuteTap(false);

    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {}
      hlsRef.current = null;
    }

    const startPlay = () => {
      if (cancelled || !videoEl) return;
      videoEl.muted = false;
      const playPromise = videoEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          if (cancelled) return;
          videoEl.muted = true;
          setIsMuted(true);
          setNeedsUnmuteTap(true);
          videoEl.play().catch(() => {});
        });
      }
    };

    const src = currentStream.embedUrl;
    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 30,
        maxBufferLength: 24,
        maxMaxBufferLength: 45,
        manifestLoadingTimeOut: 9000,
        fragLoadingTimeOut: 12000,
        fragLoadingMaxRetry: 4,
        levelLoadingMaxRetry: 4,
      });
      hlsRef.current = hls;

      let netRecoverCount = 0;
      let mediaRecoverCount = 0;

      hls.loadSource(src);
      hls.attachMedia(videoEl);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;
        startPlay();
      });

      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        if (cancelled) return;
        hadHlsPlaybackRef.current = true;
        setLoading(false);
        setStreamTimedOut(false);
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (cancelled || !data?.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netRecoverCount < 3) {
          netRecoverCount += 1;
          try {
            hls.startLoad();
            return;
          } catch {}
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoverCount < 3) {
          mediaRecoverCount += 1;
          try {
            hls.recoverMediaError();
            return;
          } catch {}
        }
        if (!hadHlsPlaybackRef.current) {
          advanceToNextServer();
        }
      });
    } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      videoEl.src = src;
      startPlay();
    } else {
      advanceToNextServer();
    }

    const onCanPlay = () => {
      if (cancelled) return;
      hadHlsPlaybackRef.current = true;
      setLoading(false);
      setStreamTimedOut(false);
    };
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onVolume = () => {
      setIsMuted(videoEl.muted || videoEl.volume === 0);
      if (!videoEl.muted && videoEl.volume > 0) setNeedsUnmuteTap(false);
    };

    videoEl.addEventListener('canplay', onCanPlay);
    videoEl.addEventListener('playing', onCanPlay);
    videoEl.addEventListener('play', onPlay);
    videoEl.addEventListener('pause', onPause);
    videoEl.addEventListener('volumechange', onVolume);

    return () => {
      cancelled = true;
      videoEl.removeEventListener('canplay', onCanPlay);
      videoEl.removeEventListener('playing', onCanPlay);
      videoEl.removeEventListener('play', onPlay);
      videoEl.removeEventListener('pause', onPause);
      videoEl.removeEventListener('volumechange', onVolume);
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {}
        hlsRef.current = null;
      }
      try {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoEl.load();
      } catch {}
    };
  }, [isDirectHls, currentStream?.embedUrl, iframeKey, advanceToNextServer]);

  // Watchdog so slow connections do not hang forever while avoiding premature server cycling
  useEffect(() => {
    if (!loading || streams.length === 0) return;
    const timeoutId = setTimeout(() => {
      if (hadHlsPlaybackRef.current) {
        setLoading(false);
        return;
      }
      advanceToNextServer();
    }, 14000);
    return () => clearTimeout(timeoutId);
  }, [loading, streams.length, selectedStreamIndex, iframeKey, bypassProxy, advanceToNextServer]);

  const handleClose = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {}
      hlsRef.current = null;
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

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Listen for clean-stream proxy failover messages
  useEffect(() => {
    const handleStreamMessage = (event: MessageEvent) => {
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (data && data.type === 'MOOFLIX_SPORTS_ERROR') {
          advanceToNextServer();
        }
      } catch {}
    };
    window.addEventListener('message', handleStreamMessage);
    return () => window.removeEventListener('message', handleStreamMessage);
  }, [advanceToNextServer]);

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

  // ondemand.st embed & player pages trigger anti-proxy location checks inside clean-stream,
  // so keep direct embed for ondemand.st fallbacks while using clean-stream for third-party hosts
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

  const togglePlayPause = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    if (!v.muted && v.volume === 0) v.volume = 1;
    setIsMuted(v.muted);
    setNeedsUnmuteTap(false);
  };

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      await el.requestFullscreen?.().catch(() => {});
    } else {
      await document.exitFullscreen?.().catch(() => {});
    }
  };

  const modalContent = (
    <div
      ref={containerRef}
      data-mooflix-player="true"
      className="fixed inset-0 z-[999999] w-full bg-black overflow-hidden flex flex-col items-center justify-between select-none"
      style={{
        backgroundColor: '#000000',
        color: '#ffffff',
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
      }}
      onClick={() => setIsFeedMenuOpen(false)}
    >
      {/* Top Bar: Back & Server Only */}
      <div
        className="w-full z-40 flex items-center justify-between pointer-events-none transition-all duration-200 shrink-0 border-b border-white/10"
        style={{
          padding: 'max(8px, env(safe-area-inset-top, 8px)) max(8px, env(safe-area-inset-right, 8px)) 8px max(8px, env(safe-area-inset-left, 8px))',
          background: 'linear-gradient(180deg, rgba(0,0,0,0.95) 0%, rgba(10,10,14,0.85) 100%)',
        }}
      >
        <div className="flex items-center pointer-events-auto">
          <button
            type="button"
            onClick={handleClose}
            aria-label="Back to Sports"
            className="px-2.5 py-1.5 rounded-lg bg-black/60 hover:bg-white/20 active:scale-95 text-white border border-white/20 flex items-center justify-center gap-1.5 text-xs font-bold transition-all cursor-pointer backdrop-blur-md shadow-md shrink-0"
          >
            <ArrowLeft size={15} />
            <span>Back</span>
          </button>
        </div>

        {/* Right: Server Switcher */}
        <div className="flex items-center pointer-events-auto shrink-0">
          {streams.length > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsFeedMenuOpen((prev) => !prev);
                }}
                className="cursor-pointer flex items-center gap-1 text-white rounded-lg font-bold transition-all shadow-md active:scale-95"
                style={{
                  backgroundColor: '#e50914',
                  border: '1px solid rgba(255, 255, 255, 0.2)',
                  padding: '5px 8px',
                  fontSize: 'clamp(10px, 1.8vw, 12px)',
                  boxShadow: '0 4px 12px rgba(229, 9, 20, 0.4)',
                  whiteSpace: 'nowrap',
                }}
              >
                <Tv size={12} />
                <span>Server {selectedStreamIndex + 1}</span>
                <span style={{ opacity: 0.9, fontWeight: 800 }}>
                  (S{selectedStreamIndex + 1})
                </span>
              </button>

              {isFeedMenuOpen && (
                <div
                  className="absolute top-[calc(100%+6px)] right-0 rounded-xl p-1.5 flex flex-col gap-1 z-50 shadow-2xl animate-in fade-in zoom-in-95 duration-150 max-h-[75vh] overflow-y-auto no-scrollbar"
                  style={{
                    backgroundColor: 'rgba(18, 18, 22, 0.97)',
                    backdropFilter: 'blur(16px)',
                    border: '1px solid rgba(255, 255, 255, 0.16)',
                    minWidth: 'clamp(180px, 55vw, 230px)',
                    boxShadow: '0 12px 35px rgba(0,0,0,0.95)',
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-neutral-400 border-b border-white/10 mb-0.5">
                    Select Server ({streams.length} Available • Fast HD)
                  </div>
                  {streams.map((s, idx) => {
                    const isSelected = selectedStreamIndex === idx;
                    return (
                      <button
                        key={s.id || idx}
                        type="button"
                        onClick={() => {
                          failedIndicesRef.current.delete(idx);
                          hadHlsPlaybackRef.current = false;
                          setSelectedStreamIndex(idx);
                          setIsFeedMenuOpen(false);
                          setStreamTimedOut(false);
                          setLoading(true);
                          setIframeKey((k) => k + 1);
                        }}
                        className="text-left rounded-lg cursor-pointer transition-all flex items-center justify-between p-2 font-medium"
                        style={{
                          backgroundColor: isSelected ? '#e50914' : 'transparent',
                          color: '#ffffff',
                          fontSize: '11px',
                          fontWeight: isSelected ? 700 : 500,
                          border: 'none',
                          outline: 'none',
                        }}
                      >
                        <div className="flex flex-col truncate pr-2">
                          <span className="font-bold truncate">
                            {s.isDirectHls ? `Server ${idx + 1} (Ad-Free HD)` : `Server ${idx + 1}`}
                          </span>
                          <span className="text-[9px] opacity-75">
                            {s.hd ? '1080p HD • Live Feed' : '720p HD • Live Feed'}
                          </span>
                        </div>
                        <span
                          className={`text-[9px] px-1.5 py-0.5 rounded font-mono font-bold shrink-0 ${
                            isSelected ? 'bg-black/30 text-white' : 'bg-white/10 text-neutral-300'
                          }`}
                        >
                          S{idx + 1}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Main Player Area */}
      <div className="relative w-full flex-1 flex items-center justify-center overflow-hidden bg-black">
        <div className="relative w-full aspect-video md:h-full md:aspect-auto max-h-full bg-black flex items-center justify-center">
          {loading && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black gap-2 text-white pointer-events-none p-4">
              <div className="w-8 h-8 sm:w-10 sm:h-10 border-3 border-white/20 border-t-[#e50914] rounded-full animate-spin" />
              <div className="text-xs sm:text-sm font-semibold tracking-wide text-neutral-300 flex items-center gap-1.5 text-center">
                <span>Connecting Server {selectedStreamIndex + 1}...</span>
                <span className="w-1.5 h-1.5 rounded-full bg-[#e50914] animate-ping" />
              </div>
            </div>
          )}

          {streamTimedOut && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/95 gap-3 text-white p-5 text-center">
              <p className="text-sm sm:text-base font-bold text-white">
                Server {selectedStreamIndex + 1} did not respond in time
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    failedIndicesRef.current = new Set();
                    hadHlsPlaybackRef.current = false;
                    setStreamTimedOut(false);
                    setLoading(true);
                    setIframeKey((k) => k + 1);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-[#e50914] hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw size={13} />
                  <span>Retry Server</span>
                </button>
                {!isDirectHls && (
                  <button
                    type="button"
                    onClick={() => {
                      failedIndicesRef.current = new Set();
                      setBypassProxy((prev) => !prev);
                      setStreamTimedOut(false);
                      setLoading(true);
                      setIframeKey((k) => k + 1);
                    }}
                    className="px-3.5 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold cursor-pointer border border-white/20"
                  >
                    {bypassProxy ? 'Use Proxy Mode' : 'Try Direct Mode'}
                  </button>
                )}
              </div>
            </div>
          )}

          {isDirectHls ? (
            <div className="relative w-full h-full bg-black flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                autoPlay
                className="w-full h-full object-contain bg-black"
                onClick={togglePlayPause}
              />

              {needsUnmuteTap && !loading && (
                <button
                  type="button"
                  onClick={toggleMute}
                  className="absolute top-3 left-3 z-30 px-3 py-1.5 rounded-lg bg-black/80 hover:bg-black text-white border border-white/25 text-xs font-bold flex items-center gap-1.5 cursor-pointer backdrop-blur-md"
                >
                  <VolumeX size={14} />
                  <span>Tap for Sound</span>
                </button>
              )}

              <div className="absolute bottom-0 inset-x-0 z-30 px-3 sm:px-5 py-2.5 bg-gradient-to-t from-black/90 via-black/50 to-transparent flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 sm:gap-3">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                    className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
                  >
                    {isPlaying ? <Pause size={15} /> : <Play size={15} />}
                  </button>
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={isMuted ? 'Unmute' : 'Mute'}
                    className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
                  >
                    {isMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                  </button>
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#e50914] text-white text-[10px] font-extrabold uppercase tracking-wider">
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                    LIVE
                  </span>
                </div>

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                  className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
                >
                  {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
                </button>
              </div>
            </div>
          ) : cleanEmbedUrl ? (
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
          ) : !loading && (
            <div className="flex flex-col items-center justify-center h-full text-neutral-400 gap-2 p-6 text-center">
              <p className="text-base font-bold text-white">Stream is preparing to broadcast live.</p>
              <p className="text-xs text-neutral-500">{timeInfo.countdown}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};

export default SportStreamModal;
