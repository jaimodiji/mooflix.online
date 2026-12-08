import { PlayConfig, ServerProvider } from '../types';

export type CustomPlayerServerId = '1' | '3' | '4' | 'modiji' | 'rahulji' | 'aap' | 'play4u' | 'nxsha' | 'moonflix' | 'vidout' | 'vidbolt';

export interface CustomPlayerServerConfig {
  id: '1' | '3' | '4';
  name: string;
  tag: string;
  desc: string;
}

export const CUSTOM_PLAYER_SERVERS: CustomPlayerServerConfig[] = [
  {
    id: '1',
    name: 'Server 1',
    tag: 'Server 1',
    desc: 'MooFlix Custom HLS • Ad-Free HD',
  },
  {
    id: '3',
    name: 'Server 2',
    tag: 'Server 2',
    desc: 'Play4U Dual Audio HD • Mirror 1',
  },
  {
    id: '4',
    name: 'Server 3',
    tag: 'Server 3',
    desc: 'Nxsha HD • Mirror 2',
  },
];

export const normalizeServerNo = (provider?: ServerProvider | string | number): '1' | '3' | '4' => {
  const p = String(provider || '1').toLowerCase().trim();
  if (p === '2' || p === 's2' || p === 'server 2' || p === '3' || p === 'backup 1' || p === 'backup1' || p === 'rahulji' || p === 'rahul ji' || p === 'playdrive' || p === 'play4u') return '3';
  if (p === '4' || p === 's3' || p === 's4' || p === 'server 3' || p === 'server 4' || p === 'backup 2' || p === 'backup2' || p === 'aap' || p === 'nxsha') return '4';
  return '1';
};

export const getServerDisplayName = (provider?: ServerProvider | string | number): string => {
  const num = normalizeServerNo(provider);
  if (num === '3') return 'Server 2';
  if (num === '4') return 'Server 3';
  return 'Server 1';
};

export const getServerSlug = (provider?: ServerProvider | string | number): string => {
  return normalizeServerNo(provider);
};

export const padEpisode = (n: number | string): string => String(Math.max(1, Number(n) || 1)).padStart(2, '0');

/**
 * Universal Cinema Player URLs:
 *
 * Server 1: Native MooFlix Custom HLS Player (resolved via /api/custom-player/stream)
 *
 * Server 3 (Play4U Direct IMDb Stream):
 *   Movie:  https://play4u.org/${imdb}
 *   TV:     https://play4u.org/series/${imdb}/s-${pad(season)}/ep-${pad(episode)}
 *
 * Server 4 (Nxsha Stream - Ad-Block Sandbox + Ad-Disable Flags):
 *   Movie:  https://nxsha.space/embed/movie/${tmdb}?disable_dl_button=true&disable_app_ad=true&disable_app_ads=true&disable_ad=true&disable_ads=true&ads=0&no_ads=1&color=netflix&autoplay=true
 *   TV:     https://nxsha.space/embed/tv/${tmdb}/${season}/${episode}?disable_dl_button=true&disable_app_ad=true&disable_app_ads=true&disable_ad=true&disable_ads=true&ads=0&no_ads=1&color=netflix&autoplay=true
 */
