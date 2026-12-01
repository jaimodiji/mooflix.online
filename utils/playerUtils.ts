import { PlayConfig, ServerProvider } from '../types';

export type CustomPlayerServerId = '1' | '3' | '4' | 'modiji' | 'rahulji' | 'aap' | 'play4u' | 'nxsha' | 'vidbolt';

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
    desc: 'VidBolt HD • Multi-Audio • Primary',
  },
  {
    id: '3',
    name: 'Backup 1',
    tag: 'Backup 1',
    desc: 'Play4U Dual Audio HD • Mirror 1',
  },
  {
    id: '4',
    name: 'Backup 2',
    tag: 'Backup 2',
    desc: 'Nxsha HD • Mirror 2',
  },
];

export const normalizeServerNo = (provider?: ServerProvider | string | number): '1' | '3' | '4' => {
  const p = String(provider || '1').toLowerCase().trim();
  if (p === '3' || p === 's3' || p === 'server 3' || p === 'backup 1' || p === 'backup1' || p === 'rahulji' || p === 'rahul ji' || p === 'playdrive' || p === 'play4u') return '3';
  if (p === '4' || p === 's4' || p === 'server 4' || p === 'backup 2' || p === 'backup2' || p === 'aap' || p === 'nxsha') return '4';
  return '1';
};

export const getServerDisplayName = (provider?: ServerProvider | string | number): string => {
  const num = normalizeServerNo(provider);
  if (num === '3') return 'Backup 1';
  if (num === '4') return 'Backup 2';
  return 'Server 1';
};

export const getServerSlug = (provider?: ServerProvider | string | number): string => {
  return normalizeServerNo(provider);
};

export const padEpisode = (n: number | string): string => String(Math.max(1, Number(n) || 1)).padStart(2, '0');

/**
 * Universal Cinema Player URLs:
 *
 * Server 1 (VidBolt Ad-Shielded Proxy):
 *   Movie:  /api/vidbolt/embed/movie/${tmdb}?theme=e50914&autoPlay=true
 *   TV:     /api/vidbolt/embed/tv/${tmdb}/${season}/${episode}?theme=e50914&autoPlay=true&episodesButton=false&nextEpisodeButton=false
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
      case '1':
        if (!tmdb) return '';
        return `/api/vidbolt/embed/tv/${encodeURIComponent(tmdb)}/${safeSeason}/${safeEpisode}?theme=e50914&autoPlay=true&episodesButton=false&nextEpisodeButton=false`;
      case '3':
        if (!imdb) return '';
        return `https://play4u.org/series/${encodeURIComponent(imdb)}/s-${padEpisode(safeSeason)}/ep-${padEpisode(safeEpisode)}`;
      case '4':
        if (!tmdb) return '';
        return `https://nxsha.space/embed/tv/${encodeURIComponent(tmdb)}/${safeSeason}/${safeEpisode}?disable_dl_button=true&disable_app_ad=true&disable_app_ads=true&disable_ad=true&disable_ads=true&ads=0&no_ads=1&color=netflix&autoplay=true`;
      default:
        if (!tmdb) return '';
        return `/api/vidbolt/embed/tv/${encodeURIComponent(tmdb)}/${safeSeason}/${safeEpisode}?theme=e50914&autoPlay=true&episodesButton=false&nextEpisodeButton=false`;
    }
  } else {
    switch (serverNo) {
      case '1':
        if (!tmdb) return '';
        return `/api/vidbolt/embed/movie/${encodeURIComponent(tmdb)}?theme=e50914&autoPlay=true`;
      case '3':
        if (!imdb) return '';
        return `https://play4u.org/${encodeURIComponent(imdb)}`;
      case '4':
        if (!tmdb) return '';
        return `https://nxsha.space/embed/movie/${encodeURIComponent(tmdb)}?disable_dl_button=true&disable_app_ad=true&disable_app_ads=true&disable_ad=true&disable_ads=true&ads=0&no_ads=1&color=netflix&autoplay=true`;
      default:
        if (!tmdb) return '';
        return `/api/vidbolt/embed/movie/${encodeURIComponent(tmdb)}?theme=e50914&autoPlay=true`;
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
