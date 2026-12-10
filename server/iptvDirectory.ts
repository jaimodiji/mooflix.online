const IPTV_CHANNELS_URL = "https://iptv-org.github.io/api/channels.json";
const IPTV_STREAMS_URL = "https://iptv-org.github.io/api/streams.json";
const IPTV_LOGOS_URL = "https://iptv-org.github.io/api/logos.json";
const IPTV_CATEGORIES_URL = "https://iptv-org.github.io/api/categories.json";

const CACHE_TTL_MS = 2 * 60 * 60 * 1000;
const FETCH_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

export interface IptvStreamEntry {
  url: string;
  quality?: string | null;
  referrer?: string | null;
  userAgent?: string | null;
}

export interface IptvChannelItem {
  id: string;
  name: string;
  country: string;
  categories: string[];
  logo: string | null;
  network?: string | null;
  quality?: string | null;
  streams: IptvStreamEntry[];
  score: number;
}

export interface IptvCategoryCount {
  id: string;
  name: string;
  count: number;
}

interface IptvCatalogCache {
  channels: IptvChannelItem[];
  categories: IptvCategoryCount[];
  fetchedAt: number;
}

let catalogCache: IptvCatalogCache | null = null;
let catalogInFlight: Promise<IptvCatalogCache> | null = null;

const DEAD_STREAM_TTL_MS = 15 * 60 * 1000;
const deadStreamCache = new Map<string, number>();

export function markIptvStreamDead(rawUrl: string): void {
  if (!rawUrl) return;
  try {
    if (deadStreamCache.size > 1500) {
      const oldest = deadStreamCache.keys().next().value;
      if (oldest) deadStreamCache.delete(oldest);
    }
    deadStreamCache.set(rawUrl.trim(), Date.now());
  } catch {}
}

export function isIptvStreamDead(rawUrl: string): boolean {
  const ts = deadStreamCache.get(rawUrl.trim());
  if (!ts) return false;
  if (Date.now() - ts > DEAD_STREAM_TTL_MS) {
    deadStreamCache.delete(rawUrl.trim());
    return false;
  }
  return true;
}

function isLikelyPlayableIptvUrl(raw: unknown): raw is string {
  if (!isSafeHttpUrl(raw)) return false;
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (/\.(html?|php)(\?|$)/i.test(lower) && !lower.includes(".m3u8")) return false;
  if (/(\/embed\/|youtube\.com|youtu\.be|twitch\.tv|dailymotion\.com|tangotv\.in)/i.test(lower)) {
    return false;
  }
  return true;
}

function isSafeHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    if (
      !h ||
      h === "localhost" ||
      h === "0.0.0.0" ||
      h === "[::1]" ||
      h.endsWith(".local") ||
      h.endsWith(".internal") ||
      /^127\./.test(h) ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^169\.254\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchJsonTimeout<T>(url: string, timeoutMs = 12000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": FETCH_UA, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function qualityWeight(q?: string | null): number {
  const lower = String(q || "").toLowerCase();
  if (lower.includes("2160") || lower.includes("4k")) return 40;
  if (lower.includes("1080")) return 35;
  if (lower.includes("720")) return 25;
  if (lower.includes("576") || lower.includes("540") || lower.includes("480")) return 15;
  return 5;
}

function streamProtocolScore(url: string, quality?: string | null): number {
  const lower = url.toLowerCase();
  const httpsBonus = lower.startsWith("https://") ? 30 : 0;
  const hlsBonus = lower.includes(".m3u8") ? 25 : 0;
  const reliableCdnBonus = /(akamaized|cloudfront|fastly|llnwd|amagi|pluto|xumo|mux\.dev|yupp|jiotv|sonyliv)/i.test(lower)
    ? 12
    : 0;
  return httpsBonus + hlsBonus + reliableCdnBonus + qualityWeight(quality);
}

function computeChannelScore(
  ch: {
    country: string;
    categories: string[];
    logo: string | null;
    network?: string | null;
    streams: IptvStreamEntry[];
  }
): number {
  let score = 0;
  if (ch.logo) score += 20;
  const primaryUrl = ch.streams[0]?.url || "";
  if (primaryUrl.startsWith("https://")) score += 26;
  if (primaryUrl.toLowerCase().includes(".m3u8")) score += 14;
  score += qualityWeight(ch.streams[0]?.quality);
  if (ch.categories.includes("sports")) score += 28;
  else if (ch.categories.includes("news")) score += 18;
  else if (ch.categories.includes("movies") || ch.categories.includes("entertainment")) score += 16;
  else if (ch.categories.includes("kids") || ch.categories.includes("documentary") || ch.categories.includes("music")) score += 12;

  if (ch.country === "IN") score += 24;
  else if (ch.country === "US" || ch.country === "GB") score += 20;
  else if (["CA", "AU", "AE", "DE", "FR", "ES", "JP", "KR"].includes(ch.country)) score += 10;

  if (ch.network) score += 4;
  return score;
}

async function buildIptvCatalog(): Promise<IptvCatalogCache> {
  const [rawChannels, rawStreams, rawLogos, rawCategories] = await Promise.all([
    fetchJsonTimeout<any[]>(IPTV_CHANNELS_URL),
    fetchJsonTimeout<any[]>(IPTV_STREAMS_URL),
    fetchJsonTimeout<any[]>(IPTV_LOGOS_URL).catch(() => []),
    fetchJsonTimeout<any[]>(IPTV_CATEGORIES_URL).catch(() => []),
  ]);

  const channelMeta = new Map<string, any>();
  for (const ch of Array.isArray(rawChannels) ? rawChannels : []) {
    if (!ch || typeof ch.id !== "string" || ch.is_nsfw || ch.closed) continue;
    channelMeta.set(ch.id, ch);
  }

  const logoMap = new Map<string, string>();
  for (const lg of Array.isArray(rawLogos) ? rawLogos : []) {
    if (!lg || typeof lg.channel !== "string" || typeof lg.url !== "string") continue;
    if (lg.in_use === false) continue;
    if (!isSafeHttpUrl(lg.url)) continue;
    if (!logoMap.has(lg.channel)) {
      logoMap.set(lg.channel, lg.url.trim());
    }
  }

  const catNames = new Map<string, string>();
  for (const cat of Array.isArray(rawCategories) ? rawCategories : []) {
    if (cat?.id && cat?.name) {
      catNames.set(String(cat.id).toLowerCase(), String(cat.name));
    }
  }

  const grouped = new Map<
    string,
    {
      id: string;
      name: string;
      country: string;
      categories: string[];
      logo: string | null;
      network?: string | null;
      streams: IptvStreamEntry[];
    }
  >();

  for (const st of Array.isArray(rawStreams) ? rawStreams : []) {
    if (!st || !isLikelyPlayableIptvUrl(st.url)) continue;
    const streamUrl = st.url.trim();
    const chanId = typeof st.channel === "string" && st.channel.trim() ? st.channel.trim() : "";
    const meta = chanId ? channelMeta.get(chanId) : null;
    if (chanId && !meta) continue; // skip explicit NSFW/closed channels

    const rawName = String(meta?.name || st.title || "").trim();
    if (!rawName) continue;

    const groupKey = chanId || `raw:${rawName.toLowerCase()}`;
    const entry: IptvStreamEntry = {
      url: streamUrl,
      quality: typeof st.quality === "string" && st.quality ? st.quality : null,
      referrer: typeof st.referrer === "string" && isSafeHttpUrl(st.referrer) ? st.referrer.trim() : null,
      userAgent: typeof st.user_agent === "string" && st.user_agent.trim() ? st.user_agent.trim() : null,
    };

    const existing = grouped.get(groupKey);
    if (existing) {
      if (existing.streams.length < 4 && !existing.streams.some((x) => x.url === entry.url)) {
        existing.streams.push(entry);
      }
      continue;
    }

    const cats: string[] = Array.isArray(meta?.categories)
      ? meta.categories.map((c: unknown) => String(c || "").toLowerCase()).filter(Boolean)
      : ["general"];

    grouped.set(groupKey, {
      id: chanId || `iptv-${grouped.size + 1}`,
      name: rawName,
      country: typeof meta?.country === "string" ? meta.country.toUpperCase() : "INT",
      categories: cats.length > 0 ? cats : ["general"],
      logo: chanId ? logoMap.get(chanId) || null : null,
      network: typeof meta?.network === "string" ? meta.network : null,
      streams: [entry],
    });
  }

  const categoryCounts = new Map<string, number>();
  const channels: IptvChannelItem[] = [];

  for (const item of grouped.values()) {
    item.streams.sort((a, b) => streamProtocolScore(b.url, b.quality) - streamProtocolScore(a.url, a.quality));
    const primary = item.streams[0];
    if (!primary) continue;

    for (const c of item.categories) {
      categoryCounts.set(c, (categoryCounts.get(c) || 0) + 1);
    }

    channels.push({
      id: item.id,
      name: item.name,
      country: item.country,
      categories: item.categories,
      logo: item.logo,
      network: item.network,
      quality: primary.quality || null,
      streams: item.streams,
      score: computeChannelScore(item),
    });
  }

  channels.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const priorityOrder = [
    "sports",
    "news",
    "movies",
    "entertainment",
    "music",
    "kids",
    "documentary",
    "comedy",
    "lifestyle",
    "general",
  ];

  const categories: IptvCategoryCount[] = Array.from(categoryCounts.entries())
    .map(([id, count]) => ({
      id,
      name: catNames.get(id) || id.charAt(0).toUpperCase() + id.slice(1),
      count,
    }))
    .sort((a, b) => {
      const ai = priorityOrder.indexOf(a.id);
      const bi = priorityOrder.indexOf(b.id);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return b.count - a.count;
    });

  return {
    channels,
    categories,
    fetchedAt: Date.now(),
  };
}

async function getIptvCatalog(): Promise<IptvCatalogCache> {
  if (catalogCache && Date.now() - catalogCache.fetchedAt < CACHE_TTL_MS) {
    return catalogCache;
  }
  if (catalogInFlight) return catalogInFlight;
  catalogInFlight = buildIptvCatalog()
    .then((data) => {
      catalogCache = data;
      return data;
    })
    .finally(() => {
      catalogInFlight = null;
    });
  return catalogInFlight;
}

export async function handleIptvChannelsRequest(url: URL): Promise<Response> {
  try {
    const catalog = await getIptvCatalog();
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const category = (url.searchParams.get("category") || "all").trim().toLowerCase();
    const country = (url.searchParams.get("country") || "").trim().toUpperCase();
    const limit = Math.max(12, Math.min(200, Number(url.searchParams.get("limit")) || 84));
    const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);

    let list = catalog.channels;
    if (category && category !== "all") {
      if (category === "india") {
        list = list.filter((c) => c.country === "IN");
      } else {
        list = list.filter((c) => c.categories.includes(category));
      }
    }
    if (country) {
      list = list.filter((c) => c.country === country);
    }
    if (q) {
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.country.toLowerCase().includes(q) ||
          (c.network && c.network.toLowerCase().includes(q)) ||
          c.categories.some((cat) => cat.includes(q))
      );
    }

    const total = list.length;
    const sliced = list.slice(offset, offset + limit).map((ch) => {
      const aliveStreams = ch.streams.filter((s) => !isIptvStreamDead(s.url));
      const orderedStreams = aliveStreams.length > 0 ? aliveStreams : ch.streams;
      return {
        id: ch.id,
        name: ch.name,
        country: ch.country,
        categories: ch.categories,
        logo: ch.logo,
        network: ch.network,
        quality: ch.quality,
        streams: orderedStreams.map((s) => {
          const params = new URLSearchParams({ url: s.url });
          if (s.referrer) params.set("ref", s.referrer);
          if (s.userAgent) params.set("ua", s.userAgent);
          const canDirectHttps =
            s.url.startsWith("https://") && !s.referrer && !s.userAgent;
          return {
            proxyUrl: `/api/stream-proxy?${params.toString()}`,
            directUrl: canDirectHttps ? s.url : null,
            quality: s.quality,
          };
        }),
      };
    });

    const indiaCount = catalog.channels.filter((c) => c.country === "IN").length;

    return new Response(
      JSON.stringify({
        success: true,
        total,
        totalCatalog: catalog.channels.length,
        indiaCount,
        categories: catalog.categories.slice(0, 16),
        channels: sliced,
      }),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=300",
          "Access-Control-Allow-Origin": "*",
        },
      }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({
        success: false,
        error: err?.message || "Failed to load Live TV directory",
        channels: [],
        categories: [],
        total: 0,
      }),
      {
        status: 502,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
        },
      }
    );
  }
}

