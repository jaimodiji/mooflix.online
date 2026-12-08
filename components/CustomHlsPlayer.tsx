import React, { useEffect, useRef, useState, useCallback } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Captions,
  SlidersHorizontal,
  Gauge,
  ListVideo,
  Check,
  X,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Server,
  AudioLines,
  Layers,
  PictureInPicture2,
  Ratio,
  Crop,
  MoveHorizontal,
  Loader2,
} from 'lucide-react';
import { Episode } from '../types';
import { fetchExtendedDetails, fetchEpisodes } from '../services/tmdbService';
import {
  findPreferredAudioIndex,
  orderSourcesByPreference,
  savePreferredAudio,
  savePreferredStreamProvider,
} from '../utils/playerUtils';

export interface PlayerServerOption {
  id: string;
  name: string;
  tag?: string;
}

export interface CustomHlsPlayerProps {
  tmdbId: string;
  imdbId?: string;
  title: string;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
  preResolvedSources?: StreamSourceOption[];
  isLiveStream?: boolean;
  leftClearanceClass?: string;
  rightClearanceClass?: string;
  serverOptions?: PlayerServerOption[];
  activeServerId?: string;
  onServerSelect?: (serverId: string) => void;
  onEpisodeSelect?: (season: number, episode: number) => void;
  onProgressUpdate?: (season: number, episode: number, progress: number) => void;
  onStreamReady?: () => void;
  onStreamUnavailable?: (message: string) => void;
}

interface QualityLevelOption {
  index: number; // -1 = Auto
  label: string;
  height: number;
}

interface AudioTrackOption {
  index: number;
  label: string;
  lang: string;
}

interface SubtitleTrackOption {
  id: string;
  label: string;
  srclang: string;
  source: 'hls' | 'external';
  hlsIndex?: number;
  url?: string;
}

interface SeasonOption {
  seasonNumber: number;
  name: string;
  episodeCount: number;
}

export interface StreamSourceOption {
  id?: string;
  label: string;
  quality?: string;
  streamType?: 'hls' | 'mp4';
  url: string;
}

