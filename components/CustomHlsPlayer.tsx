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
  ChevronRight,
  ChevronDown,
  Server,
} from 'lucide-react';
import { Episode } from '../types';
import { fetchExtendedDetails, fetchEpisodes } from '../services/tmdbService';

export interface PlayerServerOption {
  id: string;
  name: string;
  tag?: string;
}

export interface CustomHlsPlayerProps {
  tmdbId: string;
  title: string;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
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

interface StreamSourceOption {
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

type ActiveMenu = 'none' | 'quality' | 'tracks' | 'speed' | 'server';

export const CustomHlsPlayer: React.FC<CustomHlsPlayerProps> = ({
  tmdbId,
  title,
  mediaType,
  season = 1,
  episode = 1,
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
      return Number.isFinite(saved) && saved >= 0 && saved <= 1 ? saved : 1;
    } catch {
      return 1;
    }
  });
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  // Overlays & popovers
  const [controlsVisible, setControlsVisible] = useState<boolean>(true);
  const [activeMenu, setActiveMenu] = useState<ActiveMenu>('none');
  const [tracksTab, setTracksTab] = useState<'subtitles' | 'audio'>('subtitles');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [skipFeedback, setSkipFeedback] = useState<'back' | 'forward' | null>(null);
  const [hoverSeek, setHoverSeek] = useState<{ leftPct: number; time: number } | null>(null);

