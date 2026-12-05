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

  const isTv = item.type === 'tv' || item.type === 'series';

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
  const isMovie = item.type === 'movie';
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