function inferStreamType(src: StreamSourceOption): 'hls' | 'mp4' {
  if (src.streamType === 'mp4' || src.streamType === 'hls') return src.streamType;
  try {
    const u = new URL(src.url, 'https://mooflix.online');
    const inner = u.searchParams.get('url') || src.url;
    const pathname = new URL(inner, 'https://mooflix.online').pathname.toLowerCase();
    if (/\.(mp4|m4v|webm|mkv)$/i.test(pathname)) return 'mp4';
  } catch {}
  return 'hls';
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const RESUME_STORAGE_PREFIX = 'mooflix_resume_v1';
const SCALE_MODE_STORAGE_KEY = 'mooflix_player_scale_mode';

type VideoScaleMode = 'fit' | 'crop' | 'stretch';

const SCALE_MODE_ORDER: VideoScaleMode[] = ['fit', 'crop', 'stretch'];
const SCALE_MODE_META: Record<VideoScaleMode, { label: string; className: string }> = {
  fit: { label: 'Fit', className: 'object-contain' },
  crop: { label: 'Crop', className: 'object-cover' },
  stretch: { label: 'Stretch', className: 'object-fill' },
};

function formatClock(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const sec = Math.floor(totalSeconds);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function buildResumeKey(
  mediaType: 'movie' | 'tv',
  tmdbId: string,
  season: number,
  episode: number
): string {
  return mediaType === 'tv'
    ? `${RESUME_STORAGE_PREFIX}:tv:${tmdbId}:s${season}:e${episode}`
    : `${RESUME_STORAGE_PREFIX}:movie:${tmdbId}`;
}

function readSavedResumeTime(
  mediaType: 'movie' | 'tv',
  tmdbId: string,
  season: number,
  episode: number
): number {
  try {
    const raw = localStorage.getItem(buildResumeKey(mediaType, tmdbId, season, episode));
    if (!raw) return 0;
    const parsed = JSON.parse(raw);
    const t = Number(parsed?.currentTime || 0);
    const dur = Number(parsed?.duration || 0);
    if (t >= 5 && (!dur || t < dur * 0.96)) {
      return t;
    }
  } catch {}
  return 0;
}

function saveResumeTime(
  mediaType: 'movie' | 'tv',
  tmdbId: string,
  season: number,
  episode: number,
  currentTime: number,
  duration: number
) {
  if (!tmdbId || !Number.isFinite(currentTime) || currentTime < 3) return;
  try {
    const key = buildResumeKey(mediaType, tmdbId, season, episode);
    if (duration > 0 && currentTime >= duration * 0.97) {
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(
      key,
      JSON.stringify({
        currentTime: Math.floor(currentTime),
        duration: Math.floor(duration || 0),
        updatedAt: Date.now(),
      })
    );
  } catch {}
}

interface ThumbnailCue {
  start: number;
  end: number;
  url: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

function parseVttTimestamp(raw: string): number {
  const parts = raw.trim().split(':');
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + parseFloat(parts[2].replace(',', '.'));
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + parseFloat(parts[1].replace(',', '.'));
  }
  return parseFloat(raw.replace(',', '.')) || 0;
}

function resolveVttSpriteUrl(imgRef: string, vttUrl: string): string {
  const cleanImg = imgRef.trim();
  if (!cleanImg) return '';
  if (vttUrl.startsWith('/api/custom-player/proxy')) {
    try {
      const parsedProxy = new URL(vttUrl, 'https://mooflix.online');
      const upstreamVtt = parsedProxy.searchParams.get('url');
      const ref = parsedProxy.searchParams.get('ref') || 'none';
      if (upstreamVtt) {
        const absImg = new URL(cleanImg, upstreamVtt).toString();
        const nextParams = new URLSearchParams({ url: absImg, ref });
        return `/api/custom-player/proxy?${nextParams.toString()}`;
      }
    } catch {}
  }
  try {
    return new URL(cleanImg, vttUrl).toString();
  } catch {
    return cleanImg;
  }
}

function parseThumbnailsVtt(vttText: string, vttUrl: string): ThumbnailCue[] {
  const cues: ThumbnailCue[] = [];
  const blocks = vttText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;
    const [startRaw, endRaw] = lines[timeLineIdx].split('-->');
    const start = parseVttTimestamp(startRaw || '0');
    const end = parseVttTimestamp((endRaw || '0').trim().split(/\s+/)[0]);
    const payloadLine = lines[timeLineIdx + 1] || '';
    if (!payloadLine) continue;
    const [rawPath, hashPart] = payloadLine.split('#');
    const resolvedUrl = resolveVttSpriteUrl(rawPath, vttUrl);
    if (!resolvedUrl) continue;
    let x: number | undefined;
    let y: number | undefined;
    let w: number | undefined;
    let h: number | undefined;
    if (hashPart && hashPart.startsWith('xywh=')) {
      const nums = hashPart.slice(5).split(',').map((n) => Number(n));
      if (nums.length === 4 && nums.every((n) => Number.isFinite(n))) {
        [x, y, w, h] = nums;
      }
    }
    cues.push({ start, end, url: resolvedUrl, x, y, w, h });
  }
  return cues;
}

type ActiveMenu = 'none' | 'quality' | 'audio' | 'subtitles' | 'streams' | 'speed' | 'server';

export const CustomHlsPlayer: React.FC<CustomHlsPlayerProps> = ({
  tmdbId,
  imdbId,
  title,
  mediaType,
  season = 1,
  episode = 1,
  preResolvedSources,
  isLiveStream = false,
  leftClearanceClass = 'pl-3 sm:pl-5',
  rightClearanceClass = 'pr-3 sm:pr-5',
  serverOptions,
  activeServerId = '1',
  onServerSelect,
  onEpisodeSelect,
  onProgressUpdate,
  onStreamReady,
  onStreamUnavailable,
}) => {
  const hasPreResolvedSources = Array.isArray(preResolvedSources);
  const preResolvedKey = hasPreResolvedSources
    ? (preResolvedSources || []).map((s) => `${s.id || ''}:${s.url}`).join('|')
    : '';
  const activeServerLabel = serverOptions?.find((s) => s.id === activeServerId)?.name || 'Server 1';
  const playerRootRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);

  const [streamStatus, setStreamStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [retryCount, setRetryCount] = useState<number>(0);
  const [streamSources, setStreamSources] = useState<StreamSourceOption[]>([]);
  const [activeSourceIndex, setActiveSourceIndex] = useState<number>(0);
  const switchResumeTimeRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isBuffering, setIsBuffering] = useState<boolean>(true);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [bufferedPercent, setBufferedPercent] = useState<number>(0);
  const [volume, setVolume] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('mooflix_player_vol'));
      return Number.isFinite(saved) && saved > 0 && saved <= 1 ? saved : 1;
    } catch {
      return 1;
    }
  });
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isPipActive, setIsPipActive] = useState<boolean>(false);
  const [scaleMode, setScaleMode] = useState<VideoScaleMode>(() => {
    try {
      const saved = localStorage.getItem(SCALE_MODE_STORAGE_KEY) as VideoScaleMode | null;
      return saved && saved in SCALE_MODE_META ? saved : 'fit';
    } catch {
      return 'fit';
    }
  });
  const [creditsCountdown, setCreditsCountdown] = useState<number | null>(null);
  const autoSkipCancelledForEpRef = useRef<boolean>(false);

  // Overlays & popovers
  const [controlsVisible, setControlsVisible] = useState<boolean>(true);
  const [activeMenu, setActiveMenu] = useState<ActiveMenu>('none');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [skipFeedback, setSkipFeedback] = useState<'back' | 'forward' | null>(null);
  const [hoverSeek, setHoverSeek] = useState<{ leftPct: number; time: number } | null>(null);

  // Timeline hover preview thumbnails (VTT sprites or lazy captured frames)
  const [thumbnailsVttUrl, setThumbnailsVttUrl] = useState<string | null>(null);
  const [thumbnailCues, setThumbnailCues] = useState<ThumbnailCue[]>([]);
  const [previewThumbUrl, setPreviewThumbUrl] = useState<string | null>(null);

  // Quality / Audio / Subtitles
  const [qualityLevels, setQualityLevels] = useState<QualityLevelOption[]>([
    { index: -1, label: 'Auto', height: 0 },
  ]);
  const [selectedQualityIndex, setSelectedQualityIndex] = useState<number>(-1);
  const [autoActiveHeight, setAutoActiveHeight] = useState<number | null>(null);
  const [audioTracks, setAudioTracks] = useState<AudioTrackOption[]>([]);
  const [selectedAudioIndex, setSelectedAudioIndex] = useState<number>(0);
  const [subtitleTracks, setSubtitleTracks] = useState<SubtitleTrackOption[]>([]);
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string>('off');
  const [externalSubTracks, setExternalSubTracks] = useState<SubtitleTrackOption[]>([]);

  // TV Season & Episode Drawer
  const [isEpisodeDrawerOpen, setIsEpisodeDrawerOpen] = useState<boolean>(false);
  const [seasons, setSeasons] = useState<SeasonOption[]>([]);
  const [drawerSeason, setDrawerSeason] = useState<number>(season);
  const [drawerEpisodes, setDrawerEpisodes] = useState<Episode[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState<boolean>(false);

  const hideTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const skipTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | null }>({ time: 0, side: null });
  const restoredResumeRef = useRef<boolean>(false);
  const sourcesResolvedAtRef = useRef<number>(0);
  const lastRefreshAtRef = useRef<number>(0);
  const quickRefreshCountRef = useRef<number>(0);
  const hadPlaybackThisSessionRef = useRef<boolean>(false);
  const lastGoodTimeRef = useRef<number>(0);
  const fatalNetRetriesRef = useRef<number>(0);
  const fatalMediaRecoveriesRef = useRef<number>(0);
  const attachedAtRef = useRef<number>(0);
  const lastSavedClockRef = useRef<number>(0);
  const lastProgressReportRef = useRef<{ ts: number; pct: number }>({ ts: 0, pct: -1 });
  const isScrubbingRef = useRef<boolean>(false);
  const userExplicitMuteRef = useRef<boolean>(false);
  const userManualStreamPickRef = useRef<boolean>(false);
  const lastSameStreamRefreshRef = useRef<number>(0);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewHlsRef = useRef<Hls | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCacheRef = useRef<Map<number, string>>(new Map());
  const previewDebounceRef = useRef<number | null>(null);
  const previewInitUrlRef = useRef<string>('');
  const previewReadyRef = useRef<boolean>(false);
  const pendingPreviewBucketRef = useRef<number>(0);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2400);
  }, []);

  const scheduleControlsHide = useCallback(() => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (!isPlaying || activeMenu !== 'none' || isEpisodeDrawerOpen || isScrubbingRef.current) {
      return;
    }
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 3000);
  }, [isPlaying, activeMenu, isEpisodeDrawerOpen]);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    scheduleControlsHide();
  }, [scheduleControlsHide]);

  useEffect(() => {
    if (!isPlaying || activeMenu !== 'none' || isEpisodeDrawerOpen) {
      setControlsVisible(true);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    } else {
      scheduleControlsHide();
    }
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [isPlaying, activeMenu, isEpisodeDrawerOpen, scheduleControlsHide]);

  // Keep drawerSeason aligned with prop changes
  useEffect(() => {
    setDrawerSeason(season);
  }, [season]);

  // Sync fullscreen status
  useEffect(() => {
    const onFsChange = () => {
      const docAny = document as any;
      const fs = Boolean(
        document.fullscreenElement ||
          docAny.webkitFullscreenElement ||
          docAny.mozFullScreenElement
      );
      setIsFullscreen(fs);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  // Load TV seasons when Series is active
  useEffect(() => {
    if (isLiveStream || hasPreResolvedSources || mediaType !== 'tv' || !tmdbId) return;
    let alive = true;
    fetchExtendedDetails(tmdbId, 'series')
      .then((details) => {
        if (!alive) return;
        const list: SeasonOption[] = (details?.seasons || []).map((s) => ({
          seasonNumber: s.seasonNumber,
          name: s.name || `Season ${s.seasonNumber}`,
          episodeCount: s.episodeCount,
        }));
        if (list.length > 0) {
          setSeasons(list);
        } else {
          setSeasons([{ seasonNumber: season, name: `Season ${season}`, episodeCount: 0 }]);
        }
      })
      .catch(() => {
        if (alive) {
          setSeasons([{ seasonNumber: season, name: `Season ${season}`, episodeCount: 0 }]);
        }
      });
    return () => {
      alive = false;
    };
  }, [isLiveStream, hasPreResolvedSources, mediaType, tmdbId]);

  // Load episodes when TV drawer opens or selected drawerSeason changes
  useEffect(() => {
    if (isLiveStream || hasPreResolvedSources || mediaType !== 'tv' || !tmdbId || !isEpisodeDrawerOpen) return;
    let alive = true;
    setLoadingEpisodes(true);
    fetchEpisodes(tmdbId, drawerSeason)
      .then((eps) => {
        if (!alive) return;
        setDrawerEpisodes(eps || []);
        setLoadingEpisodes(false);
      })
      .catch(() => {
        if (alive) {
          setDrawerEpisodes([]);
          setLoadingEpisodes(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [isLiveStream, hasPreResolvedSources, mediaType, tmdbId, drawerSeason, isEpisodeDrawerOpen]);

  // Fetch external subtitles in parallel (non-blocking)
  useEffect(() => {
    if (isLiveStream || hasPreResolvedSources || !tmdbId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      type: mediaType,
      tmdbId: String(tmdbId),
    });
    if (imdbId && /^tt\d+$/i.test(imdbId)) {
      params.set('imdbId', imdbId);
    }
    if (mediaType === 'tv') {
      params.set('s', String(season));
      params.set('e', String(episode));
    }
    fetch(`/api/custom-player/subtitles?${params.toString()}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : { tracks: [] }))
      .then((data) => {
        if (Array.isArray(data?.tracks)) {
          setExternalSubTracks(
            data.tracks.map((t: any) => ({
              id: String(t.id),
              label: String(t.label || 'Subtitle'),
              srclang: String(t.srclang || 'en'),
              source: 'external' as const,
              url: String(t.url || ''),
            }))
          );
        }
      })
      .catch(() => {});

    return () => controller.abort();
  }, [isLiveStream, hasPreResolvedSources, tmdbId, mediaType, season, episode]);

  // Reset per-title refs only when title/episode/source list changes
  useEffect(() => {
    restoredResumeRef.current = false;
    switchResumeTimeRef.current = null;
    sourcesResolvedAtRef.current = 0;
    lastRefreshAtRef.current = 0;
    quickRefreshCountRef.current = 0;
    hadPlaybackThisSessionRef.current = false;
    lastGoodTimeRef.current = 0;
    userManualStreamPickRef.current = false;
    lastSameStreamRefreshRef.current = 0;
  }, [tmdbId, mediaType, season, episode, preResolvedKey]);

  // Resolve stream sources list once per title/episode/retry (or apply pre-resolved sports/direct sources)
  useEffect(() => {
    if (hasPreResolvedSources) {
      const list = (preResolvedSources || []).filter((s) => Boolean(s?.url));
      setErrorMsg('');
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      setBufferedPercent(0);
      setThumbnailsVttUrl(null);
      setThumbnailCues([]);

      if (list.length === 0) {
        setStreamSources([]);
        setActiveSourceIndex(0);
        setStreamStatus('error');
        setErrorMsg(`Content is unavailable on ${activeServerLabel} right now. Please switch to another server.`);
        setIsBuffering(false);
        return;
      }

      setStreamStatus('loading');
      setIsBuffering(true);
      sourcesResolvedAtRef.current = Date.now();
      setStreamSources(list);
      setActiveSourceIndex(0);
      return;
    }

    if (!tmdbId) {
      setStreamStatus('error');
      setErrorMsg('Stream ID missing for this title.');
      return;
    }

    const controller = new AbortController();
    let mounted = true;
    let retryTimer: number | null = null;

    setStreamStatus('loading');
    setErrorMsg('');
    setIsBuffering(true);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedPercent(0);
    setStreamSources([]);
    setActiveSourceIndex(0);
    setThumbnailsVttUrl(null);
    setThumbnailCues([]);

    const resolveSources = async (attempt = 0) => {
      try {
        const params = new URLSearchParams({
          type: mediaType,
          tmdbId: String(tmdbId),
        });
        if (imdbId && /^tt\d+$/i.test(imdbId)) {
          params.set('imdbId', imdbId);
        }
        if (mediaType === 'tv') {
          params.set('s', String(season));
          params.set('e', String(episode));
        }
        if (retryCount > 0 || attempt > 0) {
          params.set('r', `${retryCount}-${attempt}-${Date.now()}`);
        }

        const res = await fetch(`/api/custom-player/stream?${params.toString()}`, {
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!mounted) return;

        const sourcesList: StreamSourceOption[] = Array.isArray(data?.sources) && data.sources.length > 0
          ? data.sources
          : data?.streamUrl
            ? [{ id: data.provider || 'primary', label: 'Primary HD', url: data.streamUrl }]
            : [];

        if (!res.ok || !data?.available || sourcesList.length === 0) {
          if (attempt < 1) {
            retryTimer = window.setTimeout(() => {
              if (mounted) resolveSources(attempt + 1);
            }, 1200);
            return;
          }
          const msg = data?.error || 'Content is unavailable on Server 1 right now. Please switch to Server 2 or Server 3.';
          setStreamStatus('error');
          setErrorMsg(msg);
          setIsBuffering(false);
          onStreamUnavailable?.(msg);
          return;
        }

        const orderedSources = orderSourcesByPreference(sourcesList);
        sourcesResolvedAtRef.current = Date.now();
        setThumbnailsVttUrl(typeof data?.thumbnailsUrl === 'string' && data.thumbnailsUrl ? data.thumbnailsUrl : null);
        setStreamSources(orderedSources);
        setActiveSourceIndex(0);
      } catch (err: any) {
        if (err?.name === 'AbortError' || !mounted) return;
        if (attempt < 1) {
          retryTimer = window.setTimeout(() => {
            if (mounted) resolveSources(attempt + 1);
          }, 1200);
          return;
        }
        const msg = 'Could not connect to Server 1. Please switch to Server 2 or Server 3.';
        setStreamStatus('error');
        setErrorMsg(msg);
        setIsBuffering(false);
        onStreamUnavailable?.(msg);
      }
    };

    resolveSources(0);

    return () => {
      mounted = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      controller.abort();
      if (videoRef.current && !isLiveStream && !hasPreResolvedSources) {
        saveResumeTime(
          mediaType,
          tmdbId,
          season,
          episode,
          videoRef.current.currentTime || lastGoodTimeRef.current,
          videoRef.current.duration
        );
      }
    };
  }, [tmdbId, mediaType, season, episode, retryCount, hasPreResolvedSources, preResolvedKey, isLiveStream]);

  // Attach HLS or direct MP4 player whenever the active resolved source changes
  useEffect(() => {
    const activeSource = streamSources[activeSourceIndex];
    if (!activeSource?.url) return;

    let mounted = true;
    let settledReady = false;
    let watchdogTimer: number | null = null;
    let stallInterval: number | null = null;
    let directRetryTimer: number | null = null;
    let directRetryCount = 0;
    let didSwitchOnAuthError = false;
    let lastObservedTime = 0;
    let stallStartMs = 0;
    let didNudgeStall = false;
    const videoEl = videoRef.current;
    if (!videoEl) return;

    attachedAtRef.current = Date.now();
    fatalNetRetriesRef.current = 0;
    fatalMediaRecoveriesRef.current = 0;

    const clearWatchdog = () => {
      if (watchdogTimer !== null) {
        window.clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
    };

    const clearStallInterval = () => {
      if (stallInterval !== null) {
        window.clearInterval(stallInterval);
        stallInterval = null;
      }
    };

    const cleanupMediaListeners: Array<() => void> = [];

    const cleanupHls = () => {
      clearWatchdog();
      clearStallInterval();
      if (directRetryTimer !== null) {
        window.clearTimeout(directRetryTimer);
        directRetryTimer = null;
      }
      while (cleanupMediaListeners.length > 0) {
        const fn = cleanupMediaListeners.pop();
        try {
          fn?.();
        } catch {}
      }
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {}
        hlsRef.current = null;
      }
      if (videoRef.current) {
        try {
          videoRef.current.pause();
          videoRef.current.removeAttribute('src');
          videoRef.current.load();
        } catch {}
      }
    };

    cleanupHls();
    setStreamStatus('loading');
    setErrorMsg('');
    setIsBuffering(true);
    setQualityLevels([{ index: -1, label: 'Auto', height: 0 }]);
    setSelectedQualityIndex(-1);
    setAudioTracks([]);
    setSubtitleTracks([]);
    setSelectedSubtitleId('off');

    videoEl.volume = volume > 0 ? volume : 1;
    videoEl.muted = userExplicitMuteRef.current;
    setIsMuted(userExplicitMuteRef.current);
    videoEl.playbackRate = playbackRate;

    const attemptAutoplay = () => {
      const playPromise = videoEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: any) => {
          if (!mounted) return;
          if (err?.name === 'NotAllowedError') {
            // Never auto-mute the player; keep sound enabled and let user press Play
            videoEl.muted = userExplicitMuteRef.current;
            setIsMuted(userExplicitMuteRef.current);
            setIsPlaying(false);
            setIsBuffering(false);
            setControlsVisible(true);
            showToast('Tap Play to start with sound');
          }
        });
      }
    };

    const markReady = () => {
      if (!mounted || settledReady) return;
      settledReady = true;
      hadPlaybackThisSessionRef.current = true;
      clearWatchdog();
      setStreamStatus('ready');
      setIsBuffering(false);
      onStreamReady?.();
      if (switchResumeTimeRef.current !== null && switchResumeTimeRef.current > 1 && videoEl.readyState >= 1) {
        try {
          videoEl.currentTime = switchResumeTimeRef.current;
          lastGoodTimeRef.current = switchResumeTimeRef.current;
          switchResumeTimeRef.current = null;
          restoredResumeRef.current = true;
        } catch {}
      }
      attemptAutoplay();
    };

    let sameStreamRefreshInFlight = false;
    const tryRefreshSameStreamUrl = async (): Promise<boolean> => {
      if (hasPreResolvedSources) return false;
      if (!mounted || sameStreamRefreshInFlight) return false;
      const now = Date.now();
      if (now - lastSameStreamRefreshRef.current < 3 * 60 * 1000) return false;
      sameStreamRefreshInFlight = true;
      lastSameStreamRefreshRef.current = now;
      try {
        const params = new URLSearchParams({
          type: mediaType,
          tmdbId: String(tmdbId),
          r: `token-${now}`,
        });
        if (imdbId && /^tt\d+$/i.test(imdbId)) params.set('imdbId', imdbId);
        if (mediaType === 'tv') {
          params.set('s', String(season));
          params.set('e', String(episode));
        }
        const res = await fetch(`/api/custom-player/stream?${params.toString()}`);
        if (!res.ok || !mounted) return false;
        const data = await res.json().catch(() => ({}));
        const list: StreamSourceOption[] = Array.isArray(data?.sources) ? data.sources : [];
        const activeLabelLower = activeSource.label.trim().toLowerCase();
        const activeIdLower = String(activeSource.id || '').trim().toLowerCase();
        const matching = list.find(
          (s) =>
            (activeIdLower && String(s.id || '').trim().toLowerCase() === activeIdLower) ||
            (activeLabelLower && s.label.trim().toLowerCase() === activeLabelLower)
        );
        if (matching && matching.url && matching.url !== activeSource.url) {
          if (videoEl.currentTime > 2) {
            switchResumeTimeRef.current = videoEl.currentTime;
            lastGoodTimeRef.current = videoEl.currentTime;
          }
          setStreamSources((prev) =>
            prev.map((item, idx) => (idx === activeSourceIndex ? { ...item, url: matching.url } : item))
          );
          return true;
        }
      } catch {}
      finally {
        sameStreamRefreshInFlight = false;
      }
      return false;
    };

    const advanceOrFail = async (fallbackMsg: string, allowTokenRefresh = false) => {
      if (!mounted) return;
      clearWatchdog();
      if (videoEl.currentTime > 2) {
        switchResumeTimeRef.current = videoEl.currentTime;
        lastGoodTimeRef.current = videoEl.currentTime;
      } else if (lastGoodTimeRef.current > 2 && switchResumeTimeRef.current === null) {
        switchResumeTimeRef.current = lastGoodTimeRef.current;
      }

      const hadActivePlayback =
        settledReady || hadPlaybackThisSessionRef.current || (switchResumeTimeRef.current ?? 0) > 5;

      // Once playback has started OR user explicitly chose a specific stream (e.g. Nitro),
      // NEVER automatically jump to another stream or server behind the user's back.
      if (hadActivePlayback || userManualStreamPickRef.current) {
        if (allowTokenRefresh && (await tryRefreshSameStreamUrl())) {
          return;
        }
        setStreamStatus('error');
        setErrorMsg(
          userManualStreamPickRef.current
            ? `${activeSource.label} is unavailable for this title. Please choose another stream or switch to Server 2 or Server 3.`
            : fallbackMsg
        );
        setIsBuffering(false);
        return;
      }

      // Initial startup fallback only before playback has started and before manual selection
      if (activeSourceIndex + 1 < streamSources.length) {
        setActiveSourceIndex((idx) => idx + 1);
        return;
      }

      setStreamStatus('error');
      setErrorMsg(fallbackMsg);
      setIsBuffering(false);
      onStreamUnavailable?.(fallbackMsg);
    };

    // Guard only initial pre-playback startup against dead streams without touching active playback
    watchdogTimer = window.setTimeout(() => {
      if (!mounted || settledReady || hadPlaybackThisSessionRef.current) return;
      if (videoEl.readyState >= 2 || videoEl.currentTime > 0.5) {
        markReady();
        return;
      }
      advanceOrFail(`Stream timed out on ${activeServerLabel}. Please retry or switch to another server.`);
    }, 25000);

    // Gentle in-place stall recovery: nudges HLS loader without refreshing or shifting servers
    let lastNudgeAt = 0;
    stallInterval = window.setInterval(() => {
      if (!mounted || !settledReady) return;
      if (videoEl.paused || videoEl.ended) {
        stallStartMs = 0;
        didNudgeStall = false;
        lastObservedTime = videoEl.currentTime;
        return;
      }

      if (Math.abs(videoEl.currentTime - lastObservedTime) >= 0.15) {
        lastObservedTime = videoEl.currentTime;
        stallStartMs = 0;
        didNudgeStall = false;
        return;
      }

      if (videoEl.readyState >= 3) {
        stallStartMs = 0;
        didNudgeStall = false;
        return;
      }

      if (stallStartMs === 0) {
        stallStartMs = Date.now();
        return;
      }

      const now = Date.now();
      const stalledForMs = now - stallStartMs;
      if (stalledForMs >= 12000 && now - lastNudgeAt >= 15000) {
        lastNudgeAt = now;
        didNudgeStall = true;
        if (hlsRef.current) {
          try {
            hlsRef.current.startLoad(videoEl.currentTime);
          } catch {}
        } else {
          try {
            videoEl.play().catch(() => {});
          } catch {}
        }
      }
    }, 3000);

    const sourceKind = inferStreamType(activeSource);

    if (sourceKind === 'mp4') {
      const onDirectLoadedData = () => {
        if (!mounted) return;
        // Detect audio-only / unsupported codec (e.g., HEVC on Chrome) where videoWidth stays 0
        if (videoEl.videoWidth === 0 && videoEl.videoHeight === 0) {
          advanceOrFail('This stream format is unsupported on Server 1. Please switch to Server 2 or Server 3.');
          return;
        }
        markReady();
      };
      const onDirectCanPlay = () => {
        if (!mounted) return;
        if (videoEl.videoWidth > 0 || videoEl.videoHeight > 0) {
          markReady();
        }
      };
      const onDirectError = () => {
        if (!mounted) return;
        if (directRetryCount < 3) {
          directRetryCount += 1;
          if (videoEl.currentTime > 2) {
            switchResumeTimeRef.current = videoEl.currentTime;
            lastGoodTimeRef.current = videoEl.currentTime;
          } else if (lastGoodTimeRef.current > 2 && switchResumeTimeRef.current === null) {
            switchResumeTimeRef.current = lastGoodTimeRef.current;
          }
          settledReady = false;
          setIsBuffering(true);
          directRetryTimer = window.setTimeout(() => {
            if (!mounted) return;
            videoEl.src = activeSource.url;
            videoEl.load();
          }, 1000);
          return;
        }
        advanceOrFail('Content is unavailable on Server 1 right now. Please switch to Server 2 or Server 3.', true);
      };

      videoEl.addEventListener('loadeddata', onDirectLoadedData);
      videoEl.addEventListener('canplay', onDirectCanPlay);
      videoEl.addEventListener('error', onDirectError);
      cleanupMediaListeners.push(() => {
        videoEl.removeEventListener('loadeddata', onDirectLoadedData);
        videoEl.removeEventListener('canplay', onDirectCanPlay);
        videoEl.removeEventListener('error', onDirectError);
      });

      setQualityLevels([{ index: -1, label: activeSource.quality || 'HD', height: 0 }]);
      videoEl.src = activeSource.url;
      videoEl.load();
    } else if (Hls.isSupported()) {
      const navDownlinkMbps = Number((navigator as any)?.connection?.downlink || 0);
      const estimatedBps =
        Number.isFinite(navDownlinkMbps) && navDownlinkMbps > 0
          ? Math.max(350_000, Math.min(6_000_000, Math.round(navDownlinkMbps * 1_000_000 * 0.75)))
          : 1_500_000;

      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: isLiveStream,
        startFragPrefetch: true,
        backBufferLength: isLiveStream ? 30 : 60,
        maxBufferLength: isLiveStream ? 24 : 35,
        maxMaxBufferLength: isLiveStream ? 45 : 90,
        maxBufferHole: 0.5,
        highBufferWatchdogPeriod: 2,
        nudgeOffset: 0.2,
        nudgeMaxRetry: 10,
        startLevel: -1,
        capLevelToPlayerSize: true,
        abrEwmaDefaultEstimate: estimatedBps,
        abrEwmaFastLive: 3,
        abrEwmaSlowLive: 9,
        abrEwmaFastVoD: 3,
        abrEwmaSlowVoD: 9,
        abrBandWidthFactor: 0.85,
        abrBandWidthUpFactor: 0.7,
        manifestLoadingTimeOut: 15000,
        manifestLoadingMaxRetry: 6,
        manifestLoadingRetryDelay: 800,
        levelLoadingTimeOut: 15000,
        levelLoadingMaxRetry: 8,
        levelLoadingRetryDelay: 800,
        fragLoadingTimeOut: 20000,
        fragLoadingMaxRetry: 10,
        fragLoadingRetryDelay: 800,
      });
      hlsRef.current = hls;
      let lastAppliedAudioCount = 0;

      const syncAudioAndSubs = () => {
        if (!mounted) return;
        const aList: AudioTrackOption[] = (hls.audioTracks || []).map((t, i) => ({
          index: i,
          label: t.name || t.lang?.toUpperCase() || `Audio ${i + 1}`,
          lang: t.lang || '',
        }));
        setAudioTracks(aList);
        if (aList.length > 0 && aList.length !== lastAppliedAudioCount) {
          lastAppliedAudioCount = aList.length;
          const preferredIdx = findPreferredAudioIndex(aList);
          if (preferredIdx >= 0) {
            if (hls.audioTrack !== preferredIdx) {
              hls.audioTrack = preferredIdx;
            }
            setSelectedAudioIndex(preferredIdx);
          } else if (hls.audioTrack >= 0) {
            setSelectedAudioIndex(hls.audioTrack);
          }
        } else if (hls.audioTrack >= 0) {
          setSelectedAudioIndex(hls.audioTrack);
        }

        const sList: SubtitleTrackOption[] = (hls.subtitleTracks || []).map((t, i) => ({
          id: `hls-${i}`,
          label: t.name || t.lang?.toUpperCase() || `Subtitle ${i + 1}`,
          srclang: t.lang || 'en',
          source: 'hls',
          hlsIndex: i,
        }));
        setSubtitleTracks(sList);
      };

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, parsedData) => {
        if (!mounted) return;
        const levels = parsedData?.levels || hls.levels || [];
        const seenHeights = new Set<number>();
        const parsedLevels: QualityLevelOption[] = [];
        levels.forEach((lvl: any, idx: number) => {
          const h = Number(lvl?.height || 0);
          if (h > 0 && !seenHeights.has(h)) {
            seenHeights.add(h);
            parsedLevels.push({ index: idx, label: `${h}p`, height: h });
          } else if (h === 0) {
            parsedLevels.push({ index: idx, label: `Level ${idx + 1}`, height: idx });
          }
        });
        parsedLevels.sort((a, b) => b.height - a.height);
        setQualityLevels([{ index: -1, label: 'Auto', height: 0 }, ...parsedLevels]);
        setAutoActiveHeight(null);
        syncAudioAndSubs();
        markReady();
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, levelData) => {
        if (!mounted) return;
        const h = Number(hls.levels?.[levelData?.level]?.height || 0);
        setAutoActiveHeight(h > 0 ? h : null);
      });

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, syncAudioAndSubs);
      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, syncAudioAndSubs);
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_e, d) => {
        if (mounted && typeof d?.id === 'number') setSelectedAudioIndex(d.id);
      });

      hls.on(Hls.Events.ERROR, (_event, errData) => {
        if (!mounted || !errData) return;
        const details = errData.details;
        const statusCode = Number((errData as any)?.response?.code || 0);
        const isExpiredOrDenied = statusCode === 401 || statusCode === 403 || statusCode === 410;

        if (!errData.fatal) return;

        if (errData.type === Hls.ErrorTypes.NETWORK_ERROR && fatalNetRetriesRef.current < 8 && !isExpiredOrDenied) {
          fatalNetRetriesRef.current += 1;
          hls.startLoad(videoEl.currentTime > 1 ? videoEl.currentTime : -1);
          return;
        }
        if (errData.type === Hls.ErrorTypes.MEDIA_ERROR && fatalMediaRecoveriesRef.current < 4) {
          fatalMediaRecoveriesRef.current += 1;
          hls.recoverMediaError();
          return;
        }
        if (
          isExpiredOrDenied ||
          details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR ||
          details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT ||
          details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR ||
          errData.fatal
        ) {
          if (!didSwitchOnAuthError) {
            didSwitchOnAuthError = true;
            advanceOrFail(
              'Playback interrupted on Server 1. Please retry or switch to Server 2 or Server 3.',
              isExpiredOrDenied
            );
          }
        }
      });

      hls.loadSource(activeSource.url);
      hls.attachMedia(videoEl);
    } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      const onNativeLoaded = () => markReady();
      const onNativeError = () =>
        advanceOrFail('Content is unavailable on Server 1 right now. Please switch to Server 2 or Server 3.');
      videoEl.addEventListener('loadeddata', onNativeLoaded);
      videoEl.addEventListener('error', onNativeError);
      cleanupMediaListeners.push(() => {
        videoEl.removeEventListener('loadeddata', onNativeLoaded);
        videoEl.removeEventListener('error', onNativeError);
      });
      videoEl.src = activeSource.url;
      videoEl.load();
    } else {
      clearWatchdog();
      const msg = 'HLS playback is not supported in this browser. Please switch to Server 2 or Server 3.';
      setStreamStatus('error');
      setErrorMsg(msg);
      setIsBuffering(false);
      onStreamUnavailable?.(msg);
    }

    return () => {
      mounted = false;
      cleanupHls();
    };
  }, [streamSources, activeSourceIndex]);

  // Fetch WebVTT timeline sprite thumbnails when available
  useEffect(() => {
    if (!thumbnailsVttUrl) {
      setThumbnailCues([]);
      return;
    }
    const controller = new AbortController();
    fetch(thumbnailsVttUrl, { signal: controller.signal })
      .then((r) => (r.ok ? r.text() : ''))
      .then((txt) => {
        if (txt) {
          setThumbnailCues(parseThumbnailsVtt(txt, thumbnailsVttUrl));
        } else {
          setThumbnailCues([]);
        }
      })
      .catch(() => setThumbnailCues([]));
    return () => controller.abort();
  }, [thumbnailsVttUrl]);

  // Reset timeline preview video cache whenever active source URL changes or unmounts
  useEffect(() => {
    const cleanupPreview = () => {
      previewCacheRef.current.clear();
      previewReadyRef.current = false;
      previewInitUrlRef.current = '';
      setPreviewThumbUrl(null);
      if (previewDebounceRef.current) {
        window.clearTimeout(previewDebounceRef.current);
        previewDebounceRef.current = null;
      }
      if (previewHlsRef.current) {
        try {
          previewHlsRef.current.destroy();
        } catch {}
        previewHlsRef.current = null;
      }
      if (previewVideoRef.current) {
        try {
          previewVideoRef.current.pause();
          previewVideoRef.current.removeAttribute('src');
          previewVideoRef.current.load();
        } catch {}
      }
    };
    cleanupPreview();
    return cleanupPreview;
  }, [streamSources, activeSourceIndex]);

  // Lazy frame-capture preview when hovering timeline on streams without a VTT sprite sheet
  useEffect(() => {
    if (isLiveStream || !hoverSeek) {
      if (previewDebounceRef.current) {
        window.clearTimeout(previewDebounceRef.current);
        previewDebounceRef.current = null;
      }
      return;
    }

    if (thumbnailCues.length > 0) {
      return;
    }

    const activeSource = streamSources[activeSourceIndex];
    if (!activeSource?.url || !Number.isFinite(duration) || duration <= 0) return;

    const bucket = Math.max(0, Math.min(Math.floor(duration), Math.round(hoverSeek.time / 3) * 3));
    pendingPreviewBucketRef.current = bucket;

    const cachedFrame = previewCacheRef.current.get(bucket);
    if (cachedFrame) {
      setPreviewThumbUrl(cachedFrame);
      return;
    }

    if (previewDebounceRef.current) {
      window.clearTimeout(previewDebounceRef.current);
    }

    previewDebounceRef.current = window.setTimeout(() => {
      if (!previewVideoRef.current) {
        const pv = document.createElement('video');
        pv.muted = true;
        pv.playsInline = true;
        pv.preload = 'auto';
        pv.crossOrigin = 'anonymous';
        previewVideoRef.current = pv;
      }
      if (!previewCanvasRef.current) {
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        previewCanvasRef.current = c;
      }

      const pv = previewVideoRef.current;
      const canvas = previewCanvasRef.current;

      const drawFrame = () => {
        try {
          const ctx = canvas.getContext('2d');
          if (!ctx || pv.videoWidth === 0 || pv.videoHeight === 0 || pv.readyState < 2) return;
          ctx.drawImage(pv, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          const snapped = Math.max(0, Math.min(Math.floor(duration), Math.round(pv.currentTime / 3) * 3));
          if (previewCacheRef.current.size >= 80) {
            const firstKey = previewCacheRef.current.keys().next().value;
            if (typeof firstKey === 'number') previewCacheRef.current.delete(firstKey);
          }
          previewCacheRef.current.set(snapped, dataUrl);
          previewCacheRef.current.set(pendingPreviewBucketRef.current, dataUrl);
          setPreviewThumbUrl(dataUrl);
        } catch {}
      };

      const seekToPending = () => {
        const target = pendingPreviewBucketRef.current;
        if (pv.readyState < 1) return;
        pv.onseeked = drawFrame;
        pv.onloadeddata = drawFrame;
        try {
          if (Math.abs(pv.currentTime - target) < 0.4 && pv.readyState >= 2) {
            drawFrame();
          } else {
            pv.currentTime = target;
          }
        } catch {}
      };

      if (previewInitUrlRef.current !== activeSource.url) {
        previewInitUrlRef.current = activeSource.url;
        previewReadyRef.current = false;
        const kind = inferStreamType(activeSource);
        if (previewHlsRef.current) {
          try {
            previewHlsRef.current.destroy();
          } catch {}
          previewHlsRef.current = null;
        }
        pv.onloadedmetadata = () => {
          previewReadyRef.current = true;
          seekToPending();
        };
        if (kind === 'hls' && Hls.isSupported()) {
          const pHls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            startLevel: 0,
            startPosition: pendingPreviewBucketRef.current,
            maxBufferLength: 2,
            maxMaxBufferLength: 4,
            backBufferLength: 0,
          });
          previewHlsRef.current = pHls;
          pHls.loadSource(activeSource.url);
          pHls.attachMedia(pv);
        } else {
          pv.src = activeSource.url;
          pv.load();
        }
      } else if (previewReadyRef.current || pv.readyState >= 1) {
        previewReadyRef.current = true;
        seekToPending();
      }
    }, 120);

    return () => {
      if (previewDebounceRef.current) {
        window.clearTimeout(previewDebounceRef.current);
      }
    };
  }, [hoverSeek, thumbnailCues.length, streamSources, activeSourceIndex, duration]);

  // Combine HLS subtitles + external fetched subtitles cleanly
  const allSubtitles: SubtitleTrackOption[] = [
    ...subtitleTracks,
    ...externalSubTracks.filter(
      (ext) => !subtitleTracks.some((hlsSub) => hlsSub.label.toLowerCase() === ext.label.toLowerCase())
    ),
  ];

  // Apply selected subtitle track across HLS internal tracks and HTML5 <track> elements
  useEffect(() => {
    const videoEl = videoRef.current;
    const hls = hlsRef.current;

    if (hls) {
      if (selectedSubtitleId.startsWith('hls-')) {
        const idx = Number(selectedSubtitleId.replace('hls-', ''));
        hls.subtitleTrack = Number.isFinite(idx) ? idx : -1;
        hls.subtitleDisplay = true;
      } else {
        hls.subtitleTrack = -1;
        hls.subtitleDisplay = false;
      }
    }

    if (videoEl) {
      const tracks = videoEl.textTracks;
      const extTarget = externalSubTracks.find((t) => t.id === selectedSubtitleId);
      const hlsTarget = selectedSubtitleId.startsWith('hls-')
        ? subtitleTracks.find((t) => t.id === selectedSubtitleId)
        : undefined;
      for (let i = 0; i < tracks.length; i++) {
        const track: TextTrack = tracks[i];
        if (extTarget && track.label === extTarget.label) {
          track.mode = 'showing';
        } else if (hlsTarget && track.label === hlsTarget.label) {
          track.mode = 'showing';
        } else {
          track.mode = 'disabled';
        }
      }
    }
  }, [selectedSubtitleId, externalSubTracks, subtitleTracks]);

  const togglePlayPause = useCallback(() => {
    const v = videoRef.current;
    if (!v || streamStatus !== 'ready') return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
    revealControls();
  }, [revealControls, streamStatus]);

  const seekBy = useCallback(
    (deltaSeconds: number) => {
      if (isLiveStream) return;
      const v = videoRef.current;
      if (!v || !Number.isFinite(v.duration)) return;
      const next = Math.max(0, Math.min(v.duration, v.currentTime + deltaSeconds));
      v.currentTime = next;
      setCurrentTime(next);
      setSkipFeedback(deltaSeconds < 0 ? 'back' : 'forward');
      if (skipTimerRef.current) window.clearTimeout(skipTimerRef.current);
      skipTimerRef.current = window.setTimeout(() => setSkipFeedback(null), 650);
      revealControls();
    },
    [isLiveStream, revealControls]
  );

  const handleToggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    const nextMuted = !v.muted;
    userExplicitMuteRef.current = nextMuted;
    v.muted = nextMuted;
    setIsMuted(nextMuted);
    if (!nextMuted && v.volume === 0) {
      v.volume = 0.7;
      setVolume(0.7);
    }
    revealControls();
  }, [revealControls]);

  const handleVolumeChange = (nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    userExplicitMuteRef.current = clamped === 0;
    setVolume(clamped);
    setIsMuted(clamped === 0);
    if (videoRef.current) {
      videoRef.current.volume = clamped;
      videoRef.current.muted = clamped === 0;
    }
    try {
      localStorage.setItem('mooflix_player_vol', String(clamped));
    } catch {}
    revealControls();
  };

  const handleSelectSpeed = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
    setActiveMenu('none');
    showToast(`Speed ${rate}x`);
  };

  const handleSelectQuality = (levelIndex: number, label: string) => {
    setSelectedQualityIndex(levelIndex);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIndex;
      hlsRef.current.nextLevel = levelIndex;
      if (levelIndex === -1) {
        hlsRef.current.loadLevel = -1;
        hlsRef.current.autoLevelCapping = -1;
      }
    }
    setActiveMenu('none');
    showToast(levelIndex === -1 ? 'Quality: Auto (Adaptive)' : `Quality: ${label}`);
  };

  const handleSelectAudio = (trackIndex: number, label: string) => {
    const pickedTrack = audioTracks.find((t) => t.index === trackIndex);
    savePreferredAudio(pickedTrack?.lang || '', label);
    setSelectedAudioIndex(trackIndex);
    if (hlsRef.current) {
      hlsRef.current.audioTrack = trackIndex;
    }
    setActiveMenu('none');
    showToast(`Audio: ${label}`);
  };

  const handleSelectSubtitle = (subId: string, label: string) => {
    setSelectedSubtitleId(subId);
    setActiveMenu('none');
    showToast(subId === 'off' ? 'Subtitles Off' : `Subtitles: ${label}`);
  };

  const handleToggleFullscreen = useCallback(() => {
    const root = playerRootRef.current;
    const videoEl = videoRef.current as any;
    if (!root) return;

    const docAny = document as any;
    const isCurrentlyFs = Boolean(
      document.fullscreenElement ||
        docAny.webkitFullscreenElement ||
        docAny.mozFullScreenElement
    );

    if (isCurrentlyFs) {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (docAny.webkitExitFullscreen) docAny.webkitExitFullscreen();
    } else {
      if (root.requestFullscreen) {
        root.requestFullscreen().catch(() => {
          if (videoEl?.webkitEnterFullscreen) videoEl.webkitEnterFullscreen();
        });
      } else if ((root as any).webkitRequestFullscreen) {
        (root as any).webkitRequestFullscreen();
      } else if (videoEl?.webkitEnterFullscreen) {
        videoEl.webkitEnterFullscreen();
      }
    }
    revealControls();
  }, [revealControls]);

  // Sync Picture-in-Picture events
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onEnterPip = () => setIsPipActive(true);
    const onLeavePip = () => setIsPipActive(false);
    v.addEventListener('enterpictureinpicture', onEnterPip);
    v.addEventListener('leavepictureinpicture', onLeavePip);
    return () => {
      v.removeEventListener('enterpictureinpicture', onEnterPip);
      v.removeEventListener('leavepictureinpicture', onLeavePip);
    };
  }, []);

  const handleTogglePip = useCallback(async () => {
    const v = videoRef.current as (HTMLVideoElement & {
      webkitSetPresentationMode?: (mode: 'inline' | 'picture-in-picture' | 'fullscreen') => void;
      webkitPresentationMode?: string;
      webkitSupportsPresentationMode?: (mode: string) => boolean;
    }) | null;
    if (!v) return;
    try {
      const docAny = document as any;
      if (docAny.pictureInPictureElement) {
        await docAny.exitPictureInPicture();
        setIsPipActive(false);
        return;
      }
      if (typeof v.requestPictureInPicture === 'function' && docAny.pictureInPictureEnabled !== false) {
        await v.requestPictureInPicture();
        setIsPipActive(true);
        return;
      }
      if (
        typeof v.webkitSupportsPresentationMode === 'function' &&
        v.webkitSupportsPresentationMode('picture-in-picture') &&
        typeof v.webkitSetPresentationMode === 'function'
      ) {
        const nextMode = v.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
        v.webkitSetPresentationMode(nextMode);
        setIsPipActive(nextMode === 'picture-in-picture');
        return;
      }
      showToast('Picture-in-Picture is not supported here');
    } catch {
      showToast('Unable to toggle Picture-in-Picture');
    } finally {
      revealControls();
    }
  }, [revealControls, showToast]);

  const handleCycleScaleMode = useCallback(() => {
    setScaleMode((prev) => {
      const nextIdx = (SCALE_MODE_ORDER.indexOf(prev) + 1) % SCALE_MODE_ORDER.length;
      const next = SCALE_MODE_ORDER[nextIdx];
      try {
        localStorage.setItem(SCALE_MODE_STORAGE_KEY, next);
      } catch {}
      showToast(`Screen: ${SCALE_MODE_META[next].label}`);
      return next;
    });
    revealControls();
  }, [revealControls, showToast]);

  // Series Prev / Next Episode targets (supports multi-season transitions)
  const regularSeasons = React.useMemo(
    () =>
      [...seasons]
        .filter((s) => s.seasonNumber >= 1)
        .sort((a, b) => a.seasonNumber - b.seasonNumber),
    [seasons]
  );

  const prevEpisodeTarget = React.useMemo<{ season: number; episode: number } | null>(() => {
    if (mediaType !== 'tv' || !onEpisodeSelect) return null;
    if (episode > 1) {
      return { season, episode: episode - 1 };
    }
    const prevSeason = [...regularSeasons]
      .reverse()
      .find((s) => s.seasonNumber < season);
    if (prevSeason) {
      return {
        season: prevSeason.seasonNumber,
        episode: Math.max(1, prevSeason.episodeCount || 1),
      };
    }
    return null;
  }, [mediaType, onEpisodeSelect, season, episode, regularSeasons]);

  const nextEpisodeTarget = React.useMemo<{ season: number; episode: number } | null>(() => {
    if (mediaType !== 'tv' || !onEpisodeSelect) return null;
    const currentSeasonMeta = seasons.find((s) => s.seasonNumber === season);
    if (
      !currentSeasonMeta ||
      currentSeasonMeta.episodeCount <= 0 ||
      episode < currentSeasonMeta.episodeCount
    ) {
      return { season, episode: episode + 1 };
    }
    const nextSeason = regularSeasons.find((s) => s.seasonNumber > season);
    if (nextSeason) {
      return { season: nextSeason.seasonNumber, episode: 1 };
    }
    return null;
  }, [mediaType, onEpisodeSelect, season, episode, seasons, regularSeasons]);

  // Reset per-episode countdown state when episode changes
  useEffect(() => {
    autoSkipCancelledForEpRef.current = false;
    setCreditsCountdown(null);
  }, [tmdbId, season, episode]);

  const handlePrevEpisode = useCallback(() => {
    if (!prevEpisodeTarget || !onEpisodeSelect) return;
    setActiveMenu('none');
    setHoverSeek(null);
    setCreditsCountdown(null);
    autoSkipCancelledForEpRef.current = false;
    onEpisodeSelect(prevEpisodeTarget.season, prevEpisodeTarget.episode);
    showToast(`Playing S${prevEpisodeTarget.season} E${prevEpisodeTarget.episode}`);
  }, [prevEpisodeTarget, onEpisodeSelect, showToast]);

  const handleNextEpisode = useCallback(() => {
    if (!nextEpisodeTarget || !onEpisodeSelect) return;
    setActiveMenu('none');
    setHoverSeek(null);
    setCreditsCountdown(null);
    autoSkipCancelledForEpRef.current = false;
    onEpisodeSelect(nextEpisodeTarget.season, nextEpisodeTarget.episode);
    showToast(`Playing S${nextEpisodeTarget.season} E${nextEpisodeTarget.episode}`);
  }, [nextEpisodeTarget, onEpisodeSelect, showToast]);

  // 5-second post-credits next-episode countdown loop
  useEffect(() => {
    if (creditsCountdown === null) return;
    if (
      mediaType !== 'tv' ||
      !nextEpisodeTarget ||
      autoSkipCancelledForEpRef.current
    ) {
      setCreditsCountdown(null);
      return;
    }
    if (creditsCountdown <= 0) {
      handleNextEpisode();
      return;
    }
    const timer = window.setTimeout(() => {
      setCreditsCountdown((c) => (c === null ? null : c - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [creditsCountdown, mediaType, nextEpisodeTarget, handleNextEpisode]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.key === 'Escape') {
        if (isEpisodeDrawerOpen) {
          e.stopPropagation();
          setIsEpisodeDrawerOpen(false);
          return;
        }
        if (activeMenu !== 'none') {
          e.stopPropagation();
          setActiveMenu('none');
          return;
        }
        return;
      }

      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        seekBy(-10);
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
        e.preventDefault();
        seekBy(10);
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        handleToggleMute();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        handleToggleFullscreen();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleVolumeChange(volume + 0.1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleVolumeChange(volume - 0.1);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    isEpisodeDrawerOpen,
    activeMenu,
    togglePlayPause,
    seekBy,
    handleToggleMute,
    handleToggleFullscreen,
    volume,
  ]);

  // Scrubber pointer interaction
  const scrubToClientX = useCallback(
    (clientX: number) => {
      const bar = progressBarRef.current;
      const v = videoRef.current;
      if (!bar || !v || !Number.isFinite(v.duration) || v.duration <= 0) return;
      const rect = bar.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const targetTime = ratio * v.duration;
      v.currentTime = targetTime;
      setCurrentTime(targetTime);
    },
    []
  );

  const handleBarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    isScrubbingRef.current = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scrubToClientX(e.clientX);
    revealControls();
  };

  const handleBarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const bar = progressBarRef.current;
    if (bar && duration > 0) {
      const rect = bar.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      setHoverSeek({ leftPct: ratio * 100, time: ratio * duration });
    }
    if (isScrubbingRef.current) {
      scrubToClientX(e.clientX);
    }
  };

  const handleBarPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isScrubbingRef.current) {
      isScrubbingRef.current = false;
      setHoverSeek(null);
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {}
      scheduleControlsHide();
    }
  };

  // Video touch double-tap vs single-tap
  const handleStageTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement)?.closest('[data-player-ui="true"]')) return;
    const now = Date.now();
    const touch = e.changedTouches?.[0];
    if (!touch) return;
    const width = playerRootRef.current?.clientWidth || window.innerWidth;
    const x = touch.clientX;
    const side: 'left' | 'right' | null =
      x < width * 0.35 ? 'left' : x > width * 0.65 ? 'right' : null;

    if (!isLiveStream && side && lastTapRef.current.side === side && now - lastTapRef.current.time < 320) {
      e.preventDefault();
      seekBy(side === 'left' ? -10 : 10);
      lastTapRef.current = { time: 0, side: null };
      return;
    }

    lastTapRef.current = { time: now, side };
    setActiveMenu('none');
    setControlsVisible((prev) => {
      const next = !prev;
      if (next) scheduleControlsHide();
      return next;
    });
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement)?.closest('[data-player-ui="true"]')) return;
    if ('ontouchstart' in window && window.matchMedia?.('(pointer: coarse)')?.matches) {
      return;
    }
    if (activeMenu !== 'none') {
      setActiveMenu('none');
      return;
    }
    togglePlayPause();
  };

  const playedPercent = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const activeQualityLabel =
    selectedQualityIndex === -1
      ? autoActiveHeight
        ? `Auto · ${autoActiveHeight}p`
        : 'Auto'
      : qualityLevels.find((q) => q.index === selectedQualityIndex)?.label || 'Auto';
  const currentActiveSource = streamSources[activeSourceIndex];
  const isDirectExternalMp4 =
    Boolean(currentActiveSource) &&
    inferStreamType(currentActiveSource) === 'mp4' &&
    /^https?:\/\//i.test(currentActiveSource.url);
  const isPlayLoading = streamStatus === 'loading' || isBuffering;

  return (
    <div
      ref={playerRootRef}
      onMouseMove={revealControls}
      onTouchEnd={handleStageTouchEnd}
      onClick={handleStageClick}
      className={`relative w-full h-full bg-black overflow-hidden select-none text-white flex items-center justify-center ${
        controlsVisible ? 'cursor-default' : 'cursor-none'
      }`}
    >
      {/* Native HTML5 Video Surface */}
      <video
        ref={videoRef}
        playsInline
        preload="auto"
        crossOrigin={isDirectExternalMp4 ? undefined : 'anonymous'}
        className={`w-full h-full bg-black ${SCALE_MODE_META[scaleMode].className}`}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (isLiveStream) return;
          if (Number.isFinite(v.duration) && v.duration > 0) {
            setDuration(v.duration);
          }
          if (switchResumeTimeRef.current !== null && switchResumeTimeRef.current > 1) {
            v.currentTime = switchResumeTimeRef.current;
            setCurrentTime(switchResumeTimeRef.current);
            lastGoodTimeRef.current = switchResumeTimeRef.current;
            switchResumeTimeRef.current = null;
            restoredResumeRef.current = true;
            return;
          }
          if (!restoredResumeRef.current && !hasPreResolvedSources) {
            restoredResumeRef.current = true;
            const saved = readSavedResumeTime(mediaType, tmdbId, season, episode);
            if (saved >= 5 && (!v.duration || saved < v.duration * 0.95)) {
              v.currentTime = saved;
              setCurrentTime(saved);
              lastGoodTimeRef.current = saved;
              showToast(`Resumed from ${formatClock(saved)}`);
            }
          }
        }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          const t = v.currentTime;
          const d = v.duration;
          if (!isScrubbingRef.current && !isLiveStream) {
            setCurrentTime(t);
          }
          if (Number.isFinite(t) && t > 2) {
            lastGoodTimeRef.current = t;
            if (Date.now() - attachedAtRef.current >= 8000) {
              quickRefreshCountRef.current = 0;
              fatalNetRetriesRef.current = 0;
              fatalMediaRecoveriesRef.current = 0;
            }
          }
          if (!isLiveStream && Number.isFinite(d) && d > 0) {
            setDuration(d);
            try {
              if (v.buffered.length > 0) {
                const end = v.buffered.end(v.buffered.length - 1);
                setBufferedPercent(Math.min(100, (end / d) * 100));
              }
            } catch {}

            if (!v.ended && creditsCountdown !== null && d - t > 4) {
              setCreditsCountdown(null);
            }

            const now = Date.now();
            if (!hasPreResolvedSources && now - lastSavedClockRef.current >= 4000) {
              lastSavedClockRef.current = now;
              saveResumeTime(mediaType, tmdbId, season, episode, t, d);
            }
            if (onProgressUpdate) {
              const pct = Math.min(100, Math.max(1, Math.round((t / d) * 100)));
              if (
                now - lastProgressReportRef.current.ts >= 5000 &&
                pct !== lastProgressReportRef.current.pct
              ) {
                lastProgressReportRef.current = { ts: now, pct };
                onProgressUpdate(season, episode, pct);
              }
            }
          }
        }}
        onPlay={() => {
          setIsPlaying(true);
          setIsBuffering(false);
        }}
        onPause={(e) => {
          setIsPlaying(false);
          if (isLiveStream || hasPreResolvedSources) return;
          const v = e.currentTarget;
          saveResumeTime(mediaType, tmdbId, season, episode, v.currentTime, v.duration);
          if (onProgressUpdate && Number.isFinite(v.duration) && v.duration > 0) {
            const pct = Math.min(100, Math.max(1, Math.round((v.currentTime / v.duration) * 100)));
            onProgressUpdate(season, episode, pct);
          }
        }}
        onWaiting={() => setIsBuffering(true)}
        onSeeking={(e) => {
          if (e.currentTarget.readyState < 3) {
            setIsBuffering(true);
          }
        }}
        onSeeked={() => setIsBuffering(false)}
        onLoadedData={() => setIsBuffering(false)}
        onPlaying={() => {
          setIsPlaying(true);
          setIsBuffering(false);
        }}
        onCanPlay={() => setIsBuffering(false)}
        onCanPlayThrough={() => setIsBuffering(false)}
        onEnded={(e) => {
          setIsPlaying(false);
          setIsBuffering(false);
          if (isLiveStream || hasPreResolvedSources) return;
          const v = e.currentTarget;
          saveResumeTime(mediaType, tmdbId, season, episode, v.duration || v.currentTime, v.duration);
          onProgressUpdate?.(season, episode, 100);
          if (
            mediaType === 'tv' &&
            nextEpisodeTarget &&
            !autoSkipCancelledForEpRef.current
          ) {
            setCreditsCountdown(5);
          }
        }}
      >
        {externalSubTracks.map((track) => (
          <track
            key={track.id}
            kind="subtitles"
            label={track.label}
            srcLang={track.srclang}
            src={track.url}
          />
        ))}
      </video>

      {/* Clear iOS 27 Liquid Glass Loading Animation whenever stream loads or buffers — prevents frozen-frame appearance */}
      {streamStatus !== 'error' && isPlayLoading && !isEpisodeDrawerOpen && (
        <div className="absolute inset-0 z-25 flex flex-col items-center justify-center gap-3 pointer-events-none bg-black/25 transition-opacity duration-200">
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-white/[0.12] backdrop-blur-2xl border border-white/25 shadow-[0_14px_40px_rgba(0,0,0,0.65),inset_0_1px_1px_rgba(255,255,255,0.28)] flex items-center justify-center">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border-[2.5px] border-white/25 border-t-white animate-spin" />
          </div>
          <span className="text-[11px] sm:text-xs font-medium text-white/85 tracking-wide drop-shadow">
            {streamStatus === 'loading' ? 'Loading stream...' : 'Buffering...'}
          </span>
        </div>
      )}

      {/* Error Recovery State (English prompt with explicit Server 2 / Server 3 switch buttons — never auto-switches) */}
      {streamStatus === 'error' && (
        <div
          data-player-ui="true"
          className="absolute inset-0 z-[35] flex flex-col items-center justify-center bg-black/85 backdrop-blur-2xl px-6 text-center gap-5"
        >
          <div className="max-w-md rounded-3xl bg-[#0e0e16]/85 backdrop-blur-3xl border border-white/20 shadow-[0_24px_64px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.16)] p-6 space-y-4">
            <div className="space-y-2">
              <h3 className="text-base sm:text-lg font-semibold text-white">
                Content unavailable on {activeServerLabel}
              </h3>
              <p className="text-xs sm:text-sm text-white/75 leading-relaxed">
                {errorMsg || `This title is not available on ${activeServerLabel} right now. Please switch to another server to watch.`}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  userManualStreamPickRef.current = false;
                  setRetryCount((c) => c + 1);
                  if (hasPreResolvedSources) {
                    setStreamStatus('loading');
                    setErrorMsg('');
                    setIsBuffering(true);
                    setActiveSourceIndex(0);
                  }
                }}
                className="min-h-[42px] px-4 py-2 rounded-2xl bg-white text-black hover:bg-white/90 active:scale-95 text-xs sm:text-sm font-semibold flex items-center gap-2 transition cursor-pointer whitespace-nowrap shadow-lg"
              >
                <RefreshCw size={15} />
                <span>Retry {activeServerLabel}</span>
              </button>
              {serverOptions
                ?.filter((srv) => srv.id !== activeServerId)
                .slice(0, 4)
                .map((srv) => (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => onServerSelect?.(srv.id)}
                    className="min-h-[42px] px-4 py-2 rounded-2xl bg-white/[0.12] hover:bg-white/[0.22] border border-white/25 text-white active:scale-95 text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap backdrop-blur-xl"
                  >
                    <Server size={14} />
                    <span>Switch to {srv.name}</span>
                  </button>
                ))}
            </div>
            {streamSources.length > 1 && (
              <div className="pt-2 border-t border-white/10">
                <p className="text-[11px] text-white/55 mb-2">Or choose another {activeServerLabel} stream:</p>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {streamSources.map((src, idx) => (
                    <button
                      key={src.id || `${src.label}-${idx}`}
                      type="button"
                      onClick={() => {
                        userManualStreamPickRef.current = true;
                        savePreferredStreamProvider(src.id, src.label);
                        setStreamStatus('loading');
                        setErrorMsg('');
                        setActiveSourceIndex(idx);
                      }}
                      className="min-h-[34px] px-3 py-1 rounded-xl bg-white/[0.08] hover:bg-white/[0.18] border border-white/15 text-white/90 text-xs font-medium transition cursor-pointer whitespace-nowrap"
                    >
                      {src.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Subtle iOS 27 Glass Toast */}
      {toastMsg && activeMenu === 'none' && (
        <div
          className="absolute left-1/2 -translate-x-1/2 z-40 px-4 py-1.5 rounded-2xl bg-[#0e0e16]/85 backdrop-blur-2xl border border-white/20 text-white text-xs font-medium pointer-events-none shadow-[0_10px_30px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.2)] whitespace-nowrap max-w-[calc(100vw-32px)] truncate"
          style={{ top: 'max(64px, calc(env(safe-area-inset-top, 10px) + 54px))' }}
        >
          {toastMsg}
        </div>
      )}

      {/* Double-Tap Seek Feedback */}
      {skipFeedback && (
        <div
          className={`absolute top-1/2 -translate-y-1/2 z-30 pointer-events-none flex flex-col items-center gap-1 px-4 py-3 rounded-2xl bg-white/[0.12] backdrop-blur-2xl border border-white/25 shadow-[0_12px_32px_rgba(0,0,0,0.6),inset_0_1px_1px_rgba(255,255,255,0.25)] text-white ${
            skipFeedback === 'back' ? 'left-[14%]' : 'right-[14%]'
          }`}
        >
          {skipFeedback === 'back' ? <RotateCcw size={24} /> : <RotateCw size={24} />}
          <span className="text-xs font-semibold tabular-nums">
            {skipFeedback === 'back' ? '-10s' : '+10s'}
          </span>
        </div>
      )}

      {/* Post-Credits 5-Second Next Episode Countdown Card (iOS 27 Liquid Glass) */}
      {streamStatus === 'ready' &&
        mediaType === 'tv' &&
        creditsCountdown !== null &&
        nextEpisodeTarget &&
        activeMenu === 'none' &&
        !isEpisodeDrawerOpen && (
          <div
            data-player-ui="true"
            onClick={(e) => e.stopPropagation()}
            className="absolute right-3 sm:right-5 bottom-[132px] sm:bottom-[154px] z-40 rounded-2xl bg-[#0d0d16]/85 backdrop-blur-3xl border border-white/25 px-4 py-3 shadow-[0_20px_50px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.18)] flex items-center gap-3 text-white max-w-[calc(100vw-24px)]"
          >
            <div className="min-w-0">
              <div className="text-[11px] text-white/65 font-medium">
                Credits finished · Up Next
              </div>
              <div className="text-xs sm:text-sm font-semibold tabular-nums truncate">
                Next S{nextEpisodeTarget.season} · E{nextEpisodeTarget.episode} in {creditsCountdown}s
              </div>
            </div>
            <button
              type="button"
              onClick={handleNextEpisode}
              className="min-h-[36px] px-3 rounded-xl bg-white text-black hover:bg-white/90 text-xs font-semibold transition cursor-pointer shrink-0 whitespace-nowrap active:scale-95"
            >
              Play Now
            </button>
            <button
              type="button"
              onClick={() => {
                autoSkipCancelledForEpRef.current = true;
                setCreditsCountdown(null);
              }}
              aria-label="Cancel next episode autoplay"
              className="min-w-[34px] min-h-[34px] rounded-xl bg-white/10 hover:bg-white/20 text-white/80 flex items-center justify-center transition cursor-pointer shrink-0"
            >
              <X size={14} />
            </button>
          </div>
        )}

      {/* iOS 27 LIQUID GLASS CONTROLS OVERLAY */}
      <div
        className={`absolute inset-0 z-30 flex flex-col justify-between transition-opacity duration-200 pointer-events-none ${
          controlsVisible || streamStatus === 'error' ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {/* Top Gradient Scrim + Title + Liquid Glass Action Chips */}
        <div
          data-player-ui="true"
          className={`relative z-40 w-full pt-2.5 pb-5 sm:pb-7 bg-gradient-to-b from-black/80 via-black/35 to-transparent flex items-center justify-between gap-1.5 sm:gap-3 ${leftClearanceClass} ${rightClearanceClass} ${
            controlsVisible || streamStatus === 'error' ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
          style={{
            paddingTop: 'max(10px, env(safe-area-inset-top, 10px))',
          }}
        >
          <div className="min-w-0 flex-1 flex items-center gap-1.5 sm:gap-2 text-white">
            <h2 className="text-xs sm:text-base font-semibold truncate text-white drop-shadow">
              {title}
            </h2>
            {mediaType === 'tv' && (
              <span className="text-[10px] sm:text-sm text-white/75 shrink-0 tabular-nums whitespace-nowrap">
                <span className="sm:hidden">S{season}E{episode}</span>
                <span className="hidden sm:inline">· S{season} · E{episode}</span>
              </span>
            )}
          </div>

          <div className="relative flex items-center gap-1.5 sm:gap-2 shrink-0">
            {mediaType === 'tv' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveMenu('none');
                  setIsEpisodeDrawerOpen(true);
                }}
                aria-label="Episodes"
                className="min-h-[38px] sm:min-h-[42px] px-2.5 sm:px-3.5 rounded-2xl bg-white/[0.11] hover:bg-white/[0.2] border border-white/20 shadow-[0_8px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-2xl text-white text-[11px] sm:text-sm font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0 whitespace-nowrap active:scale-95"
              >
                <ListVideo size={14} />
                <span className="sm:hidden">Eps</span>
                <span className="hidden sm:inline">Episodes</span>
              </button>
            )}

            {/* Dedicated Stream / Mirror Switcher Button */}
            {(!hasPreResolvedSources ? activeServerId === '1' && streamSources.length > 0 : streamSources.length > 1) && (
              <div className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setHoverSeek(null);
                    setActiveMenu((m) => (m === 'streams' ? 'none' : 'streams'));
                  }}
                  aria-label="Select Stream Source"
                  className="min-h-[38px] sm:min-h-[42px] px-2.5 sm:px-3.5 rounded-2xl bg-white/[0.11] hover:bg-white/[0.2] border border-white/20 shadow-[0_8px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-2xl text-white text-[11px] sm:text-sm font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0 whitespace-nowrap active:scale-95"
                >
                  <Layers size={13} />
                  <span className="sm:hidden">Stream</span>
                  <span className="hidden sm:inline max-w-[140px] truncate">
                    {streamSources[activeSourceIndex]?.label || 'Stream'}
                  </span>
                  <ChevronDown size={13} className={`transition-transform ${activeMenu === 'streams' ? 'rotate-180' : ''}`} />
                </button>

                {activeMenu === 'streams' && (
                  <div className="absolute top-[calc(100%+8px)] right-0 w-56 sm:w-64 max-w-[calc(100vw_-_24px)] max-h-[min(48vh,calc(100vh_-_185px))] overflow-y-auto rounded-2xl bg-[#0c0c14]/90 backdrop-blur-3xl border border-white/20 p-1.5 shadow-[0_24px_64px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.16)] z-50">
                    <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/60 border-b border-white/10 mb-1">
                      {activeServerLabel} Streams ({streamSources.length})
                    </div>
                    {streamSources.map((src, idx) => {
                      const active = idx === activeSourceIndex;
                      return (
                        <button
                          key={src.id || `${src.label}-${idx}`}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            userManualStreamPickRef.current = true;
                            savePreferredStreamProvider(src.id, src.label);
                            setActiveMenu('none');
                            if (idx === activeSourceIndex) return;
                            switchResumeTimeRef.current = videoRef.current?.currentTime || 0;
                            setActiveSourceIndex(idx);
                            showToast(`Switched to ${src.label}`);
                          }}
                          className={`w-full min-h-[38px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left text-xs sm:text-sm font-medium transition cursor-pointer ${
                            active ? 'bg-white text-black font-semibold' : 'text-white/90 hover:bg-white/15'
                          }`}
                        >
                          <span className="truncate">{src.label}</span>
                          {active && <Check size={14} className="shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Top-Right Server Selector (Server 1, Server 2, Server 3) */}
            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setHoverSeek(null);
                  setActiveMenu((m) => (m === 'server' ? 'none' : 'server'));
                }}
                aria-label="Select Server"
                className="min-h-[38px] sm:min-h-[42px] px-2.5 sm:px-3.5 rounded-2xl bg-white/[0.11] hover:bg-white/[0.2] border border-white/20 shadow-[0_8px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-2xl text-white text-[11px] sm:text-sm font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0 whitespace-nowrap active:scale-95"
              >
                <Server size={13} />
                <span>
                  {serverOptions?.find((s) => s.id === activeServerId)?.name || 'Server 1'}
                </span>
                <ChevronDown size={13} className={`transition-transform ${activeMenu === 'server' ? 'rotate-180' : ''}`} />
              </button>

              {activeMenu === 'server' && (
                <div className="absolute top-[calc(100%+8px)] right-0 w-56 sm:w-64 max-w-[calc(100vw_-_24px)] max-h-[min(48vh,calc(100vh_-_185px))] overflow-y-auto rounded-2xl bg-[#0c0c14]/90 backdrop-blur-3xl border border-white/20 p-1.5 shadow-[0_24px_64px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.16)] z-50">
                  <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/60 border-b border-white/10 mb-1">
                    Servers
                  </div>
                  {(serverOptions && serverOptions.length > 0
                    ? serverOptions
                    : [{ id: '1', name: 'Server 1', tag: 'MooFlix Custom • Ad-Free HD' }]
                  ).map((srv) => {
                    const isSrvActive = srv.id === activeServerId;
                    return (
                      <button
                        key={srv.id}
                        type="button"
                        data-server={srv.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveMenu('none');
                          if (!isSrvActive && onServerSelect) {
                            onServerSelect(srv.id);
                          }
                        }}
                        className={`w-full min-h-[38px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                          isSrvActive ? 'bg-white text-black font-semibold' : 'text-white hover:bg-white/15'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-semibold truncate">{srv.name}</div>
                          {srv.tag && (
                            <div className={`text-[10px] truncate ${isSrvActive ? 'text-black/70' : 'text-white/55'}`}>
                              {srv.tag}
                            </div>
                          )}
                        </div>
                        {isSrvActive && <Check size={14} className="shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Center Transport Row (-10s, Play/Pause, +10s) in iOS 27 Liquid Glass */}
        {streamStatus !== 'error' && activeMenu === 'none' && !isEpisodeDrawerOpen ? (
          <div
            data-player-ui="true"
            className={`flex items-center justify-center gap-7 sm:gap-12 ${
              controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            {!isLiveStream && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  seekBy(-10);
                }}
                aria-label="Rewind 10 seconds"
                className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-white/[0.12] hover:bg-white/[0.22] border border-white/25 backdrop-blur-2xl shadow-[0_10px_30px_rgba(0,0,0,0.5),inset_0_1px_1px_rgba(255,255,255,0.28)] text-white flex items-center justify-center transition active:scale-95 cursor-pointer"
              >
                <RotateCcw size={20} />
              </button>
            )}

            {isPlayLoading ? (
              <div className="w-16 h-16 sm:w-20 sm:h-20 pointer-events-none" aria-hidden="true" />
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlayPause();
                }}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-white/95 text-black hover:bg-white flex items-center justify-center shadow-[0_12px_40px_rgba(255,255,255,0.28),0_8px_24px_rgba(0,0,0,0.6),inset_0_2px_3px_rgba(255,255,255,0.9)] transition active:scale-95 cursor-pointer"
              >
                {isPlaying ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" className="ml-0.5" />}
              </button>
            )}

            {!isLiveStream && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  seekBy(10);
                }}
                aria-label="Forward 10 seconds"
                className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-white/[0.12] hover:bg-white/[0.22] border border-white/25 backdrop-blur-2xl shadow-[0_10px_30px_rgba(0,0,0,0.5),inset_0_1px_1px_rgba(255,255,255,0.28)] text-white flex items-center justify-center transition active:scale-95 cursor-pointer"
              >
                <RotateCw size={20} />
              </button>
            )}
          </div>
        ) : (
          <div />
        )}

        {/* Bottom Scrim + Series Prev/Next Row + Floating iOS 27 Liquid Glass Dock */}
        {streamStatus !== 'error' ? (
          <div
            data-player-ui="true"
            className={`relative w-full pt-4 sm:pt-6 pb-2.5 sm:pb-4 px-2.5 sm:px-5 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex flex-col gap-1.5 sm:gap-2 ${
              controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
            style={{
              paddingBottom: 'max(10px, env(safe-area-inset-bottom, 10px))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Series Prev / Next Episode Row Above Dock (no Skip button) */}
            {mediaType === 'tv' && (
              <div className="flex items-center justify-between gap-2 px-0.5">
                <button
                  type="button"
                  onClick={handlePrevEpisode}
                  disabled={!prevEpisodeTarget}
                  aria-label="Previous episode"
                  className={`min-h-[36px] sm:min-h-[40px] px-3 sm:px-3.5 rounded-2xl border backdrop-blur-2xl text-xs sm:text-sm font-semibold flex items-center gap-1 transition whitespace-nowrap shrink-0 ${
                    prevEpisodeTarget
                      ? 'bg-white/[0.12] hover:bg-white/[0.22] border-white/20 shadow-[0_8px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.22)] text-white cursor-pointer active:scale-95'
                      : 'bg-white/[0.04] border-white/10 text-white/35 cursor-not-allowed'
                  }`}
                >
                  <ChevronLeft size={15} />
                  <span>Prev</span>
                </button>

                <button
                  type="button"
                  onClick={handleNextEpisode}
                  disabled={!nextEpisodeTarget}
                  aria-label="Next episode"
                  className={`min-h-[36px] sm:min-h-[40px] px-3 sm:px-3.5 rounded-2xl border backdrop-blur-2xl text-xs sm:text-sm font-semibold flex items-center gap-1 transition whitespace-nowrap shrink-0 ${
                    nextEpisodeTarget
                      ? 'bg-white/[0.12] hover:bg-white/[0.22] border-white/20 shadow-[0_8px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.22)] text-white cursor-pointer active:scale-95'
                      : 'bg-white/[0.04] border-white/10 text-white/35 cursor-not-allowed'
                  }`}
                >
                  <span>Next</span>
                  <ChevronRight size={15} />
                </button>
              </div>
            )}

            {/* Floating iOS 27 Liquid Glass Dock */}
            <div className="rounded-2xl sm:rounded-3xl bg-[#0b0b12]/72 backdrop-blur-2xl border border-white/[0.18] shadow-[0_16px_48px_rgba(0,0,0,0.75),inset_0_1px_1px_rgba(255,255,255,0.2)] px-2.5 sm:px-4 pt-2 pb-1.5 sm:py-2.5 flex flex-col gap-1 sm:gap-1.5">
              {isLiveStream ? (
                <div className="flex items-center justify-between gap-2 px-1 py-1 border-b border-white/12 mb-0.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white whitespace-nowrap">
                    <span className="w-2 h-2 rounded-full bg-[#e50914] animate-pulse shrink-0" />
                    <span className="tracking-wide uppercase">Live Broadcast</span>
                  </div>
                  {streamSources[activeSourceIndex]?.label && (
                    <span className="text-[11px] text-white/65 truncate max-w-[180px]">
                      {streamSources[activeSourceIndex].label}
                    </span>
                  )}
                </div>
              ) : (
                <>
                  {/* Mobile-only clean timecode row */}
                  <div className="flex sm:hidden items-center justify-between px-1 text-[11px] font-medium text-white/90 tabular-nums whitespace-nowrap">
                    <div>
                      <span>{formatClock(currentTime)}</span>
                      <span className="text-white/55 mx-1">/</span>
                      <span className="text-white/75">{formatClock(duration)}</span>
                    </div>
                    {streamSources[activeSourceIndex]?.label && (
                      <span className="text-[10px] text-white/60 truncate max-w-[150px]">
                        {streamSources[activeSourceIndex].label}
                      </span>
                    )}
                  </div>

                  {/* Interactive Liquid Glass Scrubber Bar with Visual Frame Preview */}
                  <div
                    ref={progressBarRef}
                    onPointerDown={handleBarPointerDown}
                    onPointerMove={handleBarPointerMove}
                    onPointerUp={handleBarPointerUp}
                    onPointerLeave={() => setHoverSeek(null)}
                    className="group relative w-full h-5 sm:h-6 flex items-center cursor-pointer touch-none"
                  >
                    {hoverSeek && activeMenu === 'none' && (() => {
                      const matchedCue = thumbnailCues.find(
                        (c) => hoverSeek.time >= c.start && hoverSeek.time <= c.end
                      );
                      return (
                        <div
                          className="absolute bottom-[calc(100%+12px)] -translate-x-1/2 w-[152px] sm:w-[164px] rounded-2xl overflow-hidden bg-[#0c0c14]/92 backdrop-blur-2xl border border-white/25 shadow-[0_16px_40px_rgba(0,0,0,0.85)] pointer-events-none z-40"
                          style={{ left: `clamp(82px, ${hoverSeek.leftPct}%, calc(100% - 82px))` }}
                        >
                          <div className="relative w-full h-[86px] sm:h-[92px] bg-neutral-900 overflow-hidden flex items-center justify-center">
                            {matchedCue ? (
                              matchedCue.w && matchedCue.h ? (
                                <div
                                  className="relative overflow-hidden"
                                  style={{
                                    width: `${matchedCue.w}px`,
                                    height: `${matchedCue.h}px`,
                                    transform: `scale(${164 / matchedCue.w}, ${92 / matchedCue.h})`,
                                    transformOrigin: 'top left',
                                  }}
                                >
                                  <img
                                    src={matchedCue.url}
                                    alt="Preview frame"
                                    referrerPolicy="no-referrer"
                                    style={{
                                      maxWidth: 'none',
                                      width: 'auto',
                                      height: 'auto',
                                      transform: `translate(-${matchedCue.x || 0}px, -${matchedCue.y || 0}px)`,
                                    }}
                                  />
                                </div>
                              ) : (
                                <img
                                  src={matchedCue.url}
                                  alt="Preview frame"
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              )
                            ) : previewThumbUrl ? (
                              <img
                                src={previewThumbUrl}
                                alt="Preview frame"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full bg-gradient-to-br from-neutral-800 via-neutral-900 to-black flex items-center justify-center">
                                <Play size={18} className="text-white/40" />
                              </div>
                            )}
                          </div>
                          <div className="py-1 text-center text-[11px] font-semibold text-white tabular-nums bg-black/75 border-t border-white/10">
                            {formatClock(hoverSeek.time)}
                          </div>
                        </div>
                      );
                    })()}
                    <div className="relative w-full h-1.5 group-hover:h-2 transition-all rounded-full bg-white/20 overflow-hidden">
                      <div
                        className="absolute inset-y-0 left-0 bg-white/35 rounded-full"
                        style={{ width: `${bufferedPercent}%` }}
                      />
                      <div
                        className="absolute inset-y-0 left-0 bg-white rounded-full shadow-[0_0_10px_rgba(255,255,255,0.6)]"
                        style={{ width: `${playedPercent}%` }}
                      />
                    </div>
                    <div
                      className="absolute w-3.5 h-3.5 sm:w-4 sm:h-4 rounded-full bg-white shadow-[0_0_12px_rgba(255,255,255,0.75)] -translate-x-1/2 pointer-events-none transition-transform group-hover:scale-110"
                      style={{ left: `${playedPercent}%` }}
                    />
                  </div>
                </>
              )}

              {/* Control Buttons Row */}
              <div className="flex items-center justify-between gap-1 sm:gap-2">
                {/* Left Cluster: Play, Volume (+ desktop slider), Tabular Timecode or LIVE */}
                <div className="flex items-center gap-0.5 sm:gap-1.5 min-w-0">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    aria-label={isPlayLoading ? 'Loading stream' : isPlaying ? 'Pause' : 'Play'}
                    className="min-w-[34px] min-h-[36px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-xl text-white hover:bg-white/[0.14] transition cursor-pointer shrink-0"
                  >
                    {isPlayLoading ? (
                      <Loader2 size={18} className="animate-spin" />
                    ) : isPlaying ? (
                      <Pause size={18} fill="currentColor" />
                    ) : (
                      <Play size={18} fill="currentColor" />
                    )}
                  </button>

                  {/* Volume Control */}
                  <div className="flex items-center gap-1 group/vol shrink-0">
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      aria-label={isMuted ? 'Unmute' : 'Mute'}
                      className="min-w-[34px] min-h-[36px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-xl text-white hover:bg-white/[0.14] transition cursor-pointer"
                    >
                      {isMuted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={isMuted ? 0 : volume}
                      onChange={(e) => handleVolumeChange(Number(e.target.value))}
                      aria-label="Volume"
                      className="hidden lg:block w-20 accent-white cursor-pointer h-1.5"
                    />
                  </div>

                  {/* Desktop & Tablet Tabular Timecode OR Live Indicator */}
                  {isLiveStream ? (
                    <span className="hidden sm:inline-flex items-center gap-1.5 pl-1.5 text-xs font-semibold uppercase tracking-wider text-white/90 whitespace-nowrap">
                      <span className="w-2 h-2 rounded-full bg-[#e50914] animate-pulse" />
                      <span>LIVE</span>
                    </span>
                  ) : (
                    <div className="hidden sm:flex items-center text-xs sm:text-sm font-medium text-white tabular-nums whitespace-nowrap pl-1">
                      <span>{formatClock(currentTime)}</span>
                      <span className="text-white/60 mx-1">/</span>
                      <span className="text-white/75">{formatClock(duration)}</span>
                    </div>
                  )}
                </div>

                {/* Right Cluster: Audio, CC, Speed, Quality, Fit/Crop/Stretch icon, PiP, Fullscreen */}
                <div className="relative flex items-center gap-0.5 sm:gap-1 shrink-0">
                  {/* Separate Audio Track Button */}
                  <button
                    type="button"
                    onClick={() => {
                      setHoverSeek(null);
                      setActiveMenu((m) => (m === 'audio' ? 'none' : 'audio'));
                    }}
                    aria-label="Audio Language"
                    className={`min-w-[34px] min-h-[36px] sm:min-h-[44px] px-1.5 sm:px-2.5 rounded-xl text-white hover:bg-white/[0.14] flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
                      activeMenu === 'audio' ? 'bg-white/20' : ''
                    }`}
                  >
                    <AudioLines size={16} />
                    <span className="hidden md:inline">Audio</span>
                  </button>

                  {/* Separate Subtitles Button */}
                  <button
                    type="button"
                    onClick={() => {
                      setHoverSeek(null);
                      setActiveMenu((m) => (m === 'subtitles' ? 'none' : 'subtitles'));
                    }}
                    aria-label="Subtitles"
                    className={`min-w-[34px] min-h-[36px] sm:min-h-[44px] px-1.5 sm:px-2.5 rounded-xl text-white hover:bg-white/[0.14] flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
                      activeMenu === 'subtitles' || selectedSubtitleId !== 'off' ? 'bg-white/20' : ''
                    }`}
                  >
                    <Captions size={17} />
                    <span className="hidden md:inline">CC</span>
                  </button>

                  {/* Speed Selector (VOD only; hidden on live sports) */}
                  {!isLiveStream && (
                    <button
                      type="button"
                      onClick={() => {
                        setHoverSeek(null);
                        setActiveMenu((m) => (m === 'speed' ? 'none' : 'speed'));
                      }}
                      aria-label="Playback speed"
                      className="min-w-[40px] min-h-[36px] sm:min-h-[44px] px-1.5 sm:px-2.5 rounded-xl text-white hover:bg-white/[0.14] flex items-center justify-center gap-1 text-[11px] sm:text-sm font-medium transition cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Gauge size={16} />
                      <span className="tabular-nums">{playbackRate}x</span>
                    </button>
                  )}

                  {/* Video Quality Selector (shows live adaptive Auto resolution on desktop/tablet) */}
                  <button
                    type="button"
                    onClick={() => {
                      setHoverSeek(null);
                      setActiveMenu((m) => (m === 'quality' ? 'none' : 'quality'));
                    }}
                    aria-label="Video quality"
                    className="min-w-[34px] min-h-[36px] sm:min-h-[44px] px-1.5 sm:px-2.5 rounded-xl text-white hover:bg-white/[0.14] flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium transition cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <SlidersHorizontal size={16} />
                    <span className="hidden sm:inline tabular-nums">{activeQualityLabel}</span>
                  </button>

                  {/* Aspect / Scale Mode Cycle Button: Fit / Crop / Stretch (icon-only) */}
                  <button
                    type="button"
                    onClick={handleCycleScaleMode}
                    aria-label={`Screen mode: ${SCALE_MODE_META[scaleMode].label}`}
                    title={`Screen: ${SCALE_MODE_META[scaleMode].label} (Fit / Crop / Stretch)`}
                    className={`min-w-[34px] min-h-[36px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-xl text-white hover:bg-white/[0.14] transition cursor-pointer shrink-0 ${
                      scaleMode !== 'fit' ? 'bg-white/20' : ''
                    }`}
                  >
                    {scaleMode === 'fit' ? (
                      <Ratio size={16} />
                    ) : scaleMode === 'crop' ? (
                      <Crop size={16} />
                    ) : (
                      <MoveHorizontal size={16} />
                    )}
                  </button>

                  {/* Picture-in-Picture (PiP) Button */}
                  <button
                    type="button"
                    onClick={handleTogglePip}
                    aria-label={isPipActive ? 'Exit Picture in Picture' : 'Picture in Picture'}
                    title="Picture in Picture"
                    className={`min-w-[34px] min-h-[36px] sm:min-w-[44px] sm:min-h-[44px] px-1.5 sm:px-2.5 rounded-xl text-white hover:bg-white/[0.14] flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
                      isPipActive ? 'bg-white/20' : ''
                    }`}
                  >
                    <PictureInPicture2 size={17} />
                    <span className="hidden lg:inline">PiP</span>
                  </button>

                  {/* Fullscreen */}
                  <button
                    type="button"
                    onClick={handleToggleFullscreen}
                    aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                    className="min-w-[34px] min-h-[36px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-xl text-white hover:bg-white/[0.14] transition cursor-pointer shrink-0"
                  >
                    {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
                  </button>

                  {/* POPOVER: Playback Speed */}
                  {activeMenu === 'speed' && (
                    <div className="absolute bottom-[calc(100%+12px)] right-0 w-44 max-w-[calc(100vw_-_24px)] max-h-[min(50vh,calc(100vh_-_185px))] overflow-y-auto rounded-2xl bg-[#0c0c14]/90 backdrop-blur-3xl border border-white/20 p-1.5 shadow-[0_24px_64px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.16)] z-50">
                      <div className="px-2.5 py-1.5 text-xs font-semibold text-white/70 border-b border-white/10 mb-1">
                        Playback Speed
                      </div>
                      {SPEED_OPTIONS.map((rate) => {
                        const active = playbackRate === rate;
                        return (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => handleSelectSpeed(rate)}
                            className={`w-full min-h-[36px] px-2.5 rounded-xl flex items-center justify-between text-xs sm:text-sm font-medium transition cursor-pointer ${
                              active ? 'bg-white text-black font-semibold' : 'text-white hover:bg-white/15'
                            }`}
                          >
                            <span className="tabular-nums">{rate === 1 ? '1x Normal' : `${rate}x`}</span>
                            {active && <Check size={14} />}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* POPOVER: Quality */}
                  {activeMenu === 'quality' && (
                    <div className="absolute bottom-[calc(100%+12px)] right-0 w-52 max-w-[calc(100vw_-_24px)] max-h-[min(50vh,calc(100vh_-_185px))] overflow-y-auto rounded-2xl bg-[#0c0c14]/90 backdrop-blur-3xl border border-white/20 p-1.5 shadow-[0_24px_64px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.16)] z-50">
                      <div className="px-2.5 py-1.5 text-xs font-semibold text-white/70 border-b border-white/10 mb-1">
                        Video Quality
                      </div>
                      {qualityLevels.map((lvl) => {
                        const active = selectedQualityIndex === lvl.index;
                        const labelText =
                          lvl.index === -1 && autoActiveHeight
                            ? `Auto (${autoActiveHeight}p)`
                            : lvl.label;
                        return (
                          <button
                            key={`${lvl.index}-${lvl.label}`}
                            type="button"
                            onClick={() => handleSelectQuality(lvl.index, lvl.label)}
                            className={`w-full min-h-[36px] px-2.5 rounded-xl flex items-center justify-between text-xs sm:text-sm font-medium transition cursor-pointer ${
                              active ? 'bg-white text-black font-semibold' : 'text-white hover:bg-white/15'
                            }`}
                          >
                            <span className="tabular-nums">{labelText}</span>
                            {active && <Check size={14} />}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* POPOVER: Separate Audio Tracks */}
                  {activeMenu === 'audio' && (
                    <div className="absolute bottom-[calc(100%+12px)] right-0 w-56 sm:w-64 max-w-[calc(100vw_-_24px)] max-h-[min(50vh,calc(100vh_-_185px))] overflow-y-auto rounded-2xl bg-[#0c0c14]/90 backdrop-blur-3xl border border-white/20 p-1.5 shadow-[0_24px_64px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.16)] z-50">
                      <div className="px-2.5 py-1.5 text-xs font-semibold text-white/70 border-b border-white/10 mb-1">
                        Audio Language ({audioTracks.length || 1})
                      </div>
                      <div className="space-y-1">
                        {audioTracks.length > 0 ? (
                          audioTracks.map((aud) => {
                            const active = selectedAudioIndex === aud.index;
                            return (
                              <button
                                key={`${aud.index}-${aud.label}`}
                                type="button"
                                onClick={() => handleSelectAudio(aud.index, aud.label)}
                                className={`w-full min-h-[36px] px-2.5 rounded-xl flex items-center justify-between text-xs sm:text-sm font-medium transition cursor-pointer ${
                                  active
                                    ? 'bg-white text-black font-semibold'
                                    : 'text-white hover:bg-white/15'
                                }`}
                              >
                                <span className="truncate">{aud.label}</span>
                                {active && <Check size={14} />}
                              </button>
                            );
                          })
                        ) : (
                          <div className="px-2.5 py-2.5 rounded-xl bg-white text-black text-xs sm:text-sm font-semibold flex items-center justify-between">
                            <span>Default Audio</span>
                            <Check size={14} />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* POPOVER: Separate Subtitles */}
                  {activeMenu === 'subtitles' && (
                    <div className="absolute bottom-[calc(100%+12px)] right-0 w-56 sm:w-64 max-w-[calc(100vw_-_24px)] max-h-[min(50vh,calc(100vh_-_185px))] overflow-y-auto rounded-2xl bg-[#0c0c14]/90 backdrop-blur-3xl border border-white/20 p-1.5 shadow-[0_24px_64px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.16)] z-50">
                      <div className="px-2.5 py-1.5 text-xs font-semibold text-white/70 border-b border-white/10 mb-1">
                        Subtitles ({allSubtitles.length})
                      </div>
                      <div className="space-y-1">
                        <button
                          type="button"
                          onClick={() => handleSelectSubtitle('off', 'Off')}
                          className={`w-full min-h-[36px] px-2.5 rounded-xl flex items-center justify-between text-xs sm:text-sm font-medium transition cursor-pointer ${
                            selectedSubtitleId === 'off'
                              ? 'bg-white text-black font-semibold'
                              : 'text-white hover:bg-white/15'
                          }`}
                        >
                          <span>Off</span>
                          {selectedSubtitleId === 'off' && <Check size={14} />}
                        </button>
                        {allSubtitles.map((sub) => {
                          const active = selectedSubtitleId === sub.id;
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={() => handleSelectSubtitle(sub.id, sub.label)}
                              className={`w-full min-h-[36px] px-2.5 rounded-xl flex items-center justify-between text-xs sm:text-sm font-medium transition cursor-pointer ${
                                active
                                  ? 'bg-white text-black font-semibold'
                                  : 'text-white hover:bg-white/15'
                              }`}
                            >
                              <span className="truncate">{sub.label}</span>
                              {active && <Check size={14} />}
                            </button>
                          );
                        })}
                        {allSubtitles.length === 0 && (
                          <p className="px-2.5 py-2 text-xs text-white/60">
                            No subtitle tracks detected for this stream.
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div />
        )}
      </div>

      {/* TV SEASON & EPISODE DRAWER (iOS 27 Liquid Glass) */}
      {mediaType === 'tv' && isEpisodeDrawerOpen && (
        <div
          data-player-ui="true"
          className="absolute inset-0 z-50 bg-black/55 backdrop-blur-md flex justify-end"
          onClick={() => setIsEpisodeDrawerOpen(false)}
        >
          <div
            className="w-full sm:w-[400px] h-full bg-[#0b0b13]/90 backdrop-blur-3xl border-l border-white/20 flex flex-col text-white shadow-[0_24px_64px_rgba(0,0,0,0.9),inset_0_1px_1px_rgba(255,255,255,0.16)]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="px-4 py-3.5 border-b border-white/12 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-semibold truncate text-white">
                  {title}
                </h3>
                <p className="text-xs text-white/65 tabular-nums">
                  Season {drawerSeason} · Currently on S{season} E{episode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsEpisodeDrawerOpen(false)}
                aria-label="Close episodes"
                className="min-w-[40px] min-h-[40px] rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Season Tabs */}
            {seasons.length > 0 && (
              <div className="px-4 py-2.5 border-b border-white/10 flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
                {seasons.map((s) => {
                  const active = drawerSeason === s.seasonNumber;
                  return (
                    <button
                      key={s.seasonNumber}
                      type="button"
                      onClick={() => setDrawerSeason(s.seasonNumber)}
                      className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-white text-black'
                          : 'bg-white/10 text-white/80 hover:bg-white/20 hover:text-white'
                      }`}
                    >
                      {s.name}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Episode List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {loadingEpisodes ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-white/70">
                  <div className="w-7 h-7 rounded-full border-2 border-white/25 border-t-white animate-spin" />
                  <span className="text-xs">Loading episodes...</span>
                </div>
              ) : drawerEpisodes.length === 0 ? (
                <p className="py-10 text-center text-xs text-white/60">
                  No episodes found for Season {drawerSeason}.
                </p>
              ) : (
                drawerEpisodes.map((ep) => {
                  const isCurrent = drawerSeason === season && ep.episodeNumber === episode;
                  return (
                    <button
                      key={ep.id || ep.episodeNumber}
                      type="button"
                      onClick={() => {
                        setIsEpisodeDrawerOpen(false);
                        onEpisodeSelect?.(drawerSeason, ep.episodeNumber);
                      }}
                      className={`w-full p-2.5 rounded-xl border text-left flex items-center gap-3 transition cursor-pointer ${
                        isCurrent
                          ? 'bg-white/15 border-white text-white'
                          : 'bg-white/[0.04] border-white/10 hover:bg-white/10 hover:border-white/25 text-white'
                      }`}
                    >
                      <div className="w-24 aspect-video rounded-lg bg-white/10 overflow-hidden shrink-0 relative flex items-center justify-center">
                        {ep.stillPath ? (
                          <img
                            src={ep.stillPath}
                            alt={ep.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Play size={16} className="text-white/60" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white tabular-nums">
                            E{ep.episodeNumber} · {ep.name}
                          </span>
                          {isCurrent && <ChevronRight size={14} className="shrink-0 text-white" />}
                        </div>
                        {ep.overview && (
                          <p className="text-[11px] text-white/65 line-clamp-2 mt-0.5">
                            {ep.overview}
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CustomHlsPlayer;
