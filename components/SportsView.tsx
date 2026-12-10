import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import {
  Radio,
  Play,
  Clock,
  Tv,
  RefreshCw,
  X,
  ChevronLeft,
  ChevronRight,
  Film,
  Trophy,
  Layers,
  Sparkles,
  Eye,
  SlidersHorizontal,
  Info,
  ExternalLink,
  Search,
  Globe
} from 'lucide-react';
import {
  APIMatch,
  SportCategory,
  LiveSportsChannel,
  PPVVodCategory,
  PPVVodItem,
  PPVVodDetail,
  fetchSportsList,
  fetchMatches,
  fetchLiveSportsChannels,
  fetchPPVVods,
  fetchPPVVodById,
  isMatchLive,
  convertPpvToMatch,
  formatMatchTime,
  getSportPosterUrl,
  handleSportImageError,
  unescapeImgUrl,
} from '../services/sportsService';
import SportMatchCard from './SportMatchCard';
import SportStreamModal from './SportStreamModal';

interface SportsViewProps {
  onExploreMovies?: () => void;
  onExploreSeries?: () => void;
  onPlayerActiveChange?: (active: boolean) => void;
}

type TabType = 'live' | 'upcoming' | 'channels' | 'livetv';

interface IptvStreamEntry {
  proxyUrl: string;
  directUrl?: string | null;
  quality?: string | null;
}

interface IptvChannelItem {
  id: string;
  name: string;
  country: string;
  categories: string[];
  logo: string | null;
  network?: string | null;
  quality?: string | null;
  streams: IptvStreamEntry[];
}

interface IptvCategoryCount {
  id: string;
  name: string;
  count: number;
}