  // Quality / Audio / Subtitles
  const [qualityLevels, setQualityLevels] = useState<QualityLevelOption[]>([
    { index: -1, label: 'Auto', height: 0 },
  ]);
  const [selectedQualityIndex, setSelectedQualityIndex] = useState<number>(-1);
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
  const hasRefreshedMidStreamRef = useRef<boolean>(false);
  const lastSavedClockRef = useRef<number>(0);
  const lastProgressReportRef = useRef<{ ts: number; pct: number }>({ ts: 0, pct: -1 });
  const isScrubbingRef = useRef<boolean>(false);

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
    if (mediaType !== 'tv' || !tmdbId) return;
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
  }, [mediaType, tmdbId]);

  // Load episodes when TV drawer opens or selected drawerSeason changes
  useEffect(() => {
    if (mediaType !== 'tv' || !tmdbId || !isEpisodeDrawerOpen) return;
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
  }, [mediaType, tmdbId, drawerSeason, isEpisodeDrawerOpen]);

  // Fetch external subtitles in parallel (non-blocking)
  useEffect(() => {
    if (!tmdbId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      type: mediaType,
      tmdbId: String(tmdbId),
    });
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
  }, [tmdbId, mediaType, season, episode]);

  // Reset per-title refs only when title/episode changes (preserved across mid-stream token refresh)
  useEffect(() => {
    restoredResumeRef.current = false;
    switchResumeTimeRef.current = null;
    hasRefreshedMidStreamRef.current = false;
  }, [tmdbId, mediaType, season, episode]);

  // Resolve stream sources list once per title/episode/retry
  useEffect(() => {
    if (!tmdbId) {
      setStreamStatus('error');
      setErrorMsg('Stream ID missing for this title.');
      return;
    }

    const controller = new AbortController();
    let mounted = true;

    setStreamStatus('loading');
    setErrorMsg('');
    setIsBuffering(true);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedPercent(0);
    setStreamSources([]);
    setActiveSourceIndex(0);

    const resolveSources = async () => {
      try {
        const params = new URLSearchParams({
          type: mediaType,
          tmdbId: String(tmdbId),
        });
        if (mediaType === 'tv') {
          params.set('s', String(season));
          params.set('e', String(episode));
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
          const msg = data?.error || 'Stream unavailable on Server 1. Switching to Server 2 or Server 3...';
          setStreamStatus('error');
          setErrorMsg(msg);
          setIsBuffering(false);
          onStreamUnavailable?.(msg);
          return;
        }

        setStreamSources(sourcesList);
        setActiveSourceIndex(0);
      } catch (err: any) {
        if (err?.name === 'AbortError' || !mounted) return;
        const msg = 'Could not connect to Server 1 stream. Switching to Server 2 or Server 3...';
        setStreamStatus('error');
        setErrorMsg(msg);
        setIsBuffering(false);
        onStreamUnavailable?.(msg);
      }
    };

    resolveSources();

    return () => {
      mounted = false;
      controller.abort();
      if (videoRef.current) {
        saveResumeTime(
          mediaType,
          tmdbId,
          season,
          episode,
          videoRef.current.currentTime,
          videoRef.current.duration
        );
      }
    };
  }, [tmdbId, mediaType, season, episode, retryCount]);

  // Attach HLS or direct MP4 player whenever the active resolved source changes
  useEffect(() => {
    const activeSource = streamSources[activeSourceIndex];
    if (!activeSource?.url) return;

    let mounted = true;
    let settledReady = false;
    let watchdogTimer: number | null = null;
    const videoEl = videoRef.current;
    if (!videoEl) return;

    const clearWatchdog = () => {
      if (watchdogTimer !== null) {
        window.clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
    };

    const cleanupMediaListeners: Array<() => void> = [];

    const cleanupHls = () => {
      clearWatchdog();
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

    videoEl.volume = volume;
    videoEl.muted = isMuted;
    videoEl.playbackRate = playbackRate;

    const attemptAutoplay = () => {
      const playPromise = videoEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: any) => {
          if (!mounted) return;
          if (err?.name === 'NotAllowedError' && !videoEl.muted) {
            videoEl.muted = true;
            setIsMuted(true);
            videoEl.play().catch(() => {});
            showToast('Muted for autoplay • Tap volume for sound');
          }
        });
      }
    };

    const markReady = () => {
      if (!mounted || settledReady) return;
      settledReady = true;
      clearWatchdog();
      setStreamStatus('ready');
      setIsBuffering(false);
      onStreamReady?.();
      if (switchResumeTimeRef.current !== null && switchResumeTimeRef.current > 1) {
        videoEl.currentTime = switchResumeTimeRef.current;
        switchResumeTimeRef.current = null;
      }
      attemptAutoplay();
    };

    const advanceOrFail = (fallbackMsg: string) => {
      if (!mounted) return;
      clearWatchdog();
      if (videoEl.currentTime > 2) {
        switchResumeTimeRef.current = videoEl.currentTime;
      }
      if (activeSourceIndex + 1 < streamSources.length) {
        const nextSource = streamSources[activeSourceIndex + 1];
        showToast(`Switching to ${nextSource.label}...`);
        setActiveSourceIndex((idx) => idx + 1);
        return;
      }
      if (!hasRefreshedMidStreamRef.current && (settledReady || (switchResumeTimeRef.current ?? 0) > 5)) {
        hasRefreshedMidStreamRef.current = true;
        showToast('Refreshing stream connection...');
        setRetryCount((c) => c + 1);
        return;
      }
      setStreamStatus('error');
      setErrorMsg(fallbackMsg);
      setIsBuffering(false);
      onStreamUnavailable?.(fallbackMsg);
    };

    // Guard against stalled streams staying on "Loading stream..." forever
    watchdogTimer = window.setTimeout(() => {
      if (!mounted || settledReady) return;
      advanceOrFail('Stream timed out on Server 1. Switching to Server 2 or Server 3...');
    }, 12000);

    const sourceKind = inferStreamType(activeSource);

    if (sourceKind === 'mp4') {
      const onDirectLoadedData = () => {
        if (!mounted) return;
        // Detect audio-only / unsupported codec (e.g., HEVC on Chrome) where videoWidth stays 0
        if (videoEl.videoWidth === 0 && videoEl.videoHeight === 0) {
          advanceOrFail('Video format unsupported on Server 1. Switching to Server 2 or Server 3...');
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
        advanceOrFail('Direct video stream failed on Server 1. Switching to Server 2 or Server 3...');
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
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 60,
        maxBufferLength: 45,
        startLevel: -1,
        manifestLoadingTimeOut: 9000,
        manifestLoadingMaxRetry: 1,
        levelLoadingTimeOut: 9000,
        levelLoadingMaxRetry: 1,
        fragLoadingTimeOut: 12000,
      });
      hlsRef.current = hls;

      const syncAudioAndSubs = () => {
        if (!mounted) return;
        const aList: AudioTrackOption[] = (hls.audioTracks || []).map((t, i) => ({
          index: i,
          label: t.name || t.lang?.toUpperCase() || `Audio ${i + 1}`,
          lang: t.lang || '',
        }));
        setAudioTracks(aList);
        if (hls.audioTrack >= 0) setSelectedAudioIndex(hls.audioTrack);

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
        syncAudioAndSubs();
        markReady();
      });

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, syncAudioAndSubs);
      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, syncAudioAndSubs);
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_e, d) => {
        if (mounted && typeof d?.id === 'number') setSelectedAudioIndex(d.id);
      });

      let fatalMediaRecoveries = 0;
      let fatalNetRetries = 0;
      hls.on(Hls.Events.ERROR, (_event, errData) => {
        if (!mounted || !errData?.fatal) return;
        const details = errData.details;
        const statusCode = Number((errData as any)?.response?.code || 0);
        if (
          statusCode === 401 ||
          statusCode === 403 ||
          details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR ||
          details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT ||
          details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR
        ) {
          advanceOrFail('Playback interrupted on Server 1. Switching to Server 2 or Server 3...');
          return;
        }
        if (errData.type === Hls.ErrorTypes.NETWORK_ERROR && fatalNetRetries < 3) {
          fatalNetRetries += 1;
          hls.startLoad();
          return;
        }
        if (errData.type === Hls.ErrorTypes.MEDIA_ERROR && fatalMediaRecoveries < 2) {
          fatalMediaRecoveries += 1;
          hls.recoverMediaError();
          return;
        }
        advanceOrFail('Playback interrupted on Server 1. Switching to Server 2 or Server 3...');
      });

      hls.loadSource(activeSource.url);
      hls.attachMedia(videoEl);
    } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      const onNativeLoaded = () => markReady();
      const onNativeError = () =>
        advanceOrFail('Playback failed on Server 1. Switching to Server 2 or Server 3...');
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
      const msg = 'HLS playback is not supported in this browser. Switching to Server 2 or Server 3...';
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
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
    revealControls();
  }, [revealControls]);

  const seekBy = useCallback(
    (deltaSeconds: number) => {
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
    [revealControls]
  );

  const handleToggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    const nextMuted = !v.muted;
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
    }
    setActiveMenu('none');
    showToast(`Quality: ${label}`);
  };

  const handleSelectAudio = (trackIndex: number, label: string) => {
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

    if (side && lastTapRef.current.side === side && now - lastTapRef.current.time < 320) {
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
    qualityLevels.find((q) => q.index === selectedQualityIndex)?.label || 'Auto';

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
        crossOrigin="anonymous"
        className="w-full h-full object-contain bg-black"
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (Number.isFinite(v.duration) && v.duration > 0) {
            setDuration(v.duration);
          }
          if (!restoredResumeRef.current) {
            restoredResumeRef.current = true;
            const saved = readSavedResumeTime(mediaType, tmdbId, season, episode);
            if (saved >= 5 && (!v.duration || saved < v.duration * 0.95)) {
              v.currentTime = saved;
              setCurrentTime(saved);
              showToast(`Resumed from ${formatClock(saved)}`);
            }
          }
        }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          const t = v.currentTime;
          const d = v.duration;
          if (!isScrubbingRef.current) {
            setCurrentTime(t);
          }
          if (Number.isFinite(d) && d > 0) {
            setDuration(d);
            try {
              if (v.buffered.length > 0) {
                const end = v.buffered.end(v.buffered.length - 1);
                setBufferedPercent(Math.min(100, (end / d) * 100));
              }
            } catch {}

            const now = Date.now();
            if (now - lastSavedClockRef.current >= 4000) {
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
          const v = e.currentTarget;
          saveResumeTime(mediaType, tmdbId, season, episode, v.currentTime, v.duration);
          if (onProgressUpdate && Number.isFinite(v.duration) && v.duration > 0) {
            const pct = Math.min(100, Math.max(1, Math.round((v.currentTime / v.duration) * 100)));
            onProgressUpdate(season, episode, pct);
          }
        }}
        onWaiting={() => setIsBuffering(true)}
        onLoadedData={() => setIsBuffering(false)}
        onPlaying={() => {
          setIsPlaying(true);
          setIsBuffering(false);
        }}
        onCanPlay={() => setIsBuffering(false)}
        onCanPlayThrough={() => setIsBuffering(false)}
        onEnded={(e) => {
          setIsPlaying(false);
          const v = e.currentTarget;
          saveResumeTime(mediaType, tmdbId, season, episode, v.duration || v.currentTime, v.duration);
          onProgressUpdate?.(season, episode, 100);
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

      {/* Initial / Rebuffering Spinner (Crisp White) */}
      {(streamStatus === 'loading' || (streamStatus === 'ready' && isBuffering)) && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/45 pointer-events-none gap-3">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-full border-2 border-white/25 border-t-white animate-spin" />
          {streamStatus === 'loading' && (
            <span className="text-xs sm:text-sm font-medium text-white/90 tracking-wide">
              Loading stream...
            </span>
          )}
        </div>
      )}

      {/* Error Recovery State */}
      {streamStatus === 'error' && (
        <div
          data-player-ui="true"
          className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/92 px-6 text-center gap-4"
        >
          <div className="max-w-md space-y-2">
            <h3 className="text-base sm:text-lg font-semibold text-white">
              Unable to load Server 1 stream
            </h3>
            <p className="text-xs sm:text-sm text-white/70">
              {errorMsg || 'This title could not be streamed on Server 1. You can retry or switch to Server 2 / Server 3.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => setRetryCount((c) => c + 1)}
              className="min-h-[42px] px-4 py-2 rounded-lg bg-white text-black hover:bg-white/90 active:scale-95 text-xs sm:text-sm font-semibold flex items-center gap-2 transition cursor-pointer whitespace-nowrap"
            >
              <RefreshCw size={15} />
              <span>Retry Server 1</span>
            </button>
            {serverOptions
              ?.filter((srv) => srv.id !== activeServerId)
              .map((srv) => (
                <button
                  key={srv.id}
                  type="button"
                  onClick={() => onServerSelect?.(srv.id)}
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white active:scale-95 text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                >
                  <Server size={14} />
                  <span>{srv.name}</span>
                </button>
              ))}
          </div>
        </div>
      )}

      {/* Subtle White Toast */}
      {toastMsg && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-40 px-3.5 py-1.5 rounded-lg bg-black/85 border border-white/20 text-white text-xs font-medium pointer-events-none shadow-lg whitespace-nowrap max-w-[calc(100vw-32px)] truncate">
          {toastMsg}
        </div>
      )}

      {/* Double-Tap Skip Feedback */}
      {skipFeedback && (
        <div
          className={`absolute top-1/2 -translate-y-1/2 z-30 pointer-events-none flex flex-col items-center gap-1 px-4 py-3 rounded-2xl bg-black/65 border border-white/20 text-white ${
            skipFeedback === 'back' ? 'left-[14%]' : 'right-[14%]'
          }`}
        >
          {skipFeedback === 'back' ? <RotateCcw size={24} /> : <RotateCw size={24} />}
          <span className="text-xs font-semibold tabular-nums">
            {skipFeedback === 'back' ? '-10s' : '+10s'}
          </span>
        </div>
      )}

      {/* WHITE CONTROLS OVERLAY */}
      <div
        className={`absolute inset-0 z-30 flex flex-col justify-between transition-opacity duration-200 ${
          controlsVisible || streamStatus === 'error' ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Top Gradient Scrim + Title + Episodes + Top-Right Server Button */}
        <div
          data-player-ui="true"
          className={`relative z-40 w-full pt-2.5 pb-5 sm:pb-7 bg-gradient-to-b from-black/85 via-black/40 to-transparent flex items-center justify-between gap-2 sm:gap-3 ${leftClearanceClass} ${rightClearanceClass}`}
          style={{
            paddingTop: 'max(10px, env(safe-area-inset-top, 10px))',
          }}
        >
          <div className="min-w-0 flex-1 flex items-center gap-1.5 sm:gap-2 text-white">
            <h2 className="text-xs sm:text-base font-semibold truncate text-white">
              {title}
            </h2>
            {mediaType === 'tv' && (
              <span className="text-[11px] sm:text-sm text-white/75 shrink-0 tabular-nums whitespace-nowrap">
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
                className="min-h-[38px] sm:min-h-[42px] px-2 sm:px-3.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs sm:text-sm font-medium flex items-center gap-1 sm:gap-1.5 transition cursor-pointer shrink-0 whitespace-nowrap"
              >
                <ListVideo size={14} />
                <span className="sm:hidden">Eps</span>
                <span className="hidden sm:inline">Episodes</span>
              </button>
            )}

            {/* Top-Right Server Selector (Server 1, Server 2, Server 3 + Server 1 Streams) */}
            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveMenu((m) => (m === 'server' ? 'none' : 'server'));
                }}
                aria-label="Select Server"
                className="min-h-[38px] sm:min-h-[42px] px-2 sm:px-3.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs sm:text-sm font-semibold flex items-center gap-1 sm:gap-1.5 transition cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Server size={13} />
                <span>
                  {serverOptions?.find((s) => s.id === activeServerId)?.name || 'Server 1'}
                </span>
                <ChevronDown size={13} className={`transition-transform ${activeMenu === 'server' ? 'rotate-180' : ''}`} />
              </button>

              {activeMenu === 'server' && (
                <div className="absolute top-[calc(100%+8px)] right-0 w-60 sm:w-64 max-w-[calc(100vw-24px)] max-h-[70vh] overflow-y-auto rounded-xl bg-black/95 backdrop-blur-xl border border-white/20 p-1.5 shadow-2xl z-50">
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
                        className={`w-full min-h-[40px] px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left transition cursor-pointer ${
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

                  {activeServerId === '1' && streamSources.length > 0 && (
                    <>
                      <div className="px-2.5 pt-2 pb-1 mt-1 text-[11px] font-semibold uppercase tracking-wider text-white/60 border-t border-white/10">
                        Server 1 Stream
                      </div>
                      {streamSources.map((src, idx) => {
                        const active = idx === activeSourceIndex;
                        return (
                          <button
                            key={src.id || `${src.label}-${idx}`}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveMenu('none');
                              if (idx === activeSourceIndex) return;
                              switchResumeTimeRef.current = videoRef.current?.currentTime || 0;
                              setActiveSourceIndex(idx);
                              showToast(`Switched to ${src.label}`);
                            }}
                            className={`w-full min-h-[36px] px-2.5 rounded-lg flex items-center justify-between text-xs font-medium transition cursor-pointer ${
                              active ? 'bg-white/20 text-white font-semibold' : 'text-white/85 hover:bg-white/10'
                            }`}
                          >
                            <span className="truncate">{src.label}</span>
                            {active && <Check size={13} className="shrink-0" />}
                          </button>
                        );
                      })}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Center Transport Row (-10s, Play/Pause, +10s) */}
        {streamStatus !== 'error' ? (
          <div
            data-player-ui="true"
            className="flex items-center justify-center gap-6 sm:gap-10 pointer-events-auto"
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                seekBy(-10);
              }}
              aria-label="Rewind 10 seconds"
              className="min-w-[46px] min-h-[46px] sm:min-w-[50px] sm:min-h-[50px] p-2.5 rounded-full bg-black/45 hover:bg-white/20 border border-white/20 text-white flex flex-col items-center justify-center transition active:scale-95 cursor-pointer"
            >
              <RotateCcw size={21} />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                togglePlayPause();
              }}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="w-13 h-13 sm:w-16 sm:h-16 rounded-full bg-white text-black hover:bg-white/90 flex items-center justify-center shadow-2xl transition active:scale-95 cursor-pointer"
            >
              {isPlaying ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" className="ml-0.5" />}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                seekBy(10);
              }}
              aria-label="Forward 10 seconds"
              className="min-w-[46px] min-h-[46px] sm:min-w-[50px] sm:min-h-[50px] p-2.5 rounded-full bg-black/45 hover:bg-white/20 border border-white/20 text-white flex flex-col items-center justify-center transition active:scale-95 cursor-pointer"
            >
              <RotateCw size={21} />
            </button>
          </div>
        ) : (
          <div />
        )}

        {/* Bottom Scrim: Mobile Time Row + Scrubber + White Controls Bar */}
        {streamStatus !== 'error' ? (
          <div
            data-player-ui="true"
            className="relative w-full pt-6 sm:pt-10 pb-2 sm:pb-3 px-2.5 sm:px-5 bg-gradient-to-t from-black/92 via-black/55 to-transparent flex flex-col gap-1 sm:gap-2"
            style={{
              paddingBottom: 'max(8px, env(safe-area-inset-bottom, 8px))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Mobile-only clean timecode row above scrubber so controls never crowd or overlap */}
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

            {/* Interactive White Scrubber Bar */}
            <div
              ref={progressBarRef}
              onPointerDown={handleBarPointerDown}
              onPointerMove={handleBarPointerMove}
              onPointerUp={handleBarPointerUp}
              onPointerLeave={() => setHoverSeek(null)}
              className="group relative w-full h-6 flex items-center cursor-pointer touch-none"
            >
              {hoverSeek && (
                <div
                  className="absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded bg-black/90 border border-white/20 text-white text-[11px] font-medium tabular-nums pointer-events-none whitespace-nowrap"
                  style={{ left: `${hoverSeek.leftPct}%` }}
                >
                  {formatClock(hoverSeek.time)}
                </div>
              )}
              <div className="relative w-full h-1.5 group-hover:h-2 transition-all rounded-full bg-white/25 overflow-hidden">
                <div
                  className="absolute inset-y-0 left-0 bg-white/40 rounded-full"
                  style={{ width: `${bufferedPercent}%` }}
                />
                <div
                  className="absolute inset-y-0 left-0 bg-white rounded-full"
                  style={{ width: `${playedPercent}%` }}
                />
              </div>
              <div
                className="absolute w-3.5 h-3.5 sm:w-4 sm:h-4 rounded-full bg-white shadow-md -translate-x-1/2 pointer-events-none transition-transform group-hover:scale-110"
                style={{ left: `${playedPercent}%` }}
              />
            </div>

            {/* Control Buttons Row */}
            <div className="flex items-center justify-between gap-1 sm:gap-2">
              {/* Left Cluster: Play, -10s, +10s, Volume, Desktop Time */}
              <div className="flex items-center gap-0.5 sm:gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={togglePlayPause}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="min-w-[40px] min-h-[40px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-lg text-white hover:bg-white/15 transition cursor-pointer shrink-0"
                >
                  {isPlaying ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
                </button>

                <button
                  type="button"
                  onClick={() => seekBy(-10)}
                  aria-label="Back 10 seconds"
                  className="hidden sm:flex min-w-[40px] min-h-[40px] items-center justify-center rounded-lg text-white hover:bg-white/15 transition cursor-pointer shrink-0"
                >
                  <RotateCcw size={18} />
                </button>

                <button
                  type="button"
                  onClick={() => seekBy(10)}
                  aria-label="Forward 10 seconds"
                  className="hidden sm:flex min-w-[40px] min-h-[40px] items-center justify-center rounded-lg text-white hover:bg-white/15 transition cursor-pointer shrink-0"
                >
                  <RotateCw size={18} />
                </button>

                {/* Volume Control */}
                <div className="flex items-center gap-1 group/vol shrink-0">
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    aria-label={isMuted ? 'Unmute' : 'Mute'}
                    className="min-w-[40px] min-h-[40px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-lg text-white hover:bg-white/15 transition cursor-pointer"
                  >
                    {isMuted || volume === 0 ? <VolumeX size={19} /> : <Volume2 size={19} />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={isMuted ? 0 : volume}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    aria-label="Volume"
                    className="hidden md:block w-20 accent-white cursor-pointer h-1.5"
                  />
                </div>

                {/* Desktop Tabular Timecode */}
                <div className="hidden sm:flex items-center text-xs sm:text-sm font-medium text-white tabular-nums whitespace-nowrap pl-1">
                  <span>{formatClock(currentTime)}</span>
                  <span className="text-white/60 mx-1">/</span>
                  <span className="text-white/75">{formatClock(duration)}</span>
                </div>
              </div>

              {/* Right Cluster: Audio/CC, Speed + Video Quality side-by-side, Fullscreen */}
              <div className="relative flex items-center gap-0.5 sm:gap-1.5 shrink-0">
                {/* Audio & Subtitles */}
                <button
                  type="button"
                  onClick={() => setActiveMenu((m) => (m === 'tracks' ? 'none' : 'tracks'))}
                  aria-label="Audio and Subtitles"
                  className="min-w-[40px] min-h-[40px] sm:min-h-[44px] px-2 sm:px-2.5 rounded-lg text-white hover:bg-white/15 flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Captions size={18} />
                  <span className="hidden md:inline">Audio / CC</span>
                </button>

                {/* Speed Selector (always placed right next to Video Quality) */}
                <button
                  type="button"
                  onClick={() => setActiveMenu((m) => (m === 'speed' ? 'none' : 'speed'))}
                  aria-label="Playback speed"
                  className="min-w-[44px] min-h-[40px] sm:min-h-[44px] px-2 sm:px-2.5 rounded-lg text-white hover:bg-white/15 flex items-center justify-center gap-1 text-xs sm:text-sm font-medium transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Gauge size={17} />
                  <span className="tabular-nums">{playbackRate}x</span>
                </button>

                {/* Video Quality Selector (directly beside Speed) */}
                <button
                  type="button"
                  onClick={() => setActiveMenu((m) => (m === 'quality' ? 'none' : 'quality'))}
                  aria-label="Video quality"
                  className="min-w-[40px] min-h-[40px] sm:min-h-[44px] px-2 sm:px-2.5 rounded-lg text-white hover:bg-white/15 flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <SlidersHorizontal size={17} />
                  <span className="hidden sm:inline tabular-nums">{activeQualityLabel}</span>
                </button>

                {/* Fullscreen */}
                <button
                  type="button"
                  onClick={handleToggleFullscreen}
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                  className="min-w-[40px] min-h-[40px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-lg text-white hover:bg-white/15 transition cursor-pointer shrink-0"
                >
                  {isFullscreen ? <Minimize size={19} /> : <Maximize size={19} />}
                </button>

                {/* POPOVER: Playback Speed */}
                {activeMenu === 'speed' && (
                  <div className="absolute bottom-[calc(100%+10px)] right-0 w-44 max-w-[calc(100vw-24px)] max-h-[55vh] overflow-y-auto rounded-xl bg-black/95 backdrop-blur-xl border border-white/15 p-1.5 shadow-2xl z-50">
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
                          className={`w-full min-h-[38px] px-2.5 rounded-lg flex items-center justify-between text-xs sm:text-sm font-medium transition cursor-pointer ${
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
                  <div className="absolute bottom-[calc(100%+10px)] right-0 w-48 max-w-[calc(100vw-24px)] max-h-[55vh] overflow-y-auto rounded-xl bg-black/95 backdrop-blur-xl border border-white/15 p-1.5 shadow-2xl z-50">
                    <div className="px-2.5 py-1.5 text-xs font-semibold text-white/70 border-b border-white/10 mb-1">
                      Video Quality
                    </div>
                    {qualityLevels.map((lvl) => {
                      const active = selectedQualityIndex === lvl.index;
                      return (
                        <button
                          key={`${lvl.index}-${lvl.label}`}
                          type="button"
                          onClick={() => handleSelectQuality(lvl.index, lvl.label)}
                          className={`w-full min-h-[38px] px-2.5 rounded-lg flex items-center justify-between text-xs sm:text-sm font-medium transition cursor-pointer ${
                            active ? 'bg-white text-black font-semibold' : 'text-white hover:bg-white/15'
                          }`}
                        >
                          <span className="tabular-nums">{lvl.label}</span>
                          {active && <Check size={14} />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* POPOVER: Audio & Subtitles */}
                {activeMenu === 'tracks' && (
                  <div className="absolute bottom-[calc(100%+10px)] right-0 w-64 sm:w-72 max-w-[calc(100vw-24px)] max-h-[58vh] overflow-y-auto rounded-xl bg-black/95 backdrop-blur-xl border border-white/15 p-2 shadow-2xl z-50">
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-white/10 mb-2">
                      <button
                        type="button"
                        onClick={() => setTracksTab('subtitles')}
                        className={`min-h-[36px] rounded-md text-xs font-semibold transition cursor-pointer ${
                          tracksTab === 'subtitles'
                            ? 'bg-white text-black'
                            : 'text-white/80 hover:text-white'
                        }`}
                      >
                        Subtitles ({allSubtitles.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTracksTab('audio')}
                        className={`min-h-[36px] rounded-md text-xs font-semibold transition cursor-pointer ${
                          tracksTab === 'audio'
                            ? 'bg-white text-black'
                            : 'text-white/80 hover:text-white'
                        }`}
                      >
                        Audio ({audioTracks.length || 1})
                      </button>
                    </div>

                    <div className="max-h-56 overflow-y-auto space-y-1">
                      {tracksTab === 'subtitles' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleSelectSubtitle('off', 'Off')}
                            className={`w-full min-h-[38px] px-2.5 rounded-lg flex items-center justify-between text-xs sm:text-sm font-medium transition cursor-pointer ${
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
                                className={`w-full min-h-[38px] px-2.5 rounded-lg flex items-center justify-between text-xs sm:text-sm font-medium transition cursor-pointer ${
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
                        </>
                      ) : (
                        <>
                          {audioTracks.length > 0 ? (
                            audioTracks.map((aud) => {
                              const active = selectedAudioIndex === aud.index;
                              return (
                                <button
                                  key={`${aud.index}-${aud.label}`}
                                  type="button"
                                  onClick={() => handleSelectAudio(aud.index, aud.label)}
                                  className={`w-full min-h-[38px] px-2.5 rounded-lg flex items-center justify-between text-xs sm:text-sm font-medium transition cursor-pointer ${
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
                            <div className="px-2.5 py-2.5 rounded-lg bg-white text-black text-xs sm:text-sm font-semibold flex items-center justify-between">
                              <span>Default Audio</span>
                              <Check size={14} />
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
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
            className="w-full sm:w-[400px] h-full bg-[#09090d]/95 border-l border-white/15 flex flex-col text-white shadow-2xl"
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
