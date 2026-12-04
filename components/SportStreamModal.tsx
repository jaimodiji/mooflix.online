import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Tv,
  RefreshCw,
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

const PROXIED_SPORTS_HOSTS = [
  'bintv-sources',
  'taifood-blog',
  'modiplay',
  'ondemand.st',
  'damitv.st',
  'ppv.st',
  'ehgembxe.cfd',
  'shoewiki.click',
  'streamed.pk',
];

export const SportStreamModal: React.FC<SportStreamModalProps> = ({
  match,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const [streams, setStreams] = useState<StreamSource[]>([]);
  const [selectedStreamIndex, setSelectedStreamIndex] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [iframeKey, setIframeKey] = useState<number>(0);
  const [isFeedMenuOpen, setIsFeedMenuOpen] = useState<boolean>(false);
  const [bypassProxy, setBypassProxy] = useState<boolean>(false);
  const [streamTimedOut, setStreamTimedOut] = useState<boolean>(false);
  const failedIndicesRef = useRef<Set<number>>(new Set());

  const ppv = match.rawPpvStream;
  const timeInfo = formatMatchTime(match.date, ppv?.starts_at);

  // Keep player container clean while sports stream is active
  useEffect(() => {
    document.body.classList.add('player-active');
    return () => {
      document.body.classList.remove('player-active');
    };
  }, []);

  // Load streams for the match
  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setStreamTimedOut(false);
    setBypassProxy(false);
    failedIndicesRef.current = new Set();

    fetchAllStreamsForMatch(match).then((sources) => {
      if (!isMounted) return;
      const normalized = sources.map((s, idx) => ({
        ...s,
        streamNo: idx + 1,
        source: `Server ${idx + 1}`,
        serverName: `Server ${idx + 1}`,
      }));
      setStreams(normalized);
      setSelectedStreamIndex(0);
    });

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
      setSelectedStreamIndex(nextIdx);
      setLoading(true);
      setStreamTimedOut(false);
      setIframeKey((k) => k + 1);
      return;
    }

    setLoading(false);
    setStreamTimedOut(true);
  }, [streams, selectedStreamIndex]);

  // Fast 10s watchdog so mobile never hangs on "took too long to respond"
  useEffect(() => {
    if (!loading || streams.length === 0) return;
    const timeoutId = setTimeout(() => {
      advanceToNextServer();
    }, 10000);
    return () => clearTimeout(timeoutId);
  }, [loading, streams.length, selectedStreamIndex, iframeKey, bypassProxy, advanceToNextServer]);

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

  const currentStream = streams[selectedStreamIndex] || streams[0];
  let rawEmbedUrl = currentStream?.embedUrl || '';

  if (rawEmbedUrl.includes('/player/jw/?')) {
    rawEmbedUrl = rawEmbedUrl.replace('/player/jw/?', '/player/hls/?v=542&');
  }

  // Route sports embed hosts through /api/clean-stream by default so mobile carriers/ISPs
  // that block .st / .cfd domains never trigger "took too long to respond"
  const shouldCleanProxy = (() => {
    if (bypassProxy || !rawEmbedUrl || !rawEmbedUrl.startsWith('http')) return false;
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
                          <span className="font-bold truncate">Server {idx + 1}</span>
                          <span className="text-[9px] opacity-75">{s.hd ? '1080p HD • Live Feed' : '720p HD • Live Feed'}</span>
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
                    setStreamTimedOut(false);
                    setLoading(true);
                    setIframeKey((k) => k + 1);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-[#e50914] hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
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
                  className="px-3.5 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold cursor-pointer border border-white/20"
                >
                  {bypassProxy ? 'Use Proxy Mode' : 'Try Direct Mode'}
                </button>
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