export const SportsView: React.FC<SportsViewProps> = ({
  onExploreMovies,
  onExploreSeries,
  onPlayerActiveChange,
}) => {
  const [categories, setCategories] = useState<SportCategory[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<TabType>('live');

  const [matches, setMatches] = useState<APIMatch[]>([]);
  const [channels, setChannels] = useState<LiveSportsChannel[]>([]);
  const [channelSearch, setChannelSearch] = useState<string>('');
  const [channelCategory, setChannelCategory] = useState<string>('all');

  // IPTV-org Live TV state
  const [iptvChannels, setIptvChannels] = useState<IptvChannelItem[]>([]);
  const [iptvCategories, setIptvCategories] = useState<IptvCategoryCount[]>([]);
  const [iptvTotal, setIptvTotal] = useState<number>(0);
  const [iptvCatalogTotal, setIptvCatalogTotal] = useState<number>(0);
  const [iptvIndiaCount, setIptvIndiaCount] = useState<number>(0);
  const [iptvCategory, setIptvCategory] = useState<string>('all');
  const [iptvSearchInput, setIptvSearchInput] = useState<string>('');
  const [iptvSearchQuery, setIptvSearchQuery] = useState<string>('');
  const [iptvLoading, setIptvLoading] = useState<boolean>(false);
  const [iptvLoadingMore, setIptvLoadingMore] = useState<boolean>(false);
  const [iptvError, setIptvError] = useState<string | null>(null);
  const [brokenLogos, setBrokenLogos] = useState<Record<string, boolean>>({});

  const [vodCategories, setVodCategories] = useState<PPVVodCategory[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  // Active Stream Player State (Popup Window Modal)
  const [activeMatch, setActiveMatch] = useState<APIMatch | null>(null);

  useEffect(() => {
    onPlayerActiveChange?.(Boolean(activeMatch));
    return () => {
      onPlayerActiveChange?.(false);
    };
  }, [activeMatch, onPlayerActiveChange]);

  // Category Slider Scroll Ref & Arrow States
  const categoryScrollRef = useRef<HTMLDivElement>(null);
  const [showCatLeftArrow, setShowCatLeftArrow] = useState(false);
  const [showCatRightArrow, setShowCatRightArrow] = useState(true);

  const checkCategoryArrows = () => {
    if (categoryScrollRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = categoryScrollRef.current;
      setShowCatLeftArrow(scrollLeft > 15);
      setShowCatRightArrow(scrollLeft < scrollWidth - clientWidth - 15);
    }
  };

  const scrollCategories = (direction: 'left' | 'right') => {
    if (categoryScrollRef.current) {
      const scrollAmount = 260;
      categoryScrollRef.current.scrollBy({
        left: direction === 'left' ? -scrollAmount : scrollAmount,
        behavior: 'smooth'
      });
      setTimeout(checkCategoryArrows, 300);
    }
  };

  // 1. Fetch Categories & Initial Data from PPV.st & JSON dataset
  const loadSportsData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const [fetchedCategories, fetchedMatches, fetchedChannels, fetchedVods] = await Promise.all([
        fetchSportsList(isRefresh),
        fetchMatches('all', 'all', isRefresh),
        fetchLiveSportsChannels(isRefresh),
        fetchPPVVods(),
      ]);

      setCategories(fetchedCategories);
      setMatches(fetchedMatches);
      setChannels(fetchedChannels);
      setVodCategories(fetchedVods);
    } catch (err) {
      console.error('Error fetching sports data:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
      setTimeout(checkCategoryArrows, 200);
    }
  }, []);

  useEffect(() => {
    loadSportsData();
  }, [loadSportsData]);

  // Debounce Live TV search query
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setIptvSearchQuery(iptvSearchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [iptvSearchInput]);

  // Fetch IPTV-org Live TV directory on demand
  const loadIptvChannels = useCallback(
    async (offsetVal = 0, append = false) => {
      if (append) setIptvLoadingMore(true);
      else setIptvLoading(true);
      setIptvError(null);

      try {
        const params = new URLSearchParams({
          category: iptvCategory,
          limit: '84',
          offset: String(offsetVal),
        });
        if (iptvSearchQuery) params.set('q', iptvSearchQuery);
        const res = await fetch(`/api/iptv/channels?${params.toString()}`);
        const data = await res.json();
        if (!res.ok || !data?.success) {
          throw new Error(data?.error || 'Could not load Live TV directory');
        }
        const incoming: IptvChannelItem[] = Array.isArray(data.channels) ? data.channels : [];
        setIptvChannels((prev) => (append ? [...prev, ...incoming] : incoming));
        setIptvTotal(Number(data.total) || 0);
        setIptvCatalogTotal(Number(data.totalCatalog) || Number(data.total) || 0);
        setIptvIndiaCount(Number(data.indiaCount) || 0);
        if (Array.isArray(data.categories) && data.categories.length > 0) {
          setIptvCategories(data.categories);
        }
      } catch (err: any) {
        if (!append) {
          setIptvError(err?.message || 'Live TV directory unavailable right now.');
        }
      } finally {
        setIptvLoading(false);
        setIptvLoadingMore(false);
      }
    },
    [iptvCategory, iptvSearchQuery]
  );

  useEffect(() => {
    if (activeTab === 'livetv') {
      loadIptvChannels(0, false);
    }
  }, [activeTab, loadIptvChannels]);

  // Auto-refresh match status every 90s only when tab is active
  useEffect(() => {
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        loadSportsData(true);
      }
    }, 90000);
    return () => clearInterval(interval);
  }, [loadSportsData]);

  // Compute live counts
  const liveMatchesCount = useMemo(() => {
    return matches.filter((m) => {
      if (m.rawOnDemandStream?.status === 'live') return true;
      const startsAt = m.rawOnDemandStream?.starts_at || m.rawPpvStream?.starts_at;
      const endsAt = m.rawOnDemandStream?.ends_at || m.rawPpvStream?.ends_at;
      const alwaysLive = m.rawOnDemandStream?.always_live || m.rawPpvStream?.always_live;
      return isMatchLive(startsAt, endsAt, alwaysLive);
    }).length;
  }, [matches]);

  const upcomingMatchesCount = useMemo(() => {
    const nowSec = Math.floor(Date.now() / 1000);
    return matches.filter((m) => {
      if (m.rawOnDemandStream?.status === 'upcoming') return true;
      const startsAt = m.rawOnDemandStream?.starts_at || m.rawPpvStream?.starts_at;
      const alwaysLive = m.rawOnDemandStream?.always_live || m.rawPpvStream?.always_live;
      return startsAt && startsAt > nowSec && !alwaysLive;
    }).length;
  }, [matches]);

  // Filter matches based on Active Tab, Category, and Search
  const filteredMatches = useMemo(() => {
    let result = matches;

    // Filter by Tab
    if (activeTab === 'live') {
      result = result.filter((m) => {
        if (m.rawOnDemandStream?.status === 'live' || m.rawPpvStream?.status === 'live' || m.rawOnDemandStream?.always_live || m.rawPpvStream?.always_live) return true;
        const startsAt = m.rawOnDemandStream?.starts_at || m.rawPpvStream?.starts_at;
        const endsAt = m.rawOnDemandStream?.ends_at || m.rawPpvStream?.ends_at;
        const alwaysLive = m.rawOnDemandStream?.always_live || m.rawPpvStream?.always_live;
        return isMatchLive(startsAt, endsAt, alwaysLive);
      });
    } else if (activeTab === 'upcoming') {
      const nowSec = Math.floor(Date.now() / 1000);
      result = result.filter((m) => {
        if (m.rawOnDemandStream?.status === 'upcoming' || m.rawPpvStream?.status === 'upcoming') return true;
        const startsAt = m.rawOnDemandStream?.starts_at || m.rawPpvStream?.starts_at;
        const alwaysLive = m.rawOnDemandStream?.always_live || m.rawPpvStream?.always_live;
        return startsAt && startsAt > nowSec && !alwaysLive;
      });
    } else if (activeTab === 'channels') {
      result = result.filter((m) => Boolean(m.rawOnDemandStream?.always_live || m.rawPpvStream?.always_live) || m.league?.toLowerCase().includes('channel'));
    }

    // Filter by Category
    if (selectedCategory !== 'all') {
      const norm = selectedCategory.toLowerCase().replace(/[^a-z0-9]/g, '');
      const byCategory = result.filter((m) => {
        const cNorm = (m.category || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        return cNorm === norm || cNorm.includes(norm) || norm.includes(cNorm);
      });

      // If tab has matches for this category, return them; otherwise show all fixtures for this category so cards never disappear
      if (byCategory.length > 0) {
        return byCategory;
      } else {
        return matches.filter((m) => {
          const cNorm = (m.category || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          return cNorm === norm || cNorm.includes(norm) || norm.includes(cNorm);
        });
      }
    }

    // If activeTab is 'live' and result is empty, show all active fixtures so deployment is never blank
    if (result.length === 0 && matches.length > 0) {
      return matches.slice(0, 24);
    }

    return result;
  }, [matches, activeTab, selectedCategory]);

  // Sport genres excluding 24/7 Streams (as requested by user)
  const sportGenres = useMemo(() => {
    return categories.filter((cat) => {
      const lower = (cat.name || '').toLowerCase();
      const idLower = (cat.id || '').toLowerCase();
      return !lower.includes('24/7') && !idLower.includes('24-7');
    });
  }, [categories]);

  // Flattened VODs
  const allVods = useMemo(() => {
    const list: PPVVodItem[] = [];
    vodCategories.forEach((cat) => {
      cat.vods?.forEach((v) => {
        list.push({ ...v, category_name: cat.category });
      });
    });
    return list;
  }, [vodCategories]);

  // Channel categories available across 219+ streams
  const channelCategories = useMemo(() => {
    const order = ['all', 'Cricket', 'Football', 'Sports', 'Motorsport', 'Movies & TV', 'Kids', 'News', 'American Football', 'Basketball', 'Combat Sports', 'Tennis', 'Golf'];
    const set = new Set<string>();
    channels.forEach((c) => {
      if (c.category) set.add(c.category);
    });
    const found = Array.from(set);
    return order.filter((o) => o === 'all' || found.includes(o)).concat(found.filter((f) => !order.includes(f)));
  }, [channels]);

  // Filtered channels based on search and category
  const filteredChannels = useMemo(() => {
    let list = channels;
    if (channelCategory !== 'all') {
      list = list.filter((c) => c.category?.toLowerCase() === channelCategory.toLowerCase());
    }
    if (channelSearch.trim()) {
      const q = channelSearch.toLowerCase().trim();
      list = list.filter((c) => c.name.toLowerCase().includes(q) || (c.category && c.category.toLowerCase().includes(q)));
    }
    return list;
  }, [channels, channelCategory, channelSearch]);

  // Open Stream Player & synchronize browser URL to /sport/play?id=...
  const handleOpenStream = useCallback((targetMatch: APIMatch) => {
    setActiveMatch(targetMatch);
    if (typeof window !== 'undefined') {
      const playUrl = `/sport/play?id=${encodeURIComponent(targetMatch.id)}`;
      window.history.pushState(
        { root: 'moflix_app', tab: 'sports', overlay: 'sport_player', matchId: targetMatch.id },
        '',
        playUrl
      );
      document.title = `${targetMatch.title} - Live Stream Player`;
    }
  }, []);

  // Close Stream Player & restore /sports-live-tv URL cleanly in 1 step
  const handleCloseStream = useCallback(() => {
    if (typeof window !== 'undefined' && window.history.state?.overlay === 'sport_player') {
      try {
        window.history.back();
        return;
      } catch {}
    }
    setActiveMatch(null);
    if (typeof window !== 'undefined') {
      window.history.replaceState({ root: 'moflix_app', tab: 'sports' }, '', '/sports-live-tv');
      document.title = 'Sports & Live TV - MooFlix';
    }
  }, []);

  // Handle clicking a 24/7 Channel
  const handleSelectChannel = (ch: LiveSportsChannel) => {
    const fakeMatch: APIMatch = {
      id: ch.id,
      title: ch.name,
      category: ch.category,
      date: Date.now(),
      poster: ch.logo,
      popular: true,
      sources: ch.sources.map((_, idx) => ({ source: `Server ${idx + 1}`, id: `${ch.id}-${idx + 1}` })),
      viewers: ch.viewers,
      league: '24/7 Live Channel',
      venue: 'Server 1',
      rawOnDemandStream: ch.ondemandStreamId ? ({ id: ch.ondemandStreamId } as any) : undefined,
      _streamSources: ch.sources.map((s, idx) => ({
        ...s,
        streamNo: idx + 1,
        source: `Server ${idx + 1}`,
        serverName: `Server ${idx + 1}`,
      })),
    };
    handleOpenStream(fakeMatch);
  };

  // Handle clicking an IPTV-org Live TV Channel -> Always opens in CustomHlsPlayer
  const handleSelectIptvChannel = (ch: IptvChannelItem) => {
    const matchId = `iptv-${ch.id.replace(/^iptv-/, '')}`;
    const streams = ch.streams || [];
    const primaryCat = ch.categories?.[0]
      ? ch.categories[0].charAt(0).toUpperCase() + ch.categories[0].slice(1)
      : 'Live TV';
    const expandedStreams = streams.flatMap((s, idx) => {
      const items = [
        {
          id: `${matchId}-s${idx + 1}`,
          streamNo: idx + 1,
          language: ch.country && ch.country !== 'INT' ? ch.country : 'Live',
          hd: Boolean(s.quality && (s.quality.includes('1080') || s.quality.includes('720') || s.quality.includes('4K'))),
          embedUrl: s.proxyUrl,
          source: `Server ${idx + 1}`,
          serverName: `Feed ${idx + 1}`,
        },
      ];
      if (s.directUrl && s.directUrl.startsWith('https://')) {
        items.push({
          id: `${matchId}-s${idx + 1}-direct`,
          streamNo: idx + 1,
          language: ch.country && ch.country !== 'INT' ? ch.country : 'Live',
          hd: Boolean(s.quality && (s.quality.includes('1080') || s.quality.includes('720') || s.quality.includes('4K'))),
          embedUrl: s.directUrl,
          source: `Server ${idx + 1}`,
          serverName: `Direct Feed ${idx + 1}`,
        });
      }
      return items;
    });
    const fakeMatch: APIMatch = {
      id: matchId,
      title: ch.name,
      category: primaryCat,
      date: Date.now(),
      poster: ch.logo || undefined,
      popular: true,
      sources: expandedStreams.map((_, idx) => ({ source: `Server ${idx + 1}`, id: `${matchId}-${idx + 1}` })),
      league: ch.network || (ch.country && ch.country !== 'INT' ? `Live TV • ${ch.country}` : 'Live TV'),
      venue: primaryCat,
      rawOnDemandStream: { id: matchId, always_live: true, status: 'live' } as any,
      _streamSources: expandedStreams,
    };
    handleOpenStream(fakeMatch);
  };

  // Synchronize on browser Back / Forward buttons
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const path = window.location.pathname.toLowerCase();
      if (path === '/sport/play' || path === '/sports/play') {
        const id = new URLSearchParams(window.location.search).get('id');
        if (id) {
          const foundMatch = matches.find((m) => m.id === id);
          if (foundMatch) {
            setActiveMatch(foundMatch);
            return;
          }
          const foundChannel = channels.find((c) => c.id === id);
          if (foundChannel) {
            handleSelectChannel(foundChannel);
            return;
          }
        }
      } else {
        setActiveMatch(null);
        document.title = 'Sports & Live TV - MooFlix';
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [matches, channels]);

  // Direct deep link check on initial load (e.g. user visits /sport/play?id=...)
  useEffect(() => {
    if (typeof window === 'undefined' || activeMatch) return;
    const path = window.location.pathname.toLowerCase();
    if (path === '/sport/play' || path === '/sports/play') {
      const id = new URLSearchParams(window.location.search).get('id');
      if (id) {
        const found = matches.find((m) => m.id === id);
        if (found) {
          setActiveMatch(found);
        } else {
          const foundCh = channels.find((c) => c.id === id);
          if (foundCh) {
            handleSelectChannel(foundCh);
          } else if (!loading) {
            // Standalone stream fallback
            const fallbackMatch: APIMatch = {
              id,
              title: id.replace(/^cr-|^ft-|^channel-/, '').replace(/-/g, ' ').toUpperCase(),
              category: 'Sports',
              date: Date.now(),
              popular: true,
              sources: [{ source: 'Server 1', id: `${id}-1` }],
              league: 'Live Sports',
              _streamSources: [
                {
                  id: `${id}-official`,
                  streamNo: 1,
                  language: 'English',
                  hd: true,
                  embedUrl: `https://damitv.st/embed/?id=${id}`,
                  source: 'Server 1',
                  serverName: 'Server 1',
                },
              ],
            };
            setActiveMatch(fallbackMatch);
          }
        }
      }
    }
  }, [matches, channels, loading]);

  // Handle clicking a VOD - Opens in unified full-tab SportStreamModal
  const handleSelectVod = async (vod: PPVVodItem) => {
    try {
      const detail = await fetchPPVVodById(vod.id);
      const streamUrl = detail?.source?.data || `https://api.ppv.st/vods/${vod.id}`;
      const fakeMatch: APIMatch = {
        id: `vod-${vod.id}`,
        title: vod.name,
        category: vod.category_name || 'VOD Replay',
        date: vod.event_date ? vod.event_date * 1000 : Date.now(),
        poster: vod.poster,
        popular: true,
        sources: [{ source: 'Server 1', id: `vod-${vod.id}` }],
        league: vod.category_name || 'PPV Replay',
        venue: vod.tag,
        _streamSources: [{
          id: `vod-${vod.id}-s1`,
          streamNo: 1,
          language: 'English',
          hd: true,
          embedUrl: streamUrl,
          source: 'Server 1',
          serverName: 'Server 1',
        }],
      };
      handleOpenStream(fakeMatch);
    } catch {
      console.warn('Failed to fetch VOD detail');
    }
  };

  return (
    <div className="min-h-screen bg-[#07070d] text-white pt-20 sm:pt-24 pb-20 px-4 md:px-12 select-none relative overflow-x-hidden">
      {/* Ambient Backlight Elements (Desktop only to keep mobile smooth) */}
      <div className="hidden md:block fixed top-16 left-1/4 w-[500px] h-[300px] bg-red-600/10 rounded-full blur-[140px] pointer-events-none" />
      <div className="hidden md:block fixed top-1/2 right-10 w-[450px] h-[300px] bg-blue-600/10 rounded-full blur-[140px] pointer-events-none" />

      <div className="max-w-[1750px] mx-auto space-y-4 md:space-y-6 relative z-10">
        
        {/* 1. PAGE HEADING & ALL 4 VISIBLE MODE BUTTONS (Live, Upcoming, 24/7 Streams, Live TV) */}
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-3 pt-2 md:pt-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white">
                Sports &amp; Live TV
              </h1>
              <p className="text-xs md:text-sm text-neutral-400 mt-1">
                Live matches, upcoming fixtures, 24/7 sports channels &amp; global Live TV
              </p>
            </div>

            <button
              onClick={() => (activeTab === 'livetv' ? loadIptvChannels(0, false) : loadSportsData(true))}
              disabled={refreshing || iptvLoading}
              title="Refresh Channels & Schedule"
              className="lg:hidden min-h-[38px] px-3 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/15 active:scale-95 text-white text-xs font-bold border border-white/15 transition-all flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <RefreshCw size={14} className={refreshing || iptvLoading ? 'animate-spin text-red-400' : ''} />
              <span>Refresh</span>
            </button>
          </div>

          <div className="flex items-center justify-between lg:justify-end gap-2.5 sm:gap-3 w-full lg:w-auto">
            {/* Segmented Mode Buttons — 2x2 on narrow mobile so all 4 are visible at once, single row on sm+ */}
            <div className="grid grid-cols-2 sm:inline-flex sm:flex-nowrap items-center gap-1.5 p-1.5 rounded-2xl sm:rounded-full bg-[#12141f] border border-white/15 shadow-lg w-full sm:w-auto">
              {[
                { id: 'live', label: 'Live', icon: Radio, highlight: true },
                { id: 'upcoming', label: 'Upcoming', icon: Clock },
                { id: 'channels', label: '24/7 Streams', icon: Tv },
                { id: 'livetv', label: 'Live TV', icon: Globe },
              ].map((tab) => {
                const isActive = activeTab === tab.id;
                const IconComp = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id as TabType)}
                    className={`min-h-[40px] px-3 sm:px-4.5 py-1.5 sm:py-2 rounded-xl sm:rounded-full text-xs sm:text-sm font-bold transition-colors flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer shrink-0 whitespace-nowrap select-none ${
                      isActive
                        ? 'bg-white text-black shadow-md'
                        : 'text-neutral-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <IconComp size={14} className={isActive ? 'text-black' : tab.highlight ? 'text-red-400' : 'text-neutral-400'} />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Desktop Refresh Action */}
            <button
              onClick={() => (activeTab === 'livetv' ? loadIptvChannels(0, false) : loadSportsData(true))}
              disabled={refreshing || iptvLoading}
              title="Refresh Channels & Schedule"
              className="hidden lg:flex min-h-[42px] px-3.5 py-2 rounded-full bg-white/[0.06] hover:bg-white/15 active:scale-95 text-white text-xs font-bold border border-white/15 transition-all items-center gap-1.5 cursor-pointer shadow-md shrink-0 whitespace-nowrap"
            >
              <RefreshCw size={14} className={refreshing || iptvLoading ? 'animate-spin text-red-400' : ''} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* 2. GAMES GENRES ROW WITH LOCKED VERTICAL SLIDE ARROWS (Hidden on Live TV directory) */}
        {activeTab !== 'livetv' && (
          <div className="relative group/genres pt-1">
            {/* Left Slide Button (Vertically centered & fixed) */}
            {showCatLeftArrow && (
              <div className="absolute left-0 inset-y-0 z-20 flex items-center pr-3 bg-gradient-to-r from-[#07070d] via-[#07070d]/90 to-transparent pointer-events-none">
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    scrollCategories('left');
                  }}
                  aria-label="Slide Left"
                  className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-black/90 hover:bg-black active:scale-95 text-white border border-white/25 shadow-xl flex items-center justify-center transition-all cursor-pointer pointer-events-auto"
                >
                  <ChevronLeft size={18} />
                </button>
              </div>
            )}

            {/* Right Slide Button (Vertically centered & fixed) */}
            {showCatRightArrow && (
              <div className="absolute right-0 inset-y-0 z-20 flex items-center pl-3 bg-gradient-to-l from-[#07070d] via-[#07070d]/90 to-transparent pointer-events-none">
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    scrollCategories('right');
                  }}
                  aria-label="Slide Right"
                  className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-black/90 hover:bg-black active:scale-95 text-white border border-white/25 shadow-xl flex items-center justify-center transition-all cursor-pointer pointer-events-auto"
                >
                  <ChevronRight size={18} />
                </button>
              </div>
            )}

            {/* Scrollable Category Row */}
            <div
              ref={categoryScrollRef}
              onScroll={checkCategoryArrows}
              className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1.5 px-1 scroll-smooth"
            >
              {sportGenres.map((cat) => {
                const isSelected = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`px-3.5 py-1.5 sm:py-2 rounded-full text-xs font-bold transition-all flex items-center gap-1.5 shrink-0 whitespace-nowrap border cursor-pointer select-none ${
                      isSelected
                        ? 'bg-red-600 text-white border-red-500 shadow-[0_0_16px_rgba(229,9,20,0.5)]'
                        : 'bg-white/[0.05] hover:bg-white/[0.12] text-neutral-300 hover:text-white border-white/15 backdrop-blur-md'
                    }`}
                  >
                    <span>{cat.icon || '🏆'}</span>
                    <span>{cat.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 3. MAIN CONTENT AREA */}
        {loading && activeTab !== 'livetv' ? (
          /* Loading Skeletons */
          <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-4 md:gap-6 pt-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="rounded-2xl sm:rounded-3xl bg-white/[0.04] border border-white/10 aspect-[16/11] animate-pulse p-2.5 sm:p-4 flex flex-col justify-between">
                <div className="w-full aspect-[16/9] rounded-xl sm:rounded-2xl bg-white/5" />
                <div className="space-y-2 mt-2 sm:mt-3">
                  <div className="h-3.5 sm:h-4 bg-white/10 rounded-md w-3/4" />
                  <div className="h-2.5 sm:h-3 bg-white/5 rounded-md w-1/2" />
                </div>
              </div>
            ))}
          </div>
        ) : (activeTab as string) === 'vods' ? (
          /* VODs / PPV REPLAYS SECTION */
          <div className="space-y-4 pt-1">
            <div className="flex items-center gap-2">
              <Film size={18} className="text-purple-400" />
              <h2 className="text-base sm:text-lg font-black text-white tracking-tight">
                PPV Replays &amp; Exclusive VODs
              </h2>
            </div>

            {allVods.length === 0 ? (
              <div className="rounded-2xl sm:rounded-3xl bg-white/[0.03] border border-white/10 p-12 text-center text-neutral-400">
                <Film size={36} className="mx-auto mb-3 text-neutral-500" />
                <p className="text-base font-semibold">No PPV replays found matching your search.</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-4 md:gap-6">
                {allVods.map((vod) => (
                  <div
                    key={`vod-${vod.id}`}
                    onClick={() => handleSelectVod(vod)}
                    className="perf-card group relative rounded-2xl sm:rounded-3xl bg-[#10121c] hover:bg-[#171a28] border border-white/10 hover:border-white/25 transition-colors duration-200 cursor-pointer shadow-lg active:scale-[0.985] flex flex-col justify-between overflow-hidden"
                  >
                    <div className="relative aspect-[16/9] w-full bg-black/60 overflow-hidden">
                      <img
                        src={getSportPosterUrl(vod.poster, vod.category_name || 'default')}
                        alt={vod.name}
                        referrerPolicy="no-referrer"
                        decoding="async"
                        className="w-full h-full object-cover md:group-hover:scale-105 transition-transform duration-500"
                        loading="lazy"
                        onError={(e) => handleSportImageError(e, vod.poster, vod.category_name || 'default')}
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#10121c] via-transparent to-black/60 pointer-events-none" />
                      
                      <div className="absolute top-2 sm:top-3 left-2 sm:left-3">
                        <span className="px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full bg-purple-600/80 text-white text-[9px] sm:text-[10px] font-black uppercase tracking-wider backdrop-blur-md border border-purple-400/40">
                          {vod.category_name || 'VOD Replay'}
                        </span>
                      </div>

                      <div className="absolute bottom-1.5 sm:bottom-2.5 right-2 sm:right-3 flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-black/70 backdrop-blur-md text-[9px] sm:text-[10px] text-neutral-300 border border-white/15">
                        <Eye size={10} className="text-neutral-400" />
                        <span>{vod.views?.toLocaleString() || '1.2k'}</span>
                      </div>

                      <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                        <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-white/95 text-black flex items-center justify-center shadow-2xl transform scale-90 group-hover:scale-100 transition-transform">
                          <Play size={18} className="fill-black translate-x-0.5" />
                        </div>
                      </div>
                    </div>

                    <div className="p-2.5 sm:p-4 flex flex-col justify-between gap-2 sm:gap-3 flex-1">
                      <div>
                        <h3 className="text-white text-xs sm:text-sm md:text-base font-bold line-clamp-2 leading-snug group-hover:text-purple-400 transition-colors">
                          {vod.name}
                        </h3>
                        {vod.tag && (
                          <p className="text-[10px] sm:text-xs text-neutral-400 mt-1 truncate">
                            Tag: {vod.tag}
                          </p>
                        )}
                      </div>

                      <div className="pt-1.5 sm:pt-2 border-t border-white/[0.08] flex items-center justify-between">
                        <span className="text-[10px] sm:text-[11px] text-neutral-400">Full Replay</span>
                        <div className="px-2.5 sm:px-3 py-1 rounded-full bg-purple-600/20 group-hover:bg-purple-600 text-purple-300 group-hover:text-white font-bold text-[10px] sm:text-xs border border-purple-500/30 transition-all flex items-center gap-1">
                          <Play size={10} className="fill-current" />
                          <span>Watch</span>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : activeTab === 'channels' ? (
          /* 24/7 LIVE CHANNELS SECTION (219 CHANNELS WITH SEARCH & GENRE PILLS) */
          <div className="space-y-4 pt-1">
            {/* Header & Search Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white/[0.04] p-3 sm:p-4 rounded-2xl sm:rounded-3xl border border-white/10 backdrop-blur-xl">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-blue-500/20 border border-blue-400/30 flex items-center justify-center text-blue-400 shrink-0">
                  <Tv size={17} />
                </div>
                <div>
                  <h2 className="text-sm sm:text-base md:text-lg font-black text-white tracking-tight flex items-center gap-2">
                    <span>24/7 Global Live TV Channels</span>
                    <span className="px-2 py-0.5 rounded-full bg-blue-600/30 border border-blue-400/30 text-blue-300 text-[10px] font-bold">
                      {channels.length} Total
                    </span>
                  </h2>
                  <p className="text-[11px] text-neutral-400 hidden sm:block">
                    Cricket, Football, Sports, Entertainment, Kids, News & Movies networks
                  </p>
                </div>
              </div>

              {/* Search Bar */}
              <div className="relative w-full sm:w-72 md:w-80">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400 pointer-events-none" />
                <input
                  type="text"
                  value={channelSearch}
                  onChange={(e) => setChannelSearch(e.target.value)}
                  placeholder="Search channels (e.g. Willow, Sony, Sky, beIN)..."
                  className="w-full pl-9 pr-8 py-2 rounded-xl sm:rounded-2xl bg-white/[0.07] border border-white/15 focus:border-blue-400 focus:bg-white/[0.12] text-xs text-white placeholder-neutral-500 outline-none transition-all"
                />
                {channelSearch && (
                  <button
                    onClick={() => setChannelSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white p-0.5 rounded-full hover:bg-white/10"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            {/* Category Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1">
              {channelCategories.map((cat) => {
                const isSelected = channelCategory.toLowerCase() === cat.toLowerCase();
                const count = cat === 'all'
                  ? channels.length
                  : channels.filter((c) => c.category?.toLowerCase() === cat.toLowerCase()).length;
                return (
                  <button
                    key={cat}
                    onClick={() => setChannelCategory(cat)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all duration-200 cursor-pointer flex items-center gap-1.5 shrink-0 ${
                      isSelected
                        ? 'bg-blue-600 text-white shadow-[0_0_15px_rgba(37,99,235,0.4)] border border-blue-400/40'
                        : 'bg-white/[0.05] hover:bg-white/[0.1] text-neutral-300 hover:text-white border border-white/[0.08]'
                    }`}
                  >
                    <span>{cat === 'all' ? 'All Channels' : cat}</span>
                    <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${isSelected ? 'bg-white/20 text-white' : 'bg-white/10 text-neutral-400'}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Channels Count & Active Filter Indicator */}
            <div className="flex items-center justify-between text-xs text-neutral-400 px-1">
              <span>Showing <strong className="text-white">{filteredChannels.length}</strong> of {channels.length} channels</span>
              {(channelSearch || channelCategory !== 'all') && (
                <button
                  onClick={() => { setChannelSearch(''); setChannelCategory('all'); }}
                  className="text-blue-400 hover:text-blue-300 font-medium underline cursor-pointer"
                >
                  Reset filters
                </button>
              )}
            </div>

            {/* 219 Channels Grid */}
            {filteredChannels.length === 0 ? (
              <div className="rounded-2xl sm:rounded-3xl bg-white/[0.03] border border-white/10 p-12 text-center text-neutral-400 max-w-lg mx-auto">
                <Tv size={36} className="mx-auto mb-3 text-neutral-500 animate-pulse" />
                <h3 className="text-base font-bold text-white mb-1">No channels found</h3>
                <p className="text-xs text-neutral-400 mb-4">
                  No channels match "{channelSearch || channelCategory}". Try searching for another network.
                </p>
                <button
                  onClick={() => { setChannelSearch(''); setChannelCategory('all'); }}
                  className="px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-all cursor-pointer"
                >
                  Show All {channels.length} Channels
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-4 md:gap-6">
                {filteredChannels.map((ch) => (
                  <div
                    key={ch.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleSelectChannel(ch)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleSelectChannel(ch); } }}
                    className="perf-card group relative rounded-2xl sm:rounded-3xl bg-[#10121c] hover:bg-[#171a28] border border-white/10 hover:border-white/25 transition-colors duration-200 cursor-pointer touch-manipulation shadow-lg active:scale-[0.985] flex flex-col justify-between overflow-hidden"
                  >
                    <div className="relative aspect-[16/9] w-full bg-black/60 overflow-hidden flex items-center justify-center p-3">
                      <img
                        src={getSportPosterUrl(ch.logo, ch.category || 'cricket')}
                        alt={ch.name}
                        referrerPolicy="no-referrer"
                        decoding="async"
                        className="w-full h-full object-contain md:group-hover:scale-105 transition-transform duration-500"
                        loading="lazy"
                        onError={(e) => handleSportImageError(e, ch.logo, ch.category || 'cricket')}
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#10121c] via-transparent to-black/60 pointer-events-none" />

                      <div className="absolute top-2 sm:top-3 left-2 sm:left-3">
                        <span className="px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full bg-blue-600/90 text-white text-[9px] sm:text-[10px] font-black uppercase tracking-wider border border-blue-400/40">
                          {ch.category || 'Live TV'}
                        </span>
                      </div>

                      <div className="absolute top-2 sm:top-3 right-2 sm:right-3 flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-0.5 rounded-full bg-red-600 text-white text-[9px] sm:text-[10px] font-black tracking-wider">
                        <span className="w-1.5 h-1.5 rounded-full bg-white" />
                        <span>LIVE</span>
                      </div>

                      <div className="hidden md:flex absolute inset-0 items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                        <div className="w-12 h-12 rounded-full bg-white/95 text-black flex items-center justify-center shadow-xl">
                          <Play size={18} className="fill-black translate-x-0.5" />
                        </div>
                      </div>
                    </div>

                    <div className="p-2.5 sm:p-4 flex flex-col justify-between gap-2 sm:gap-3 flex-1">
                      <div>
                        <div className="flex items-center gap-1.5 sm:gap-2">
                          <span className="text-[10px] sm:text-[11px] font-bold text-neutral-400">{ch.category}</span>
                          <span className="text-neutral-500">•</span>
                          <span className="text-[10px] sm:text-[11px] font-mono text-neutral-400">{ch.quality || '1080p HD'}</span>
                        </div>
                        <h3 className="text-white text-xs sm:text-sm md:text-base font-bold leading-snug group-hover:text-blue-400 transition-colors mt-0.5">
                          {ch.name}
                        </h3>
                        <p className="text-[10px] sm:text-xs text-neutral-400 mt-1 line-clamp-1">
                          {ch.currentShow || 'Live Broadcast Stream'}
                        </p>
                      </div>

                      <div className="pt-1.5 sm:pt-2 border-t border-white/[0.08] flex items-center justify-between">
                        <div className="flex items-center gap-1 text-[10px] sm:text-[11px] text-emerald-400 font-semibold truncate">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                          <span>{(ch.viewers / 1000).toFixed(1)}k watching</span>
                        </div>
                        <div className="px-2.5 sm:px-3 py-1 rounded-full bg-white/10 group-hover:bg-blue-600 text-white font-bold text-[10px] sm:text-xs border border-white/15 transition-all flex items-center gap-1 shrink-0">
                          <Play size={10} className="fill-current" />
                          <span>Stream</span>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : activeTab === 'livetv' ? (
          /* GLOBAL LIVE TV SECTION (iptv-org.github.io playing natively in CustomHlsPlayer) */
          <div className="space-y-4 pt-1">
            {/* Header & Search */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white/[0.04] p-3 sm:p-4 rounded-2xl border border-white/10 backdrop-blur-xl">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-red-600/20 border border-red-500/30 flex items-center justify-center text-red-400 shrink-0">
                  <Globe size={18} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base md:text-lg font-black text-white tracking-tight truncate">
                    Live TV Channels
                  </h2>
                  <p className="text-[11px] text-neutral-400 truncate">
                    {iptvCatalogTotal > 0
                      ? `${iptvCatalogTotal.toLocaleString()} live channels worldwide • Plays directly in custom player`
                      : 'Global live TV channels • Plays directly in custom player'}
                  </p>
                </div>
              </div>

              <div className="relative w-full sm:w-72 md:w-80 shrink-0">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400 pointer-events-none" />
                <input
                  type="text"
                  value={iptvSearchInput}
                  onChange={(e) => setIptvSearchInput(e.target.value)}
                  placeholder="Search Live TV (Star, Sony, BBC, News, IN)..."
                  className="w-full min-h-[40px] pl-9 pr-8 py-2 rounded-xl bg-white/[0.07] border border-white/15 focus:border-red-500/70 focus:bg-white/[0.11] text-xs text-white placeholder-neutral-500 outline-none transition-all"
                />
                {iptvSearchInput && (
                  <button
                    type="button"
                    onClick={() => setIptvSearchInput('')}
                    aria-label="Clear Live TV search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white p-1 rounded-full hover:bg-white/10 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            {/* Category Filters */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1">
              {[
                { id: 'all', name: 'All', count: iptvCatalogTotal },
                { id: 'india', name: 'India', count: iptvIndiaCount },
                ...iptvCategories.slice(0, 12),
              ]
                .filter((cat, idx, arr) => arr.findIndex((c) => c.id === cat.id) === idx)
                .map((cat) => {
                  const isSelected = iptvCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setIptvCategory(cat.id)}
                      className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer flex items-center gap-1.5 shrink-0 ${
                        isSelected
                          ? 'bg-red-600 text-white border border-red-500'
                          : 'bg-white/[0.05] hover:bg-white/[0.11] text-neutral-300 hover:text-white border border-white/[0.08]'
                      }`}
                    >
                      <span>{cat.name}</span>
                      {cat.count > 0 && (
                        <span className={`text-[10px] tabular-nums ${isSelected ? 'text-white/85' : 'text-neutral-400'}`}>
                          {cat.count.toLocaleString()}
                        </span>
                      )}
                    </button>
                  );
                })}
            </div>

            {/* Status Summary */}
            <div className="flex items-center justify-between text-xs text-neutral-400 px-1">
              <span>
                Showing <strong className="text-white tabular-nums">{iptvChannels.length}</strong> of{' '}
                <span className="tabular-nums">{iptvTotal.toLocaleString()}</span> channels
              </span>
              {(iptvSearchInput || iptvCategory !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setIptvSearchInput('');
                    setIptvSearchQuery('');
                    setIptvCategory('all');
                  }}
                  className="text-red-400 hover:text-red-300 font-medium underline cursor-pointer"
                >
                  Reset filters
                </button>
              )}
            </div>

            {/* Live TV Channel Grid */}
            {iptvLoading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-3.5 md:gap-4">
                {Array.from({ length: 12 }).map((_, i) => (
                  <div
                    key={i}
                    className="rounded-2xl bg-white/[0.04] border border-white/10 aspect-[4/3] animate-pulse p-3 flex flex-col justify-between"
                  >
                    <div className="w-full h-20 rounded-xl bg-white/5" />
                    <div className="space-y-1.5 mt-2">
                      <div className="h-3.5 bg-white/10 rounded w-3/4" />
                      <div className="h-2.5 bg-white/5 rounded w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            ) : iptvError ? (
              <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-10 text-center text-neutral-400 max-w-md mx-auto space-y-3">
                <Globe size={32} className="mx-auto text-neutral-500" />
                <p className="text-sm font-semibold text-white">Unable to load Live TV directory</p>
                <p className="text-xs text-neutral-400">{iptvError}</p>
                <button
                  type="button"
                  onClick={() => loadIptvChannels(0, false)}
                  className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : iptvChannels.length === 0 ? (
              <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-10 text-center text-neutral-400 max-w-md mx-auto space-y-3">
                <Tv size={32} className="mx-auto text-neutral-500" />
                <p className="text-sm font-semibold text-white">No Live TV channels found</p>
                <p className="text-xs text-neutral-400">Try another search or switch category.</p>
                <button
                  type="button"
                  onClick={() => {
                    setIptvSearchInput('');
                    setIptvSearchQuery('');
                    setIptvCategory('all');
                  }}
                  className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition cursor-pointer"
                >
                  Show All Channels
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-3.5 md:gap-4">
                  {iptvChannels.map((ch) => {
                    const primaryCat = ch.categories?.[0]
                      ? ch.categories[0].charAt(0).toUpperCase() + ch.categories[0].slice(1)
                      : 'Live TV';
                    const logoFailed = !ch.logo || brokenLogos[ch.id];
                    const initials = ch.name
                      .replace(/[^a-zA-Z0-9\s]/g, ' ')
                      .trim()
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0]?.toUpperCase() || '')
                      .join('') || 'TV';

                    return (
                      <div
                        key={`iptv-${ch.id}`}
                        role="button"
                        tabIndex={0}
                        onClick={() => handleSelectIptvChannel(ch)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleSelectIptvChannel(ch);
                          }
                        }}
                        className="perf-card group relative rounded-2xl bg-[#10121c] hover:bg-[#171a28] border border-white/10 hover:border-white/25 transition-colors duration-200 cursor-pointer touch-manipulation active:scale-[0.98] flex flex-col justify-between overflow-hidden"
                      >
                        <div className="relative aspect-[16/10] w-full bg-[#121420] flex items-center justify-center p-4 overflow-hidden">
                          {!logoFailed && ch.logo ? (
                            <img
                              src={
                                unescapeImgUrl(ch.logo).startsWith('http://')
                                  ? `/api/image-proxy?url=${encodeURIComponent(unescapeImgUrl(ch.logo))}`
                                  : unescapeImgUrl(ch.logo)
                              }
                              alt={ch.name}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                const img = e.currentTarget;
                                const orig = unescapeImgUrl(ch.logo || '');
                                if (!img.dataset.proxyTried && orig && !img.src.includes('/api/image-proxy')) {
                                  img.dataset.proxyTried = '1';
                                  img.src = `/api/image-proxy?url=${encodeURIComponent(orig)}`;
                                  return;
                                }
                                setBrokenLogos((prev) => (prev[ch.id] ? prev : { ...prev, [ch.id]: true }));
                              }}
                              className="max-h-full max-w-full object-contain md:group-hover:scale-105 transition-transform duration-300"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center text-sm font-black tracking-wide text-white/80">
                              {initials}
                            </div>
                          )}

                          <div className="absolute top-2 left-2 text-[10px] font-bold uppercase tracking-wider text-white/80 bg-black/65 px-1.5 py-0.5 rounded">
                            {ch.country}
                          </div>

                          {ch.quality && (
                            <div className="absolute top-2 right-2 text-[10px] font-mono text-neutral-300 bg-black/65 px-1.5 py-0.5 rounded">
                              {ch.quality}
                            </div>
                          )}

                          <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                            <div className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center shadow-lg">
                              <Play size={16} className="fill-black translate-x-0.5" />
                            </div>
                          </div>
                        </div>

                        <div className="p-2.5 sm:p-3 flex flex-col gap-1">
                          <h3 className="text-white text-xs sm:text-sm font-bold leading-snug line-clamp-1 group-hover:text-red-400 transition-colors">
                            {ch.name}
                          </h3>
                          <div className="flex items-center justify-between gap-2 text-[10px] sm:text-[11px] text-neutral-400">
                            <span className="truncate">{ch.network || primaryCat}</span>
                            <span className="shrink-0 tabular-nums text-neutral-500">
                              {ch.streams.length > 1 ? `${ch.streams.length} feeds` : 'Live'}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {iptvChannels.length < iptvTotal && (
                  <div className="flex justify-center pt-3">
                    <button
                      type="button"
                      disabled={iptvLoadingMore}
                      onClick={() => loadIptvChannels(iptvChannels.length, true)}
                      className="min-h-[42px] px-6 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-xs sm:text-sm font-bold text-white transition cursor-pointer disabled:opacity-50"
                    >
                      {iptvLoadingMore
                        ? 'Loading more...'
                        : `Load More Channels (${(iptvTotal - iptvChannels.length).toLocaleString()} left)`}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          /* MATCH STREAMS GRID (Live, Upcoming, All) */
          <div>
            {filteredMatches.length === 0 ? (
              <div className="rounded-2xl sm:rounded-3xl bg-white/[0.03] border border-white/10 p-8 sm:p-12 text-center text-neutral-400 max-w-lg mx-auto space-y-3">
                <Radio size={36} className="mx-auto text-neutral-500 animate-pulse" />
                <h3 className="text-base font-bold text-white">No active fixtures in {selectedCategory !== 'all' ? selectedCategory : 'this category'} right now</h3>
                <p className="text-xs text-neutral-400">
                  Live matches will appear here automatically when events begin. You can explore all live matches or watch 24/7 sports networks.
                </p>
                <div className="flex items-center justify-center gap-2.5 pt-2">
                  <button
                    onClick={() => { setSelectedCategory('all'); setActiveTab('live'); }}
                    className="px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/15 transition-all cursor-pointer active:scale-95"
                  >
                    All Live Sports
                  </button>
                  <button
                    onClick={() => setActiveTab('channels')}
                    className="px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-all cursor-pointer active:scale-95"
                  >
                    24/7 Sports TV
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-4 md:gap-6">
                {filteredMatches.map((match) => (
                  <SportMatchCard
                    key={`match-${match.id}`}
                    match={match}
                    onSelect={(m) => handleOpenStream(m)}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 4. ACTIVE LIVE MATCH / STREAM POPUP MODAL (Window modal like movie/series details) */}
      {activeMatch && (
        <SportStreamModal
          match={activeMatch}
          allMatches={matches}
          onSelectMatch={handleOpenStream}
          onClose={handleCloseStream}
        />
      )}

    </div>
  );
};

export default SportsView;
