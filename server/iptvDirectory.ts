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
  if (ch.streams[0]?.url.startsWith("https://")) score += 18;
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
    if (!st || !isSafeHttpUrl(st.url)) continue;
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
      if (existing.streams.length < 3 && !existing.streams.some((x) => x.url === entry.url)) {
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
    item.streams.sort((a, b) => {
      const aHttps = a.url.startsWith("https://") ? 10 : 0;
      const bHttps = b.url.startsWith("https://") ? 10 : 0;
      return bHttps + qualityWeight(b.quality) - (aHttps + qualityWeight(a.quality));
    });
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
    const sliced = list.slice(offset, offset + limit).map((ch) => ({
      id: ch.id,
      name: ch.name,
      country: ch.country,
      categories: ch.categories,
      logo: ch.logo,
      network: ch.network,
      quality: ch.quality,
      streams: ch.streams.map((s) => {
        const params = new URLSearchParams({ url: s.url });
        if (s.referrer) params.set("ref", s.referrer);
        if (s.userAgent) params.set("ua", s.userAgent);
        return {
          proxyUrl: `/api/stream-proxy?${params.toString()}`,
          quality: s.quality,
        };
      }),
    }));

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