export const getEmbedUrl = (
  provider: ServerProvider | string | number = '1',
  item?: PlayConfig['item'] | null,
  season = 1,
  episode = 1,
  imdbId?: string | null
): string => {
  if (!item) return '';

  const serverNo = normalizeServerNo(provider);
  if (serverNo === '1') {
    return '';
  }

  const isTv = item.type === 'tv' || item.type === 'series' || item.type === 'anime';

  const rawTmdb =
    (item as any).tmdbId ||
    (typeof item.id === 'number'
      ? String(item.id)
      : typeof item.id === 'string' && !item.id.startsWith('tt')
        ? item.id
        : '');
  const tmdb = String(rawTmdb || '').trim();

  const rawImdb =
    imdbId ||
    (item as any).imdbId ||
    (typeof item.id === 'string' && item.id.startsWith('tt') ? item.id : '');
  const imdb = rawImdb && String(rawImdb).startsWith('tt') ? String(rawImdb).trim() : '';

  const safeSeason = Math.max(1, Number(season) || 1);
  const safeEpisode = Math.max(1, Number(episode) || 1);

  if (isTv) {
    switch (serverNo) {
      case '3':
        if (!imdb) return '';
        return `https://play4u.org/series/${encodeURIComponent(imdb)}/s-${padEpisode(safeSeason)}/ep-${padEpisode(safeEpisode)}`;
      case '4':
        if (!tmdb) return '';
        return `https://nxsha.space/embed/tv/${encodeURIComponent(tmdb)}/${safeSeason}/${safeEpisode}?disable_dl_button=true&disable_app_ad=true&disable_app_ads=true&disable_ad=true&disable_ads=true&ads=0&no_ads=1&color=netflix&autoplay=true`;
      default:
        return '';
    }
  } else {
    switch (serverNo) {
      case '3':
        if (!imdb) return '';
        return `https://play4u.org/${encodeURIComponent(imdb)}`;
      case '4':
        if (!tmdb) return '';
        return `https://nxsha.space/embed/movie/${encodeURIComponent(tmdb)}?disable_dl_button=true&disable_app_ad=true&disable_app_ads=true&disable_ad=true&disable_ads=true&ads=0&no_ads=1&color=netflix&autoplay=true`;
      default:
        return '';
    }
  }
};

export const getDownloadUrl = (
  item: { id: number | string; type: string; tmdbId?: number | string | null },
  _server: 1 | 2 = 1,
  season = 1,
  episode = 1,
  _imdbId?: string | null
): string => {
  const isMovie = item.type !== 'tv' && item.type !== 'series' && item.type !== 'anime';
  const id = item.tmdbId || item.id;

  return isMovie
    ? `https://nxsha.space/dl/movie/${id}?color=%23ffffff&theme=white&disable_ad=true&ads=0`
    : `https://nxsha.space/dl/tv/${id}/${season}/${episode}?color=%23ffffff&theme=white&disable_ad=true&ads=0`;
};

/**
 * Automatically locks mobile screen orientation to landscape when entering
 * fullscreen (including when triggered inside a child player iframe) and
 * unlocks it cleanly when exiting fullscreen.
 */
export const bindFullscreenLandscapeLock = (): (() => void) => {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const isMobileDevice = (): boolean => {
    try {
      return (
        /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') ||
        Boolean(window.matchMedia?.('(pointer: coarse)')?.matches) ||
        Math.min(window.screen?.width || 9999, window.screen?.height || 9999) < 900
      );
    } catch {
      return false;
    }
  };

  const lockLandscape = () => {
    const orientation = (window.screen as any)?.orientation;
    if (!orientation || typeof orientation.lock !== 'function') return;
    orientation
      .lock('landscape')
      .catch(() => orientation.lock('landscape-primary').catch(() => {}));
  };

  const unlockOrientation = () => {
    try {
      const orientation = (window.screen as any)?.orientation;
      if (orientation && typeof orientation.unlock === 'function') {
        orientation.unlock();
      }
    } catch {}
  };

  const handleFullscreenChange = () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }

    const docAny = document as any;
    const isFs = Boolean(
      document.fullscreenElement ||
        docAny.webkitFullscreenElement ||
        docAny.mozFullScreenElement ||
        docAny.msFullscreenElement
    );

    if (isFs) {
      if (isMobileDevice()) {
        lockLandscape();
        // Retry once shortly after fullscreen transition completes on mobile browsers
        retryTimer = setTimeout(lockLandscape, 120);
      }
    } else {
      unlockOrientation();
    }
  };

  document.addEventListener('fullscreenchange', handleFullscreenChange);
  document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
  document.addEventListener('mozfullscreenchange', handleFullscreenChange);
  document.addEventListener('MSFullscreenChange', handleFullscreenChange);

  return () => {
    if (retryTimer) clearTimeout(retryTimer);
    document.removeEventListener('fullscreenchange', handleFullscreenChange);
    document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
    document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
    unlockOrientation();
  };
};

const PREF_SERVER_KEY = 'mooflix_pref_server';
const PREF_STREAM_KEY = 'mooflix_pref_stream_provider';
const PREF_AUDIO_KEY = 'mooflix_pref_audio';

