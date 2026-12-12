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

interface TextSubtitleCue {
  start: number;
  end: number;
  lines: string[];
}

function cleanCueLine(raw: string): string {
  return raw
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .trim();
}

function parseWebVttCues(vttText: string): TextSubtitleCue[] {
  const cleaned = vttText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = cleaned.split(/\n{2,}/);
  const cues: TextSubtitleCue[] = [];

  for (const block of blocks) {
    const rawLines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (rawLines.length === 0) continue;
    const headerUpper = rawLines[0].toUpperCase();
    if (
      headerUpper.startsWith('WEBVTT') ||
      headerUpper.startsWith('NOTE') ||
      headerUpper.startsWith('STYLE') ||
      headerUpper.startsWith('REGION')
    ) {
      continue;
    }

    const timeLineIdx = rawLines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;

    const timeParts = rawLines[timeLineIdx].split('-->');
    if (timeParts.length < 2) continue;

    const start = parseVttTimestamp(timeParts[0].trim());
    const endToken = timeParts[1].trim().split(/\s+/)[0] || '';
    const end = parseVttTimestamp(endToken);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

    const textLines = rawLines
      .slice(timeLineIdx + 1)
      .map(cleanCueLine)
      .filter(Boolean);

    if (textLines.length > 0) {
      cues.push({ start, end, lines: textLines });
    }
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
  const [subtitlesLoading, setSubtitlesLoading] = useState<boolean>(false);
  const [subtitlesFetchNonce, setSubtitlesFetchNonce] = useState<number>(0);
  const [subtitleCues, setSubtitleCues] = useState<TextSubtitleCue[]>([]);
  const [subtitleCueLoading, setSubtitleCueLoading] = useState<boolean>(false);
  const [hlsActiveSubtitleLines, setHlsActiveSubtitleLines] = useState<string[]>([]);
  const subtitleCueCacheRef = useRef<Map<string, TextSubtitleCue[]>>(new Map());

  // TV Season & Episode Drawer
  const [isEpisodeDrawerOpen, setIsEpisodeDrawerOpen] = useState<boolean>(false);
  const [seasons, setSeasons] = useState<SeasonOption[]>([]);
  const [drawerSeason, setDrawerSeason] = useState<number>(season);
  const [drawerEpisodes, setDrawerEpisodes] = useState<Episode[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState<boolean>(false);
  const [sourceAttachNonce, setSourceAttachNonce] = useState<number>(0);

  const hideTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const skipTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | null }>({ time: 0, side: null });
  const restoredResumeRef = useRef<boolean>(false);
  const sourcesResolvedAtRef = useRef<number>(0);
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
  const failedSourceIndicesRef = useRef<Set<number>>(new Set());
  const lastSameStreamRefreshRef = useRef<number>(0);
  const abrCappedUntilRef = useRef<number>(0);
  const midRecoveryCountRef = useRef<number>(0);
  const sameUrlReattachCountRef = useRef<number>(0);
  const freshSourcesCacheRef = useRef<{ resolvedAt: number; sources: StreamSourceOption[] } | null>(null);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewHlsRef = useRef<Hls | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCacheRef = useRef<Map<number, string>>(new Map());
  const previewDebounceRef = useRef<number | null>(null);
  const previewInitUrlRef = useRef<string>('');
  const previewReadyRef = useRef<boolean>(false);
  const pendingPreviewBucketRef = useRef<number>(0);
  const hoverActiveRef = useRef<boolean>(false);

  useEffect(() => {
    hoverActiveRef.current = Boolean(hoverSeek);
  }, [hoverSeek]);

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

  // Reset selected/cached subtitles only when switching title or episode
  useEffect(() => {
    setExternalSubTracks([]);
    setSubtitleCues([]);
    setHlsActiveSubtitleLines([]);
    setSelectedSubtitleId('off');
  }, [isLiveStream, hasPreResolvedSources, tmdbId, mediaType, season, episode]);

  // Fetch external subtitles in parallel (non-blocking)
  useEffect(() => {
    if (isLiveStream || hasPreResolvedSources || !tmdbId) {
      setSubtitlesLoading(false);
      return;
    }
    const controller = new AbortController();
    let alive = true;
    setSubtitlesLoading(true);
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
        if (!alive) return;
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
      .catch(() => {})
      .finally(() => {
        if (alive) setSubtitlesLoading(false);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [isLiveStream, hasPreResolvedSources, tmdbId, imdbId, mediaType, season, episode, subtitlesFetchNonce]);

  // Reset per-title refs only when title/episode/source list changes
  useEffect(() => {
    restoredResumeRef.current = false;
    switchResumeTimeRef.current = null;
    sourcesResolvedAtRef.current = 0;
    quickRefreshCountRef.current = 0;
    hadPlaybackThisSessionRef.current = false;
    lastGoodTimeRef.current = 0;
    userManualStreamPickRef.current = false;
    failedSourceIndicesRef.current.clear();
    lastSameStreamRefreshRef.current = 0;
    abrCappedUntilRef.current = 0;
    midRecoveryCountRef.current = 0;
    sameUrlReattachCountRef.current = 0;
    freshSourcesCacheRef.current = null;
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
        setErrorMsg(`Switching to a working stream for this title...`);
        setIsBuffering(false);
        onStreamUnavailable?.(`Switching to a working stream for this title...`);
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
          if (attempt < 2) {
            const delayMs = attempt === 0 ? 900 : 2000;
            retryTimer = window.setTimeout(() => {
              if (mounted) resolveSources(attempt + 1);
            }, delayMs);
            return;
          }
          const msg = `${activeServerLabel} is temporarily busy. Please retry or switch to another server.`;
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
        if (attempt < 2) {
          const delayMs = attempt === 0 ? 900 : 2000;
          retryTimer = window.setTimeout(() => {
            if (mounted) resolveSources(attempt + 1);
          }, delayMs);
          return;
        }
        const msg = `${activeServerLabel} is temporarily busy. Please retry or switch to another server.`;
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

  // Proactive silent background token refresh every 18 minutes for VOD so long movies never hit 30-min CDN expiry stalls
  useEffect(() => {
    if (isLiveStream || hasPreResolvedSources || !tmdbId || streamSources.length === 0) return;

    let mounted = true;
    let inFlightCtrl: AbortController | null = null;

    const intervalId = window.setInterval(async () => {
      if (!mounted || inFlightCtrl) return;
      const lastResolved = Math.max(
        sourcesResolvedAtRef.current || 0,
        freshSourcesCacheRef.current?.resolvedAt || 0
      );
      if (Date.now() - lastResolved < 18 * 60 * 1000) return;

      const ctrl = new AbortController();
      inFlightCtrl = ctrl;
      const timer = window.setTimeout(() => ctrl.abort(), 12000);
      try {
        const params = new URLSearchParams({
          type: mediaType,
          tmdbId: String(tmdbId),
          r: `keepalive-${Date.now()}`,
        });
        if (imdbId && /^tt\d+$/i.test(imdbId)) params.set('imdbId', imdbId);
        if (mediaType === 'tv') {
          params.set('s', String(season));
          params.set('e', String(episode));
        }
        const res = await fetch(`/api/custom-player/stream?${params.toString()}`, {
          signal: ctrl.signal,
        });
        if (!res.ok || !mounted) return;
        const data = await res.json().catch(() => ({}));
        const list: StreamSourceOption[] = Array.isArray(data?.sources) ? data.sources : [];
        if (data?.available && list.length > 0) {
          freshSourcesCacheRef.current = {
            resolvedAt: Date.now(),
            sources: orderSourcesByPreference(list),
          };
        }
      } catch {
      } finally {
        window.clearTimeout(timer);
        if (inFlightCtrl === ctrl) inFlightCtrl = null;
      }
    }, 60 * 1000);

    return () => {
      mounted = false;
      window.clearInterval(intervalId);
      try {
        inFlightCtrl?.abort();
      } catch {}
    };
  }, [isLiveStream, hasPreResolvedSources, tmdbId, imdbId, mediaType, season, episode, streamSources.length]);

  // Attach HLS or direct MP4 player whenever the active resolved source changes
  useEffect(() => {
    const activeSource = streamSources[activeSourceIndex];
    if (!activeSource?.url) return;

    let mounted = true;
    let settledReady = false;
    let watchdogTimer: number | null = null;
    let stallInterval: number | null = null;
    let directRetryTimer: number | null = null;
    let netRetryTimer: number | null = null;
    let directRetryCount = 0;
    let didTriggerFailover = false;
    let lastObservedTime = 0;
    let stallStartMs = 0;
    let didNudgeStall = false;
    let warmedCandidateIdx: number | null = null;
    let warmedCandidateOk: boolean | null = null;
    let latestFreshSources: StreamSourceOption[] | null = null;
    const probeControllers = new Set<AbortController>();
    const videoEl = videoRef.current;
    if (!videoEl) return;

    attachedAtRef.current = Date.now();
    fatalNetRetriesRef.current = 0;
    fatalMediaRecoveriesRef.current = 0;

    const findMatchingSource = (
      target: StreamSourceOption,
      pool: StreamSourceOption[]
    ): StreamSourceOption | undefined => {
      const targetId = String(target.id || '').trim().toLowerCase();
      const targetLabel = target.label.trim().toLowerCase();
      return pool.find(
        (s) =>
          (targetId && String(s.id || '').trim().toLowerCase() === targetId) ||
          (targetLabel && s.label.trim().toLowerCase() === targetLabel)
      );
    };

    const mergeFreshUrls = (prev: StreamSourceOption[], freshPool: StreamSourceOption[]): StreamSourceOption[] =>
      prev.map((item) => {
        const hit = findMatchingSource(item, freshPool);
        return hit?.url ? { ...item, url: hit.url } : item;
      });

    const getUntriedSourceIndices = (excludeIdx: number): number[] => {
      const list: number[] = [];
      for (let i = excludeIdx + 1; i < streamSources.length; i++) {
        if (!failedSourceIndicesRef.current.has(i) && streamSources[i]?.url) list.push(i);
      }
      for (let i = 0; i < excludeIdx; i++) {
        if (!failedSourceIndicesRef.current.has(i) && streamSources[i]?.url) list.push(i);
      }
      return list;
    };

    const hasUntriedBackup = () => getUntriedSourceIndices(activeSourceIndex).length > 0;

    const probeCandidateQuick = async (candidateIdx: number): Promise<'ok' | 'timeout' | 'dead'> => {
      const baseCandidate = streamSources[candidateIdx];
      if (!baseCandidate?.url) return 'dead';
      const freshMatch = latestFreshSources ? findMatchingSource(baseCandidate, latestFreshSources) : undefined;
      const candidate = freshMatch?.url ? { ...baseCandidate, url: freshMatch.url } : baseCandidate;
      const isProxyOrSameOrigin =
        candidate.url.startsWith('/api/') || candidate.url.startsWith('/');
      const ctrl = new AbortController();
      probeControllers.add(ctrl);
      const timer = window.setTimeout(() => ctrl.abort(), 3600);
      try {
        const isMp4 = inferStreamType(candidate) === 'mp4';
        const res = await fetch(candidate.url, {
          method: 'GET',
          headers: isMp4 ? { Range: 'bytes=0-1024' } : undefined,
          signal: ctrl.signal,
        });
        res.body?.cancel().catch(() => {});
        return res.ok || res.status === 206 ? 'ok' : 'dead';
      } catch (err: any) {
        if (err?.name === 'AbortError') return 'timeout';
        // External cross-origin MP4/HLS without ACAO can still play inside <video>
        return isProxyOrSameOrigin ? 'dead' : 'ok';
      } finally {
        window.clearTimeout(timer);
        probeControllers.delete(ctrl);
      }
    };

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
      if (netRetryTimer !== null) {
        window.clearTimeout(netRetryTimer);
        netRetryTimer = null;
      }
      for (const ctrl of probeControllers) {
        try {
          ctrl.abort();
        } catch {}
      }
      probeControllers.clear();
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
    setHlsActiveSubtitleLines([]);
    setSelectedSubtitleId((prev) => (prev.startsWith('hls-') ? 'off' : prev));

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
          if (Math.abs(videoEl.currentTime - switchResumeTimeRef.current) > 2) {
            videoEl.currentTime = switchResumeTimeRef.current;
          }
          lastGoodTimeRef.current = switchResumeTimeRef.current;
          switchResumeTimeRef.current = null;
          restoredResumeRef.current = true;
        } catch {}
      }
      attemptAutoplay();
    };

    let sameStreamRefreshInFlight = false;
    const tryRefreshSameStreamUrl = async (options?: { allowSameUrlReattach?: boolean }): Promise<boolean> => {
      if (hasPreResolvedSources) return false;
      if (!mounted || sameStreamRefreshInFlight) return false;

      const captureResumePos = () => {
        const cur = videoEl.currentTime > 2 ? videoEl.currentTime : lastGoodTimeRef.current;
        if (cur > 2) {
          switchResumeTimeRef.current = cur;
          lastGoodTimeRef.current = cur;
        }
      };

      const findMatchingInList = (list: StreamSourceOption[]) => {
        const activeLabelLower = activeSource.label.trim().toLowerCase();
        const activeIdLower = String(activeSource.id || '').trim().toLowerCase();
        return list.find(
          (s) =>
            (activeIdLower && String(s.id || '').trim().toLowerCase() === activeIdLower) ||
            (activeLabelLower && s.label.trim().toLowerCase() === activeLabelLower)
        );
      };

      // 1. Instantly consume pre-warmed background sources if available (< 12 min old)
      const cachedFresh = freshSourcesCacheRef.current;
      if (cachedFresh && Date.now() - cachedFresh.resolvedAt < 12 * 60 * 1000 && cachedFresh.sources.length > 0) {
        latestFreshSources = cachedFresh.sources;
        const matching = findMatchingInList(cachedFresh.sources);
        freshSourcesCacheRef.current = null;
        if (matching && matching.url) {
          if (matching.url !== activeSource.url) {
            captureResumePos();
            sourcesResolvedAtRef.current = cachedFresh.resolvedAt;
            sameUrlReattachCountRef.current = 0;
            setStreamSources((prev) => mergeFreshUrls(prev, cachedFresh.sources));
            return true;
          }
          if (options?.allowSameUrlReattach && sameUrlReattachCountRef.current < 1) {
            captureResumePos();
            sameUrlReattachCountRef.current += 1;
            setSourceAttachNonce((n) => n + 1);
            return true;
          }
        }
      }

      const now = Date.now();
      if (now - lastSameStreamRefreshRef.current < 30 * 1000) return false;

      sameStreamRefreshInFlight = true;
      const ctrl = new AbortController();
      probeControllers.add(ctrl);
      const timer = window.setTimeout(() => ctrl.abort(), 10000);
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
        const res = await fetch(`/api/custom-player/stream?${params.toString()}`, {
          signal: ctrl.signal,
        });
        if (!res.ok || !mounted) return false;
        const data = await res.json().catch(() => ({}));
        const list: StreamSourceOption[] = Array.isArray(data?.sources) ? data.sources : [];
        if (list.length === 0) return false;

        // Only record cooldown after a successful fresh resolution
        latestFreshSources = list;
        lastSameStreamRefreshRef.current = Date.now();
        sourcesResolvedAtRef.current = Date.now();
        const matching = findMatchingInList(list);
        if (matching && matching.url) {
          if (matching.url !== activeSource.url) {
            captureResumePos();
            sameUrlReattachCountRef.current = 0;
            setStreamSources((prev) => mergeFreshUrls(prev, list));
            return true;
          }
          if (options?.allowSameUrlReattach && sameUrlReattachCountRef.current < 1) {
            captureResumePos();
            sameUrlReattachCountRef.current += 1;
            setSourceAttachNonce((n) => n + 1);
            return true;
          }
        }
      } catch {}
      finally {
        window.clearTimeout(timer);
        probeControllers.delete(ctrl);
        sameStreamRefreshInFlight = false;
      }
      return false;
    };

    const advanceOrFail = async (
      fallbackMsg: string,
      options?: { allowTokenRefresh?: boolean; reason?: string }
    ) => {
      if (!mounted || didTriggerFailover) return;
      didTriggerFailover = true;
      clearWatchdog();

      const resumeTarget =
        videoEl.currentTime > 2
          ? videoEl.currentTime
          : lastGoodTimeRef.current > 2
            ? lastGoodTimeRef.current
            : switchResumeTimeRef.current ?? 0;

      if (resumeTarget > 2 && !isLiveStream) {
        switchResumeTimeRef.current = resumeTarget;
        lastGoodTimeRef.current = resumeTarget;
        setCurrentTime(resumeTarget);
      }

      const hadActivePlayback =
        settledReady || hadPlaybackThisSessionRef.current || resumeTarget > 5;

      // 1. On mid-playback expiration/interruption, first try refreshing the exact active stream in place
      if (hadActivePlayback && !isLiveStream && !hasPreResolvedSources && options?.allowTokenRefresh) {
        if (await tryRefreshSameStreamUrl({ allowSameUrlReattach: true })) {
          return;
        }
      }

      if (!mounted) return;

      // Also pick up any pre-warmed background list before probing backup mirrors
      if (
        !latestFreshSources &&
        !isLiveStream &&
        !hasPreResolvedSources &&
        freshSourcesCacheRef.current?.sources?.length
      ) {
        latestFreshSources = freshSourcesCacheRef.current.sources;
        freshSourcesCacheRef.current = null;
      }

      // 2. Always try remaining healthy mirrors instead of dead-ending on an unavailable screen.

      failedSourceIndicesRef.current.add(activeSourceIndex);

      // 3. Auto-failover across healthy Server 1 mirrors (preserving exact timestamp mid-playback)
      const untried = getUntriedSourceIndices(activeSourceIndex);
      if (untried.length > 0) {
        let nextIdx = untried[0];
        if (untried.length > 1) {
          if (warmedCandidateIdx === untried[0] && warmedCandidateOk === true) {
            nextIdx = untried[0];
          } else {
            let foundHealthy = -1;
            for (const candidateIdx of untried.slice(0, 3)) {
              if (!mounted) return;
              const status = await probeCandidateQuick(candidateIdx);
              if (status === 'ok') {
                foundHealthy = candidateIdx;
                break;
              }
              if (status === 'dead') {
                failedSourceIndicesRef.current.add(candidateIdx);
              }
            }
            if (!mounted) return;
            if (foundHealthy !== -1) {
              nextIdx = foundHealthy;
            } else {
              const remaining = getUntriedSourceIndices(activeSourceIndex);
              nextIdx = remaining.length === 0 ? -1 : remaining[0];
            }
          }
        }

        if (nextIdx !== -1 && streamSources[nextIdx]?.url) {
          const nextLabel = streamSources[nextIdx].label;
          midRecoveryCountRef.current = 0;
          sameUrlReattachCountRef.current = 0;
          setIsBuffering(true);
          if (latestFreshSources && latestFreshSources.length > 0) {
            const freshSnapshot = latestFreshSources;
            setStreamSources((prev) => mergeFreshUrls(prev, freshSnapshot));
          }
          setActiveSourceIndex(nextIdx);
          showToast(
            hadActivePlayback && !isLiveStream
              ? `${activeSource.label} interrupted · Resuming on ${nextLabel}`
              : `${activeSource.label} unavailable · Trying ${nextLabel}`
          );
          return;
        }
      }

      // All Server 1 mirrors exhausted — show error UI and notify parent
      setStreamStatus('error');
      setErrorMsg(fallbackMsg);
      setIsBuffering(false);
      onStreamUnavailable?.(fallbackMsg);
    };

    // Network-aware startup & re-attach watchdog (gives slow connections time to load first low-bitrate chunk)
    const navConn = (navigator as any)?.connection || (navigator as any)?.mozConnection || (navigator as any)?.webkitConnection;
    const navEffType = String(navConn?.effectiveType || '').toLowerCase();
    const navDownlink = Number(navConn?.downlink || 0);
    const navRttMs = Number(navConn?.rtt || 0);
    const isSlowNetForWatchdog =
      Boolean(navConn?.saveData) ||
      navEffType === 'slow-2g' ||
      navEffType === '2g' ||
      navEffType === '3g' ||
      (navDownlink > 0 && navDownlink < 1.8) ||
      navRttMs >= 250;

    const canStartupSwitch = !userManualStreamPickRef.current && hasUntriedBackup();
    const startupTimeoutMs = hadPlaybackThisSessionRef.current
      ? isSlowNetForWatchdog ? 24000 : 16000
      : isLiveStream && hasPreResolvedSources
        ? canStartupSwitch
          ? isSlowNetForWatchdog ? 18000 : 9500
          : isSlowNetForWatchdog ? 28000 : 22000
        : canStartupSwitch
          ? isSlowNetForWatchdog ? 18000 : 8500
          : isSlowNetForWatchdog ? 26000 : 18000;
    watchdogTimer = window.setTimeout(() => {
      if (!mounted || settledReady) return;
      if (videoEl.readyState >= 2 || (videoEl.currentTime > 0.5 && videoEl.buffered.length > 0)) {
        markReady();
        return;
      }
      advanceOrFail(
        `Stream timed out on ${activeServerLabel}. Please retry or switch to another server.`,
        { allowTokenRefresh: true }
      );
    }, startupTimeoutMs);

    const nudgePastBufferGap = (v: HTMLVideoElement): boolean => {
      try {
        const cur = v.currentTime || 0;
        const buf = v.buffered;
        for (let i = 0; i < buf.length; i++) {
          const rStart = buf.start(i);
          const rEnd = buf.end(i);
          if (rStart > cur + 0.04 && rStart - cur <= 3.5 && rEnd > rStart + 0.2) {
            v.currentTime = rStart + 0.05;
            return true;
          }
        }
      } catch {}
      return false;
    };

    // Mid-content stall & freeze recovery:
    // - Server 1 VOD recovers in-place first (nudge, ABR step-down, token refresh), then fails over cleanly at exact timestamp if a mirror dies.
    // - Live Sports / IPTV nudges first, and hands off to backup embed server/channel quickly if stalled.
    let lastNudgeAt = 0;
    let didMediaRecoverThisStall = false;
    let didReattachThisStall = false;
    stallInterval = window.setInterval(() => {
      if (!mounted || !settledReady || didTriggerFailover) return;
      if (Date.now() - attachedAtRef.current < 3500) return;

      if (videoEl.currentTime <= 0.2 && videoEl.buffered.length === 0) {
        return;
      }

      if (videoEl.paused || videoEl.ended || isScrubbingRef.current) {
        stallStartMs = 0;
        didNudgeStall = false;
        didMediaRecoverThisStall = false;
        didReattachThisStall = false;
        lastObservedTime = videoEl.currentTime;
        return;
      }

      if (Math.abs(videoEl.currentTime - lastObservedTime) >= 0.08) {
        lastObservedTime = videoEl.currentTime;
        stallStartMs = 0;
        didNudgeStall = false;
        didMediaRecoverThisStall = false;
        didReattachThisStall = false;
        return;
      }

      if (videoEl.readyState >= 3) {
        stallStartMs = 0;
        didNudgeStall = false;
        didMediaRecoverThisStall = false;
        didReattachThisStall = false;
        return;
      }

      if (stallStartMs === 0) {
        stallStartMs = Date.now();
        return;
      }

      const now = Date.now();
      const stalledForMs = now - stallStartMs;

      // Stage 1 (>= 3.0s): Jump past MSE buffer holes, drop ABR to lowest level temporarily, and resume load
      if (stalledForMs >= 3000 && now - lastNudgeAt >= 4500) {
        lastNudgeAt = now;
        didNudgeStall = true;
        nudgePastBufferGap(videoEl);
        if (hlsRef.current) {
          try {
            if ((hlsRef.current.levels?.length || 0) > 1 && selectedQualityIndex === -1) {
              hlsRef.current.autoLevelCapping = 0;
              hlsRef.current.nextLoadLevel = 0;
              abrCappedUntilRef.current = now + 15000;
            }
            hlsRef.current.startLoad(videoEl.currentTime > 0.5 ? videoEl.currentTime : -1);
          } catch {}
        }
        try {
          videoEl.play().catch(() => {});
        } catch {}
      }

      // Stage 2 (>= 7.5s): Recover media decoder pipeline in-place
      if (stalledForMs >= 7500 && !didMediaRecoverThisStall) {
        didMediaRecoverThisStall = true;
        if (hlsRef.current) {
          try {
            hlsRef.current.recoverMediaError();
            hlsRef.current.startLoad(videoEl.currentTime > 0.5 ? videoEl.currentTime : -1);
          } catch {}
        } else {
          try {
            if (Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0.5) {
              videoEl.currentTime = videoEl.currentTime + 0.12;
            }
            videoEl.play().catch(() => {});
          } catch {}
        }
      }

      // Stage 3: Switch live channel/embed OR refresh/failover VOD cleanly (more patient on slow internet)
      const stage3ThresholdMs = isLiveStream
        ? isSlowNetForWatchdog ? 18000 : 10500
        : isSlowNetForWatchdog ? 22000 : 13500;
      if (stalledForMs >= stage3ThresholdMs) {
        if (isLiveStream && hasPreResolvedSources) {
          advanceOrFail(
            `Live stream interrupted on ${activeServerLabel}. Switching to backup server...`,
            { reason: 'live_stall' }
          );
          return;
        }

        if (!isLiveStream && !didReattachThisStall) {
          didReattachThisStall = true;
          if (midRecoveryCountRef.current < 1) {
            midRecoveryCountRef.current += 1;
            const resumeAt = Math.max(videoEl.currentTime || 0, lastGoodTimeRef.current || 0);
            if (resumeAt > 1) {
              switchResumeTimeRef.current = resumeAt;
              lastGoodTimeRef.current = resumeAt;
            }
            tryRefreshSameStreamUrl({ allowSameUrlReattach: true }).then((refreshed) => {
              if (!mounted || refreshed) return;
              setSourceAttachNonce((n) => n + 1);
            });
          } else {
            advanceOrFail(
              'Playback interrupted on Server 1. Please retry or switch to Server 2 or Server 3.',
              { allowTokenRefresh: true }
            );
          }
        }
      }
    }, 1200);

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
        const maxDirectRetries = hasUntriedBackup() ? 1 : 3;
        if (directRetryCount < maxDirectRetries) {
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
          }, 800);
          return;
        }
        advanceOrFail(
          'Content is unavailable on Server 1 right now. Please switch to Server 2 or Server 3.',
          { allowTokenRefresh: true }
        );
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
      const conn = (navigator as any)?.connection || (navigator as any)?.mozConnection || (navigator as any)?.webkitConnection;
      const navDownlinkMbps = Number(conn?.downlink || 0);
      const navRtt = Number(conn?.rtt || 0);
      const effectiveType = String(conn?.effectiveType || '').toLowerCase();
      const saveData = Boolean(conn?.saveData);
      const isVerySlowConn =
        effectiveType === 'slow-2g' ||
        effectiveType === '2g' ||
        (navDownlinkMbps > 0 && navDownlinkMbps < 0.7) ||
        navRtt >= 500;
      const isSlowConn =
        saveData ||
        isVerySlowConn ||
        effectiveType === '3g' ||
        (navDownlinkMbps > 0 && navDownlinkMbps < 1.8) ||
        navRtt >= 250;
      const isMobileViewport = typeof window !== 'undefined' && window.innerWidth <= 768;

      const estimatedBps = isVerySlowConn
        ? 220_000
        : isSlowConn
          ? 380_000
          : Number.isFinite(navDownlinkMbps) && navDownlinkMbps > 0
            ? Math.max(320_000, Math.min(4_500_000, Math.round(navDownlinkMbps * 1_000_000 * 0.65)))
            : isMobileViewport
              ? 700_000
              : 1_200_000;

      // Compute exact resume timestamp BEFORE loading so hls.js starts fetching segments right at target time
      let initialStartPos = -1;
      if (!isLiveStream) {
        if (switchResumeTimeRef.current !== null && switchResumeTimeRef.current > 1) {
          initialStartPos = switchResumeTimeRef.current;
        } else if (!hasPreResolvedSources && !restoredResumeRef.current) {
          const savedResume = readSavedResumeTime(mediaType, tmdbId, season, episode);
          if (savedResume >= 5) {
            initialStartPos = savedResume;
            switchResumeTimeRef.current = savedResume;
          }
        }
      }

      const fastFailMode = hasUntriedBackup() && !userManualStreamPickRef.current && !isSlowConn;

      // Adaptive buffering: low-bitrate fast startup + deeper forward cushion on slow networks so micro-drops never freeze
      const backBufferLength = isLiveStream ? (isSlowConn ? 6 : 8) : isSlowConn ? 8 : isMobileViewport ? 10 : 12;
      const maxBufferLength = isLiveStream
        ? isSlowConn ? 24 : isMobileViewport ? 18 : 22
        : isSlowConn ? 45 : isMobileViewport ? 28 : 36;
      const maxMaxBufferLength = isLiveStream
        ? isSlowConn ? 45 : isMobileViewport ? 34 : 42
        : isSlowConn ? 90 : isMobileViewport ? 56 : 72;
      const maxBufferSize = isLiveStream
        ? (isSlowConn ? 28 : isMobileViewport ? 24 : 32) * 1000 * 1000
        : (isSlowConn ? 36 : isMobileViewport ? 36 : 52) * 1000 * 1000;

      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startFragPrefetch: !isSlowConn,
        autoStartLoad: true,
        startPosition: initialStartPos > 1 ? initialStartPos : -1,
        backBufferLength,
        maxBufferLength,
        maxMaxBufferLength,
        maxBufferSize,
        maxBufferHole: isSlowConn ? 0.9 : 0.6,
        highBufferWatchdogPeriod: 2,
        nudgeOffset: 0.25,
        nudgeMaxRetry: isSlowConn ? 14 : 10,
        liveSyncDurationCount: isSlowConn ? 3 : 2,
        liveMaxLatencyDurationCount: isSlowConn ? 12 : 8,
        startLevel: isSlowConn ? 0 : -1,
        capLevelToPlayerSize: true,
        abrEwmaDefaultEstimate: estimatedBps,
        abrEwmaFastLive: isSlowConn ? 2 : 3,
        abrEwmaSlowLive: isSlowConn ? 9 : 8,
        abrEwmaFastVoD: isSlowConn ? 2 : 2.5,
        abrEwmaSlowVoD: isSlowConn ? 8 : 7,
        abrBandWidthFactor: isSlowConn ? 0.62 : 0.75,
        abrBandWidthUpFactor: isSlowConn ? 0.42 : 0.58,
        manifestLoadingTimeOut: isSlowConn
          ? isLiveStream ? 14000 : 16000
          : isLiveStream ? (fastFailMode ? 6500 : 12000) : fastFailMode ? 7000 : 12000,
        manifestLoadingMaxRetry: isSlowConn ? 3 : isLiveStream ? (fastFailMode ? 1 : 3) : fastFailMode ? 1 : 4,
        manifestLoadingRetryDelay: isSlowConn ? 800 : 600,
        levelLoadingTimeOut: isSlowConn
          ? isLiveStream ? 14000 : 16000
          : isLiveStream ? (fastFailMode ? 6500 : 12000) : fastFailMode ? 7000 : 12000,
        levelLoadingMaxRetry: isSlowConn ? 3 : isLiveStream ? (fastFailMode ? 1 : 3) : fastFailMode ? 1 : 4,
        levelLoadingRetryDelay: isSlowConn ? 800 : 600,
        fragLoadingTimeOut: isSlowConn
          ? isLiveStream ? 24000 : 28000
          : isLiveStream ? (fastFailMode ? 11000 : 20000) : 18000,
        fragLoadingMaxRetry: isSlowConn ? 6 : isLiveStream ? (fastFailMode ? 3 : 5) : 5,
        fragLoadingRetryDelay: isSlowConn ? 900 : 700,
      });
      hlsRef.current = hls;

      // Dynamically downshift quality immediately if user's network drops mid-playback
      if (conn && typeof conn.addEventListener === 'function') {
        const onNetChange = () => {
          if (!mounted || !hlsRef.current) return;
          const et = String(conn.effectiveType || '').toLowerCase();
          const dl = Number(conn.downlink || 0);
          const rt = Number(conn.rtt || 0);
          const droppedSlow =
            Boolean(conn.saveData) ||
            et === 'slow-2g' ||
            et === '2g' ||
            et === '3g' ||
            (dl > 0 && dl < 1.5) ||
            rt >= 300;
          if (droppedSlow && selectedQualityIndex === -1 && (hlsRef.current.levels?.length || 0) > 1) {
            try {
              hlsRef.current.autoLevelCapping = 0;
              hlsRef.current.nextLoadLevel = 0;
              abrCappedUntilRef.current = Date.now() + 20000;
            } catch {}
          }
        };
        conn.addEventListener('change', onNetChange);
        cleanupMediaListeners.push(() => {
          try {
            conn.removeEventListener('change', onNetChange);
          } catch {}
        });
      }
      let lastAppliedAudioCount = 0;
      let expiredSegErrCount = 0;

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
        attemptAutoplay();
      });

      const onHlsFrameReady = () => {
        if (!mounted) return;
        markReady();
      };
      hls.on(Hls.Events.FRAG_BUFFERED, onHlsFrameReady);
      videoEl.addEventListener('loadeddata', onHlsFrameReady);
      videoEl.addEventListener('canplay', onHlsFrameReady);
      videoEl.addEventListener('playing', onHlsFrameReady);
      cleanupMediaListeners.push(() => {
        videoEl.removeEventListener('loadeddata', onHlsFrameReady);
        videoEl.removeEventListener('canplay', onHlsFrameReady);
        videoEl.removeEventListener('playing', onHlsFrameReady);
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
        if (!mounted || !errData || didTriggerFailover) return;
        const details = errData.details;
        const statusCode = Number((errData as any)?.response?.code || 0);
        const isExpiredOrDenied =
          statusCode === 401 || statusCode === 403 || statusCode === 404 || statusCode === 410;

        if (details === Hls.ErrorDetails.BUFFER_FULL_ERROR) {
          try {
            const flushEnd = Math.max(0, (videoEl.currentTime || 0) - 6);
            if (flushEnd > 2) {
              hls.trigger(Hls.Events.BUFFER_FLUSHING, {
                startOffset: 0,
                endOffset: flushEnd,
                type: null,
              });
            }
            hls.config.backBufferLength = 5;
            hls.config.maxBufferLength = Math.max(12, Math.floor(hls.config.maxBufferLength * 0.65));
            hls.config.maxBufferSize = Math.max(16 * 1000 * 1000, Math.floor(hls.config.maxBufferSize * 0.65));
          } catch {}
        }

        if (!errData.fatal) {
          if (
            (details === Hls.ErrorDetails.FRAG_LOAD_ERROR ||
              details === Hls.ErrorDetails.KEY_LOAD_ERROR ||
              details === Hls.ErrorDetails.LEVEL_LOAD_ERROR) &&
            isExpiredOrDenied &&
            !isLiveStream &&
            !hasPreResolvedSources
          ) {
            expiredSegErrCount += 1;
            if (expiredSegErrCount >= 2) {
              advanceOrFail(
                'Stream session expired. Refreshing playback...',
                { allowTokenRefresh: true }
              );
              return;
            }
          }

          if (
            details === Hls.ErrorDetails.BUFFER_STALLED_ERROR ||
            details === Hls.ErrorDetails.BUFFER_NUDGE_ON_STALL
          ) {
            nudgePastBufferGap(videoEl);
            if ((hls.levels?.length || 0) > 1 && selectedQualityIndex === -1) {
              try {
                hls.autoLevelCapping = 0;
                abrCappedUntilRef.current = Date.now() + 20000;
              } catch {}
            }
          } else if (
            details === Hls.ErrorDetails.FRAG_LOAD_ERROR ||
            details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT
          ) {
            if ((hls.levels?.length || 0) > 1 && selectedQualityIndex === -1) {
              try {
                hls.autoLevelCapping = 0;
                hls.nextLoadLevel = 0;
                abrCappedUntilRef.current = Date.now() + 20000;
              } catch {}
            }
          }
          return;
        }

        const isMidPlayback =
          settledReady || hadPlaybackThisSessionRef.current || (videoEl.currentTime > 5);
        const canBackup = !isMidPlayback && !userManualStreamPickRef.current && hasUntriedBackup();
        const isManifestOrLevelFailure =
          details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR ||
          details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT ||
          details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR ||
          details === Hls.ErrorDetails.LEVEL_LOAD_ERROR ||
          details === Hls.ErrorDetails.LEVEL_LOAD_TIMEOUT;

        // Immediately refresh or fail over on auth/token expiry (401/403/404/410) or startup manifest failure
        if (isExpiredOrDenied || (canBackup && !settledReady && isManifestOrLevelFailure)) {
          advanceOrFail(
            'Playback interrupted on Server 1. Please retry or switch to Server 2 or Server 3.',
            { allowTokenRefresh: true }
          );
          return;
        }

        const maxNetRetries = isMidPlayback ? 3 : canBackup ? 1 : isLiveStream ? 4 : 4;
        if (errData.type === Hls.ErrorTypes.NETWORK_ERROR && fatalNetRetriesRef.current < maxNetRetries) {
          fatalNetRetriesRef.current += 1;
          if (netRetryTimer !== null) window.clearTimeout(netRetryTimer);
          const resumePos = videoEl.currentTime > 1 ? videoEl.currentTime : -1;
          netRetryTimer = window.setTimeout(() => {
            if (!mounted || didTriggerFailover || !hlsRef.current) return;
            try {
              hlsRef.current.startLoad(resumePos);
            } catch {}
          }, 650);
          return;
        }

        const maxMediaRecoveries = isMidPlayback ? 4 : canBackup ? 1 : isLiveStream ? 4 : 3;
        if (errData.type === Hls.ErrorTypes.MEDIA_ERROR && fatalMediaRecoveriesRef.current < maxMediaRecoveries) {
          fatalMediaRecoveriesRef.current += 1;
          hls.recoverMediaError();
          return;
        }

        advanceOrFail(
          'Playback interrupted on Server 1. Please retry or switch to Server 2 or Server 3.',
          { allowTokenRefresh: true }
        );
      });

      hls.loadSource(activeSource.url);
      hls.attachMedia(videoEl);
    } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      const onNativeLoaded = () => markReady();
      const onNativeError = () =>
        advanceOrFail('Content is unavailable on Server 1 right now. Please switch to Server 2 or Server 3.', {
          allowTokenRefresh: true,
        });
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
  }, [streamSources, activeSourceIndex, sourceAttachNonce]);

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

  // Snapshot the active video frame once ready (zero background network preloading so mobile startup bandwidth stays 100% dedicated to playback)
  useEffect(() => {
    if (isLiveStream || streamStatus !== 'ready' || thumbnailCues.length > 0) return;
    const activeSource = streamSources[activeSourceIndex];
    if (!activeSource?.url || !Number.isFinite(duration) || duration <= 0) return;

    const mainV = videoRef.current;
    if (!mainV || mainV.readyState < 2 || mainV.videoWidth === 0) return;

    try {
      if (!previewCanvasRef.current) {
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        previewCanvasRef.current = c;
      }
      const canvas = previewCanvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(mainV, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      const snappedMain = Math.max(0, Math.min(Math.floor(duration), Math.round(mainV.currentTime / 3) * 3));
      previewCacheRef.current.set(snappedMain, dataUrl);
    } catch {}
  }, [isLiveStream, streamStatus, thumbnailCues.length, streamSources, activeSourceIndex, duration]);

  // On-demand frame-capture preview ONLY when hovering timeline on desktop fine-pointer devices (zero bandwidth cost on mobile)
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

    if (typeof window !== 'undefined' && window.matchMedia && !window.matchMedia('(pointer: fine)').matches) {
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

    // Show nearest already-warmed keyframe immediately while seeking exact frame
    let nearestKey: number | null = null;
    let nearestDist = Infinity;
    for (const k of previewCacheRef.current.keys()) {
      const dist = Math.abs(k - bucket);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestKey = k;
      }
    }
    if (nearestKey !== null) {
      const nearestImg = previewCacheRef.current.get(nearestKey);
      if (nearestImg) setPreviewThumbUrl(nearestImg);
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
        const kind = inferStreamType(activeSource);
        const isDirectExtMp4 = kind === 'mp4' && /^https?:\/\//i.test(activeSource.url);
        if (!isDirectExtMp4) pv.crossOrigin = 'anonymous';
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
          if (previewCacheRef.current.size >= 120) {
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
            capLevelToPlayerSize: false,
            startPosition: pendingPreviewBucketRef.current,
            maxBufferLength: 2,
            maxMaxBufferLength: 4,
            backBufferLength: 0,
          });
          pHls.autoLevelCapping = 0;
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
    }, 20);

    return () => {
      if (previewDebounceRef.current) {
        window.clearTimeout(previewDebounceRef.current);
      }
    };
  }, [hoverSeek, thumbnailCues.length, streamSources, activeSourceIndex, duration]);

  // Combine HLS subtitles + external fetched subtitles cleanly
  const allSubtitles: SubtitleTrackOption[] = React.useMemo(
    () => [
      ...subtitleTracks,
      ...externalSubTracks.filter(
        (ext) => !subtitleTracks.some((hlsSub) => hlsSub.label.toLowerCase() === ext.label.toLowerCase())
      ),
    ],
    [subtitleTracks, externalSubTracks]
  );

  // Load external WebVTT cues OR bind HLS internal textTrack cues reliably into our custom caption overlay
  useEffect(() => {
    const videoEl = videoRef.current;
    const hls = hlsRef.current;

    if (selectedSubtitleId === 'off') {
      setSubtitleCues([]);
      setHlsActiveSubtitleLines([]);
      setSubtitleCueLoading(false);
      if (hls) {
        hls.subtitleTrack = -1;
        hls.subtitleDisplay = false;
      }
      if (videoEl) {
        const tracks = videoEl.textTracks;
        for (let i = 0; i < tracks.length; i++) {
          tracks[i].mode = 'disabled';
        }
      }
      return;
    }

    if (selectedSubtitleId.startsWith('hls-')) {
      setSubtitleCues([]);
      setSubtitleCueLoading(false);
      const idx = Number(selectedSubtitleId.replace('hls-', ''));
      if (hls) {
        hls.subtitleTrack = Number.isFinite(idx) ? idx : -1;
        hls.subtitleDisplay = false;
      }

      if (!videoEl) return;
      const hlsTarget = subtitleTracks.find((t) => t.id === selectedSubtitleId);
      const cleanupFns: Array<() => void> = [];

      const syncHlsTrackCues = () => {
        const tracks = videoEl.textTracks;
        let matchedTrack: TextTrack | null = null;
        for (let i = 0; i < tracks.length; i++) {
          const track = tracks[i];
          const isMatch =
            (hlsTarget &&
              (track.label === hlsTarget.label ||
                (track.language && hlsTarget.srclang && track.language.toLowerCase().startsWith(hlsTarget.srclang.toLowerCase())))) ||
            (Number.isFinite(idx) && i === idx);
          if (isMatch && !matchedTrack) {
            matchedTrack = track;
            track.mode = 'hidden';
          } else {
            track.mode = 'disabled';
          }
        }
        if (matchedTrack && matchedTrack.activeCues) {
          const lines: string[] = [];
          for (let j = 0; j < matchedTrack.activeCues.length; j++) {
            const cue = matchedTrack.activeCues[j] as VTTCue;
            const rawText = typeof cue?.text === 'string' ? cue.text : '';
            rawText
              .split(/\r?\n/)
              .map(cleanCueLine)
              .filter(Boolean)
              .forEach((line) => lines.push(line));
          }
          setHlsActiveSubtitleLines(lines);
        } else {
          setHlsActiveSubtitleLines([]);
        }
      };

      const bindTracks = () => {
        while (cleanupFns.length > 0) {
          cleanupFns.pop()?.();
        }
        const tracks = videoEl.textTracks;
        for (let i = 0; i < tracks.length; i++) {
          const t = tracks[i];
          t.addEventListener('cuechange', syncHlsTrackCues);
          cleanupFns.push(() => t.removeEventListener('cuechange', syncHlsTrackCues));
        }
        syncHlsTrackCues();
      };

      bindTracks();
      videoEl.textTracks.addEventListener('addtrack', bindTracks);
      videoEl.addEventListener('timeupdate', syncHlsTrackCues);
      return () => {
        videoEl.textTracks.removeEventListener('addtrack', bindTracks);
        videoEl.removeEventListener('timeupdate', syncHlsTrackCues);
        while (cleanupFns.length > 0) {
          cleanupFns.pop()?.();
        }
      };
    }

    // External WebVTT track fetched via same-origin proxy (immune to CORS, <video> crossOrigin, or mirror switches)
    setHlsActiveSubtitleLines([]);
    if (hls) {
      hls.subtitleTrack = -1;
      hls.subtitleDisplay = false;
    }
    if (videoEl) {
      const tracks = videoEl.textTracks;
      for (let i = 0; i < tracks.length; i++) {
        tracks[i].mode = 'disabled';
      }
    }

    const extTarget = externalSubTracks.find((t) => t.id === selectedSubtitleId);
    if (!extTarget?.url) {
      setSubtitleCues([]);
      setSubtitleCueLoading(false);
      return;
    }

    const cached = subtitleCueCacheRef.current.get(extTarget.url);
    if (cached && cached.length > 0) {
      setSubtitleCues(cached);
      setSubtitleCueLoading(false);
      return;
    }

    const controller = new AbortController();
    let alive = true;
    setSubtitleCueLoading(true);
    setSubtitleCues([]);

    fetch(extTarget.url, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((vttText) => {
        if (!alive) return;
        const parsed = parseWebVttCues(vttText);
        if (parsed.length === 0) {
          throw new Error('No cues parsed');
        }
        subtitleCueCacheRef.current.set(extTarget.url!, parsed);
        setSubtitleCues(parsed);
      })
      .catch((err) => {
        if (!alive || err?.name === 'AbortError') return;
        setSubtitleCues([]);
        setExternalSubTracks((prev) => prev.filter((t) => t.id !== extTarget.id));
        setSelectedSubtitleId('off');
        showToast(`Subtitles unavailable for ${extTarget.label}`);
      })
      .finally(() => {
        if (alive) setSubtitleCueLoading(false);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [selectedSubtitleId, externalSubTracks, subtitleTracks, showToast]);

  const activeExternalSubtitleLines = React.useMemo(() => {
    if (selectedSubtitleId === 'off' || selectedSubtitleId.startsWith('hls-') || subtitleCues.length === 0) {
      return [];
    }
    const matches = subtitleCues.filter((cue) => currentTime >= cue.start && currentTime <= cue.end);
    if (matches.length === 0) return [];
    return matches.flatMap((m) => m.lines);
  }, [selectedSubtitleId, subtitleCues, currentTime]);

  const renderedSubtitleLines =
    selectedSubtitleId === 'off'
      ? []
      : selectedSubtitleId.startsWith('hls-')
        ? hlsActiveSubtitleLines
        : activeExternalSubtitleLines;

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
            const target = switchResumeTimeRef.current;
            if (Math.abs(v.currentTime - target) > 2) {
              v.currentTime = target;
            }
            setCurrentTime(target);
            lastGoodTimeRef.current = target;
            switchResumeTimeRef.current = null;
            restoredResumeRef.current = true;
            return;
          }
          if (!restoredResumeRef.current && !hasPreResolvedSources) {
            restoredResumeRef.current = true;
            const saved = readSavedResumeTime(mediaType, tmdbId, season, episode);
            if (saved >= 5 && (!v.duration || saved < v.duration * 0.95)) {
              if (Math.abs(v.currentTime - saved) > 2) {
                v.currentTime = saved;
              }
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
            if (!v.paused && Date.now() - attachedAtRef.current >= 10000) {
              quickRefreshCountRef.current = 0;
              fatalNetRetriesRef.current = 0;
              fatalMediaRecoveriesRef.current = 0;
              midRecoveryCountRef.current = 0;
              sameUrlReattachCountRef.current = 0;
            }
          }
          if (abrCappedUntilRef.current > 0 && Date.now() > abrCappedUntilRef.current && hlsRef.current) {
            try {
              if (selectedQualityIndex === -1) {
                hlsRef.current.autoLevelCapping = -1;
              }
            } catch {}
            abrCappedUntilRef.current = 0;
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
        onProgress={(e) => {
          const v = e.currentTarget;
          if (!isLiveStream && Number.isFinite(v.duration) && v.duration > 0) {
            try {
              if (v.buffered.length > 0) {
                const end = v.buffered.end(v.buffered.length - 1);
                setBufferedPercent(Math.min(100, (end / v.duration) * 100));
              }
            } catch {}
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
        onStalled={(e) => {
          setIsBuffering(true);
          const v = e.currentTarget;
          try {
            const cur = v.currentTime || 0;
            for (let i = 0; i < v.buffered.length; i++) {
              const rStart = v.buffered.start(i);
              const rEnd = v.buffered.end(i);
              if (rStart > cur + 0.04 && rStart - cur <= 3.0 && rEnd > rStart + 0.2) {
                v.currentTime = rStart + 0.05;
                break;
              }
            }
            hlsRef.current?.startLoad(cur > 0.5 ? cur : -1);
          } catch {}
        }}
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
      />

      {/* High-Contrast Custom Subtitle Overlay (works in inline, mobile, desktop, and fullscreen) */}
      {streamStatus !== 'error' && !isEpisodeDrawerOpen && renderedSubtitleLines.length > 0 && (
        <div
          aria-live="polite"
          className={`absolute left-1/2 -translate-x-1/2 z-20 w-full max-w-[92%] sm:max-w-[78%] px-2 flex flex-col items-center gap-1 text-center pointer-events-none transition-[bottom] duration-200 ${
            controlsVisible
              ? mediaType === 'tv'
                ? 'bottom-[114px] sm:bottom-[130px]'
                : 'bottom-[86px] sm:bottom-[102px]'
              : 'bottom-5 sm:bottom-8'
          }`}
        >
          {renderedSubtitleLines.map((line, idx) => (
            <span
              key={`${idx}-${line}`}
              className="inline-block px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-md bg-black/80 text-white text-sm sm:text-base md:text-lg lg:text-xl font-medium leading-snug tracking-normal shadow-[0_2px_10px_rgba(0,0,0,0.9)] backdrop-blur-xs whitespace-pre-wrap"
            >
              {line}
            </span>
          ))}
        </div>
      )}

      {/* Clean Borderless Loading Animation whenever stream loads or buffers */}
      {streamStatus !== 'error' && isPlayLoading && !isEpisodeDrawerOpen && (
        <div className="absolute inset-0 z-25 flex flex-col items-center justify-center gap-2 pointer-events-none bg-black/20 transition-opacity duration-200">
          <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-full border-[2.5px] border-white/25 border-t-white animate-spin drop-shadow-[0_4px_14px_rgba(0,0,0,0.8)]" />
          <span className="text-[11px] font-medium text-white/85 tracking-wide drop-shadow">
            {streamStatus === 'loading' ? 'Loading stream...' : 'Buffering...'}
          </span>
        </div>
      )}

      {/* Error Recovery State (English prompt with explicit Server 2 / Server 3 switch buttons — never auto-switches) */}
      {streamStatus === 'error' && (
        <div
          data-player-ui="true"
          className="absolute inset-0 z-[35] flex flex-col items-center justify-center bg-black/85 backdrop-blur-xl px-5 text-center gap-4"
        >
          <div className="max-w-md rounded-2xl bg-[#101018]/90 backdrop-blur-2xl shadow-[0_24px_64px_rgba(0,0,0,0.85)] p-5 sm:p-6 space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-sm sm:text-base font-semibold text-white">
                Stream temporarily busy
              </h3>
              <p className="text-xs sm:text-sm text-white/75 leading-relaxed">
                {errorMsg || `Please retry or switch to another server to keep watching.`}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  userManualStreamPickRef.current = false;
                  failedSourceIndicesRef.current.clear();
                  setRetryCount((c) => c + 1);
                  if (hasPreResolvedSources) {
                    setStreamStatus('loading');
                    setErrorMsg('');
                    setIsBuffering(true);
                    setActiveSourceIndex(0);
                  }
                }}
                className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-white text-black hover:bg-white/90 active:scale-95 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              >
                <RefreshCw size={13} />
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
                    className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-white/12 hover:bg-white/22 text-white active:scale-95 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                  >
                    <Server size={13} />
                    <span>Switch to {srv.name}</span>
                  </button>
                ))}
            </div>
            {streamSources.length > 1 && (
              <div className="pt-2.5 border-t border-white/10">
                <p className="text-[11px] text-white/55 mb-2">Or choose another {activeServerLabel} stream:</p>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {streamSources.map((src, idx) => (
                    <button
                      key={src.id || `${src.label}-${idx}`}
                      type="button"
                      onClick={() => {
                        userManualStreamPickRef.current = true;
                        failedSourceIndicesRef.current.delete(idx);
                        savePreferredStreamProvider(src.id, src.label);
                        setStreamStatus('loading');
                        setErrorMsg('');
                        setActiveSourceIndex(idx);
                      }}
                      className="min-h-[30px] px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white/90 text-[11px] font-medium transition cursor-pointer whitespace-nowrap"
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

      {/* Subtle Minimal Toast */}
      {toastMsg && activeMenu === 'none' && (
        <div
          className="absolute left-1/2 -translate-x-1/2 z-40 px-3.5 py-1 rounded-lg bg-black/75 backdrop-blur-xl text-white text-[11px] sm:text-xs font-medium pointer-events-none shadow-lg whitespace-nowrap max-w-[calc(100vw-32px)] truncate"
          style={{ top: 'max(52px, calc(env(safe-area-inset-top, 10px) + 42px))' }}
        >
          {toastMsg}
        </div>
      )}

      {/* Double-Tap Seek Feedback */}
      {skipFeedback && (
        <div
          className={`absolute top-1/2 -translate-y-1/2 z-30 pointer-events-none flex flex-col items-center gap-1 px-3 py-2 rounded-xl bg-black/55 backdrop-blur-xl text-white ${
            skipFeedback === 'back' ? 'left-[14%]' : 'right-[14%]'
          }`}
        >
          {skipFeedback === 'back' ? <RotateCcw size={20} /> : <RotateCw size={20} />}
          <span className="text-[11px] font-semibold tabular-nums">
            {skipFeedback === 'back' ? '-10s' : '+10s'}
          </span>
        </div>
      )}

      {/* Post-Credits 5-Second Next Episode Countdown Card */}
      {streamStatus === 'ready' &&
        mediaType === 'tv' &&
        creditsCountdown !== null &&
        nextEpisodeTarget &&
        activeMenu === 'none' &&
        !isEpisodeDrawerOpen && (
          <div
            data-player-ui="true"
            onClick={(e) => e.stopPropagation()}
            className="absolute right-3 sm:right-5 bottom-[96px] sm:bottom-[110px] z-40 rounded-xl bg-[#0e0e16]/90 backdrop-blur-2xl px-3.5 py-2.5 shadow-2xl flex items-center gap-2.5 text-white max-w-[calc(100vw-24px)]"
          >
            <div className="min-w-0">
              <div className="text-[10px] text-white/60 font-medium">
                Credits finished · Up Next
              </div>
              <div className="text-xs font-semibold tabular-nums truncate">
                Next S{nextEpisodeTarget.season} · E{nextEpisodeTarget.episode} in {creditsCountdown}s
              </div>
            </div>
            <button
              type="button"
              onClick={handleNextEpisode}
              className="h-7 px-2.5 rounded-lg bg-white text-black hover:bg-white/90 text-[11px] font-semibold transition cursor-pointer shrink-0 whitespace-nowrap active:scale-95"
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
              className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-white/80 flex items-center justify-center transition cursor-pointer shrink-0"
            >
              <X size={13} />
            </button>
          </div>
        )}

      {/* CLEAN BORDERLESS CINEMA CONTROLS OVERLAY */}
      <div
        className={`absolute inset-0 z-30 flex flex-col justify-between transition-opacity duration-200 pointer-events-none ${
          controlsVisible || streamStatus === 'error' ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {/* Top Scrim + Title + Compact Borderless Action Chips */}
        <div
          data-player-ui="true"
          className={`relative z-40 w-full pt-2 pb-4 sm:pb-6 bg-gradient-to-b from-black/85 via-black/35 to-transparent flex items-center justify-between gap-2 ${leftClearanceClass} ${rightClearanceClass} ${
            controlsVisible || streamStatus === 'error' ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
          style={{
            paddingTop: 'max(8px, env(safe-area-inset-top, 8px))',
          }}
        >
          <div className="min-w-0 flex-1 flex flex-col sm:flex-row sm:items-baseline gap-0 sm:gap-2 text-white">
            <h2 className="text-xs sm:text-sm font-semibold truncate text-white drop-shadow">
              {title}
            </h2>
            {mediaType === 'tv' && (
              <span className="text-[10px] sm:text-xs text-white/70 shrink-0 tabular-nums whitespace-nowrap drop-shadow">
                S{season} E{episode}
              </span>
            )}
          </div>

          <div className="relative flex items-center gap-1 sm:gap-1.5 shrink-0">
            {mediaType === 'tv' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveMenu('none');
                  setIsEpisodeDrawerOpen(true);
                }}
                aria-label="Episodes"
                className="h-8 px-2 sm:px-2.5 rounded-lg bg-transparent hover:bg-white/15 text-white text-[11px] sm:text-xs font-medium flex items-center gap-1.5 transition cursor-pointer shrink-0 whitespace-nowrap active:scale-95 drop-shadow"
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
                  className="h-8 px-2 sm:px-2.5 rounded-lg bg-transparent hover:bg-white/15 text-white text-[11px] sm:text-xs font-medium flex items-center gap-1 transition cursor-pointer shrink-0 whitespace-nowrap active:scale-95 drop-shadow"
                >
                  <Layers size={13} />
                  <span className="sm:hidden">Stream</span>
                  <span className="hidden sm:inline max-w-[120px] truncate">
                    {streamSources[activeSourceIndex]?.label || 'Stream'}
                  </span>
                  <ChevronDown size={12} className={`transition-transform ${activeMenu === 'streams' ? 'rotate-180' : ''}`} />
                </button>

                {activeMenu === 'streams' && (
                  <div className="absolute top-[calc(100%+6px)] right-0 w-52 sm:w-56 max-w-[calc(100vw_-_24px)] max-h-[min(48vh,calc(100vh_-_185px))] overflow-y-auto rounded-xl bg-[#0d0d14]/92 backdrop-blur-2xl border border-white/10 p-1.5 shadow-2xl z-50">
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/55 mb-1">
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
                            failedSourceIndicesRef.current.delete(idx);
                            savePreferredStreamProvider(src.id, src.label);
                            setActiveMenu('none');
                            if (idx === activeSourceIndex) return;
                            switchResumeTimeRef.current = videoRef.current?.currentTime || 0;
                            setActiveSourceIndex(idx);
                            showToast(`Switched to ${src.label}`);
                          }}
                          className={`w-full min-h-[34px] px-2.5 py-1 rounded-lg flex items-center justify-between gap-2 text-left text-xs font-medium transition cursor-pointer ${
                            active ? 'bg-white text-black font-semibold' : 'text-white/90 hover:bg-white/15'
                          }`}
                        >
                          <span className="truncate">{src.label}</span>
                          {active && <Check size={13} className="shrink-0" />}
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
                className="h-8 px-2 sm:px-2.5 rounded-lg bg-transparent hover:bg-white/15 text-white text-[11px] sm:text-xs font-medium flex items-center gap-1 transition cursor-pointer shrink-0 whitespace-nowrap active:scale-95 drop-shadow"
              >
                <Server size={13} />
                <span>
                  {serverOptions?.find((s) => s.id === activeServerId)?.name || 'Server 1'}
                </span>
                <ChevronDown size={12} className={`transition-transform ${activeMenu === 'server' ? 'rotate-180' : ''}`} />
              </button>

              {activeMenu === 'server' && (
                <div className="absolute top-[calc(100%+6px)] right-0 w-52 sm:w-56 max-w-[calc(100vw_-_24px)] max-h-[min(48vh,calc(100vh_-_185px))] overflow-y-auto rounded-xl bg-[#0d0d14]/92 backdrop-blur-2xl border border-white/10 p-1.5 shadow-2xl z-50">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/55 mb-1">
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
                        className={`w-full min-h-[34px] px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                          isSrvActive ? 'bg-white text-black font-semibold' : 'text-white hover:bg-white/15'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{srv.name}</div>
                          {srv.tag && (
                            <div className={`text-[10px] truncate ${isSrvActive ? 'text-black/70' : 'text-white/55'}`}>
                              {srv.tag}
                            </div>
                          )}
                        </div>
                        {isSrvActive && <Check size={13} className="shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Center Borderless Transport Row (-10s, Play/Pause, +10s) */}
        {streamStatus !== 'error' && activeMenu === 'none' && !isEpisodeDrawerOpen ? (
          <div
            data-player-ui="true"
            className={`flex items-center justify-center gap-8 sm:gap-12 ${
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
                className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-black/25 hover:bg-white/15 text-white flex items-center justify-center transition active:scale-95 cursor-pointer drop-shadow-[0_4px_12px_rgba(0,0,0,0.85)]"
              >
                <RotateCcw size={18} />
              </button>
            )}

            {isPlayLoading ? (
              <div className="w-11 h-11 sm:w-14 sm:h-14 pointer-events-none" aria-hidden="true" />
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlayPause();
                }}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="w-11 h-11 sm:w-14 sm:h-14 rounded-full bg-black/30 hover:bg-white/15 text-white flex items-center justify-center transition active:scale-95 cursor-pointer drop-shadow-[0_4px_16px_rgba(0,0,0,0.9)]"
              >
                {isPlaying ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" className="ml-0.5" />}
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
                className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-black/25 hover:bg-white/15 text-white flex items-center justify-center transition active:scale-95 cursor-pointer drop-shadow-[0_4px_12px_rgba(0,0,0,0.85)]"
              >
                <RotateCw size={18} />
              </button>
            )}
          </div>
        ) : (
          <div />
        )}

        {/* Bottom Scrim + Series Prev/Next Row + Borderless Sleek Controls */}
        {streamStatus !== 'error' ? (
          <div
            data-player-ui="true"
            className={`relative w-full pt-5 sm:pt-7 pb-2 sm:pb-3 px-3 sm:px-5 bg-gradient-to-t from-black/90 via-black/50 to-transparent flex flex-col gap-1 sm:gap-1.5 ${
              controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
            style={{
              paddingBottom: 'max(8px, env(safe-area-inset-bottom, 8px))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Series Prev / Next Episode Row Above Timeline */}
            {mediaType === 'tv' && (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handlePrevEpisode}
                  disabled={!prevEpisodeTarget}
                  aria-label="Previous episode"
                  className={`h-7 px-2 rounded-lg text-[11px] sm:text-xs font-medium flex items-center gap-1 transition whitespace-nowrap shrink-0 drop-shadow ${
                    prevEpisodeTarget
                      ? 'bg-transparent hover:bg-white/15 text-white cursor-pointer active:scale-95'
                      : 'text-white/30 cursor-not-allowed'
                  }`}
                >
                  <ChevronLeft size={14} />
                  <span>Prev</span>
                </button>

                <button
                  type="button"
                  onClick={handleNextEpisode}
                  disabled={!nextEpisodeTarget}
                  aria-label="Next episode"
                  className={`h-7 px-2 rounded-lg text-[11px] sm:text-xs font-medium flex items-center gap-1 transition whitespace-nowrap shrink-0 drop-shadow ${
                    nextEpisodeTarget
                      ? 'bg-transparent hover:bg-white/15 text-white cursor-pointer active:scale-95'
                      : 'text-white/30 cursor-not-allowed'
                  }`}
                >
                  <span>Next</span>
                  <ChevronRight size={14} />
                </button>
              </div>
            )}

            {/* Borderless Scrubber Timeline OR Live Broadcast Header */}
            <div className="flex flex-col gap-1">
              {isLiveStream ? (
                <div className="flex items-center justify-between gap-2 px-0.5 py-0.5">
                  <div className="flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-white whitespace-nowrap drop-shadow">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#e50914] animate-pulse shrink-0" />
                    <span className="tracking-wide uppercase">Live Broadcast</span>
                  </div>
                  {streamSources[activeSourceIndex]?.label && (
                    <span className="text-[11px] text-white/65 truncate max-w-[180px] drop-shadow">
                      {streamSources[activeSourceIndex].label}
                    </span>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-2.5 sm:gap-3">
                  {/* Interactive Sleek Scrubber Bar with Visual Frame Preview */}
                  <div
                    ref={progressBarRef}
                    onPointerDown={handleBarPointerDown}
                    onPointerMove={handleBarPointerMove}
                    onPointerUp={handleBarPointerUp}
                    onPointerLeave={() => setHoverSeek(null)}
                    className="group relative flex-1 h-4 sm:h-5 flex items-center cursor-pointer touch-none"
                  >
                    {hoverSeek && activeMenu === 'none' && (() => {
                      const matchedCue = thumbnailCues.find(
                        (c) => hoverSeek.time >= c.start && hoverSeek.time <= c.end
                      );
                      return (
                        <div
                          className="absolute bottom-[calc(100%+10px)] -translate-x-1/2 w-[144px] sm:w-[156px] rounded-xl overflow-hidden bg-[#0c0c14]/95 backdrop-blur-xl shadow-2xl pointer-events-none z-40"
                          style={{ left: `clamp(76px, ${hoverSeek.leftPct}%, calc(100% - 76px))` }}
                        >
                          <div className="relative w-full h-[80px] sm:h-[88px] bg-neutral-900 overflow-hidden flex items-center justify-center">
                            {matchedCue ? (
                              matchedCue.w && matchedCue.h ? (
                                <div
                                  className="relative overflow-hidden"
                                  style={{
                                    width: `${matchedCue.w}px`,
                                    height: `${matchedCue.h}px`,
                                    transform: `scale(${156 / matchedCue.w}, ${88 / matchedCue.h})`,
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
                                <Play size={16} className="text-white/40" />
                              </div>
                            )}
                          </div>
                          <div className="py-1 text-center text-[10px] font-semibold text-white tabular-nums bg-black/80">
                            {formatClock(hoverSeek.time)}
                          </div>
                        </div>
                      );
                    })()}
                    <div className="relative w-full h-[3px] group-hover:h-[5px] transition-all rounded-full bg-white/25 overflow-hidden">
                      <div
                        className="absolute inset-y-0 left-0 bg-white/40 rounded-full transition-[width] duration-150"
                        style={{ width: `${bufferedPercent}%` }}
                      />
                      <div
                        className="absolute inset-y-0 left-0 bg-white rounded-full"
                        style={{ width: `${playedPercent}%` }}
                      />
                    </div>
                    <div
                      className="absolute w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full bg-white shadow-[0_0_8px_rgba(0,0,0,0.65)] -translate-x-1/2 pointer-events-none transition-transform group-hover:scale-115"
                      style={{ left: `${playedPercent}%` }}
                    />
                  </div>

                  {/* Clean Inline Tabular Timecode */}
                  <div className="flex items-center text-[11px] sm:text-xs font-medium text-white/95 tabular-nums whitespace-nowrap shrink-0 drop-shadow">
                    <span>{formatClock(currentTime)}</span>
                    <span className="text-white/50 mx-1">/</span>
                    <span className="text-white/75">{formatClock(duration)}</span>
                  </div>
                </div>
              )}

              {/* Compact Borderless Control Buttons Row */}
              <div className="flex items-center justify-between gap-1">
                {/* Left Cluster: Play, Volume (+ desktop slider), Live badge */}
                <div className="flex items-center gap-0.5 sm:gap-1 min-w-0">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    aria-label={isPlayLoading ? 'Loading stream' : isPlaying ? 'Pause' : 'Play'}
                    className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center rounded-lg text-white hover:bg-white/15 transition cursor-pointer shrink-0 drop-shadow"
                  >
                    {isPlayLoading ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : isPlaying ? (
                      <Pause size={15} fill="currentColor" />
                    ) : (
                      <Play size={15} fill="currentColor" />
                    )}
                  </button>

                  {/* Volume Control */}
                  <div className="flex items-center gap-1 group/vol shrink-0">
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      aria-label={isMuted ? 'Unmute' : 'Mute'}
                      className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center rounded-lg text-white hover:bg-white/15 transition cursor-pointer drop-shadow"
                    >
                      {isMuted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={isMuted ? 0 : volume}
                      onChange={(e) => handleVolumeChange(Number(e.target.value))}
                      aria-label="Volume"
                      className="hidden lg:block w-16 accent-white cursor-pointer h-1"
                    />
                  </div>

                  {isLiveStream && (
                    <span className="hidden sm:inline-flex items-center gap-1.5 pl-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/90 whitespace-nowrap drop-shadow">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#e50914] animate-pulse" />
                      <span>LIVE</span>
                    </span>
                  )}
                </div>

                {/* Right Cluster: Audio, CC, Speed, Quality, Fit/Crop/Stretch icon, PiP, Fullscreen */}
                <div className="relative flex items-center gap-0.5 sm:gap-1 shrink-0">
                  {/* Separate Audio Track Button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setHoverSeek(null);
                      setActiveMenu((m) => (m === 'audio' ? 'none' : 'audio'));
                    }}
                    aria-label="Audio Language"
                    className={`h-7 sm:h-8 px-1.5 sm:px-2 rounded-lg text-white hover:bg-white/15 flex items-center justify-center gap-1 text-[11px] sm:text-xs font-medium transition cursor-pointer whitespace-nowrap shrink-0 drop-shadow ${
                      activeMenu === 'audio' ? 'bg-white/20' : ''
                    }`}
                  >
                    <AudioLines size={14} />
                    <span className="hidden md:inline">Audio</span>
                  </button>

                  {/* Separate Subtitles Button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setHoverSeek(null);
                      setActiveMenu((m) => (m === 'subtitles' ? 'none' : 'subtitles'));
                    }}
                    aria-label="Subtitles"
                    className={`h-7 sm:h-8 px-1.5 sm:px-2 rounded-lg text-white hover:bg-white/15 flex items-center justify-center gap-1 text-[11px] sm:text-xs font-medium transition cursor-pointer whitespace-nowrap shrink-0 drop-shadow ${
                      activeMenu === 'subtitles' || selectedSubtitleId !== 'off' ? 'bg-white/20' : ''
                    }`}
                  >
                    {subtitleCueLoading ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Captions size={15} />
                    )}
                    <span className="hidden md:inline">CC</span>
                  </button>

                  {/* Speed Selector (VOD only; hidden on live sports) */}
                  {!isLiveStream && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setHoverSeek(null);
                        setActiveMenu((m) => (m === 'speed' ? 'none' : 'speed'));
                      }}
                      aria-label="Playback speed"
                      className={`h-7 sm:h-8 px-1.5 sm:px-2 rounded-lg text-white hover:bg-white/15 flex items-center justify-center gap-1 text-[11px] sm:text-xs font-medium transition cursor-pointer whitespace-nowrap shrink-0 drop-shadow ${
                        activeMenu === 'speed' ? 'bg-white/20' : ''
                      }`}
                    >
                      <Gauge size={14} />
                      <span className="tabular-nums">{playbackRate}x</span>
                    </button>
                  )}

                  {/* Video Quality Selector */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setHoverSeek(null);
                      setActiveMenu((m) => (m === 'quality' ? 'none' : 'quality'));
                    }}
                    aria-label="Video quality"
                    className={`h-7 sm:h-8 px-1.5 sm:px-2 rounded-lg text-white hover:bg-white/15 flex items-center justify-center gap-1 text-[11px] sm:text-xs font-medium transition cursor-pointer whitespace-nowrap shrink-0 drop-shadow ${
                      activeMenu === 'quality' ? 'bg-white/20' : ''
                    }`}
                  >
                    <SlidersHorizontal size={14} />
                    <span className="hidden sm:inline tabular-nums">{activeQualityLabel}</span>
                  </button>

                  {/* Aspect / Scale Mode Cycle Button: Fit / Crop / Stretch (icon-only) */}
                  <button
                    type="button"
                    onClick={handleCycleScaleMode}
                    aria-label={`Screen mode: ${SCALE_MODE_META[scaleMode].label}`}
                    title={`Screen: ${SCALE_MODE_META[scaleMode].label} (Fit / Crop / Stretch)`}
                    className={`w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center rounded-lg text-white hover:bg-white/15 transition cursor-pointer shrink-0 drop-shadow ${
                      scaleMode !== 'fit' ? 'bg-white/20' : ''
                    }`}
                  >
                    {scaleMode === 'fit' ? (
                      <Ratio size={14} />
                    ) : scaleMode === 'crop' ? (
                      <Crop size={14} />
                    ) : (
                      <MoveHorizontal size={14} />
                    )}
                  </button>

                  {/* Picture-in-Picture (PiP) Button */}
                  <button
                    type="button"
                    onClick={handleTogglePip}
                    aria-label={isPipActive ? 'Exit Picture in Picture' : 'Picture in Picture'}
                    title="Picture in Picture"
                    className={`h-7 sm:h-8 px-1.5 sm:px-2 rounded-lg text-white hover:bg-white/15 flex items-center justify-center gap-1 text-[11px] sm:text-xs font-medium transition cursor-pointer whitespace-nowrap shrink-0 drop-shadow ${
                      isPipActive ? 'bg-white/20' : ''
                    }`}
                  >
                    <PictureInPicture2 size={14} />
                    <span className="hidden lg:inline">PiP</span>
                  </button>

                  {/* Fullscreen */}
                  <button
                    type="button"
                    onClick={handleToggleFullscreen}
                    aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                    className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center rounded-lg text-white hover:bg-white/15 transition cursor-pointer shrink-0 drop-shadow"
                  >
                    {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
                  </button>

                  {/* POPOVER: Playback Speed */}
                  {activeMenu === 'speed' && (
                    <div className="absolute bottom-[calc(100%+8px)] right-0 w-40 max-w-[calc(100vw_-_24px)] max-h-[min(48vh,calc(100vh_-_165px))] overflow-y-auto rounded-xl bg-[#0d0d14]/92 backdrop-blur-2xl border border-white/10 p-1.5 shadow-2xl z-50">
                      <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/55 mb-1">
                        Speed
                      </div>
                      {SPEED_OPTIONS.map((rate) => {
                        const active = playbackRate === rate;
                        return (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => handleSelectSpeed(rate)}
                            className={`w-full min-h-[32px] px-2.5 rounded-lg flex items-center justify-between text-xs font-medium transition cursor-pointer ${
                              active ? 'bg-white text-black font-semibold' : 'text-white/90 hover:bg-white/15'
                            }`}
                          >
                            <span className="tabular-nums">{rate === 1 ? '1x Normal' : `${rate}x`}</span>
                            {active && <Check size={13} />}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* POPOVER: Quality */}
                  {activeMenu === 'quality' && (
                    <div className="absolute bottom-[calc(100%+8px)] right-0 w-48 max-w-[calc(100vw_-_24px)] max-h-[min(48vh,calc(100vh_-_165px))] overflow-y-auto rounded-xl bg-[#0d0d14]/92 backdrop-blur-2xl border border-white/10 p-1.5 shadow-2xl z-50">
                      <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/55 mb-1">
                        Quality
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
                            className={`w-full min-h-[32px] px-2.5 rounded-lg flex items-center justify-between text-xs font-medium transition cursor-pointer ${
                              active ? 'bg-white text-black font-semibold' : 'text-white/90 hover:bg-white/15'
                            }`}
                          >
                            <span className="tabular-nums">{labelText}</span>
                            {active && <Check size={13} />}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* POPOVER: Separate Audio Tracks */}
                  {activeMenu === 'audio' && (
                    <div className="absolute bottom-[calc(100%+8px)] right-0 w-52 sm:w-56 max-w-[calc(100vw_-_24px)] max-h-[min(48vh,calc(100vh_-_165px))] overflow-y-auto rounded-xl bg-[#0d0d14]/92 backdrop-blur-2xl border border-white/10 p-1.5 shadow-2xl z-50">
                      <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/55 mb-1">
                        Audio ({audioTracks.length || 1})
                      </div>
                      <div className="space-y-0.5">
                        {audioTracks.length > 0 ? (
                          audioTracks.map((aud) => {
                            const active = selectedAudioIndex === aud.index;
                            return (
                              <button
                                key={`${aud.index}-${aud.label}`}
                                type="button"
                                onClick={() => handleSelectAudio(aud.index, aud.label)}
                                className={`w-full min-h-[32px] px-2.5 rounded-lg flex items-center justify-between text-xs font-medium transition cursor-pointer ${
                                  active
                                    ? 'bg-white text-black font-semibold'
                                    : 'text-white/90 hover:bg-white/15'
                                }`}
                              >
                                <span className="truncate">{aud.label}</span>
                                {active && <Check size={13} />}
                              </button>
                            );
                          })
                        ) : (
                          <div className="px-2.5 py-2 rounded-lg bg-white text-black text-xs font-semibold flex items-center justify-between">
                            <span>Default Audio</span>
                            <Check size={13} />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* POPOVER: Separate Subtitles */}
                  {activeMenu === 'subtitles' && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute bottom-[calc(100%+8px)] right-0 w-52 sm:w-56 max-w-[calc(100vw_-_24px)] max-h-[min(48vh,calc(100vh_-_165px))] overflow-y-auto rounded-xl bg-[#0d0d14]/92 backdrop-blur-2xl border border-white/10 p-1.5 shadow-2xl z-50"
                    >
                      <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/55 mb-1 flex items-center justify-between gap-2">
                        <span>Subtitles ({allSubtitles.length})</span>
                        {(subtitlesLoading || subtitleCueLoading) && (
                          <Loader2 size={11} className="animate-spin text-white/70" />
                        )}
                      </div>
                      <div className="space-y-0.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectSubtitle('off', 'Off');
                          }}
                          className={`w-full min-h-[32px] px-2.5 rounded-lg flex items-center justify-between text-xs font-medium transition cursor-pointer ${
                            selectedSubtitleId === 'off'
                              ? 'bg-white text-black font-semibold'
                              : 'text-white/90 hover:bg-white/15'
                          }`}
                        >
                          <span>Off</span>
                          {selectedSubtitleId === 'off' && <Check size={13} />}
                        </button>
                        {allSubtitles.map((sub) => {
                          const active = selectedSubtitleId === sub.id;
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectSubtitle(sub.id, sub.label);
                              }}
                              className={`w-full min-h-[32px] px-2.5 rounded-lg flex items-center justify-between text-xs font-medium transition cursor-pointer ${
                                active
                                  ? 'bg-white text-black font-semibold'
                                  : 'text-white/90 hover:bg-white/15'
                              }`}
                            >
                              <span className="truncate">{sub.label}</span>
                              {active &&
                                (subtitleCueLoading ? (
                                  <Loader2 size={12} className="animate-spin shrink-0" />
                                ) : (
                                  <Check size={13} className="shrink-0" />
                                ))}
                            </button>
                          );
                        })}
                        {subtitlesLoading && allSubtitles.length === 0 && (
                          <div className="px-2.5 py-2.5 flex items-center gap-2 text-[11px] text-white/70">
                            <Loader2 size={12} className="animate-spin shrink-0" />
                            <span>Searching subtitles...</span>
                          </div>
                        )}
                        {!subtitlesLoading && allSubtitles.length === 0 && (
                          <div className="px-2.5 py-2 flex items-center justify-between gap-2">
                            <span className="text-[11px] text-white/55">No subtitles available</span>
                            {!isLiveStream && !hasPreResolvedSources && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSubtitlesFetchNonce((n) => n + 1);
                                }}
                                className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white text-[10px] font-medium flex items-center gap-1 transition cursor-pointer shrink-0"
                              >
                                <RefreshCw size={10} />
                                <span>Retry</span>
                              </button>
                            )}
                          </div>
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

      {/* TV SEASON & EPISODE DRAWER */}
      {mediaType === 'tv' && isEpisodeDrawerOpen && (
        <div
          data-player-ui="true"
          className="absolute inset-0 z-50 bg-black/60 backdrop-blur-sm flex justify-end"
          onClick={() => setIsEpisodeDrawerOpen(false)}
        >
          <div
            className="w-full sm:w-[380px] h-full bg-[#0b0b12]/95 backdrop-blur-2xl flex flex-col text-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold truncate text-white">
                  {title}
                </h3>
                <p className="text-[11px] text-white/60 tabular-nums">
                  Season {drawerSeason} · Currently on S{season} E{episode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsEpisodeDrawerOpen(false)}
                aria-label="Close episodes"
                className="w-8 h-8 rounded-lg hover:bg-white/15 flex items-center justify-center text-white transition cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Season Tabs */}
            {seasons.length > 0 && (
              <div className="px-4 py-2 border-b border-white/10 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                {seasons.map((s) => {
                  const active = drawerSeason === s.seasonNumber;
                  return (
                    <button
                      key={s.seasonNumber}
                      type="button"
                      onClick={() => setDrawerSeason(s.seasonNumber)}
                      className={`h-8 px-3 rounded-lg text-xs font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-white text-black font-semibold'
                          : 'bg-white/[0.07] text-white/80 hover:bg-white/15 hover:text-white'
                      }`}
                    >
                      {s.name}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Episode List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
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
                      className={`w-full p-2 rounded-xl text-left flex items-center gap-2.5 transition cursor-pointer ${
                        isCurrent
                          ? 'bg-white/15 text-white'
                          : 'bg-white/[0.04] hover:bg-white/10 text-white'
                      }`}
                    >
                      <div className="w-22 aspect-video rounded-lg bg-white/10 overflow-hidden shrink-0 relative flex items-center justify-center">
                        {ep.stillPath ? (
                          <img
                            src={ep.stillPath}
                            alt={ep.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Play size={14} className="text-white/60" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white tabular-nums">
                            E{ep.episodeNumber} · {ep.name}
                          </span>
                          {isCurrent && <ChevronRight size={13} className="shrink-0 text-white" />}
                        </div>
                        {ep.overview && (
                          <p className="text-[11px] text-white/60 line-clamp-2 mt-0.5">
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