function normalizeSportsHint(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b(live|hd|sd|fhd|uhd|4k|stream|streams|tv|network|channel|official|uk|us|usa|au|in|24\/7|247)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const SPORTS_HINT_ALIASES: Record<string, string[]> = {
  willow: ["willow sports", "willow"],
  "willow cricket": ["willow sports", "willow"],
  "fox cricket": ["fox sports 501", "fox sports"],
  "fox footy": ["fox sports", "fox"],
  "fox league": ["fox sports"],
  "tnt sports": ["tnt sports", "tnt sports premium"],
  "sky sports": ["sky sports", "sky sports football", "sky sports f1", "sky sports 1"],
  "sky sports cricket": ["sky sports", "sky sports 1", "sky sports 2"],
  "star sports": ["star sports khel", "star sports"],
  "sony ten": ["sony", "dd sports"],
  "dd sports": ["dd sports"],
  "nfl network": ["nfl channel", "nfl network"],
  "nfl redzone": ["nfl channel", "nfl"],
  "nba tv": ["nba tv", "nba"],
  "mlb network": ["mlb", "mlb network"],
  "nhl network": ["nhl", "flohockey"],
  "bein sports": ["bein sports 1", "bein sports english 1", "bein sports usa", "bein sports xtra"],
  espn: ["espn", "espn 2", "espn latin america"],
  "cbs sports": ["cbs sports hq"],
};

async function probeIptvHlsAlive(entry: IptvStreamEntry): Promise<boolean> {
  if (isIptvStreamDead(entry.url)) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);
  try {
    const headers: Record<string, string> = {
      "User-Agent": entry.userAgent || FETCH_UA,
      Accept: "*/*",
    };
    if (entry.referrer) headers.Referer = entry.referrer;
    const res = await fetch(entry.url, {
      method: "GET",
      headers,
      redirect: "follow",
      signal: controller.signal,
    });
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      markIptvStreamDead(entry.url);
      return false;
    }
    const text = (await res.text()).trimStart();
    if (text.startsWith("#EXTM3U") || text.startsWith("#EXT-X-")) {
      return true;
    }
    markIptvStreamDead(entry.url);
    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function findVerifiedSportsIptvStreams(
  rawHints: string[],
  maxFeeds = 3
): Promise<Array<{ label: string; url: string; hd: boolean }>> {
  const cleanHints = rawHints
    .map((h) => String(h || "").trim())
    .filter((h) => h.length >= 3);
  if (cleanHints.length === 0) return [];

  try {
    const catalog = await getIptvCatalog();
    const candidates: Array<{ channelName: string; entry: IptvStreamEntry; rank: number }> = [];
    const seenUrls = new Set<string>();

    for (const rawHint of cleanHints) {
      const lowerHint = rawHint.toLowerCase();
      const normHint = normalizeSportsHint(rawHint);
      if (!normHint || normHint.length < 3) continue;

      const terms = new Set<string>([lowerHint, normHint]);
      for (const [aliasKey, aliasVals] of Object.entries(SPORTS_HINT_ALIASES)) {
        if (lowerHint.includes(aliasKey) || normHint.includes(aliasKey)) {
          aliasVals.forEach((v) => terms.add(v));
        }
      }

      for (const ch of catalog.channels) {
        const chLower = ch.name.toLowerCase();
        const chNorm = normalizeSportsHint(ch.name);
        let matched = false;
        let rank = 0;

        for (const t of terms) {
          if (chLower === t || chNorm === t) {
            matched = true;
            rank = Math.max(rank, 100);
          } else if (t.length >= 4 && (chLower.includes(t) || chNorm.includes(t))) {
            matched = true;
            rank = Math.max(rank, ch.categories.includes("sports") ? 80 : 50);
          }
        }
        if (!matched) continue;
        if (!ch.categories.includes("sports") && rank < 95) continue;

        for (const st of ch.streams) {
          if (seenUrls.has(st.url) || isIptvStreamDead(st.url)) continue;
          seenUrls.add(st.url);
          candidates.push({
            channelName: ch.name,
            entry: st,
            rank: rank + (st.url.startsWith("https://") ? 10 : 0) + qualityWeight(st.quality) / 10,
          });
        }
      }
    }

    if (candidates.length === 0) return [];
    candidates.sort((a, b) => b.rank - a.rank);

    const topPool = candidates.slice(0, 8);
    const verified: Array<{ label: string; url: string; hd: boolean; rank: number }> = [];

    await Promise.all(
      topPool.map(async (item) => {
        const ok = await probeIptvHlsAlive(item.entry);
        if (!ok) return;
        const params = new URLSearchParams({ url: item.entry.url });
        if (item.entry.referrer) params.set("ref", item.entry.referrer);
        if (item.entry.userAgent) params.set("ua", item.entry.userAgent);
        const q = String(item.entry.quality || "").toLowerCase();
        verified.push({
          label: `${item.channelName}${item.entry.quality ? ` (${item.entry.quality})` : " • Live HD"}`,
          url: `/api/stream-proxy?${params.toString()}`,
          hd: !q || q.includes("1080") || q.includes("720") || q.includes("4k"),
          rank: item.rank,
        });
      })
    );

    verified.sort((a, b) => b.rank - a.rank);
    return verified.slice(0, maxFeeds).map(({ label, url, hd }) => ({ label, url, hd }));
  } catch {
    return [];
  }
}