export const getPreferredServer = (): '1' | '3' | '4' => {
  if (typeof window === 'undefined') return '1';
  try {
    const saved = localStorage.getItem(PREF_SERVER_KEY);
    return saved ? normalizeServerNo(saved) : '1';
  } catch {
    return '1';
  }
};

export const savePreferredServer = (serverNo: ServerProvider | string | number): void => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PREF_SERVER_KEY, normalizeServerNo(serverNo));
  } catch {}
};

function extractProviderPrefix(sourceId?: string): string {
  const clean = String(sourceId || '').trim().toLowerCase();
  if (clean === 'nitro' || clean === 'nitro-hls') return 'nitro-primary';
  return clean.replace(/-\d+$/, '');
}

export interface StreamProviderPref {
  prefix: string;
  label: string;
  id?: string;
}

export const getPreferredStreamProvider = (): StreamProviderPref | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PREF_STREAM_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && (parsed.prefix || parsed.label || parsed.id)) {
      return {
        id: parsed.id ? String(parsed.id) : undefined,
        prefix: String(parsed.prefix || ''),
        label: String(parsed.label || ''),
      };
    }
  } catch {}
  return null;
};

export const savePreferredStreamProvider = (sourceId: string | undefined, label: string): void => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(
      PREF_STREAM_KEY,
      JSON.stringify({
        id: String(sourceId || '').trim(),
        prefix: extractProviderPrefix(sourceId),
        label: String(label || '').trim(),
      })
    );
  } catch {}
};

export const isNitroStreamSource = (src: { id?: string; label?: string }): boolean => {
  const id = String(src?.id || '').trim().toLowerCase();
  const label = String(src?.label || '').trim().toLowerCase();
  return (
    id === 'nitro' ||
    id === 'nitro-hls' ||
    id.startsWith('nx-nitro') ||
    (id.startsWith('nitro-') && id !== 'nitro-orion') ||
    /\bnitro\b/i.test(label)
  );
};

export const orderSourcesByPreference = <T extends { id?: string; label: string }>(sources: T[]): T[] => {
  if (sources.length <= 1) return sources;

  // Always default to Nitro first whenever available (nitro / nitro-hls before nx-nitro)
  const nitroRank = (src: T): number => {
    const id = String(src.id || '').trim().toLowerCase();
    if (id === 'nitro' || id === 'nitro-hls') return 3;
    if (id.startsWith('nx-nitro')) return 2;
    if (isNitroStreamSource(src)) return 1;
    return 0;
  };

  let bestNitroIdx = -1;
  let bestNitroScore = 0;
  for (let i = 0; i < sources.length; i++) {
    const score = nitroRank(sources[i]);
    if (score > bestNitroScore) {
      bestNitroScore = score;
      bestNitroIdx = i;
    }
  }

  if (bestNitroIdx > 0) {
    const preferred = sources[bestNitroIdx];
    return [preferred, ...sources.slice(0, bestNitroIdx), ...sources.slice(bestNitroIdx + 1)];
  }
  return sources;
};

export interface AudioPreference {
  lang: string;
  label: string;
}

const AUDIO_LANG_ALIASES: Record<string, string> = {
  hi: 'hi',
  hin: 'hi',
  hindi: 'hi',
  'हिन्दी': 'hi',
  'हिंदी': 'hi',
  en: 'en',
  eng: 'en',
  english: 'en',
  ta: 'ta',
  tam: 'ta',
  tamil: 'ta',
  'தமிழ்': 'ta',
  te: 'te',
  tel: 'te',
  telugu: 'te',
  'తెలుగు': 'te',
  ml: 'ml',
  mal: 'ml',
  malayalam: 'ml',
  kn: 'kn',
  kan: 'kn',
  kannada: 'kn',
  bn: 'bn',
  ben: 'bn',
  bengali: 'bn',
  bangla: 'bn',
  mr: 'mr',
  mar: 'mr',
  marathi: 'mr',
  pa: 'pa',
  pan: 'pa',
  punjabi: 'pa',
  ur: 'ur',
  urd: 'ur',
  urdu: 'ur',
  ja: 'ja',
  jpn: 'ja',
  japanese: 'ja',
  '日本語': 'ja',
  ko: 'ko',
  kor: 'ko',
  korean: 'ko',
  '한국어': 'ko',
  fr: 'fr',
  fra: 'fr',
  fre: 'fr',
  french: 'fr',
  'français': 'fr',
  es: 'es',
  spa: 'es',
  spanish: 'es',
  'español': 'es',
  de: 'de',
  ger: 'de',
  deu: 'de',
  german: 'de',
  deutsch: 'de',
  it: 'it',
  ita: 'it',
  italian: 'it',
  pt: 'pt',
  por: 'pt',
  portuguese: 'pt',
  ru: 'ru',
  rus: 'ru',
  russian: 'ru',
  ar: 'ar',
  ara: 'ar',
  arabic: 'ar',
  tr: 'tr',
  tur: 'tr',
  turkish: 'tr',
  id: 'id',
  ind: 'id',
  indonesian: 'id',
  zh: 'zh',
  zho: 'zh',
  chi: 'zh',
  chinese: 'zh',
  mandarin: 'zh',
};

function resolveCanonicalAudioLang(lang?: string, label?: string): string {
  const cleanLang = String(lang || '').trim().toLowerCase().split(/[-_]/)[0];
  if (cleanLang && AUDIO_LANG_ALIASES[cleanLang]) {
    return AUDIO_LANG_ALIASES[cleanLang];
  }
  const cleanLabel = String(label || '').trim().toLowerCase();
  if (!cleanLabel) return cleanLang;

  // Match whole words for ASCII tokens and exact substring for non-ASCII native script labels
  const words = cleanLabel.split(/[^a-z0-9]+/).filter(Boolean);
  for (const w of words) {
    if (AUDIO_LANG_ALIASES[w]) {
      return AUDIO_LANG_ALIASES[w];
    }
  }
  for (const [token, canonical] of Object.entries(AUDIO_LANG_ALIASES)) {
    if (/[^\x00-\x7F]/.test(token) && cleanLabel.includes(token)) {
      return canonical;
    }
  }
  return cleanLang;
}

export const getPreferredAudio = (): AudioPreference | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PREF_AUDIO_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && (parsed.lang || parsed.label)) {
      return {
        lang: String(parsed.lang || ''),
        label: String(parsed.label || ''),
      };
    }
  } catch {}
  return null;
};

export const savePreferredAudio = (lang: string, label: string): void => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(
      PREF_AUDIO_KEY,
      JSON.stringify({
        lang: String(lang || '').trim().toLowerCase(),
        label: String(label || '').trim(),
      })
    );
  } catch {}
};

export const findPreferredAudioIndex = <T extends { index: number; lang: string; label: string }>(
  tracks: T[]
): number => {
  if (tracks.length === 0) return -1;

  // 1. Honor explicit saved user preference first (if present in this stream)
  const pref = getPreferredAudio();
  if (pref) {
    const prefCanonical = resolveCanonicalAudioLang(pref.lang, pref.label);
    const prefLabelLower = pref.label.trim().toLowerCase();

    if (prefLabelLower) {
      const exactLabel = tracks.find((t) => t.label.trim().toLowerCase() === prefLabelLower);
      if (exactLabel) return exactLabel.index;
    }

    if (prefCanonical) {
      const langMatch = tracks.find(
        (t) => resolveCanonicalAudioLang(t.lang, t.label) === prefCanonical
      );
      if (langMatch) return langMatch.index;
    }
  }

  // 2. Default priority: Hindi first (supports Hindi dubbed & native Hindi content)
  const hindiTrack = tracks.find(
    (t) => resolveCanonicalAudioLang(t.lang, t.label) === 'hi'
  );
  if (hindiTrack) return hindiTrack.index;

  // 3. Fallback: English when Hindi is unavailable
  const englishTrack = tracks.find(
    (t) => resolveCanonicalAudioLang(t.lang, t.label) === 'en'
  );
  if (englishTrack) return englishTrack.index;

  return -1;
};
